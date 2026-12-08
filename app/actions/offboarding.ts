"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { canHr } from "@/lib/rbac/permissions";
import { getHrSessionContext } from "@/lib/rbac/server";
import {
  resolveHrNotificationRecipients,
  sendNotification,
} from "@/lib/notifications";
import { syncSeparatedUserAuthAndMembership } from "@/lib/offboarding-server";
import {
  DEFAULT_CLEARANCE_ITEMS,
  calculateDoleFinalPayDueDate,
  canFinalizeSeparationToday,
  computePhilippineFinalPay,
  diffCalendarDays,
  getTodayPhtDate,
  type ClearanceItemStatus,
  type FinalPayBreakdown,
  type SeparationType,
} from "@/lib/offboarding-calculations";
import {
  computeOffboardingPdfSha256,
  generateCertificateOfEmploymentPdf,
  generateFinalPayStatementPdf,
  generateResignationLetterPdf,
} from "@/lib/offboarding-pdf";

const OFFBOARDING_BUCKET = "offboarding-docs";

const REVALIDATE_PATHS = [
  "/hr/offboarding",
  "/hr/incidents",
  "/hr/employees",
  "/employee/offboarding",
  "/employee/dashboard",
  "/employee/profile",
  "/employee/team",
];

function revalidateOffboardingPaths() {
  for (const path of REVALIDATE_PATHS) {
    revalidatePath(path);
  }
}

export interface OffboardingActionResult<T = undefined> {
  success: boolean;
  message?: string;
  error?: string;
  data?: T;
}

const MAX_RESIGNATION_PDF_BYTES = 5 * 1024 * 1024; // 5 MB

const submitResignationSchema = z.object({
  mode: z.enum(["compose", "upload"]).default("compose"),
  lastWorkingDay: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Last working day must be YYYY-MM-DD."),
  earlyReleaseRequested: z.boolean().default(false),
  resignationReason: z
    .string()
    .trim()
    .max(3000)
    .default(""),
  signatureDataUrl: z.string().trim().max(500_000).optional(),
  typedSignatureName: z.string().trim().max(200).optional(),
  ra8792Confirmed: z.boolean().default(false),
});

const initiateTerminationSchema = z.object({
  incidentReportId: z.string().uuid("Invalid incident report ID."),
  lastWorkingDay: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Last working day must be YYYY-MM-DD.")
    .optional(),
});

const reviewNoticeSchema = z.object({
  caseId: z.string().uuid("Invalid offboarding case ID."),
  approve: z.boolean(),
  earlyReleaseApproved: z.boolean().optional(),
  adjustedLastWorkingDay: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

const updateClearanceSchema = z.object({
  itemId: z.string().uuid("Invalid clearance item ID."),
  status: z.enum(["pending", "cleared", "flagged"]),
  remarks: z.string().trim().max(1000).optional(),
});

const computeFinalPaySchema = z.object({
  caseId: z.string().uuid("Invalid offboarding case ID."),
  monthlyBasicSalary: z.number().finite().min(0).max(100_000_000),
  unpaidDaysWorked: z.number().finite().min(0).max(366),
  ytdBasicSalaryEarned: z.number().finite().min(0).max(100_000_000),
  unusedSilDays: z.number().finite().min(0).max(60),
  deductionsAmount: z.number().finite().min(0).max(100_000_000).default(0),
  deductionNotes: z.string().trim().max(1000).optional(),
  coeIncludeCompensation: z.boolean().default(false),
});

async function notifyTenantHr(
  _admin: ReturnType<typeof getAdminClient>,
  tenantId: string,
  senderId: string,
  title: string,
  body: string,
  actionUrl: string
) {
  const recipientIds = await resolveHrNotificationRecipients({
    tenantId,
    domain: "offboarding",
    excludeUserId: senderId,
  });

  await Promise.all(
    recipientIds.map((recipientId) =>
      sendNotification({
        recipientId,
        senderId,
        type: "general",
        portalScope: "hr",
        title,
        body,
        actionUrl,
        actionName: "notifyTenantHrOffboarding",
      })
    )
  );
}

async function ensureBucketExists(admin: ReturnType<typeof getAdminClient>) {
  const { data: existing } = await admin.storage.getBucket(OFFBOARDING_BUCKET);
  if (!existing) {
    await admin.storage.createBucket(OFFBOARDING_BUCKET, {
      public: false,
      fileSizeLimit: 15_728_640,
    });
  }
}

async function fetchEmployeePdfContext(
  admin: ReturnType<typeof getAdminClient>,
  employeeId: string,
  tenantId: string
) {
  const [{ data: employee }, { data: tenant }] = await Promise.all([
    admin
      .from("employees")
      .select(
        `
        id, employee_number, job_title, start_date, base_salary, salary, reports_to,
        departments(name),
        profiles(first_name, last_name)
      `
      )
      .eq("id", employeeId)
      .maybeSingle(),
    admin
      .from("tenants")
      .select("name")
      .eq("id", tenantId)
      .maybeSingle<{ name?: string | null }>(),
  ]);

  const emp = (employee ?? {}) as Record<string, unknown>;
  const profRaw = Array.isArray(emp.profiles) ? emp.profiles[0] : emp.profiles;
  const prof = (profRaw ?? {}) as { first_name?: string | null; last_name?: string | null };
  const deptRaw = Array.isArray(emp.departments) ? emp.departments[0] : emp.departments;
  const dept = (deptRaw ?? {}) as { name?: string | null };

  const employeeName =
    [prof.first_name, prof.last_name].filter(Boolean).join(" ").trim() || "Employee";

  return {
    employeeName,
    employeeNumber: (emp.employee_number as string | null) ?? null,
    position: (emp.job_title as string | null) || "Employee",
    department: dept.name ?? null,
    startDate: (emp.start_date as string | null) || getTodayPhtDate(),
    monthlyBasicSalary: Number(emp.base_salary ?? emp.salary ?? 0) || 0,
    reportsTo: (emp.reports_to as string | null) ?? null,
    companyName: tenant?.name?.trim() || "Kayod Corporation",
  };
}

export async function submitVoluntaryResignationAction(
  input: FormData | z.infer<typeof submitResignationSchema>
): Promise<OffboardingActionResult<{ caseId: string }>> {
  const isFormData = typeof FormData !== "undefined" && input instanceof FormData;
  const rawPayload = isFormData
    ? {
        mode: String(input.get("mode") ?? "compose"),
        lastWorkingDay: String(input.get("lastWorkingDay") ?? ""),
        earlyReleaseRequested: input.get("earlyReleaseRequested") === "true",
        resignationReason: String(input.get("resignationReason") ?? ""),
        signatureDataUrl: String(input.get("signatureDataUrl") ?? "") || undefined,
        typedSignatureName: String(input.get("typedSignatureName") ?? "") || undefined,
        ra8792Confirmed: input.get("ra8792Confirmed") === "true",
      }
    : input;

  const parsed = submitResignationSchema.safeParse(rawPayload);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Invalid resignation details.",
    };
  }

  const { mode, lastWorkingDay, earlyReleaseRequested, resignationReason, signatureDataUrl, typedSignatureName, ra8792Confirmed } =
    parsed.data;

  if (mode === "compose") {
    if (resignationReason.trim().length < 10) {
      return {
        success: false,
        error: "Please provide a resignation statement/reason (at least 10 characters).",
      };
    }
    if (!ra8792Confirmed) {
      return {
        success: false,
        error: "Please confirm the RA 8792 electronic signature attestation.",
      };
    }
    if (!signatureDataUrl && !typedSignatureName) {
      return {
        success: false,
        error: "Please draw or type your digital signature before submitting.",
      };
    }
  }

  let uploadedPdfBytes: Uint8Array | null = null;
  if (mode === "upload") {
    const file = isFormData ? input.get("signedPdf") : null;
    if (!(file instanceof File) || file.size === 0) {
      return { success: false, error: "Please select a signed PDF resignation letter." };
    }
    if (file.size > MAX_RESIGNATION_PDF_BYTES) {
      return { success: false, error: "Uploaded PDF must be 5 MB or smaller." };
    }
    const isPdfMime =
      file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdfMime) {
      return { success: false, error: "Only .pdf files are accepted." };
    }
    uploadedPdfBytes = new Uint8Array(await file.arrayBuffer());
    const magic = new TextDecoder().decode(uploadedPdfBytes.slice(0, 5));
    if (magic !== "%PDF-") {
      return { success: false, error: "Invalid PDF file signature." };
    }
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const { data: employee } = await admin
    .from("employees")
    .select("id, tenant_id, employment_status, reports_to")
    .eq("profile_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{
      id: string;
      tenant_id: string | null;
      employment_status: string | null;
      reports_to: string | null;
    }>();

  if (!employee || !employee.tenant_id) {
    return { success: false, error: "Active employee profile not found." };
  }

  if (employee.employment_status === "separated") {
    return { success: false, error: "Your employment is already marked as separated." };
  }

  const { data: existingActive } = await admin
    .from("offboarding_cases")
    .select("id, status")
    .eq("employee_id", employee.id)
    .not("status", "in", '("completed","cancelled")')
    .limit(1)
    .maybeSingle();

  if (existingActive) {
    return {
      success: false,
      error: "You already have an active offboarding case in progress.",
    };
  }

  const todayPht = getTodayPhtDate();
  const noticeDays = diffCalendarDays(todayPht, lastWorkingDay);

  if (noticeDays < 0) {
    return {
      success: false,
      error: "Last working day cannot be earlier than today.",
    };
  }

  if (noticeDays < 30 && !earlyReleaseRequested) {
    return {
      success: false,
      error:
        "Under Art. 300 of the Labor Code, a 30-day prior notice is required unless you request Early Release.",
    };
  }

  const finalPayDueDate = calculateDoleFinalPayDueDate(lastWorkingDay);
  const effectiveReason =
    resignationReason.trim() ||
    "Submitted pre-signed formal resignation letter (PDF).";

  const { data: createdCase, error: insertError } = await admin
    .from("offboarding_cases")
    .insert({
      tenant_id: employee.tenant_id,
      employee_id: employee.id,
      user_id: user.id,
      separation_type: "voluntary_resignation",
      status: "pending_review",
      last_working_day: lastWorkingDay,
      early_release_requested: earlyReleaseRequested || noticeDays < 30,
      resignation_reason: effectiveReason,
      final_pay_due_date: finalPayDueDate,
    })
    .select("id")
    .single<{ id: string }>();

  if (insertError || !createdCase) {
    return {
      success: false,
      error: insertError?.message ?? "Failed to submit resignation.",
    };
  }

  const reqHeaders = await headers();
  const signerIp =
    reqHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    reqHeaders.get("x-real-ip") ??
    null;
  const signedAtIso = new Date().toISOString();

  let letterBytes: Uint8Array;
  let letterHash: string;

  if (mode === "upload" && uploadedPdfBytes) {
    letterBytes = uploadedPdfBytes;
    letterHash = computeOffboardingPdfSha256(uploadedPdfBytes);
  } else {
    const empCtx = await fetchEmployeePdfContext(
      admin,
      employee.id,
      employee.tenant_id
    );
    const shortRef = `RL-${createdCase.id.slice(0, 8).toUpperCase()}`;
    const generated = await generateResignationLetterPdf({
      companyName: empCtx.companyName,
      referenceNumber: shortRef,
      submittedAt: signedAtIso,
      employeeName: empCtx.employeeName,
      employeeNumber: empCtx.employeeNumber,
      position: empCtx.position,
      department: empCtx.department,
      lastWorkingDay,
      earlyReleaseRequested: earlyReleaseRequested || noticeDays < 30,
      reason: effectiveReason,
      signaturePngBase64: signatureDataUrl ?? null,
      typedSignatureName: typedSignatureName ?? empCtx.employeeName,
      signedAt: signedAtIso,
    });
    letterBytes = generated.pdfBytes;
    letterHash = generated.sha256;
  }

  await ensureBucketExists(admin);
  const letterPath = `${employee.tenant_id}/${createdCase.id}/resignation-letter.pdf`;
  const { error: uploadErr } = await admin.storage
    .from(OFFBOARDING_BUCKET)
    .upload(letterPath, letterBytes, { contentType: "application/pdf", upsert: true });

  if (!uploadErr) {
    await admin
      .from("offboarding_cases")
      .update({
        resignation_letter_pdf_path: letterPath,
        resignation_letter_hash: letterHash,
        resignation_signed_at: signedAtIso,
        resignation_signer_ip: signerIp,
      })
      .eq("id", createdCase.id);
  }

  const clearanceRows = DEFAULT_CLEARANCE_ITEMS.map((item) => ({
    offboarding_case_id: createdCase.id,
    department: item.department,
    item_title: item.item_title,
    status: "pending",
  }));

  await admin.from("offboarding_clearance_items").insert(clearanceRows);

  const notifyPromises: Array<Promise<unknown>> = [
    notifyTenantHr(
      admin,
      employee.tenant_id,
      user.id,
      "New Voluntary Resignation Submitted",
      `An employee submitted a signed resignation notice with last working day ${lastWorkingDay}.`,
      `/hr/offboarding?case=${createdCase.id}`
    ),
  ];

  if (employee.reports_to) {
    const { data: sup } = await admin
      .from("employees")
      .select("profile_id")
      .eq("id", employee.reports_to)
      .maybeSingle<{ profile_id: string }>();
    if (sup?.profile_id) {
      notifyPromises.push(
        sendNotification({
          recipientId: sup.profile_id,
          senderId: user.id,
          type: "general",
          title: "Direct Report Resignation Notice",
          body: `A direct report submitted a resignation notice (Last working day: ${lastWorkingDay}). Please acknowledge and begin handover clearance.`,
          actionUrl: "/employee/team?tab=offboarding",
          actionName: "submitVoluntaryResignationTlNotify",
        })
      );
    }
  }

  await Promise.all(notifyPromises);

  revalidateOffboardingPaths();
  return {
    success: true,
    message: "Signed resignation letter submitted to your Team Lead and HR.",
    data: { caseId: createdCase.id },
  };
}

export async function initiateTerminationOffboardingAction(
  payload: z.infer<typeof initiateTerminationSchema>
): Promise<OffboardingActionResult<{ caseId: string }>> {
  const parsed = initiateTerminationSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Invalid termination request.",
    };
  }

  const ctx = await getHrSessionContext();
  if (
    !ctx ||
    !ctx.tenant_id ||
    (!canHr(ctx.hr_role, "ir:manage", ctx.is_tenant_owner) &&
      !canHr(ctx.hr_role, "workforce:manage", ctx.is_tenant_owner))
  ) {
    return { success: false, error: "You do not have permission to initiate offboarding." };
  }

  const admin = getAdminClient();
  const { data: incident } = await admin
    .from("incident_reports")
    .select("id, tenant_id, employee_id, case_number, status, sanction_type, resolution_notes")
    .eq("id", parsed.data.incidentReportId)
    .eq("tenant_id", ctx.tenant_id)
    .maybeSingle<{
      id: string;
      tenant_id: string;
      employee_id: string;
      case_number: string;
      status: string;
      sanction_type: string | null;
      resolution_notes: string | null;
    }>();

  if (!incident) {
    return { success: false, error: "Incident report not found." };
  }

  if (incident.status !== "resolved" || incident.sanction_type !== "termination") {
    return {
      success: false,
      error: "Only resolved Incident Reports with a Termination decision can initiate offboarding.",
    };
  }

  const { data: existingByIr } = await admin
    .from("offboarding_cases")
    .select("id")
    .eq("incident_report_id", incident.id)
    .not("status", "eq", "cancelled")
    .limit(1)
    .maybeSingle<{ id: string }>();

  if (existingByIr) {
    return {
      success: true,
      message: "An offboarding case is already linked to this Incident Report.",
      data: { caseId: existingByIr.id },
    };
  }

  const { data: employee } = await admin
    .from("employees")
    .select("id, profile_id, reports_to")
    .eq("id", incident.employee_id)
    .maybeSingle<{ id: string; profile_id: string; reports_to: string | null }>();

  if (!employee) {
    return { success: false, error: "Target employee record not found." };
  }

  const lastWorkingDay = parsed.data.lastWorkingDay ?? getTodayPhtDate();
  const finalPayDueDate = calculateDoleFinalPayDueDate(lastWorkingDay);

  const { data: createdCase, error: insertError } = await admin
    .from("offboarding_cases")
    .insert({
      tenant_id: ctx.tenant_id,
      employee_id: employee.id,
      user_id: employee.profile_id,
      separation_type: "just_cause_termination",
      status: "clearance_in_progress",
      last_working_day: lastWorkingDay,
      early_release_requested: false,
      resignation_reason: `Just-cause termination pursuant to Incident Report ${incident.case_number}.`,
      incident_report_id: incident.id,
      final_pay_due_date: finalPayDueDate,
    })
    .select("id")
    .single<{ id: string }>();

  if (insertError || !createdCase) {
    return {
      success: false,
      error: insertError?.message ?? "Failed to initiate termination offboarding.",
    };
  }

  await admin.from("offboarding_clearance_items").insert(
    DEFAULT_CLEARANCE_ITEMS.map((item) => ({
      offboarding_case_id: createdCase.id,
      department: item.department,
      item_title: item.item_title,
      status: "pending",
    }))
  );

  const termNotifs: Array<Promise<unknown>> = [
    sendNotification({
      recipientId: employee.profile_id,
      senderId: ctx.id,
      type: "general",
      title: "Offboarding & Exit Clearance Initiated",
      body: `Offboarding has been initiated following ${incident.case_number}. Final pay due date: ${finalPayDueDate}.`,
      actionUrl: "/employee/offboarding",
      actionName: "initiateTerminationOffboardingAction",
    }),
    notifyTenantHr(
      admin,
      ctx.tenant_id,
      ctx.id,
      "Termination Offboarding Initiated",
      `Offboarding initiated from ${incident.case_number} (Last day: ${lastWorkingDay}). Please freeze payroll cutoff & review Finance clearance.`,
      `/hr/offboarding?case=${createdCase.id}`
    ),
  ];

  if (employee.reports_to) {
    const { data: sup } = await admin
      .from("employees")
      .select("profile_id")
      .eq("id", employee.reports_to)
      .maybeSingle<{ profile_id: string }>();
    if (sup?.profile_id) {
      termNotifs.push(
        sendNotification({
          recipientId: sup.profile_id,
          senderId: ctx.id,
          type: "general",
          title: "Exit Clearance Action Required",
          body: `Please complete Supervisor/IT exit clearance items for ${incident.case_number}.`,
          actionUrl: "/employee/team?tab=offboarding",
          actionName: "initiateTerminationSupervisorNotify",
        })
      );
    }
  }

  await Promise.all(termNotifs);

  revalidateOffboardingPaths();
  return {
    success: true,
    message: "Termination offboarding case created.",
    data: { caseId: createdCase.id },
  };
}

const acknowledgeResignationSchema = z.object({
  caseId: z.string().uuid("Invalid offboarding case ID."),
  actionType: z.enum(["acknowledge", "propose_date_adjustment"]),
  proposedLastDay: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Proposed date must be YYYY-MM-DD.")
    .optional(),
  notes: z.string().trim().max(1000).optional(),
  earlyReleaseApproved: z.boolean().optional(),
  hrIntake: z.boolean().optional(),
});

export async function acknowledgeResignationAction(
  payload: z.infer<typeof acknowledgeResignationSchema>
): Promise<OffboardingActionResult> {
  const parsed = acknowledgeResignationSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Invalid acknowledgment payload.",
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const { data: existing } = await admin
    .from("offboarding_cases")
    .select(
      "id, tenant_id, employee_id, user_id, last_working_day, early_release_requested, status, tl_acknowledged_at"
    )
    .eq("id", parsed.data.caseId)
    .maybeSingle<{
      id: string;
      tenant_id: string;
      employee_id: string;
      user_id: string;
      last_working_day: string;
      early_release_requested: boolean;
      status: string;
      tl_acknowledged_at: string | null;
    }>();

  if (!existing) {
    return { success: false, error: "Offboarding case not found." };
  }

  const hrCtx = await getHrSessionContext();
  const isAuthorizedHr = Boolean(
    hrCtx &&
      hrCtx.tenant_id === existing.tenant_id &&
      (canHr(hrCtx.hr_role, "workforce:manage", hrCtx.is_tenant_owner) ||
        canHr(hrCtx.hr_role, "ir:manage", hrCtx.is_tenant_owner))
  );

  let isAuthorizedTl = false;
  if (!isAuthorizedHr) {
    const [{ data: supEmp }, { data: targetEmp }] = await Promise.all([
      admin
        .from("employees")
        .select("id")
        .eq("profile_id", user.id)
        .eq("employment_status", "active")
        .maybeSingle<{ id: string }>(),
      admin
        .from("employees")
        .select("reports_to")
        .eq("id", existing.employee_id)
        .maybeSingle<{ reports_to: string | null }>(),
    ]);
    isAuthorizedTl = Boolean(supEmp?.id && targetEmp?.reports_to === supEmp.id);
  }

  if (!isAuthorizedHr && !isAuthorizedTl) {
    return {
      success: false,
      error: "Only the direct Team Lead or HR can acknowledge this resignation notice.",
    };
  }

  const nowIso = new Date().toISOString();

  if (parsed.data.actionType === "propose_date_adjustment") {
    if (!parsed.data.proposedLastDay) {
      return { success: false, error: "Please select a proposed turnover last working day." };
    }
    const { error: adjErr } = await admin
      .from("offboarding_cases")
      .update({
        tl_proposed_last_day: parsed.data.proposedLastDay,
        tl_notes: parsed.data.notes?.trim() || null,
        tl_acknowledged_at: existing.tl_acknowledged_at ?? nowIso,
        tl_acknowledged_by: user.id,
      })
      .eq("id", existing.id);

    if (adjErr) return { success: false, error: adjErr.message };

    await Promise.all([
      sendNotification({
        recipientId: existing.user_id,
        senderId: user.id,
        type: "general",
        title: "Turnover Date Adjustment Proposed",
        body: `Your Team Lead / HR proposed adjusting your last working day to ${parsed.data.proposedLastDay}.${parsed.data.notes ? ` Note: ${parsed.data.notes}` : ""}`,
        actionUrl: "/employee/offboarding",
        actionName: "acknowledgeResignationDateAdjustment",
      }),
      notifyTenantHr(
        admin,
        existing.tenant_id,
        user.id,
        "TL Proposed Turnover Date Adjustment",
        `A Team Lead proposed last working day ${parsed.data.proposedLastDay} for an offboarding case.`,
        `/hr/offboarding?case=${existing.id}`
      ),
    ]);

    revalidateOffboardingPaths();
    return {
      success: true,
      message: `Turnover date adjustment (${parsed.data.proposedLastDay}) recorded and sent.`,
    };
  }

  const confirmedLwd = parsed.data.proposedLastDay ?? existing.last_working_day;
  const nextFinalPayDue = calculateDoleFinalPayDueDate(confirmedLwd);

  const updatePayload: Record<string, unknown> = {
    status: "clearance_in_progress",
    last_working_day: confirmedLwd,
    final_pay_due_date: nextFinalPayDue,
    early_release_approved: existing.early_release_requested
      ? Boolean(parsed.data.earlyReleaseApproved ?? true)
      : null,
  };

  if (isAuthorizedTl || !existing.tl_acknowledged_at) {
    updatePayload.tl_acknowledged_at = nowIso;
    updatePayload.tl_acknowledged_by = user.id;
  }
  if (parsed.data.notes?.trim()) {
    updatePayload.tl_notes = parsed.data.notes.trim();
  }

  const { error: ackErr } = await admin
    .from("offboarding_cases")
    .update(updatePayload)
    .eq("id", existing.id);

  if (ackErr) {
    return { success: false, error: ackErr.message };
  }

  const notifications: Array<Promise<unknown>> = [
    sendNotification({
      recipientId: existing.user_id,
      senderId: user.id,
      type: "general",
      title: "Resignation Notice Acknowledged",
      body: `Your resignation notice has been acknowledged (${parsed.data.hrIntake ? "HR Intake" : "Team Lead"}). Exit clearance is now in progress (Last day: ${confirmedLwd}).`,
      actionUrl: "/employee/offboarding",
      actionName: "acknowledgeResignationAction",
    }),
  ];

  if (isAuthorizedTl) {
    notifications.push(
      notifyTenantHr(
        admin,
        existing.tenant_id,
        user.id,
        "Team Lead Acknowledged Resignation",
        `Team Lead acknowledged resignation notice and initiated clearance (Last day: ${confirmedLwd}).`,
        `/hr/offboarding?case=${existing.id}`
      )
    );
  }

  await Promise.all(notifications);

  revalidateOffboardingPaths();
  return {
    success: true,
    message: parsed.data.hrIntake
      ? "Notice acknowledged via HR Intake; exit clearance is now in progress."
      : "Notice acknowledged; exit clearance is now in progress.",
  };
}

export async function reviewOffboardingNoticeAction(
  payload: z.infer<typeof reviewNoticeSchema>
): Promise<OffboardingActionResult> {
  const parsed = reviewNoticeSchema.safeParse(payload);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid review input." };
  }

  const ctx = await getHrSessionContext();
  if (!ctx || !ctx.tenant_id || !canHr(ctx.hr_role, "workforce:manage", ctx.is_tenant_owner)) {
    return { success: false, error: "HR workforce management permission required." };
  }

  const admin = getAdminClient();
  const { data: existing } = await admin
    .from("offboarding_cases")
    .select("id, tenant_id, user_id, last_working_day, early_release_requested, status")
    .eq("id", parsed.data.caseId)
    .eq("tenant_id", ctx.tenant_id)
    .maybeSingle<{
      id: string;
      tenant_id: string;
      user_id: string;
      last_working_day: string;
      early_release_requested: boolean;
      status: string;
    }>();

  if (!existing) {
    return { success: false, error: "Offboarding case not found." };
  }

  const nextLastWorkingDay = parsed.data.adjustedLastWorkingDay ?? existing.last_working_day;
  const nextFinalPayDueDate = calculateDoleFinalPayDueDate(nextLastWorkingDay);
  const nextStatus = parsed.data.approve ? "clearance_in_progress" : "cancelled";

  const { error: updateError } = await admin
    .from("offboarding_cases")
    .update({
      status: nextStatus,
      last_working_day: nextLastWorkingDay,
      final_pay_due_date: nextFinalPayDueDate,
      early_release_approved: existing.early_release_requested
        ? Boolean(parsed.data.earlyReleaseApproved ?? parsed.data.approve)
        : null,
    })
    .eq("id", existing.id);

  if (updateError) {
    return { success: false, error: updateError.message };
  }

  await sendNotification({
    recipientId: existing.user_id,
    senderId: ctx.id,
    type: "general",
    title: parsed.data.approve ? "Resignation Notice Accepted" : "Offboarding Request Cancelled",
    body: parsed.data.approve
      ? `Your resignation has been accepted. Exit clearance is now in progress (Last day: ${nextLastWorkingDay}).`
      : "Your offboarding request was cancelled by HR.",
    actionUrl: "/employee/offboarding",
    actionName: "reviewOffboardingNoticeAction",
  });

  revalidateOffboardingPaths();
  return {
    success: true,
    message: parsed.data.approve
      ? "Resignation approved; exit clearance is now in progress."
      : "Offboarding case cancelled.",
  };
}

export async function updateClearanceItemAction(
  payload: z.infer<typeof updateClearanceSchema>
): Promise<OffboardingActionResult> {
  const parsed = updateClearanceSchema.safeParse(payload);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid clearance payload." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const { data: item } = await admin
    .from("offboarding_clearance_items")
    .select(
      `
      id, department, status, offboarding_case_id,
      offboarding_cases!inner(id, tenant_id, employee_id, status)
    `
    )
    .eq("id", parsed.data.itemId)
    .maybeSingle();

  if (!item) {
    return { success: false, error: "Clearance item not found." };
  }

  const caseObj = Array.isArray((item as Record<string, unknown>).offboarding_cases)
    ? ((item as Record<string, unknown>).offboarding_cases as Array<Record<string, unknown>>)[0]
    : ((item as Record<string, unknown>).offboarding_cases as Record<string, unknown>);

  const caseStatus = String(caseObj.status);
  const currentItemStatus = String((item as Record<string, unknown>).status);

  if (caseStatus === "completed" || caseStatus === "cancelled") {
    return {
      success: false,
      error: "Clearance items are locked because this offboarding case is already closed.",
    };
  }

  if (currentItemStatus === "cleared") {
    return {
      success: false,
      error: "This clearance item is already cleared and locked.",
    };
  }

  const tenantId = String(caseObj.tenant_id);
  const targetEmployeeId = String(caseObj.employee_id);
  const department = String((item as Record<string, unknown>).department);

  const hrCtx = await getHrSessionContext();
  const isHrFull = Boolean(
    hrCtx &&
      hrCtx.tenant_id === tenantId &&
      (canHr(hrCtx.hr_role, "workforce:manage", hrCtx.is_tenant_owner) ||
        canHr(hrCtx.hr_role, "ir:manage", hrCtx.is_tenant_owner))
  );
  const isPayrollOfficerForFinance = Boolean(
    hrCtx &&
      hrCtx.tenant_id === tenantId &&
      canHr(hrCtx.hr_role, "payroll:manage", hrCtx.is_tenant_owner) &&
      department === "Finance & Payroll"
  );
  const isAuthorizedHr = isHrFull || isPayrollOfficerForFinance;

  let isAuthorizedSupervisor = false;
  if (
    !isAuthorizedHr &&
    (department === "Supervisor / Operations" || department === "IT & Company Assets")
  ) {
    const [{ data: supEmp }, { data: targetEmp }] = await Promise.all([
      admin
        .from("employees")
        .select("id")
        .eq("profile_id", user.id)
        .eq("employment_status", "active")
        .maybeSingle<{ id: string }>(),
      admin
        .from("employees")
        .select("reports_to")
        .eq("id", targetEmployeeId)
        .maybeSingle<{ reports_to: string | null }>(),
    ]);
    isAuthorizedSupervisor = Boolean(supEmp?.id && targetEmp?.reports_to === supEmp.id);
  }

  if (!isAuthorizedHr && !isAuthorizedSupervisor) {
    return { success: false, error: "You are not authorized to update this clearance item." };
  }

  const nextStatus = parsed.data.status as ClearanceItemStatus;
  const { error: updateError } = await admin
    .from("offboarding_clearance_items")
    .update({
      status: nextStatus,
      remarks: parsed.data.remarks?.trim() || null,
      cleared_by: nextStatus === "cleared" ? user.id : null,
      cleared_at: nextStatus === "cleared" ? new Date().toISOString() : null,
    })
    .eq("id", parsed.data.itemId);

  if (updateError) {
    return { success: false, error: updateError.message };
  }

  revalidateOffboardingPaths();
  return { success: true, message: `Clearance item marked as ${nextStatus}.` };
}

export async function computeAndGenerateFinalPayAction(
  payload: z.infer<typeof computeFinalPaySchema>
): Promise<OffboardingActionResult<{ breakdown: FinalPayBreakdown }>> {
  const parsed = computeFinalPaySchema.safeParse(payload);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid final pay input." };
  }

  const ctx = await getHrSessionContext();
  if (
    !ctx ||
    !ctx.tenant_id ||
    (!canHr(ctx.hr_role, "payroll:manage", ctx.is_tenant_owner) &&
      !canHr(ctx.hr_role, "workforce:manage", ctx.is_tenant_owner))
  ) {
    return { success: false, error: "HR Payroll or Workforce permission required." };
  }

  const admin = getAdminClient();
  const { data: offboardingCase } = await admin
    .from("offboarding_cases")
    .select("*")
    .eq("id", parsed.data.caseId)
    .eq("tenant_id", ctx.tenant_id)
    .maybeSingle<{
      id: string;
      tenant_id: string;
      employee_id: string;
      user_id: string;
      separation_type: SeparationType;
      last_working_day: string;
      final_pay_due_date: string;
    }>();

  if (!offboardingCase) {
    return { success: false, error: "Offboarding case not found." };
  }

  const breakdown = computePhilippineFinalPay({
    monthlyBasicSalary: parsed.data.monthlyBasicSalary,
    unpaidDaysWorked: parsed.data.unpaidDaysWorked,
    ytdBasicSalaryEarned: parsed.data.ytdBasicSalaryEarned,
    unusedSilDays: parsed.data.unusedSilDays,
    deductionsAmount: parsed.data.deductionsAmount,
    deductionNotes: parsed.data.deductionNotes,
  });

  const [empCtx, { data: clearanceItems }, { data: hrProfile }] = await Promise.all([
    fetchEmployeePdfContext(admin, offboardingCase.employee_id, offboardingCase.tenant_id),
    admin
      .from("offboarding_clearance_items")
      .select("status")
      .eq("offboarding_case_id", offboardingCase.id),
    admin
      .from("profiles")
      .select("first_name, last_name")
      .eq("id", ctx.id)
      .maybeSingle<{ first_name?: string | null; last_name?: string | null }>(),
  ]);

  const totalItems = clearanceItems?.length ?? 0;
  const clearedCount = (clearanceItems ?? []).filter((i) => i.status === "cleared").length;
  const clearanceSummary =
    totalItems > 0 && clearedCount === totalItems
      ? `All ${totalItems} departmental clearance items verified & cleared.`
      : `${clearedCount} of ${totalItems} departmental clearance items cleared at time of computation.`;

  const hrSignatoryName =
    [hrProfile?.first_name, hrProfile?.last_name].filter(Boolean).join(" ").trim() ||
    "HR Administration";
  const shortRef = offboardingCase.id.slice(0, 8).toUpperCase();

  const [finalPayPdf, coePdf] = await Promise.all([
    generateFinalPayStatementPdf({
      companyName: empCtx.companyName,
      referenceNumber: `FP-${shortRef}`,
      employeeName: empCtx.employeeName,
      employeeNumber: empCtx.employeeNumber,
      position: empCtx.position,
      department: empCtx.department,
      startDate: empCtx.startDate,
      lastWorkingDay: offboardingCase.last_working_day,
      finalPayDueDate: offboardingCase.final_pay_due_date,
      separationType: offboardingCase.separation_type,
      clearanceSummary,
      breakdown,
      hrSignatoryName,
    }),
    generateCertificateOfEmploymentPdf({
      companyName: empCtx.companyName,
      referenceNumber: `COE-${shortRef}`,
      employeeName: empCtx.employeeName,
      employeeNumber: empCtx.employeeNumber,
      position: empCtx.position,
      department: empCtx.department,
      startDate: empCtx.startDate,
      separationDate: offboardingCase.last_working_day,
      separationType: offboardingCase.separation_type,
      includeCompensation: parsed.data.coeIncludeCompensation,
      monthlyBasicSalary: parsed.data.monthlyBasicSalary,
      hrSignatoryName,
    }),
  ]);

  await ensureBucketExists(admin);

  const stamp = Date.now();
  const finalPayPath = `${offboardingCase.tenant_id}/${offboardingCase.id}/final-pay-${stamp}.pdf`;
  const coePath = `${offboardingCase.tenant_id}/${offboardingCase.id}/coe-${stamp}.pdf`;

  const [fpUpload, coeUpload] = await Promise.all([
    admin.storage
      .from(OFFBOARDING_BUCKET)
      .upload(finalPayPath, finalPayPdf.pdfBytes, { contentType: "application/pdf", upsert: true }),
    admin.storage
      .from(OFFBOARDING_BUCKET)
      .upload(coePath, coePdf.pdfBytes, { contentType: "application/pdf", upsert: true }),
  ]);

  if (fpUpload.error || coeUpload.error) {
    return {
      success: false,
      error: fpUpload.error?.message || coeUpload.error?.message || "Failed to upload PDFs.",
    };
  }

  const { error: updateError } = await admin
    .from("offboarding_cases")
    .update({
      final_pay_breakdown: breakdown,
      final_pay_pdf_path: finalPayPath,
      coe_pdf_path: coePath,
      coe_include_compensation: parsed.data.coeIncludeCompensation,
      status: "final_pay_ready",
    })
    .eq("id", offboardingCase.id);

  if (updateError) {
    return { success: false, error: updateError.message };
  }

  await sendNotification({
    recipientId: offboardingCase.user_id,
    senderId: ctx.id,
    type: "payroll_processed",
    title: "Final Pay & Certificate of Employment Ready",
    body: `Your Final Pay statement and COE are now available for download in your Offboarding Portal.`,
    actionUrl: "/employee/offboarding",
    actionName: "computeAndGenerateFinalPayAction",
  });

  revalidateOffboardingPaths();
  return {
    success: true,
    message: "Final Pay computed and Final Pay + COE PDFs generated.",
    data: { breakdown },
  };
}

export async function finalizeOffboardingAction(
  caseId: string
): Promise<OffboardingActionResult> {
  if (!z.string().uuid().safeParse(caseId).success) {
    return { success: false, error: "Invalid offboarding case ID." };
  }

  const ctx = await getHrSessionContext();
  if (
    !ctx ||
    !ctx.tenant_id ||
    (!canHr(ctx.hr_role, "workforce:manage", ctx.is_tenant_owner) &&
      !canHr(ctx.hr_role, "payroll:manage", ctx.is_tenant_owner))
  ) {
    return { success: false, error: "HR permission required." };
  }

  const admin = getAdminClient();
  const { data: offboardingCase } = await admin
    .from("offboarding_cases")
    .select("id, tenant_id, employee_id, user_id, separation_type, resignation_reason, last_working_day, final_pay_pdf_path, final_pay_breakdown")
    .eq("id", caseId)
    .eq("tenant_id", ctx.tenant_id)
    .maybeSingle<{
      id: string;
      tenant_id: string;
      employee_id: string;
      user_id: string;
      separation_type: string | null;
      resignation_reason: string | null;
      last_working_day: string;
      final_pay_pdf_path: string | null;
      final_pay_breakdown: unknown;
    }>();

  if (!offboardingCase) {
    return { success: false, error: "Offboarding case not found." };
  }

  if (!offboardingCase.final_pay_pdf_path || !offboardingCase.final_pay_breakdown) {
    return {
      success: false,
      error: "Generate Final Pay & COE PDFs before completing offboarding.",
    };
  }

  if (!canFinalizeSeparationToday(offboardingCase.last_working_day)) {
    return {
      success: false,
      error: `Employee cannot be separated before their Last Working Day (${offboardingCase.last_working_day}). Approve an Early Release date first or wait until the separation date.`,
    };
  }

  const { data: clearanceItems } = await admin
    .from("offboarding_clearance_items")
    .select("id, status")
    .eq("offboarding_case_id", caseId);

  const pendingOrFlagged = (clearanceItems ?? []).filter((i) => i.status !== "cleared");
  if (pendingOrFlagged.length > 0) {
    return {
      success: false,
      error: `${pendingOrFlagged.length} clearance item(s) are not yet cleared.`,
    };
  }

  const nowIso = new Date().toISOString();
  const [{ error: caseErr }, { error: empErr }, { error: profErr }] = await Promise.all([
    admin
      .from("offboarding_cases")
      .update({
        status: "completed",
        completed_at: nowIso,
      })
      .eq("id", caseId),
    admin
      .from("employees")
      .update({
        employment_status: "separated",
        end_date: offboardingCase.last_working_day,
        updated_at: nowIso,
      })
      .eq("id", offboardingCase.employee_id),
    admin
      .from("profiles")
      .update({
        role: "applicant",
        updated_at: nowIso,
      })
      .eq("id", offboardingCase.user_id)
      .eq("role", "employee"),
  ]);

  if (caseErr || empErr || profErr) {
    return {
      success: false,
      error:
        caseErr?.message ||
        empErr?.message ||
        profErr?.message ||
        "Failed to finalize offboarding.",
    };
  }

  await syncSeparatedUserAuthAndMembership(
    admin,
    offboardingCase.user_id,
    nowIso,
    {
      caseId: offboardingCase.id,
      employeeId: offboardingCase.employee_id,
      tenantId: offboardingCase.tenant_id,
      separationType: offboardingCase.separation_type,
      reason: offboardingCase.resignation_reason,
      lastWorkingDay: offboardingCase.last_working_day,
    }
  );

  await sendNotification({
    recipientId: offboardingCase.user_id,
    senderId: ctx.id,
    type: "general",
    title: "Offboarding Completed",
    body: "Your exit clearance is complete and your post-employment read-only portal is active.",
    actionUrl: "/employee/offboarding",
    actionName: "finalizeOffboardingAction",
  });

  revalidateOffboardingPaths();
  return { success: true, message: "Offboarding completed and employee marked as separated." };
}

export async function requestCoeAction(payload: {
  caseId: string;
  includeCompensation: boolean;
}): Promise<OffboardingActionResult> {
  if (!z.string().uuid().safeParse(payload.caseId).success) {
    return { success: false, error: "Invalid offboarding case ID." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const { data: offboardingCase } = await admin
    .from("offboarding_cases")
    .select("id, tenant_id, employee_id, user_id, separation_type, last_working_day")
    .eq("id", payload.caseId)
    .eq("user_id", user.id)
    .maybeSingle<{
      id: string;
      tenant_id: string;
      employee_id: string;
      user_id: string;
      separation_type: SeparationType;
      last_working_day: string;
    }>();

  if (!offboardingCase) {
    return { success: false, error: "Offboarding case not found." };
  }

  const empCtx = await fetchEmployeePdfContext(
    admin,
    offboardingCase.employee_id,
    offboardingCase.tenant_id
  );
  const shortRef = offboardingCase.id.slice(0, 8).toUpperCase();

  const coePdf = await generateCertificateOfEmploymentPdf({
    companyName: empCtx.companyName,
    referenceNumber: `COE-${shortRef}`,
    employeeName: empCtx.employeeName,
    employeeNumber: empCtx.employeeNumber,
    position: empCtx.position,
    department: empCtx.department,
    startDate: empCtx.startDate,
    separationDate: offboardingCase.last_working_day,
    separationType: offboardingCase.separation_type,
    includeCompensation: payload.includeCompensation,
    monthlyBasicSalary: empCtx.monthlyBasicSalary,
    hrSignatoryName: "Human Resources",
  });

  await ensureBucketExists(admin);
  const coePath = `${offboardingCase.tenant_id}/${offboardingCase.id}/coe-${Date.now()}.pdf`;
  const { error: uploadError } = await admin.storage
    .from(OFFBOARDING_BUCKET)
    .upload(coePath, coePdf.pdfBytes, { contentType: "application/pdf", upsert: true });

  if (uploadError) {
    return { success: false, error: uploadError.message };
  }

  const { error: updateError } = await admin
    .from("offboarding_cases")
    .update({
      coe_include_compensation: payload.includeCompensation,
      coe_requested_at: new Date().toISOString(),
      coe_pdf_path: coePath,
    })
    .eq("id", offboardingCase.id);

  if (updateError) {
    return { success: false, error: updateError.message };
  }

  revalidateOffboardingPaths();
  return {
    success: true,
    message: "Certificate of Employment generated and ready for download.",
  };
}

export async function getOffboardingDocumentUrlAction(
  caseId: string,
  docType: "final_pay" | "coe" | "resignation_letter"
): Promise<OffboardingActionResult<{ url: string }>> {
  if (!z.string().uuid().safeParse(caseId).success) {
    return { success: false, error: "Invalid offboarding case ID." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const { data: offboardingCase } = await admin
    .from("offboarding_cases")
    .select("id, tenant_id, employee_id, user_id, final_pay_pdf_path, coe_pdf_path, resignation_letter_pdf_path")
    .eq("id", caseId)
    .maybeSingle<{
      id: string;
      tenant_id: string;
      employee_id: string;
      user_id: string;
      final_pay_pdf_path: string | null;
      coe_pdf_path: string | null;
      resignation_letter_pdf_path: string | null;
    }>();

  if (!offboardingCase) {
    return { success: false, error: "Offboarding case not found." };
  }

  const hrCtx = await getHrSessionContext();
  const isHr = Boolean(hrCtx && hrCtx.tenant_id === offboardingCase.tenant_id);
  const isOwner = offboardingCase.user_id === user.id;

  let isDirectSupervisor = false;
  if (!isHr && !isOwner && docType === "resignation_letter") {
    const [{ data: supEmp }, { data: targetEmp }] = await Promise.all([
      admin
        .from("employees")
        .select("id")
        .eq("profile_id", user.id)
        .eq("employment_status", "active")
        .maybeSingle<{ id: string }>(),
      admin
        .from("employees")
        .select("reports_to")
        .eq("id", offboardingCase.employee_id)
        .maybeSingle<{ reports_to: string | null }>(),
    ]);
    isDirectSupervisor = Boolean(supEmp?.id && targetEmp?.reports_to === supEmp.id);
  }

  if (!isHr && !isOwner && !isDirectSupervisor) {
    return { success: false, error: "Access denied." };
  }

  const path =
    docType === "final_pay"
      ? offboardingCase.final_pay_pdf_path
      : docType === "coe"
        ? offboardingCase.coe_pdf_path
        : offboardingCase.resignation_letter_pdf_path;

  if (!path) {
    return { success: false, error: "Document has not been generated yet." };
  }

  const { data, error } = await admin.storage
    .from(OFFBOARDING_BUCKET)
    .createSignedUrl(path, 600);

  if (error || !data?.signedUrl) {
    return { success: false, error: error?.message ?? "Failed to create signed URL." };
  }

  return { success: true, data: { url: data.signedUrl } };
}
