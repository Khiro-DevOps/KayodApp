"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { canHr } from "@/lib/rbac/permissions";
import { getHrSessionContext } from "@/lib/rbac/server";
import {
  notifyJobCreator,
  notifyTenantOfferDecisionMakers,
  sendNotification,
} from "@/lib/notifications";
import { cascadeCloseSecondaryApplicationsOnHire } from "@/lib/hire-cascade";
import {
  computeCompensationTotals,
  parseCompensationPackage,
  type PhilippineCompensationPackage,
} from "@/lib/compensation-package";
import {
  formatSupervisorDisplayLabel,
  JOB_LEVEL_LABELS,
  normalizeJobLevel,
} from "@/lib/workforce-hierarchy";
import {
  buildWorkScheduleSummary,
  clampWorkDaysPerWeek,
  getCurrentManilaWeekStart,
  normalizeRestDaysPolicy,
  normalizeScheduleType,
  normalizeShiftRotationPattern,
  normalizeShortWorkDays,
  resolveDefaultWorkDaysForCount,
  resolveInitialHireSchedule,
} from "@/lib/schedule-policy";
import {
  formatLeaveCreditsDisplay,
  provisionEmployeeLeaveBalances,
  resolveLeavePolicyFromSources,
} from "@/lib/leave-policy";
import { resolveOfferCompensation } from "@/lib/offer-salary";
import {
  clampOfferValidityDays,
  computeOfferExpiresAtPht,
  formatOfferExpirationPht,
  isOfferExpiredByTime,
  resolveOfferExpiresAt,
} from "@/lib/offer-expiration";
import { validateSignatureDataUrl } from "@/lib/signature-validation";
import {
  evaluateOfferApprovalRequirement,
  generatePhilippineJobOfferPdf,
  mergePolicyTagsIntoRolePolicies,
  normalizeCompanyPolicies,
  normalizeRoleClauseLibrary,
  normalizeRolePolicies,
  normalizeWorkDays,
  validateProbationaryPeriodCap,
  type CompanyPoliciesConfig,
  type ContractAllowanceItem,
  type PhilippineJobOfferPdfInput,
  type RolePoliciesConfig,
} from "@/lib/job-offer-contract-pdf";

const CONTRACTS_BUCKET = "job-offer-contracts";

const IMMUTABLE_ISSUED_OFFER_STATUSES = new Set([
  "SENT",
  "CANDIDATE_SIGNED",
  "FULLY_SIGNED",
  "SIGNED",
  "ACCEPTED",
  "HIRED",
  "HIRE_CONFIRMED",
  "EXPIRED",
]);

async function ensureContractsBucket(admin: ReturnType<typeof getAdminClient>) {
  try {
    const { data: existing } = await admin.storage.getBucket(CONTRACTS_BUCKET);
    if (!existing) {
      await admin.storage.createBucket(CONTRACTS_BUCKET, {
        public: false,
        fileSizeLimit: 15_728_640,
      });
    }
  } catch {
    // Non-blocking in unit tests or mock DB environments
  }
}

function isUuidString(value: string | null | undefined): boolean {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value.trim()
  );
}

/**
 * Resolves office branch name & street address from branch_id / work_location_id / tenant primary branch.
 * Never returns a raw UUID.
 */
export async function resolveHumanReadableOfficeBranch(params: {
  admin: ReturnType<typeof getAdminClient>;
  branchId?: string | null;
  fallbackLocationText?: string | null;
  tenantId?: string | null;
  workSetup?: string | null;
}): Promise<{
  branchId: string | null;
  branchName: string;
  branchAddress: string | null;
  displayLabel: string;
}> {
  const { admin, branchId, fallbackLocationText, tenantId, workSetup } = params;
  const rawLoc = String(fallbackLocationText ?? "").trim();
  const effectiveBranchId =
    (branchId && isUuidString(branchId) ? branchId.trim() : null) ||
    (isUuidString(rawLoc) ? rawLoc : null);

  if (effectiveBranchId) {
    let branchQuery = admin
      .from("office_branches")
      .select("id, name, address")
      .eq("id", effectiveBranchId);
    if (tenantId) {
      branchQuery = branchQuery.eq("tenant_id", tenantId);
    }
    const { data: branchRow } = await branchQuery.maybeSingle<{
      id: string;
      name: string;
      address?: string | null;
    }>();

    if (branchRow?.name) {
      const addr = branchRow.address?.trim() || null;
      return {
        branchId: branchRow.id,
        branchName: branchRow.name.trim(),
        branchAddress: addr,
        displayLabel: addr
          ? `${branchRow.name.trim()} — ${addr}`
          : branchRow.name.trim(),
      };
    }
  }

  if (rawLoc && !isUuidString(rawLoc)) {
    const parts = rawLoc.split(/\s*[—-]\s*/);
    const namePart = parts[0]?.trim() || rawLoc;
    const addrPart = parts.slice(1).join(" - ").trim() || null;
    return {
      branchId: effectiveBranchId,
      branchName: namePart,
      branchAddress: addrPart,
      displayLabel: rawLoc,
    };
  }

  if (tenantId) {
    const { data: primaryBranch } = await admin
      .from("office_branches")
      .select("id, name, address")
      .eq("tenant_id", tenantId)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string; name: string; address?: string | null }>();

    if (primaryBranch?.name) {
      const addr = primaryBranch.address?.trim() || null;
      return {
        branchId: primaryBranch.id,
        branchName: primaryBranch.name.trim(),
        branchAddress: addr,
        displayLabel: addr
          ? `${primaryBranch.name.trim()} — ${addr}`
          : primaryBranch.name.trim(),
      };
    }
  }

  const setupNorm = String(workSetup ?? "").trim().toLowerCase();
  if (setupNorm === "remote" || setupNorm === "wfh") {
    return {
      branchId: null,
      branchName: "Remote / Work-From-Home (Philippines)",
      branchAddress: null,
      displayLabel: "Remote / Work-From-Home (Philippines)",
    };
  }

  return {
    branchId: null,
    branchName: "Main Office Branch",
    branchAddress: "Philippines",
    displayLabel: "Main Office Branch — Philippines",
  };
}

export interface CreateAndSendJobOfferInput {
  jobId: string;
  applicationId: string;
  offerId?: string | null;
  hrSignatureDataUrl?: string | null;
  offerNotes?: string | null;
  offerValidityDays?: number | null;
  companyPoliciesOverride?: Partial<CompanyPoliciesConfig> | null;
  rolePoliciesOverride?: Partial<RolePoliciesConfig> | null;
}

export interface CreateAndSendJobOfferResult {
  success: boolean;
  offerId?: string;
  contractPdfPath?: string | null;
  contractSha256?: string | null;
  signedUrl?: string | null;
  salaryBandWarning?: string | null;
  pendingApproval?: boolean;
  error?: string;
}

/**
 * Phase 4C: Validates PH Labor Code rules (Art. 296 <= 6 months probationary cap),
 * snapshots Tier 1 (`tenants.company_policies`) and Tier 2 (`job_postings.role_policies`),
 * generates the 7-section `offer-draft.pdf` via `generatePhilippineJobOfferPdf`,
 * uploads to private bucket `'job-offer-contracts'`, stores `contract_pdf_path` & `contract_sha256`,
 * advances `job_applications` to `'offer'`, and notifies the candidate.
 */
export async function createAndSendJobOfferAction(
  input: CreateAndSendJobOfferInput
): Promise<CreateAndSendJobOfferResult> {
  try {
    const supabase = await createClient();
    const admin = getAdminClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return {
        success: false,
        error: "Must be logged in to create and send a job offer.",
      };
    }

    const hrSession = await getHrSessionContext().catch(() => null);
    if (
      hrSession &&
      !canHr(hrSession.hr_role, "offers:send_standard", hrSession.is_tenant_owner)
    ) {
      return {
        success: false,
        error: "Forbidden: You do not have permission to send job offers.",
      };
    }

    const { jobId, applicationId } = input;

    // 1. Fetch Job Posting
    const { data: job, error: jobError } = await admin
      .from("job_postings")
      .select("*")
      .eq("id", jobId)
      .maybeSingle();

    if (jobError || !job) {
      return {
        success: false,
        error: jobError?.message ?? "Job posting not found.",
      };
    }

    // 2. Fetch Application + Candidate Profile
    const { data: applicationRow } = await admin
      .from("job_applications")
      .select(
        "id, applicant_id, job_id, status, profiles!job_applications_applicant_id_fkey(first_name, last_name, email, address, city)"
      )
      .eq("id", applicationId)
      .maybeSingle();

    const candidateId: string | null = applicationRow?.applicant_id ?? null;
    let candidateName = "Candidate";
    let candidateEmail: string | null = null;
    let candidateAddress: string | null = null;

    if (applicationRow) {
      const rawProf = Array.isArray(applicationRow.profiles)
        ? applicationRow.profiles[0]
        : applicationRow.profiles;
      const prof = (rawProf ?? null) as {
        first_name?: string | null;
        last_name?: string | null;
        email?: string | null;
        address?: string | null;
        city?: string | null;
      } | null;
      candidateName =
        [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() ||
        "Candidate";
      candidateEmail = prof?.email?.trim() || null;
      candidateAddress =
        [prof?.address, prof?.city].filter(Boolean).join(", ").trim() || null;
    }

    // 3. Resolve HR Signer Profile & Tenant (Company Name + Tier 1 Company Policies)
    const { data: hrProfile } = await admin
      .from("profiles")
      .select("first_name, last_name, email, tenant_id, hr_role")
      .eq("id", user.id)
      .maybeSingle<{
        first_name?: string | null;
        last_name?: string | null;
        email?: string | null;
        tenant_id?: string | null;
        hr_role?: string | null;
      }>();

    let resolvedTenantId =
      (job as { tenant_id?: string | null }).tenant_id ??
      hrProfile?.tenant_id ??
      hrSession?.tenant_id ??
      null;

    if (!resolvedTenantId && job.created_by) {
      const { data: creatorProfile } = await admin
        .from("profiles")
        .select("tenant_id")
        .eq("id", job.created_by)
        .maybeSingle<{ tenant_id?: string | null }>();
      resolvedTenantId = creatorProfile?.tenant_id ?? null;
    }

    let tenantName = "Kayod Organization";
    let tenantAddress: string | null = null;
    let tenantCompanyPoliciesRaw: unknown = null;
    let tenantRoleClauseLibraryRaw: unknown = null;
    let tenantSignatoryName: string | null = null;
    let tenantSignatoryTitle: string | null = null;

    if (resolvedTenantId) {
      const { data: tenantRow } = await admin
        .from("tenants")
        .select("*")
        .eq("id", resolvedTenantId)
        .maybeSingle<Record<string, unknown>>();
      if (tenantRow) {
        if (typeof tenantRow.name === "string" && tenantRow.name.trim()) {
          tenantName = tenantRow.name.trim();
        }
        if (typeof tenantRow.address === "string" && tenantRow.address.trim()) {
          tenantAddress = tenantRow.address.trim();
        }
        tenantCompanyPoliciesRaw = tenantRow.company_policies ?? null;
        tenantRoleClauseLibraryRaw =
          tenantRow.role_clause_library ??
          (tenantRow.company_policies &&
            typeof tenantRow.company_policies === "object"
            ? (tenantRow.company_policies as Record<string, unknown>)
              .role_clause_library
            : null) ??
          null;
        if (
          typeof tenantRow.default_hr_signatory_name === "string" &&
          tenantRow.default_hr_signatory_name.trim()
        ) {
          tenantSignatoryName = tenantRow.default_hr_signatory_name.trim();
        }
        if (
          typeof tenantRow.default_hr_signatory_title === "string" &&
          tenantRow.default_hr_signatory_title.trim()
        ) {
          tenantSignatoryTitle = tenantRow.default_hr_signatory_title.trim();
        }
      }
    }

    const tenantPoliciesNormalized = normalizeCompanyPolicies(
      tenantCompanyPoliciesRaw
    );
    const rawCpSource =
      tenantCompanyPoliciesRaw && typeof tenantCompanyPoliciesRaw === "object"
        ? (tenantCompanyPoliciesRaw as Record<string, unknown>)
        : {};
    if (!tenantSignatoryName && typeof rawCpSource.default_hr_signatory_name === "string" && rawCpSource.default_hr_signatory_name.trim()) {
      tenantSignatoryName = rawCpSource.default_hr_signatory_name.trim();
    }
    if (!tenantSignatoryTitle && typeof rawCpSource.default_hr_signatory_title === "string" && rawCpSource.default_hr_signatory_title.trim()) {
      tenantSignatoryTitle = rawCpSource.default_hr_signatory_title.trim();
    }
    void tenantPoliciesNormalized;

    const hrSignerName =
      tenantSignatoryName ||
      [hrProfile?.first_name, hrProfile?.last_name]
        .filter(Boolean)
        .join(" ")
        .trim() ||
      `${tenantName} Human Resources`;
    const hrSignerTitle =
      tenantSignatoryTitle ||
      (hrProfile?.hr_role === "hr_generalist"
        ? "HR Generalist"
        : hrProfile?.hr_role === "recruiter"
          ? "Talent Acquisition / Recruiter"
          : "HR Administrator");

    // 4. Locate or create the active job_offers record
    let offerRow: Record<string, unknown> | null = null;
    if (input.offerId) {
      const { data } = await admin
        .from("job_offers")
        .select("*")
        .eq("id", input.offerId)
        .maybeSingle<Record<string, unknown>>();
      offerRow = data;
    }

    if (
      offerRow &&
      IMMUTABLE_ISSUED_OFFER_STATUSES.has(
        String(offerRow.status ?? "").trim().toUpperCase()
      )
    ) {
      return {
        success: false,
        error:
          "Issued Contract Locked — Any adjustments require an HR Admin–approved Revision (v2).",
      };
    }

    const offerSettings = ((job as { offer_letter_settings?: unknown })
      .offer_letter_settings ?? null) as Record<string, unknown> | null;

    if (!offerRow) {
      // Retire any existing active offers for this application before creating a fresh one
      await admin
        .from("job_offers")
        .update({
          is_active: false,
          updated_at: new Date().toISOString(),
        })
        .eq("application_id", applicationId)
        .eq("is_active", true);

      const baseSalary =
        Number(
          offerSettings?.phMonthlyBasicSalary ??
          (job as { salary_min?: number | null }).salary_min ??
          0
        ) || 0;
      const compPkg = parseCompensationPackage(
        offerSettings?.compensation_package,
        offerSettings
      );
      const compTotals = computeCompensationTotals(compPkg, baseSalary);
      const monthlyAllowance =
        compTotals.monthlyAllowancesTotal > 0
          ? compTotals.monthlyAllowancesTotal
          : Math.max(
            0,
            Number(
              offerSettings?.monthly_allowance ??
              offerSettings?.phMonthlyAllowance ??
              0
            ) || 0
          );
      const attendanceIncentive =
        compTotals.attendanceIncentiveAmount > 0
          ? compTotals.attendanceIncentiveAmount
          : Math.max(
            0,
            Number(
              offerSettings?.attendance_incentive ??
              offerSettings?.phAttendanceIncentive ??
              0
            ) || 0
          );

      const resolvedStartDate =
        (typeof offerSettings?.expected_start_date === "string" &&
          offerSettings.expected_start_date) ||
        (typeof offerSettings?.phStartDate === "string" &&
          offerSettings.phStartDate) ||
        null;
      const resolvedDepartment =
        (typeof offerSettings?.department === "string" &&
          offerSettings.department) ||
        (typeof offerSettings?.phDepartment === "string" &&
          offerSettings.phDepartment) ||
        null;
      const resolvedProbationDays =
        Number(
          offerSettings?.probation_days ??
          offerSettings?.phProbationPeriodDays ??
          180
        ) || 180;

      const resolvedScheduleType = normalizeScheduleType(
        offerSettings?.schedule_type ??
        (job as { schedule_type?: string | null }).schedule_type
      );
      const resolvedShiftStart =
        (typeof (job as { shift_start?: string | null }).shift_start ===
          "string" &&
          (job as { shift_start?: string | null }).shift_start) ||
        (typeof offerSettings?.shift_start === "string" &&
          offerSettings.shift_start) ||
        "08:00";
      const resolvedShiftEnd =
        (typeof (job as { shift_end?: string | null }).shift_end === "string" &&
          (job as { shift_end?: string | null }).shift_end) ||
        (typeof offerSettings?.shift_end === "string" &&
          offerSettings.shift_end) ||
        "17:00";
      const rawWorkDays = normalizeShortWorkDays(
        Array.isArray((job as { work_days?: string[] | null }).work_days) &&
          ((job as { work_days?: string[] | null }).work_days?.length ?? 0) > 0
          ? (job as { work_days?: string[] | null }).work_days
          : offerSettings?.work_days
      );
      const workDaysPerWeek = clampWorkDaysPerWeek(
        offerSettings?.work_days_per_week,
        rawWorkDays.length > 0 ? rawWorkDays.length : 5
      );
      const restDaysPolicy = normalizeRestDaysPolicy(
        offerSettings?.rest_days_policy ??
        (job as { rest_days_type?: string | null }).rest_days_type,
        resolvedScheduleType
      );
      const shiftRotationPattern = normalizeShiftRotationPattern(
        offerSettings?.shift_rotation_pattern,
        resolvedScheduleType
      );
      const resolvedWorkDays =
        rawWorkDays.length > 0
          ? rawWorkDays
          : resolvedScheduleType === "rotating"
            ? resolveDefaultWorkDaysForCount(workDaysPerWeek)
            : ["Mon", "Tue", "Wed", "Thu", "Fri"];
      const workScheduleSummary = buildWorkScheduleSummary({
        scheduleType: resolvedScheduleType,
        workDaysPerWeek,
        restDaysPolicy,
        shiftRotationPattern,
        shiftStart: resolvedShiftStart,
        shiftEnd: resolvedShiftEnd,
        workDays: resolvedWorkDays,
      });

      const resolvedLeavePolicy = resolveLeavePolicyFromSources(
        job as Record<string, unknown>,
        offerSettings
      );
      const leaveCreditsSummary = formatLeaveCreditsDisplay(resolvedLeavePolicy);

      const { data: insertedOffer, error: insertErr } = await admin
        .from("job_offers")
        .insert({
          application_id: applicationId,
          job_posting_id: jobId,
          job_id: jobId,
          hr_id: user.id,
          status: "DRAFT",
          version_id: 1,
          is_active: true,
          created_by: user.id,
          salary: baseSalary,
          start_date: resolvedStartDate,
          work_setup: (job as { work_setup?: string | null }).work_setup || "onsite",
          work_mode: String(
            (job as { work_setup?: string | null }).work_setup || "onsite"
          ).toLowerCase(),
          work_location_id:
            (job as { work_location_id?: string | null }).work_location_id ??
            (typeof offerSettings?.work_location_id === "string"
              ? offerSettings.work_location_id
              : null),
          shift_start: resolvedShiftStart,
          shift_end: resolvedShiftEnd,
          work_days: resolvedWorkDays,
          department: resolvedDepartment,
          probation_days: resolvedProbationDays,
          leave_policy_type: resolvedLeavePolicy.leave_policy_type,
          vacation_leave_days: resolvedLeavePolicy.vacation_leave_days,
          sick_leave_days: resolvedLeavePolicy.sick_leave_days,
          service_incentive_leave_days:
            resolvedLeavePolicy.service_incentive_leave_days,
          leave_eligibility: resolvedLeavePolicy.leave_eligibility,
          financial_package: {
            offered_salary: baseSalary,
            monthly_allowance: monthlyAllowance,
            attendance_incentive: attendanceIncentive,
            performance_bonus: compTotals.performanceBonusAmount,
            compensation_package: compPkg,
          },
          job_metadata: {
            company_name: tenantName,
            start_date: resolvedStartDate,
            expected_start_date: resolvedStartDate,
            job_title: (job as { title?: string | null }).title ?? "Role",
            target_job_level: normalizeJobLevel(
              (job as { target_job_level?: string | null }).target_job_level
            ),
            reports_to_employee_id:
              (job as { default_supervisor_id?: string | null })
                .default_supervisor_id ?? null,
            benefits:
              compTotals.selectedBenefitLabels.length > 0
                ? compTotals.selectedBenefitLabels
                : offerSettings?.selectedBenefits ?? null,
            monthly_allowance: monthlyAllowance,
            attendance_incentive: attendanceIncentive,
            performance_bonus: compTotals.performanceBonusAmount,
            compensation_package: compPkg,
            leave_policy_type: resolvedLeavePolicy.leave_policy_type,
            leave_eligibility: resolvedLeavePolicy.leave_eligibility,
            leave_credits_summary: leaveCreditsSummary,
            service_incentive_leave:
              resolvedLeavePolicy.service_incentive_leave_days,
            service_incentive_leave_days:
              resolvedLeavePolicy.service_incentive_leave_days,
            vacation_leave_days: resolvedLeavePolicy.vacation_leave_days,
            sick_leave_days: resolvedLeavePolicy.sick_leave_days,
            hmo_provider:
              (typeof offerSettings?.hmo_provider === "string" &&
                offerSettings.hmo_provider.trim()) ||
              (typeof offerSettings?.phHmoProvider === "string" &&
                offerSettings.phHmoProvider.trim()) ||
              null,
            schedule_type: resolvedScheduleType,
            work_days_per_week: workDaysPerWeek,
            rest_days_policy: restDaysPolicy,
            shift_rotation_pattern: shiftRotationPattern,
            shift_start: resolvedShiftStart,
            shift_end: resolvedShiftEnd,
            work_days: resolvedWorkDays,
            work_schedule_summary: workScheduleSummary,
          },
        })
        .select("*")
        .single<Record<string, unknown>>();

      if (insertErr || !insertedOffer) {
        return {
          success: false,
          error: `Failed to generate offer record: ${insertErr?.message ?? "unknown error"}`,
        };
      }
      offerRow = insertedOffer;
    }

    const offerId = String(offerRow.id);
    const offerMeta = ((offerRow.job_metadata ?? offerRow.metadata) ||
      {}) as Record<string, unknown>;
    const offerFinancial = (offerRow.financial_package ?? {}) as Record<
      string,
      unknown
    >;

    // 5. Validate Philippine Labor Code Art. 296 [281] Probationary Cap (<= 6 months / 180 days)
    const employmentStatus =
      (typeof offerMeta.employment_status === "string" &&
        offerMeta.employment_status) ||
      (typeof offerSettings?.employment_status === "string" &&
        offerSettings.employment_status) ||
      (typeof offerSettings?.phEmploymentStatus === "string" &&
        offerSettings.phEmploymentStatus) ||
      "probationary";
    const probationDays =
      Number(
        offerRow.probation_days ??
        offerSettings?.probation_days ??
        offerSettings?.phProbationPeriodDays ??
        180
      ) || 180;

    const probValidation = validateProbationaryPeriodCap({
      employmentStatus,
      probationDays,
    });
    if (!probValidation.valid) {
      return {
        success: false,
        error: probValidation.error,
      };
    }

    // 6. Check salary against job_postings salary_min / salary_max band (flag warning if outside)
    const offeredSalary =
      Number(
        offerRow.salary ??
        offerFinancial.offered_salary ??
        offerSettings?.phMonthlyBasicSalary ??
        (job as { salary_min?: number | null }).salary_min ??
        0
      ) || 0;
    const jobSalaryMin = Number(
      (job as { salary_min?: number | null }).salary_min ?? 0
    );
    const jobSalaryMax = Number(
      (job as { salary_max?: number | null }).salary_max ?? 0
    );
    let salaryBandWarning: string | null = null;
    if (jobSalaryMin > 0 && offeredSalary < jobSalaryMin) {
      salaryBandWarning = `Offered basic salary (PHP ${offeredSalary.toLocaleString("en-PH")}) is below the job posting minimum (PHP ${jobSalaryMin.toLocaleString("en-PH")}).`;
    } else if (jobSalaryMax > 0 && offeredSalary > jobSalaryMax) {
      salaryBandWarning = `Offered basic salary (PHP ${offeredSalary.toLocaleString("en-PH")}) exceeds the job posting maximum (PHP ${jobSalaryMax.toLocaleString("en-PH")}).`;
    }

    // 6b. Zero-Touch vs. Exception-Only Approval Gate
    const customClauseNote =
      (typeof offerMeta.custom_clause_request === "string" &&
        offerMeta.custom_clause_request.trim()) ||
      (typeof (job as { hr_policy_request_note?: string | null })
        .hr_policy_request_note === "string" &&
        (job as { hr_policy_request_note?: string | null })
          .hr_policy_request_note!.trim()) ||
      null;
    const approvalEval = evaluateOfferApprovalRequirement({
      basicSalary: offeredSalary,
      salaryMin: jobSalaryMin,
      salaryMax: jobSalaryMax,
      customClauseNote,
    });
    const callerCanApprove =
      !hrSession ||
      canHr(hrSession.hr_role, "offers:approve_and_send", hrSession.is_tenant_owner);

    if (approvalEval.requiresApproval && !callerCanApprove) {
      const pendingAt = new Date().toISOString();
      const pendingMeta = {
        ...offerMeta,
        approval_reasons: approvalEval.reasons,
        salary_band_warning: salaryBandWarning,
      };
      let { error: pendErr } = await admin
        .from("job_offers")
        .update({
          approval_status: "pending_approval",
          requires_hr_approval: true,
          job_metadata: pendingMeta,
          updated_at: pendingAt,
        })
        .eq("id", offerId);
      if (pendErr) {
        // Migration not yet applied: persist flag in metadata only
        const fb = await admin
          .from("job_offers")
          .update({
            job_metadata: { ...pendingMeta, approval_status: "pending_approval" },
            updated_at: pendingAt,
          })
          .eq("id", offerId);
        pendErr = fb.error;
      }
      if (pendErr) {
        return {
          success: false,
          error: `Failed to submit offer for approval: ${pendErr.message}`,
        };
      }

      if (resolvedTenantId) {
        await notifyTenantOfferDecisionMakers({
          tenantId: resolvedTenantId,
          excludeUserId: user.id,
          type: "offer_letter",
          title: `Offer Approval Needed: ${candidateName}`,
          body: `${hrSignerName} requested exception approval: ${approvalEval.reasons.join(" ")}`,
          actionUrl: `/hr/offers/${offerId}`,
          senderId: user.id,
          actionName: "createAndSendJobOfferAction",
        });
      }
      revalidatePath("/hr/offers");
      revalidatePath(`/hr/offers/${offerId}`);
      return {
        success: true,
        offerId,
        pendingApproval: true,
        salaryBandWarning,
      };
    }
    const finalApprovalStatus = approvalEval.requiresApproval
      ? "approved"
      : "not_required";

    // 7. Resolve human-readable Office Branch name + street address
    const workSetup = String(
      offerRow.work_setup ??
      offerRow.work_mode ??
      (job as { work_setup?: string | null }).work_setup ??
      "onsite"
    );
    const resolvedBranch = await resolveHumanReadableOfficeBranch({
      admin,
      branchId:
        (offerRow.work_location_id as string | null) ??
        (job as { work_location_id?: string | null }).work_location_id ??
        (typeof offerSettings?.work_location_id === "string"
          ? offerSettings.work_location_id
          : null),
      fallbackLocationText: (job as { location?: string | null }).location ?? null,
      tenantId: resolvedTenantId,
      workSetup,
    });

    // 8. Resolve Reporting Supervisor label
    let reportingSupervisor =
      (typeof offerMeta.reports_to_label === "string" &&
        offerMeta.reports_to_label.trim()) ||
      (typeof offerMeta.reports_to === "string" &&
        offerMeta.reports_to.trim()) ||
      null;

    const supervisorEmpId =
      (typeof offerMeta.reports_to_employee_id === "string" &&
        offerMeta.reports_to_employee_id) ||
      ((job as { default_supervisor_id?: string | null })
        .default_supervisor_id ??
        null);

    if (!reportingSupervisor && supervisorEmpId) {
      const { data: supRow } = await admin
        .from("employees")
        .select(
          "id, job_title, job_level, profile:profiles!profile_id(first_name, last_name)"
        )
        .eq("id", supervisorEmpId)
        .maybeSingle();
      if (supRow) {
        reportingSupervisor =
          formatSupervisorDisplayLabel(
            supRow as Parameters<typeof formatSupervisorDisplayLabel>[0]
          ) || null;
      }
    }
    if (!reportingSupervisor) {
      const supName =
        (typeof offerMeta.supervisor_name === "string" &&
          offerMeta.supervisor_name.trim()) ||
        (typeof offerSettings?.supervisor_name === "string" &&
          offerSettings.supervisor_name.trim()) ||
        (typeof offerSettings?.phSupervisorName === "string" &&
          offerSettings.phSupervisorName.trim()) ||
        null;
      const supTitle =
        (typeof offerMeta.supervisor_title === "string" &&
          offerMeta.supervisor_title.trim()) ||
        (typeof offerSettings?.supervisor_title === "string" &&
          offerSettings.supervisor_title.trim()) ||
        (typeof offerSettings?.phSupervisorTitle === "string" &&
          offerSettings.phSupervisorTitle.trim()) ||
        null;
      if (supName) {
        reportingSupervisor = supTitle ? `${supName} - ${supTitle}` : supName;
      }
    }

    // 9. Snapshot Tier 1 (`company_policies_snapshot`) & Tier 2 (`role_policies_snapshot`)
    const existingCompPolicySnapshot =
      offerRow.company_policies_snapshot ??
      offerMeta.company_policies_snapshot ??
      null;
    const companyPoliciesSnapshot = normalizeCompanyPolicies(
      input.companyPoliciesOverride ??
      existingCompPolicySnapshot ??
      tenantCompanyPoliciesRaw
    );

    const existingRolePolicySnapshot =
      offerRow.role_policies_snapshot ??
      offerMeta.role_policies_snapshot ??
      (job as { role_policies?: unknown }).role_policies ??
      offerSettings?.role_policies ??
      null;
    const rolePoliciesSnapshot = input.rolePoliciesOverride
      ? normalizeRolePolicies(input.rolePoliciesOverride)
      : existingRolePolicySnapshot &&
        (offerRow.role_policies_snapshot ?? offerMeta.role_policies_snapshot)
        ? normalizeRolePolicies(existingRolePolicySnapshot)
        : mergePolicyTagsIntoRolePolicies({
          tagIds: (job as { policy_tag_ids?: string[] | null }).policy_tag_ids,
          library: normalizeRoleClauseLibrary(tenantRoleClauseLibraryRaw),
          baseRolePolicies: normalizeRolePolicies(existingRolePolicySnapshot),
          title: (job as { title?: string | null }).title,
          department:
            (typeof offerSettings?.department === "string"
              ? offerSettings.department
              : null) ?? (job as { job_category?: string | null }).job_category,
          workSetup: (job as { work_setup?: string | null }).work_setup,
        });

    // 10. Resolve Compensation & Leave Entitlements for PDF
    const compPkg = parseCompensationPackage(
      offerFinancial.compensation_package ??
      offerMeta.compensation_package ??
      offerSettings?.compensation_package,
      { ...(offerSettings ?? {}), ...offerMeta, ...offerFinancial }
    );
    const compTotals = computeCompensationTotals(compPkg, offeredSalary);
    const allowancesList: ContractAllowanceItem[] =
      compTotals.itemizedAllowances.map((item) => ({
        label: item.label,
        amount: item.amount,
        cadence: "per month (BIR De Minimis)",
      }));

    const resolvedLeave = resolveLeavePolicyFromSources(
      offerRow,
      { ...(offerSettings ?? {}), ...(job as Record<string, unknown>), ...offerMeta }
    );
    const leaveSummary = formatLeaveCreditsDisplay(resolvedLeave);

    const hmoCoverage =
      (typeof offerMeta.hmo_provider === "string" &&
        offerMeta.hmo_provider.trim()) ||
      (typeof offerSettings?.hmo_provider === "string" &&
        offerSettings.hmo_provider.trim()) ||
      (typeof offerSettings?.phHmoProvider === "string" &&
        offerSettings.phHmoProvider.trim()) ||
      (compPkg.hmo_coverage.enabled
        ? compPkg.hmo_coverage.timing === "day_1"
          ? "Company HMO Coverage (Effective Day 1)"
          : "Company HMO Coverage (Upon Regularization)"
        : "Per Company Healthcare Policy");

    const hrSignedAtIso = new Date().toISOString();
    const offerNotesText =
      input.offerNotes?.trim() ||
      (typeof offerMeta.offer_notes === "string" &&
        offerMeta.offer_notes.trim()) ||
      (typeof offerSettings?.offerNotes === "string" &&
        offerSettings.offerNotes.trim()) ||
      null;

    const targetJobLevel = normalizeJobLevel(
      (typeof offerMeta.target_job_level === "string"
        ? offerMeta.target_job_level
        : null) ?? (job as { target_job_level?: string | null }).target_job_level
    );

    // 11. Generate 7-Section Philippine Employment Contract PDF (`offer-draft.pdf`)
    const resolvedValidityDays = clampOfferValidityDays(
      input.offerValidityDays ??
      offerRow.offer_validity_days ??
      (job as Record<string, unknown> | null)?.offer_validity_days ??
      offerSettings?.offer_validity_days ??
      offerMeta.offer_validity_days
    );
    const expiresAtIso = computeOfferExpiresAtPht(resolvedValidityDays);

    const pdfInput: PhilippineJobOfferPdfInput = {
      offerId,
      companyName: tenantName,
      companyAddress: tenantAddress ?? resolvedBranch.branchAddress,
      candidateName,
      candidateEmail,
      candidateAddress,
      position:
        (typeof offerMeta.job_title === "string" && offerMeta.job_title.trim()) ||
        (job as { title?: string | null }).title ||
        "Employee",
      jobLevelLabel: JOB_LEVEL_LABELS[targetJobLevel],
      department:
        (typeof offerRow.department === "string" &&
          offerRow.department.trim()) ||
        (typeof offerSettings?.department === "string" &&
          offerSettings.department.trim()) ||
        "General Operations",
      reportingSupervisor,
      startDate:
        (typeof offerRow.start_date === "string" && offerRow.start_date) ||
        (typeof offerMeta.start_date === "string" && offerMeta.start_date) ||
        null,
      employmentClassification: employmentStatus,
      probationDays: probValidation.probationDays,
      branchName: resolvedBranch.branchName,
      branchAddress: resolvedBranch.branchAddress,
      workSetup,
      workScheduleSummary:
        typeof offerMeta.work_schedule_summary === "string"
          ? offerMeta.work_schedule_summary
          : null,
      shiftStart:
        (typeof offerRow.shift_start === "string" && offerRow.shift_start) ||
        "08:00",
      shiftEnd:
        (typeof offerRow.shift_end === "string" && offerRow.shift_end) ||
        "17:00",
      workDays: normalizeWorkDays(offerRow.work_days).days,
      workDaysPerWeek: normalizeWorkDays(offerRow.work_days).count,
      monthlyBasicSalary: offeredSalary,
      payFrequency:
        (typeof offerMeta.pay_frequency === "string" &&
          offerMeta.pay_frequency) ||
        (typeof offerSettings?.phPayFrequency === "string" &&
          offerSettings.phPayFrequency) ||
        "semi_monthly",
      allowances: allowancesList,
      monthlyAllowanceTotal:
        Number(
          offerFinancial.monthly_allowance ??
          offerMeta.monthly_allowance ??
          compTotals.monthlyAllowancesTotal
        ) || 0,
      attendanceIncentive:
        Number(
          offerFinancial.attendance_incentive ??
          offerMeta.attendance_incentive ??
          compTotals.attendanceIncentiveAmount
        ) || 0,
      performanceBonus:
        Number(
          offerFinancial.performance_bonus ??
          offerMeta.performance_bonus ??
          compTotals.performanceBonusAmount
        ) || 0,
      thirteenthMonthPay: compPkg.thirteenth_month_pay,
      leaveCreditsSummary: leaveSummary,
      vacationLeaveDays: resolvedLeave.vacation_leave_days,
      sickLeaveDays: resolvedLeave.sick_leave_days,
      serviceIncentiveLeaveDays: resolvedLeave.service_incentive_leave_days,
      leaveEligibility: resolvedLeave.leave_eligibility,
      hmoCoverage,
      offerNotes: offerNotesText,
      companyPolicies: companyPoliciesSnapshot,
      rolePolicies: rolePoliciesSnapshot,
      hrSignerName,
      hrSignerTitle,
      hrSignedAt: hrSignedAtIso,
      hrCountersignedAt: null,
      hrSignaturePngBase64: null,
      expiresAt: expiresAtIso,
    };

    const generatedPdf = await generatePhilippineJobOfferPdf(pdfInput);

    // 12. Upload `offer-draft.pdf` to private `'job-offer-contracts'` bucket
    const folderTenant = resolvedTenantId || "default-tenant";
    const contractPdfPath = `${folderTenant}/${offerId}/offer-draft.pdf`;

    await ensureContractsBucket(admin);
    try {
      if (admin.storage) {
        await admin.storage
          .from(CONTRACTS_BUCKET)
          .upload(contractPdfPath, generatedPdf.pdfBytes, {
            contentType: "application/pdf",
            upsert: true,
          });
      }
    } catch (storageErr) {
      console.warn(
        "[createAndSendJobOfferAction] Storage upload warning:",
        storageErr
      );
    }

    // 13. Update `job_offers` with SENT status, policy snapshots, and contract PDF metadata
    const updatedJobMetadata: Record<string, unknown> = {
      ...offerMeta,
      company_name: tenantName,
      branch_name: resolvedBranch.branchName,
      branch_address: resolvedBranch.branchAddress,
      resolved_location_label: resolvedBranch.displayLabel,
      reports_to_label: reportingSupervisor,
      reports_to: reportingSupervisor,
      leave_credits_summary: leaveSummary,
      hmo_provider: hmoCoverage,
      offer_notes: offerNotesText,
      salary_band_warning: salaryBandWarning,
      company_policies_snapshot: companyPoliciesSnapshot,
      role_policies_snapshot: rolePoliciesSnapshot,
      contract_pdf_path: contractPdfPath,
      contract_sha256: generatedPdf.sha256,
      hr_signed_at: hrSignedAtIso,
      hr_signer_name: hrSignerName,
      hr_signer_title: hrSignerTitle,
      offer_validity_days: resolvedValidityDays,
      expires_at: expiresAtIso,
    };

    const fullOfferUpdate: Record<string, unknown> = {
      status: "SENT",
      is_active: true,
      approval_status: finalApprovalStatus,
      requires_hr_approval: approvalEval.requiresApproval,
      work_location_id: resolvedBranch.branchId ?? offerRow.work_location_id ?? null,
      contract_pdf_path: contractPdfPath,
      contract_sha256: generatedPdf.sha256,
      hr_signed_at: hrSignedAtIso,
      hr_signer_name: hrSignerName,
      offer_validity_days: resolvedValidityDays,
      expires_at: expiresAtIso,
      company_policies_snapshot: companyPoliciesSnapshot,
      role_policies_snapshot: rolePoliciesSnapshot,
      job_metadata: updatedJobMetadata,
      updated_at: hrSignedAtIso,
    };

    let { error: offerUpdateError } = await admin
      .from("job_offers")
      .update(fullOfferUpdate)
      .eq("id", offerId);

    if (
      offerUpdateError &&
      (offerUpdateError.message?.includes("contract_pdf_path") ||
        offerUpdateError.message?.includes("company_policies_snapshot") ||
        offerUpdateError.message?.includes("schema cache"))
    ) {
      // Fallback if migration columns haven't been applied to live DB yet
      const fallbackUpdate = await admin
        .from("job_offers")
        .update({
          status: "SENT",
          job_metadata: updatedJobMetadata,
          updated_at: hrSignedAtIso,
        })
        .eq("id", offerId);
      offerUpdateError = fallbackUpdate.error;
    }

    if (offerUpdateError) {
      return {
        success: false,
        error: `Failed to update job offer status: ${offerUpdateError.message}`,
      };
    }

    // 14. Advance `job_applications` to `'offer'`
    if (applicationRow) {
      const { error: appUpdateErr } = await admin
        .from("job_applications")
        .update({
          status: "offer",
          updated_at: hrSignedAtIso,
        })
        .eq("id", applicationId);

      if (appUpdateErr) {
        await admin
          .from("job_applications")
          .update({
            status: "offer_sent",
            updated_at: hrSignedAtIso,
          })
          .eq("id", applicationId);
      }
    }

    // 15. Notify Candidate & Tenant HR Decision Makers
    const jobTitle =
      (job as { title?: string | null }).title?.trim() || "the position";

    if (candidateId) {
      await sendNotification({
        recipientId: candidateId,
        senderId: user.id,
        type: "offer_letter",
        title: `Formal Job Offer & Employment Contract: ${jobTitle}`,
        body: `${tenantName} has issued your 7-section Philippine Employment Contract for ${jobTitle}. Review the terms and e-sign in-app.`,
        actionUrl: `/applicant/offer/${applicationId}`,
        actionName: "createAndSendJobOfferAction",
      });
    }

    if (resolvedTenantId) {
      await notifyTenantOfferDecisionMakers({
        tenantId: resolvedTenantId,
        excludeUserId: user.id,
        type: "offer_letter",
        title: `Native PH Employment Contract Sent: ${candidateName} (${jobTitle})`,
        body: `${hrSignerName} generated and sent a 7-section Philippine Employment Contract to ${candidateName} for ${jobTitle}.`,
        actionUrl: `/hr/offers/${offerId}`,
        senderId: user.id,
        actionName: "createAndSendJobOfferAction",
      });
    }

    revalidatePath("/hr/applicants");
    revalidatePath(`/hr/jobs/${jobId}`);
    revalidatePath(`/hr/jobs/${jobId}/applicants`);
    revalidatePath("/hr/offers");
    revalidatePath(`/hr/offers/${offerId}`);
    revalidatePath(`/hr/offers/${applicationId}`);
    revalidatePath(`/applicant/applications/${applicationId}`);
    revalidatePath(`/applicant/offer/${applicationId}`);
    revalidatePath(`/applicant/offer/${applicationId}/sign`);
    revalidatePath(`/job-offer/${applicationId}`);
    revalidatePath(`/job-offer/${offerId}`);

    return {
      success: true,
      offerId,
      contractPdfPath,
      contractSha256: generatedPdf.sha256,
      salaryBandWarning,
    };
  } catch (error) {
    console.error("[createAndSendJobOfferAction] Error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to create and send job offer.",
    };
  }
}

export interface AcceptAndSignJobOfferInput {
  offerIdOrApplicationId: string;
  signatureDataUrl: string;
  ra8792Attested: boolean;
  dataPrivacyAttested?: boolean;
}

export interface AcceptAndSignJobOfferResult {
  success: boolean;
  offerId?: string;
  applicationId?: string;
  employeeId?: string | null;
  signedContractPdfPath?: string | null;
  signedContractSha256?: string | null;
  signedAt?: string;
  error?: string;
}

/**
 * Phase 4C: Validates the candidate's `SignaturePad` PNG + RA 8792 e-signature attestation,
 * regenerates `signed-contract.pdf` embedding the candidate's signature + PHT timestamp + IP + SHA-256 hash,
 * uploads to `'job-offer-contracts'`, saves `signed_contract_pdf_path` & `signed_contract_sha256`,
 * and executes the onboarding & secondary-application cascade (`hire-cascade.ts`) cleanly.
 */
/**
 * Real-time expiration guard: if an offer in SENT / NEGOTIATION status has passed
 * `expires_at`, transitions it to 'EXPIRED' in the database and returns `true`.
 */
export async function enforceOfferExpirationIfLapsed(
  offerRow: Record<string, unknown>,
  adminClient?: ReturnType<typeof getAdminClient>
): Promise<{ expired: boolean; expiresAt: string | null }> {
  const offerId = typeof offerRow.id === "string" ? offerRow.id : null;
  const expiresAt = resolveOfferExpiresAt({
    expires_at:
      typeof offerRow.expires_at === "string" ? offerRow.expires_at : null,
    job_metadata:
      offerRow.job_metadata && typeof offerRow.job_metadata === "object"
        ? (offerRow.job_metadata as Record<string, unknown>)
        : null,
  });

  const isLapsed = isOfferExpiredByTime({
    status: typeof offerRow.status === "string" ? offerRow.status : null,
    expires_at: expiresAt,
    job_metadata:
      offerRow.job_metadata && typeof offerRow.job_metadata === "object"
        ? (offerRow.job_metadata as Record<string, unknown>)
        : null,
  });

  if (!isLapsed) {
    return { expired: false, expiresAt };
  }

  const currentStatus = String(offerRow.status ?? "").trim().toUpperCase();
  if (offerId && currentStatus !== "EXPIRED") {
    try {
      const admin = adminClient ?? getAdminClient();
      await admin
        .from("job_offers")
        .update({
          status: "EXPIRED",
          updated_at: new Date().toISOString(),
        })
        .eq("id", offerId);
      offerRow.status = "EXPIRED";
    } catch (err) {
      console.warn("[enforceOfferExpirationIfLapsed] Failed to persist EXPIRED:", err);
    }
  }

  return { expired: true, expiresAt };
}

export async function acceptAndSignJobOfferAction(
  input: AcceptAndSignJobOfferInput
): Promise<AcceptAndSignJobOfferResult> {
  try {
    if (!input.ra8792Attested) {
      return {
        success: false,
        error:
          "Please confirm the Republic Act No. 8792 (Electronic Commerce Act) e-signature attestation.",
      };
    }

    const sigUrl = String(input.signatureDataUrl ?? "").trim();
    const sigCheck = validateSignatureDataUrl(sigUrl);
    if (!sigCheck.valid) {
      return {
        success: false,
        error:
          sigCheck.error ??
          "Please draw or type your digital signature on the signature pad before accepting.",
      };
    }

    const supabase = await createClient();
    const admin = getAdminClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return {
        success: false,
        error: "Authentication required to sign this employment contract.",
      };
    }

    // 1. Resolve active job_offers row by ID or application_id
    let { data: offerRow } = await admin
      .from("job_offers")
      .select("*")
      .eq("id", input.offerIdOrApplicationId)
      .maybeSingle<Record<string, unknown>>();

    if (!offerRow) {
      const { data: offerByApp } = await admin
        .from("job_offers")
        .select("*")
        .eq("application_id", input.offerIdOrApplicationId)
        .order("is_active", { ascending: false })
        .order("version_id", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle<Record<string, unknown>>();
      offerRow = offerByApp;
    }

    if (!offerRow) {
      return {
        success: false,
        error: "Active job offer not found.",
      };
    }

    const offerId = String(offerRow.id);
    const applicationId = String(offerRow.application_id);

    // 2. Fetch application + verify candidate ownership
    const { data: application } = await admin
      .from("job_applications")
      .select(
        "id, applicant_id, job_id, status, profiles!job_applications_applicant_id_fkey(first_name, last_name, email, address, city)"
      )
      .eq("id", applicationId)
      .maybeSingle();

    if (!application) {
      return {
        success: false,
        error: "Job application not found.",
      };
    }

    if (application.applicant_id !== user.id) {
      return {
        success: false,
        error:
          "Forbidden: Only the assigned candidate may sign and accept this job offer.",
      };
    }

    const currentOfferStatus = String(offerRow.status ?? "")
      .trim()
      .toUpperCase();
    if (["DECLINED", "EXPIRED", "WITHDRAWN"].includes(currentOfferStatus)) {
      return {
        success: false,
        error: `This offer cannot be signed because its current status is ${currentOfferStatus}.`,
      };
    }

    if (
      ["CANDIDATE_SIGNED", "FULLY_SIGNED", "SIGNED", "HIRED"].includes(
        currentOfferStatus
      )
    ) {
      return {
        success: false,
        error:
          "You have already signed this employment contract. It is awaiting HR Admin countersignature or has been finalized.",
      };
    }

    const expiryCheck = await enforceOfferExpirationIfLapsed(offerRow, admin);
    if (expiryCheck.expired) {
      const expiredFormatted = formatOfferExpirationPht(expiryCheck.expiresAt);
      return {
        success: false,
        error: `This job offer expired on ${expiredFormatted}. Request a re-issue from the recruiter if the role is still open.`,
      };
    }

    // 3. Fetch Job Posting + Tenant
    const jobId = String(offerRow.job_id ?? application.job_id ?? "");
    const { data: jobPosting } = jobId
      ? await admin
        .from("job_postings")
        .select("*")
        .eq("id", jobId)
        .maybeSingle<Record<string, unknown>>()
      : { data: null };

    let resolvedTenantId =
      (offerRow.tenant_id as string | null) ??
      ((jobPosting as { tenant_id?: string | null } | null)?.tenant_id ?? null);

    if (
      !resolvedTenantId &&
      (jobPosting as { created_by?: string | null } | null)?.created_by
    ) {
      const { data: creatorProf } = await admin
        .from("profiles")
        .select("tenant_id")
        .eq("id", (jobPosting as { created_by?: string }).created_by)
        .maybeSingle<{ tenant_id?: string | null }>();
      resolvedTenantId = creatorProf?.tenant_id ?? null;
    }

    let tenantName = "Kayod Organization";
    let tenantAddress: string | null = null;
    let tenantPoliciesRaw: unknown = null;

    if (resolvedTenantId) {
      const { data: tenantRow } = await admin
        .from("tenants")
        .select("*")
        .eq("id", resolvedTenantId)
        .maybeSingle<Record<string, unknown>>();
      if (tenantRow) {
        if (typeof tenantRow.name === "string" && tenantRow.name.trim()) {
          tenantName = tenantRow.name.trim();
        }
        if (typeof tenantRow.address === "string" && tenantRow.address.trim()) {
          tenantAddress = tenantRow.address.trim();
        }
        tenantPoliciesRaw = tenantRow.company_policies ?? null;
      }
    }

    const rawCandProf = Array.isArray(application.profiles)
      ? application.profiles[0]
      : application.profiles;
    const candProf = (rawCandProf ?? null) as {
      first_name?: string | null;
      last_name?: string | null;
      email?: string | null;
      address?: string | null;
      city?: string | null;
    } | null;
    const candidateName =
      [candProf?.first_name, candProf?.last_name]
        .filter(Boolean)
        .join(" ")
        .trim() || "Candidate";
    const candidateEmail = candProf?.email?.trim() || user.email || null;
    const candidateAddress =
      [candProf?.address, candProf?.city].filter(Boolean).join(", ").trim() ||
      null;

    // 4. Capture PHT timestamp & Signer IP
    const reqHeaders = await headers().catch(() => null);
    const signerIp =
      reqHeaders?.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      reqHeaders?.get("x-real-ip")?.trim() ||
      "Authenticated In-App Session";
    const signedAtIso = new Date().toISOString();

    const offerMeta = ((offerRow.job_metadata ?? offerRow.metadata) ||
      {}) as Record<string, unknown>;
    const offerFinancial = (offerRow.financial_package ?? {}) as Record<
      string,
      unknown
    >;
    const offerSettings = ((jobPosting?.offer_letter_settings ?? null) as Record<
      string,
      unknown
    > | null);

    // 5. Resolve Snapshotted Tier 1 & Tier 2 Policies
    const companyPoliciesSnapshot = normalizeCompanyPolicies(
      offerRow.company_policies_snapshot ??
      offerMeta.company_policies_snapshot ??
      tenantPoliciesRaw
    );
    const rolePoliciesSnapshot = normalizeRolePolicies(
      offerRow.role_policies_snapshot ??
      offerMeta.role_policies_snapshot ??
      jobPosting?.role_policies ??
      offerSettings?.role_policies
    );

    const workSetup = String(
      offerRow.work_setup ??
      offerRow.work_mode ??
      (jobPosting?.work_setup as string | null) ??
      "onsite"
    );

    const resolvedBranch = await resolveHumanReadableOfficeBranch({
      admin,
      branchId:
        (offerRow.work_location_id as string | null) ??
        (jobPosting?.work_location_id as string | null) ??
        null,
      fallbackLocationText:
        (typeof offerMeta.resolved_location_label === "string"
          ? offerMeta.resolved_location_label
          : null) ??
        (jobPosting?.location as string | null) ??
        null,
      tenantId: resolvedTenantId,
      workSetup,
    });

    const offeredSalary =
      Number(
        offerRow.salary ??
        offerFinancial.offered_salary ??
        offerSettings?.phMonthlyBasicSalary ??
        jobPosting?.salary_min ??
        0
      ) || 0;

    const compPkg = parseCompensationPackage(
      offerFinancial.compensation_package ??
      offerMeta.compensation_package ??
      offerSettings?.compensation_package,
      { ...(offerSettings ?? {}), ...offerMeta, ...offerFinancial }
    );
    const compTotals = computeCompensationTotals(compPkg, offeredSalary);
    const allowancesList: ContractAllowanceItem[] =
      compTotals.itemizedAllowances.map((item) => ({
        label: item.label,
        amount: item.amount,
        cadence: "per month (BIR De Minimis)",
      }));

    const resolvedLeave = resolveLeavePolicyFromSources(offerRow, {
      ...(offerSettings ?? {}),
      ...(jobPosting ?? {}),
      ...offerMeta,
    });
    const leaveSummary = formatLeaveCreditsDisplay(resolvedLeave);

    const hmoCoverage =
      (typeof offerMeta.hmo_provider === "string" &&
        offerMeta.hmo_provider.trim()) ||
      (typeof offerSettings?.hmo_provider === "string" &&
        offerSettings.hmo_provider.trim()) ||
      (typeof offerSettings?.phHmoProvider === "string" &&
        offerSettings.phHmoProvider.trim()) ||
      (compPkg.hmo_coverage.enabled
        ? compPkg.hmo_coverage.timing === "day_1"
          ? "Company HMO Coverage (Effective Day 1)"
          : "Company HMO Coverage (Upon Regularization)"
        : "Per Company Healthcare Policy");

    const jobTitle =
      (typeof offerMeta.job_title === "string" && offerMeta.job_title.trim()) ||
      (typeof jobPosting?.title === "string" && jobPosting.title.trim()) ||
      "Employee";

    const targetJobLevel = normalizeJobLevel(
      (typeof offerMeta.target_job_level === "string"
        ? offerMeta.target_job_level
        : null) ?? (jobPosting?.target_job_level as string | null)
    );

    const hrSignerName =
      (typeof offerRow.hr_signer_name === "string" &&
        offerRow.hr_signer_name.trim()) ||
      (typeof offerMeta.hr_signer_name === "string" &&
        offerMeta.hr_signer_name.trim()) ||
      `${tenantName} Human Resources`;

    const hrSignedAt =
      (typeof offerRow.hr_signed_at === "string" && offerRow.hr_signed_at) ||
      (typeof offerMeta.hr_signed_at === "string" && offerMeta.hr_signed_at) ||
      (offerRow.created_at as string | null) ||
      signedAtIso;

    // 6. Generate Executed Dual-Signed 7-Section PDF (`signed-contract.pdf`)
    const signedPdf = await generatePhilippineJobOfferPdf({
      offerId,
      companyName: tenantName,
      companyAddress: tenantAddress ?? resolvedBranch.branchAddress,
      candidateName,
      candidateEmail,
      candidateAddress,
      position: jobTitle,
      jobLevelLabel: JOB_LEVEL_LABELS[targetJobLevel],
      department:
        (typeof offerRow.department === "string" &&
          offerRow.department.trim()) ||
        "General Operations",
      reportingSupervisor:
        (typeof offerMeta.reports_to_label === "string" &&
          offerMeta.reports_to_label) ||
        (typeof offerMeta.reports_to === "string" && offerMeta.reports_to) ||
        null,
      startDate:
        (typeof offerRow.start_date === "string" && offerRow.start_date) ||
        (typeof offerMeta.start_date === "string" && offerMeta.start_date) ||
        signedAtIso.split("T")[0],
      employmentClassification:
        (typeof offerMeta.employment_status === "string" &&
          offerMeta.employment_status) ||
        "probationary",
      probationDays: Number(offerRow.probation_days ?? 180) || 180,
      branchName: resolvedBranch.branchName,
      branchAddress: resolvedBranch.branchAddress,
      workSetup,
      workScheduleSummary:
        typeof offerMeta.work_schedule_summary === "string"
          ? offerMeta.work_schedule_summary
          : null,
      shiftStart:
        (typeof offerRow.shift_start === "string" && offerRow.shift_start) ||
        "08:00",
      shiftEnd:
        (typeof offerRow.shift_end === "string" && offerRow.shift_end) ||
        "17:00",
      workDays: normalizeWorkDays(offerRow.work_days).days,
      workDaysPerWeek: normalizeWorkDays(offerRow.work_days).count,
      monthlyBasicSalary: offeredSalary,
      payFrequency:
        (typeof offerMeta.pay_frequency === "string" &&
          offerMeta.pay_frequency) ||
        "semi_monthly",
      allowances: allowancesList,
      monthlyAllowanceTotal: compTotals.monthlyAllowancesTotal,
      attendanceIncentive: compTotals.attendanceIncentiveAmount,
      performanceBonus: compTotals.performanceBonusAmount,
      thirteenthMonthPay: compPkg.thirteenth_month_pay,
      leaveCreditsSummary: leaveSummary,
      vacationLeaveDays: resolvedLeave.vacation_leave_days,
      sickLeaveDays: resolvedLeave.sick_leave_days,
      serviceIncentiveLeaveDays: resolvedLeave.service_incentive_leave_days,
      leaveEligibility: resolvedLeave.leave_eligibility,
      hmoCoverage,
      offerNotes:
        typeof offerMeta.offer_notes === "string" ? offerMeta.offer_notes : null,
      companyPolicies: companyPoliciesSnapshot,
      rolePolicies: rolePoliciesSnapshot,
      hrSignerName,
      hrSignerTitle:
        (typeof offerMeta.hr_signer_title === "string" &&
          offerMeta.hr_signer_title) ||
        "Authorized HR Representative",
      hrSignedAt,
      candidateSignaturePngBase64: sigUrl,
      candidateSignedAt: signedAtIso,
      candidateSignerIp: signerIp,
      expiresAt: expiryCheck.expiresAt,
    });

    // 7. Upload `signed-contract.pdf` to private `'job-offer-contracts'` bucket
    const folderTenant = resolvedTenantId || "default-tenant";
    const signedContractPdfPath = `${folderTenant}/${offerId}/signed-contract.pdf`;

    await ensureContractsBucket(admin);
    try {
      if (admin.storage) {
        await admin.storage
          .from(CONTRACTS_BUCKET)
          .upload(signedContractPdfPath, signedPdf.pdfBytes, {
            contentType: "application/pdf",
            upsert: true,
          });
      }
    } catch (uploadErr) {
      console.warn(
        "[acceptAndSignJobOfferAction] Storage upload warning:",
        uploadErr
      );
    }

    // 8. Update `job_offers` with CANDIDATE_SIGNED status, signed PDF path, SHA-256, timestamp, and IP
    //    (Do NOT promote applicant to 'employee' or 'hired' until HR Admin countersigns in Step B.)
    const updatedMeta: Record<string, unknown> = {
      ...offerMeta,
      company_name: tenantName,
      branch_name: resolvedBranch.branchName,
      branch_address: resolvedBranch.branchAddress,
      resolved_location_label: resolvedBranch.displayLabel,
      signed_contract_pdf_path: signedContractPdfPath,
      signed_contract_sha256: signedPdf.sha256,
      candidate_signed_at: signedAtIso,
      candidate_signer_ip: signerIp,
      candidate_signature_data_url: sigUrl,
      ra8792_attested: true,
      company_policies_snapshot: companyPoliciesSnapshot,
      role_policies_snapshot: rolePoliciesSnapshot,
    };

    const fullSignUpdate: Record<string, unknown> = {
      status: "CANDIDATE_SIGNED",
      signed_contract_pdf_path: signedContractPdfPath,
      signed_contract_sha256: signedPdf.sha256,
      candidate_signed_at: signedAtIso,
      candidate_signer_ip: signerIp,
      company_policies_snapshot: companyPoliciesSnapshot,
      role_policies_snapshot: rolePoliciesSnapshot,
      job_metadata: updatedMeta,
      updated_at: signedAtIso,
    };

    let { error: signUpdateErr } = await admin
      .from("job_offers")
      .update(fullSignUpdate)
      .eq("id", offerId);

    if (
      signUpdateErr &&
      (signUpdateErr.message?.includes("signed_contract_pdf_path") ||
        signUpdateErr.message?.includes("candidate_signed_at") ||
        signUpdateErr.message?.includes("schema cache"))
    ) {
      const retryRes = await admin
        .from("job_offers")
        .update({
          status: "CANDIDATE_SIGNED",
          job_metadata: updatedMeta,
          updated_at: signedAtIso,
        })
        .eq("id", offerId);
      signUpdateErr = retryRes.error;
    }

    if (signUpdateErr) {
      return {
        success: false,
        error: `Failed to record contract signature: ${signUpdateErr.message}`,
      };
    }

    // 9. Keep `job_applications` in `'offer'` stage awaiting HR Admin countersignature
    //    (Do NOT promote to `'employee'` or `'hired'` yet.)

    // 10. Notify Candidate, HR Admins (`portal_scope: 'hr'`, `type: 'offer_candidate_signed'`), and Job Recruiter
    await sendNotification({
      recipientId: application.applicant_id,
      type: "offer_candidate_signed",
      portalScope: "applicant",
      title: "Contract Signed — Awaiting HR Admin Countersignature",
      body: `Your e-signed Philippine Employment Contract for ${jobTitle} at ${tenantName} has been recorded. HR Admin will countersign shortly to finalize your hire.`,
      actionUrl: `/applicant/offer/${applicationId}`,
      actionName: "acceptAndSignJobOfferAction",
    });

    const offerDetailUrl = `/hr/offers/${offerId}`;
    const notifiedIds = new Set<string>();

    if (resolvedTenantId) {
      try {
        const { data: hrAdmins } = await admin
          .from("profiles")
          .select("id")
          .eq("tenant_id", resolvedTenantId)
          .eq("hr_role", "hr_admin");

        for (const hrAdminRow of hrAdmins ?? []) {
          const hrAdminId = typeof hrAdminRow.id === "string" ? hrAdminRow.id : null;
          if (!hrAdminId || notifiedIds.has(hrAdminId)) continue;
          notifiedIds.add(hrAdminId);
          await sendNotification({
            recipientId: hrAdminId,
            senderId: application.applicant_id,
            type: "offer_candidate_signed",
            portalScope: "hr",
            title: `Candidate Signed: ${candidateName} (${jobTitle})`,
            body: `${candidateName} e-signed the employment contract for ${jobTitle}. Click to review and Countersign & Confirm Hire.`,
            actionUrl: offerDetailUrl,
            actionName: "acceptAndSignJobOfferAction",
          });
        }
      } catch (adminNotifyErr) {
        console.warn("[acceptAndSignJobOfferAction] HR Admin notify warning:", adminNotifyErr);
      }
    }

    const recruiterUserId =
      (typeof jobPosting?.recruiter_id === "string" && jobPosting.recruiter_id) ||
      (typeof jobPosting?.created_by === "string" && jobPosting.created_by) ||
      (typeof offerRow.created_by === "string" && offerRow.created_by) ||
      null;

    if (recruiterUserId && !notifiedIds.has(recruiterUserId)) {
      notifiedIds.add(recruiterUserId);
      await sendNotification({
        recipientId: recruiterUserId,
        senderId: application.applicant_id,
        type: "offer_candidate_signed",
        portalScope: "hr",
        title: `Candidate Signed: ${candidateName} (${jobTitle})`,
        body: `${candidateName} signed the employment contract for ${jobTitle}. Status: Candidate Signed — Awaiting HR Admin countersignature.`,
        actionUrl: offerDetailUrl,
        actionName: "acceptAndSignJobOfferAction",
      });
    } else if (jobId) {
      await notifyJobCreator({
        jobId,
        type: "offer_candidate_signed",
        title: `Candidate Signed: ${candidateName} (${jobTitle})`,
        body: `${candidateName} signed the employment contract for ${jobTitle}. Awaiting HR Admin countersignature.`,
        link: offerDetailUrl,
      });
    }

    revalidatePath("/hr/applicants");
    revalidatePath("/hr/offers");
    revalidatePath(`/hr/offers/${offerId}`);
    revalidatePath(`/hr/offers/${applicationId}`);
    revalidatePath(`/applicant/applications`);
    revalidatePath(`/applicant/dashboard`);
    revalidatePath(`/applicant/applications/${applicationId}`);
    revalidatePath(`/applicant/offer/${applicationId}`);
    revalidatePath(`/applicant/offer/${applicationId}/sign`);
    revalidatePath(`/job-offer/${applicationId}`);
    revalidatePath(`/job-offer/${offerId}`);

    return {
      success: true,
      offerId,
      applicationId,
      employeeId: null,
      signedContractPdfPath,
      signedContractSha256: signedPdf.sha256,
      signedAt: signedAtIso,
    };
  } catch (error) {
    console.error("[acceptAndSignJobOfferAction] Error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to sign and accept job offer.",
    };
  }
}

export interface CountersignAndConfirmHireResult {
  success: boolean;
  offerId?: string;
  applicationId?: string;
  employeeId?: string | null;
  signedContractPdfPath?: string | null;
  signedContractSha256?: string | null;
  countersignedAt?: string;
  error?: string;
}

/**
 * Step B of Dual-Sign Lifecycle:
 * HR Admin (`hr_role === 'hr_admin'`) 1-click countersigns a `CANDIDATE_SIGNED` offer
 * using the tenant's reusable signature from `/hr/policies`, generates the final
 * dual-signed 7-section PDF, transitions `job_offers.status` -> `'FULLY_SIGNED'`,
 * and notifies the applicant to confirm onboarding at
 * `/applicant/offers/[offerId]/confirm-transition` (without mutating role or
 * activating `employees` until applicant confirmation).
 */
export async function countersignAndConfirmHireAction(
  offerId: string
): Promise<CountersignAndConfirmHireResult> {
  try {
    const normalizedOfferId = String(offerId ?? "").trim();
    if (!normalizedOfferId) {
      return { success: false, error: "Offer ID is required." };
    }

    const ctx = await getHrSessionContext();
    if (!ctx || !ctx.tenant_id) {
      return {
        success: false,
        error: "Unauthorized: Active HR workspace session required.",
      };
    }

    if (ctx.hr_role !== "hr_admin") {
      return {
        success: false,
        error:
          "Forbidden: Only an active HR Admin (hr_role = 'hr_admin') can countersign contracts and confirm hire.",
      };
    }

    const admin = getAdminClient();

    // 1. Fetch offer row
    const { data: offerRow, error: offerErr } = await admin
      .from("job_offers")
      .select("*")
      .eq("id", normalizedOfferId)
      .maybeSingle<Record<string, unknown>>();

    if (offerErr || !offerRow) {
      return {
        success: false,
        error: offerErr?.message || "Job offer not found.",
      };
    }

    const currentStatus = String(offerRow.status ?? "").trim().toUpperCase();
    if (["FULLY_SIGNED", "HIRED"].includes(currentStatus)) {
      return {
        success: false,
        error: "This job offer has already been dual-signed and confirmed as hired.",
      };
    }

    const offerMeta =
      offerRow.job_metadata && typeof offerRow.job_metadata === "object"
        ? (offerRow.job_metadata as Record<string, unknown>)
        : {};

    const hasCandidateSigned =
      currentStatus === "CANDIDATE_SIGNED" ||
      currentStatus === "SIGNED" ||
      Boolean(offerRow.candidate_signed_at) ||
      Boolean(offerMeta.candidate_signed_at);

    if (!hasCandidateSigned) {
      return {
        success: false,
        error:
          "Candidate must sign the employment contract before HR Admin can countersign and confirm hire.",
      };
    }

    const applicationId = String(offerRow.application_id ?? "");
    const { data: application, error: appErr } = await admin
      .from("job_applications")
      .select(
        "id, applicant_id, job_id, status, profiles!job_applications_applicant_id_fkey(first_name, last_name, email, address, city)"
      )
      .eq("id", applicationId)
      .maybeSingle();

    if (appErr || !application) {
      return {
        success: false,
        error: appErr?.message || "Job application not found.",
      };
    }

    const jobId = String(offerRow.job_id ?? application.job_id ?? "");
    const { data: jobPosting } = jobId
      ? await admin
        .from("job_postings")
        .select("*")
        .eq("id", jobId)
        .maybeSingle<Record<string, unknown>>()
      : { data: null };

    const resolvedTenantId =
      (offerRow.tenant_id as string | null) ??
      (jobPosting?.tenant_id as string | null) ??
      ctx.tenant_id;

    if (resolvedTenantId !== ctx.tenant_id) {
      return {
        success: false,
        error: "Forbidden: Offer belongs to a different organization.",
      };
    }

    // 2. Fetch Tenant & reusable HR Admin signature path
    const { data: tenantRow } = await admin
      .from("tenants")
      .select("*")
      .eq("id", resolvedTenantId)
      .maybeSingle<Record<string, unknown>>();

    const tenantName =
      (typeof tenantRow?.name === "string" && tenantRow.name.trim()) ||
      "Kayod Organization";
    const tenantAddress =
      (typeof tenantRow?.address === "string" && tenantRow.address.trim()) ||
      null;
    const tenantPoliciesNorm = normalizeCompanyPolicies(
      tenantRow?.company_policies
    );

    const hrSigPath =
      (typeof tenantRow?.default_hr_signatory_signature_path === "string" &&
        tenantRow.default_hr_signatory_signature_path.trim()) ||
      tenantPoliciesNorm.default_hr_signatory_signature_path ||
      null;

    if (!hrSigPath) {
      return {
        success: false,
        error:
          "HR Admin reusable signature is not uploaded yet. Please upload your signature under HR Policies → Default HR Signatory before countersigning.",
      };
    }

    // 3. Download HR Admin reusable signature bytes from Storage
    let hrSignatureBytes: Uint8Array | null = null;
    try {
      if (admin.storage) {
        const { data: sigBlob, error: dlErr } = await admin.storage
          .from(CONTRACTS_BUCKET)
          .download(hrSigPath);
        if (!dlErr && sigBlob) {
          hrSignatureBytes = new Uint8Array(await sigBlob.arrayBuffer());
        }
      }
    } catch (dlCatch) {
      console.warn("[countersignAndConfirmHireAction] Signature download error:", dlCatch);
    }

    if (!hrSignatureBytes || hrSignatureBytes.length === 0) {
      return {
        success: false,
        error:
          "Could not load the saved HR Admin signature image from storage. Please re-upload it under HR Policies → Default HR Signatory.",
      };
    }

    const countersignedAtIso = new Date().toISOString();

    const rawCandProf = Array.isArray(application.profiles)
      ? application.profiles[0]
      : application.profiles;
    const candProf = (rawCandProf ?? null) as {
      first_name?: string | null;
      last_name?: string | null;
      email?: string | null;
      address?: string | null;
      city?: string | null;
    } | null;

    const candidateName =
      [candProf?.first_name, candProf?.last_name]
        .filter(Boolean)
        .join(" ")
        .trim() || "Candidate";
    const candidateEmail = candProf?.email?.trim() || null;
    const candidateAddress =
      [candProf?.address, candProf?.city].filter(Boolean).join(", ").trim() ||
      null;

    const jobTitle =
      (typeof offerMeta.job_title === "string" && offerMeta.job_title.trim()) ||
      (typeof jobPosting?.title === "string" && jobPosting.title.trim()) ||
      "Employment Position";

    const workSetup =
      (typeof offerRow.work_setup === "string" && offerRow.work_setup) ||
      (typeof offerRow.work_mode === "string" && offerRow.work_mode) ||
      (typeof jobPosting?.work_setup === "string" && jobPosting.work_setup) ||
      "onsite";

    const resolvedBranch = await resolveHumanReadableOfficeBranch({
      admin,
      branchId:
        (offerRow.work_location_id as string | null) ??
        (jobPosting?.work_location_id as string | null) ??
        null,
      fallbackLocationText: (jobPosting?.location as string | null) ?? null,
      workSetup,
    });

    const offeredSalary = Number(
      offerRow.salary ?? offerRow.base_salary ?? offerMeta.base_salary ?? 0
    );
    const compPkg = parseCompensationPackage(offerMeta.compensation_package, {
      ...offerMeta,
      monthly_allowance:
        offerRow.monthly_allowance ?? offerMeta.monthly_allowance,
      attendance_incentive:
        offerRow.attendance_incentive ?? offerMeta.attendance_incentive,
    });
    const compTotals = computeCompensationTotals(compPkg, offeredSalary);

    const allowancesList: ContractAllowanceItem[] =
      compTotals.itemizedAllowances.map((item) => ({
        label: item.label,
        amount: item.amount,
        cadence: "per month (BIR De Minimis)",
      }));

    const jobOfferSettings =
      (jobPosting?.offer_letter_settings as Record<string, unknown> | null) ??
      null;
    const resolvedLeave = resolveLeavePolicyFromSources(offerRow, {
      ...(jobOfferSettings ?? {}),
      ...(jobPosting ?? {}),
      ...offerMeta,
    });
    const leaveSummary = formatLeaveCreditsDisplay(resolvedLeave);

    const hmoCoverage =
      (typeof offerMeta.hmo_provider === "string" && offerMeta.hmo_provider.trim()) ||
      "Standard Company HMO Upon Regularization";

    const companyPoliciesSnapshot = normalizeCompanyPolicies(
      offerRow.company_policies_snapshot ??
      offerMeta.company_policies_snapshot ??
      tenantRow?.company_policies
    );
    const rolePoliciesSnapshot = normalizeRolePolicies(
      offerRow.role_policies_snapshot ??
      offerMeta.role_policies_snapshot ??
      jobPosting?.role_policies
    );

    const targetJobLevel = normalizeJobLevel(
      (typeof offerMeta.target_job_level === "string"
        ? offerMeta.target_job_level
        : null) ?? (jobPosting?.target_job_level as string | null)
    );

    const hrSignerName =
      (typeof tenantRow?.default_hr_signatory_name === "string" &&
        tenantRow.default_hr_signatory_name.trim()) ||
      companyPoliciesSnapshot.default_hr_signatory_name ||
      (typeof offerRow.hr_signer_name === "string" &&
        offerRow.hr_signer_name.trim()) ||
      `${tenantName} Human Resources`;

    const hrSignerTitle =
      (typeof tenantRow?.default_hr_signatory_title === "string" &&
        tenantRow.default_hr_signatory_title.trim()) ||
      companyPoliciesSnapshot.default_hr_signatory_title ||
      (typeof offerMeta.hr_signer_title === "string" &&
        offerMeta.hr_signer_title.trim()) ||
      "Head of People & Human Resources";

    const candidateSignedAt =
      (typeof offerRow.candidate_signed_at === "string" &&
        offerRow.candidate_signed_at) ||
      (typeof offerMeta.candidate_signed_at === "string" &&
        offerMeta.candidate_signed_at) ||
      countersignedAtIso;
    const candidateSignerIp =
      (typeof offerRow.candidate_signer_ip === "string" &&
        offerRow.candidate_signer_ip) ||
      (typeof offerMeta.candidate_signer_ip === "string" &&
        offerMeta.candidate_signer_ip) ||
      null;
    const candidateSignaturePngBase64 =
      typeof offerMeta.candidate_signature_data_url === "string"
        ? offerMeta.candidate_signature_data_url
        : null;

    const resolvedExpiresAt = resolveOfferExpiresAt({
      expires_at:
        typeof offerRow.expires_at === "string" ? offerRow.expires_at : null,
      job_metadata: offerMeta,
    });

    // 4. Regenerate final dual-signed 7-section PDF
    const finalPdf = await generatePhilippineJobOfferPdf({
      offerId: normalizedOfferId,
      companyName: tenantName,
      companyAddress: tenantAddress ?? resolvedBranch.branchAddress,
      candidateName,
      candidateEmail,
      candidateAddress,
      position: jobTitle,
      jobLevelLabel: JOB_LEVEL_LABELS[targetJobLevel],
      department:
        (typeof offerRow.department === "string" && offerRow.department.trim()) ||
        "General Operations",
      reportingSupervisor:
        (typeof offerMeta.reports_to_label === "string" &&
          offerMeta.reports_to_label) ||
        (typeof offerMeta.reports_to === "string" && offerMeta.reports_to) ||
        null,
      startDate:
        (typeof offerRow.start_date === "string" && offerRow.start_date) ||
        (typeof offerMeta.start_date === "string" && offerMeta.start_date) ||
        countersignedAtIso.split("T")[0],
      employmentClassification:
        (typeof offerMeta.employment_status === "string" &&
          offerMeta.employment_status) ||
        "probationary",
      probationDays: Number(offerRow.probation_days ?? 180) || 180,
      branchName: resolvedBranch.branchName,
      branchAddress: resolvedBranch.branchAddress,
      workSetup,
      workScheduleSummary:
        typeof offerMeta.work_schedule_summary === "string"
          ? offerMeta.work_schedule_summary
          : null,
      shiftStart:
        (typeof offerRow.shift_start === "string" && offerRow.shift_start) ||
        "08:00",
      shiftEnd:
        (typeof offerRow.shift_end === "string" && offerRow.shift_end) ||
        "17:00",
      workDays: normalizeWorkDays(offerRow.work_days).days,
      workDaysPerWeek: normalizeWorkDays(offerRow.work_days).count,
      monthlyBasicSalary: offeredSalary,
      payFrequency:
        (typeof offerMeta.pay_frequency === "string" &&
          offerMeta.pay_frequency) ||
        "semi_monthly",
      allowances: allowancesList,
      monthlyAllowanceTotal: compTotals.monthlyAllowancesTotal,
      attendanceIncentive: compTotals.attendanceIncentiveAmount,
      performanceBonus: compTotals.performanceBonusAmount,
      thirteenthMonthPay: compPkg.thirteenth_month_pay,
      leaveCreditsSummary: leaveSummary,
      vacationLeaveDays: resolvedLeave.vacation_leave_days,
      sickLeaveDays: resolvedLeave.sick_leave_days,
      serviceIncentiveLeaveDays: resolvedLeave.service_incentive_leave_days,
      leaveEligibility: resolvedLeave.leave_eligibility,
      hmoCoverage,
      offerNotes:
        typeof offerMeta.offer_notes === "string" ? offerMeta.offer_notes : null,
      companyPolicies: companyPoliciesSnapshot,
      rolePolicies: rolePoliciesSnapshot,
      hrSignerName,
      hrSignerTitle,
      hrSignedAt:
        (typeof offerRow.hr_signed_at === "string" && offerRow.hr_signed_at) ||
        countersignedAtIso,
      hrCountersignedAt: countersignedAtIso,
      hrSignatureBytes,
      candidateSignaturePngBase64,
      candidateSignedAt,
      candidateSignerIp,
      expiresAt: resolvedExpiresAt,
    });

    // 5. Upload final dual-signed PDF
    const folderTenant = resolvedTenantId || "default-tenant";
    const signedContractPdfPath = `${folderTenant}/${normalizedOfferId}/signed-contract.pdf`;
    await ensureContractsBucket(admin);
    try {
      if (admin.storage) {
        await admin.storage
          .from(CONTRACTS_BUCKET)
          .upload(signedContractPdfPath, finalPdf.pdfBytes, {
            contentType: "application/pdf",
            upsert: true,
          });
      }
    } catch (uploadErr) {
      console.warn(
        "[countersignAndConfirmHireAction] Storage upload warning:",
        uploadErr
      );
    }

    // 6. Finalize dual-signed offer metadata (role promotion & employee activation
    //    wait until the applicant explicitly confirms on /applicant/offers/[offerId]/confirm-transition):
    const updatedMeta: Record<string, unknown> = {
      ...offerMeta,
      signed_contract_pdf_path: signedContractPdfPath,
      signed_contract_sha256: finalPdf.sha256,
      hr_countersigned_at: countersignedAtIso,
      hr_countersigned_by: ctx.id,
      accepted_at: countersignedAtIso,
      hr_signer_name: hrSignerName,
      hr_signer_title: hrSignerTitle,
      ready_for_onboarding: true,
    };

    const fullCountersignUpdate: Record<string, unknown> = {
      status: "FULLY_SIGNED",
      accepted_at: countersignedAtIso,
      hr_countersigned_at: countersignedAtIso,
      hr_countersigned_by: ctx.id,
      signed_contract_pdf_path: signedContractPdfPath,
      signed_contract_sha256: finalPdf.sha256,
      job_metadata: updatedMeta,
      updated_at: countersignedAtIso,
    };

    let { error: offerUpdateErr } = await admin
      .from("job_offers")
      .update(fullCountersignUpdate)
      .eq("id", normalizedOfferId);

    if (
      offerUpdateErr &&
      (offerUpdateErr.message?.includes("hr_countersigned_at") ||
        offerUpdateErr.message?.includes("accepted_at") ||
        offerUpdateErr.message?.includes("schema cache"))
    ) {
      const retryOffer = await admin
        .from("job_offers")
        .update({
          status: "FULLY_SIGNED",
          job_metadata: updatedMeta,
          updated_at: countersignedAtIso,
        })
        .eq("id", normalizedOfferId);
      offerUpdateErr = retryOffer.error;
    }

    if (offerUpdateErr) {
      return {
        success: false,
        error: `Failed to update job offer to FULLY_SIGNED: ${offerUpdateErr.message}`,
      };
    }

    // 7. Notify applicant that HR countersigned and prompt explicit onboarding confirmation
    await sendNotification({
      recipientId: application.applicant_id,
      senderId: ctx.id,
      type: "hire_confirmed",
      portalScope: "applicant",
      title: "Contract Countersigned — Confirm Onboarding",
      body: `${tenantName} has countersigned your employment contract for ${jobTitle}. Review your signed contract and confirm to activate your Employee Portal.`,
      actionUrl: `/applicant/offers/${normalizedOfferId}/confirm-transition`,
      actionName: "countersignAndConfirmHireAction",
    });

    const recruiterUserId =
      (typeof jobPosting?.recruiter_id === "string" && jobPosting.recruiter_id) ||
      (typeof jobPosting?.created_by === "string" && jobPosting.created_by) ||
      (typeof offerRow.created_by === "string" && offerRow.created_by) ||
      null;

    if (recruiterUserId && recruiterUserId !== ctx.id) {
      await sendNotification({
        recipientId: recruiterUserId,
        senderId: ctx.id,
        type: "hire_confirmed",
        portalScope: "hr",
        title: `Contract Dual-Signed: ${candidateName} (${jobTitle})`,
        body: `${hrSignerName} countersigned the employment contract for ${candidateName} (${jobTitle}). Awaiting candidate confirmation to activate Employee Portal.`,
        actionUrl: `/hr/offers/${normalizedOfferId}`,
        actionName: "countersignAndConfirmHireAction",
      });
    }

    revalidatePath("/hr/applicants");
    revalidatePath("/hr/offers");
    revalidatePath(`/hr/offers/${normalizedOfferId}`);
    revalidatePath(`/hr/offers/${applicationId}`);
    revalidatePath("/applicant/applications");
    revalidatePath("/applicant/dashboard");
    revalidatePath(`/applicant/applications/${applicationId}`);
    revalidatePath(`/applicant/offer/${applicationId}`);
    revalidatePath(`/applicant/offers/${normalizedOfferId}/confirm-transition`);
    revalidatePath(`/job-offer/${normalizedOfferId}`);

    return {
      success: true,
      offerId: normalizedOfferId,
      applicationId,
      employeeId: null,
      signedContractPdfPath,
      signedContractSha256: finalPdf.sha256,
      countersignedAt: countersignedAtIso,
    };
  } catch (error) {
    console.error("[countersignAndConfirmHireAction] Error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to countersign contract.",
    };
  }
}

export interface ConfirmTransitionResult {
  success: boolean;
  alreadyCompleted?: boolean;
  redirectTo?: string;
  employeeId?: string | null;
  error?: string;
}

/**
 * Step C of Dual-Sign Flow: Executed only when the applicant explicitly clicks
 * "Confirm & Activate Employee Portal" on `/applicant/offers/[offerId]/confirm-transition`.
 * Atomically transitions `job_applications.status` -> `'hired'`, provisions or
 * reactivates `employees`, promotes `profiles.role` -> `'employee'`, and redirects
 * into `/employee/onboarding`.
 */
export async function confirmApplicantToEmployeeTransition(
  offerId: string
): Promise<ConfirmTransitionResult> {
  try {
    const normalizedOfferId = String(offerId ?? "").trim();
    if (!normalizedOfferId) {
      return { success: false, error: "Offer ID is required." };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: "Authentication required." };
    }

    const admin = getAdminClient();

    // 1. Load offer + application + job + tenant
    const { data: offerRow, error: offerErr } = await admin
      .from("job_offers")
      .select("*")
      .eq("id", normalizedOfferId)
      .maybeSingle<Record<string, unknown>>();

    if (offerErr || !offerRow) {
      return {
        success: false,
        error: offerErr?.message || "Job offer not found.",
      };
    }

    const applicationId = String(offerRow.application_id ?? "");
    const { data: application, error: appErr } = await admin
      .from("job_applications")
      .select(
        `
        id,
        applicant_id,
        job_id,
        status,
        job_postings!job_applications_job_id_fkey ( * )
      `
      )
      .eq("id", applicationId)
      .maybeSingle<{
        id: string;
        applicant_id: string;
        job_id: string;
        status: string;
        job_postings: Record<string, unknown> | Record<string, unknown>[] | null;
      }>();

    if (appErr || !application) {
      return {
        success: false,
        error: appErr?.message || "Associated application not found.",
      };
    }

    if (application.applicant_id !== user.id) {
      return {
        success: false,
        error: "Forbidden: This offer does not belong to your account.",
      };
    }

    const offerMeta =
      offerRow.job_metadata && typeof offerRow.job_metadata === "object"
        ? (offerRow.job_metadata as Record<string, unknown>)
        : {};

    const statusUpper = String(offerRow.status ?? "").trim().toUpperCase();
    const isCountersigned =
      ["FULLY_SIGNED", "HIRED", "HIRE_CONFIRMED"].includes(statusUpper) ||
      Boolean(offerRow.hr_countersigned_at) ||
      Boolean(offerMeta.hr_countersigned_at);

    if (!isCountersigned) {
      return {
        success: false,
        error:
          "This offer has not been countersigned by HR yet. Please wait for HR countersignature.",
      };
    }

    const { data: callerProfile } = await admin
      .from("profiles")
      .select("role, tenant_id, first_name, last_name, email")
      .eq("id", user.id)
      .maybeSingle<{
        role?: string | null;
        tenant_id?: string | null;
        first_name?: string | null;
        last_name?: string | null;
        email?: string | null;
      }>();

    const alreadyConfirmed =
      Boolean(offerMeta.employee_transition_confirmed_at) ||
      (String(application.status ?? "").toLowerCase() === "hired" &&
        String(callerProfile?.role ?? "").toLowerCase() === "employee");

    if (alreadyConfirmed) {
      return {
        success: true,
        alreadyCompleted: true,
        redirectTo: "/employee/onboarding",
      };
    }

    const jobPosting = Array.isArray(application.job_postings)
      ? application.job_postings[0]
      : application.job_postings;

    const resolvedTenantId =
      (typeof offerRow.tenant_id === "string" && offerRow.tenant_id) ||
      (typeof jobPosting?.tenant_id === "string" && jobPosting.tenant_id) ||
      "";

    const { data: tenantRow } = resolvedTenantId
      ? await admin
        .from("tenants")
        .select("id, name, company_policies")
        .eq("id", resolvedTenantId)
        .maybeSingle<{
          id: string;
          name?: string | null;
          company_policies?: unknown;
        }>()
      : { data: null };

    const tenantName = tenantRow?.name?.trim() || "Company";
    const resolvedLeave = resolveLeavePolicyFromSources(offerRow, {
      ...(jobPosting ?? {}),
      ...offerMeta,
    });

    const jobTitle =
      (typeof jobPosting?.title === "string" && jobPosting.title.trim()) ||
      (typeof offerRow.job_title === "string" && offerRow.job_title.trim()) ||
      "Team Member";

    const candidateName =
      `${callerProfile?.first_name ?? ""} ${callerProfile?.last_name ?? ""}`.trim() ||
      callerProfile?.email ||
      "Applicant";

    const targetJobLevel = normalizeJobLevel(
      (typeof offerMeta.job_level === "string" && offerMeta.job_level) ||
      (typeof jobPosting?.job_level === "string" && jobPosting.job_level) ||
      "staff"
    );

    const workSetup =
      (typeof offerRow.work_setup === "string" && offerRow.work_setup.trim()) ||
      (typeof jobPosting?.work_setup === "string" &&
        jobPosting.work_setup.trim()) ||
      "Onsite";

    let resolvedBranchId =
      (typeof offerRow.office_branch_id === "string" &&
        offerRow.office_branch_id) ||
      (typeof offerRow.work_location_id === "string" &&
        offerRow.work_location_id) ||
      (typeof offerRow.branch_id === "string" && offerRow.branch_id) ||
      (typeof jobPosting?.work_location_id === "string" &&
        jobPosting.work_location_id) ||
      (typeof jobPosting?.office_branch_id === "string" &&
        jobPosting.office_branch_id) ||
      (typeof jobPosting?.branch_id === "string" && jobPosting.branch_id) ||
      (typeof offerMeta.office_branch_id === "string" &&
        offerMeta.office_branch_id) ||
      (typeof offerMeta.work_location_id === "string" &&
        offerMeta.work_location_id) ||
      null;

    if (!resolvedBranchId && resolvedTenantId) {
      const { data: defaultBranch } = await admin
        .from("office_branches")
        .select("id")
        .eq("tenant_id", resolvedTenantId)
        .order("is_default", { ascending: false })
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle<{ id: string }>();
      resolvedBranchId = defaultBranch?.id ?? null;
    }

    const offeredSalary = Number(offerRow.salary ?? offerRow.salary_max ?? 0);
    const confirmedAtIso = new Date().toISOString();

    const updatedMeta: Record<string, unknown> = {
      ...offerMeta,
      employee_transition_confirmed_at: confirmedAtIso,
      employee_transition_confirmed_by: user.id,
    };

    // 2. Update job_offers metadata + job_applications -> 'hired'
    await admin
      .from("job_offers")
      .update({
        job_metadata: updatedMeta,
        updated_at: confirmedAtIso,
      })
      .eq("id", normalizedOfferId);

    const { error: appHireErr } = await admin
      .from("job_applications")
      .update({
        status: "hired",
        updated_at: confirmedAtIso,
      })
      .eq("id", applicationId);

    if (appHireErr) {
      return {
        success: false,
        error: `Failed to transition application to hired: ${appHireErr.message}`,
      };
    }

    // 3. Provision or reactivate public.employees
    let provisionedEmployeeId: string | null = null;
    const {
      baseSalary: baseSalaryValue,
      monthlyAllowance,
      attendanceIncentive,
    } = resolveOfferCompensation(
      {
        ...offerRow,
        job_metadata: updatedMeta,
      },
      jobPosting as Parameters<typeof resolveOfferCompensation>[1],
      offeredSalary || 35000
    );

    const initialSchedule = resolveInitialHireSchedule({
      offer: offerRow,
      jobPosting: jobPosting as Parameters<
        typeof resolveInitialHireSchedule
      >[0]["jobPosting"],
    });

    const workModeNorm = (() => {
      const w = workSetup.trim().toLowerCase();
      if (w === "hybrid") return "hybrid";
      if (w === "remote" || w === "wfh") return "remote";
      return "onsite";
    })();

    const startDateStr =
      (typeof offerRow.start_date === "string" && offerRow.start_date) ||
      (typeof updatedMeta.start_date === "string" && updatedMeta.start_date) ||
      confirmedAtIso.split("T")[0];

    const employeePayload: Record<string, unknown> = {
      profile_id: application.applicant_id,
      tenant_id: resolvedTenantId,
      application_id: applicationId,
      job_offer_id: normalizedOfferId,
      department_id: (jobPosting?.department_id as string | null) ?? null,
      reports_to:
        (typeof updatedMeta.reports_to_employee_id === "string" &&
          updatedMeta.reports_to_employee_id
          ? updatedMeta.reports_to_employee_id
          : null) ??
        (jobPosting?.default_supervisor_id as string | null) ??
        null,
      job_level: targetJobLevel,
      job_title: jobTitle,
      employment_type: "full_time",
      employment_status: "active",
      separation_date: null,
      separation_reason: null,
      start_date: startDateStr,
      salary: baseSalaryValue,
      base_salary: baseSalaryValue,
      monthly_allowance: monthlyAllowance,
      attendance_incentive: attendanceIncentive,
      pay_frequency: "semi_monthly",
      currency: "PHP",
      work_mode: workModeNorm,
      work_location_id: resolvedBranchId,
      work_days: initialSchedule.workDays,
      shift_start: initialSchedule.shiftStart,
      shift_end: initialSchedule.shiftEnd,
      updated_at: confirmedAtIso,
    };

    const { data: existingEmp } = await admin
      .from("employees")
      .select("id")
      .eq("profile_id", application.applicant_id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (existingEmp?.id) {
      let { data: updatedEmp, error: empUpdErr } = await admin
        .from("employees")
        .update(employeePayload)
        .eq("id", existingEmp.id)
        .select("id")
        .maybeSingle<{ id: string }>();

      if (empUpdErr && empUpdErr.message?.includes("separation_")) {
        const {
          separation_date: _sd,
          separation_reason: _sr,
          ...safePayload
        } = employeePayload;
        const retryUpd = await admin
          .from("employees")
          .update(safePayload)
          .eq("id", existingEmp.id)
          .select("id")
          .maybeSingle<{ id: string }>();
        updatedEmp = retryUpd.data;
        empUpdErr = retryUpd.error;
      }

      if (empUpdErr) {
        console.warn(
          "[confirmApplicantToEmployeeTransition] Employee reactivation warning:",
          empUpdErr.message
        );
      }
      provisionedEmployeeId = updatedEmp?.id ?? existingEmp.id;
    } else {
      let { data: upsertedEmp, error: empInsErr } = await admin
        .from("employees")
        .upsert(employeePayload, { onConflict: "profile_id" })
        .select("id")
        .maybeSingle<{ id: string }>();

      if (empInsErr && empInsErr.message?.includes("separation_")) {
        const {
          separation_date: _sd,
          separation_reason: _sr,
          ...safePayload
        } = employeePayload;
        const retryIns = await admin
          .from("employees")
          .upsert(safePayload, { onConflict: "profile_id" })
          .select("id")
          .maybeSingle<{ id: string }>();
        upsertedEmp = retryIns.data;
        empInsErr = retryIns.error;
      }

      if (empInsErr) {
        console.warn(
          "[confirmApplicantToEmployeeTransition] Employee insert warning:",
          empInsErr.message
        );
      }
      provisionedEmployeeId = upsertedEmp?.id ?? null;
    }

    if (provisionedEmployeeId) {
      try {
        const weekStart = getCurrentManilaWeekStart();
        await admin.from("schedules").upsert(
          {
            employee_id: provisionedEmployeeId,
            week_start: weekStart,
            shift_start: initialSchedule.shiftStart,
            shift_end: initialSchedule.shiftEnd,
            work_days: initialSchedule.workDays,
            location:
              workModeNorm === "remote"
                ? "remote"
                : workModeNorm === "hybrid"
                  ? "hybrid"
                  : "office",
            notes: initialSchedule.workScheduleSummary,
            is_published: true,
            created_by:
              (typeof offerRow.hr_countersigned_by === "string" &&
                offerRow.hr_countersigned_by) ||
              user.id,
            updated_at: confirmedAtIso,
          },
          { onConflict: "employee_id,week_start" }
        );

        await provisionEmployeeLeaveBalances({
          admin,
          tenantId: resolvedTenantId,
          employeeId: provisionedEmployeeId,
          policy: resolvedLeave,
          year: new Date().getFullYear(),
        });
      } catch (schedLeaveErr) {
        console.warn(
          "[confirmApplicantToEmployeeTransition] Schedule/leave warning:",
          schedLeaveErr
        );
      }
    }

    // 4. Transition profiles.role -> 'employee'
    await admin
      .from("profiles")
      .update({
        role: "employee",
        tenant_id: resolvedTenantId,
        updated_at: confirmedAtIso,
      })
      .eq("id", application.applicant_id);

    // 5. Cascade-close secondary open applications
    try {
      await cascadeCloseSecondaryApplicationsOnHire({
        admin,
        applicantId: application.applicant_id,
        winningApplicationId: applicationId,
        jobTitle,
      });
    } catch (cascadeErr) {
      console.warn(
        "[confirmApplicantToEmployeeTransition] hire-cascade warning:",
        cascadeErr
      );
    }

    // 6. Mark applicant's countersign notifications read & send employee welcome + HR notice
    await admin
      .from("notifications")
      .update({
        is_read: true,
        read_at: confirmedAtIso,
      })
      .eq("recipient_id", user.id)
      .eq("type", "hire_confirmed")
      .eq("is_read", false);

    await sendNotification({
      recipientId: user.id,
      type: "hire_confirmed",
      portalScope: "employee",
      title: `Welcome to ${tenantName}!`,
      body: `Your Employee Portal for ${jobTitle} is now active. Complete your onboarding documents to get started.`,
      actionUrl: "/employee/onboarding",
      actionName: "confirmApplicantToEmployeeTransition",
    });

    const recruiterUserId =
      (typeof jobPosting?.recruiter_id === "string" && jobPosting.recruiter_id) ||
      (typeof jobPosting?.created_by === "string" && jobPosting.created_by) ||
      (typeof offerRow.created_by === "string" && offerRow.created_by) ||
      null;

    if (recruiterUserId && recruiterUserId !== user.id) {
      await sendNotification({
        recipientId: recruiterUserId,
        senderId: user.id,
        type: "hire_confirmed",
        portalScope: "hr",
        title: `Employee Onboarded: ${candidateName} (${jobTitle})`,
        body: `${candidateName} confirmed their transition and activated their Employee Portal for ${jobTitle}.`,
        actionUrl: `/hr/employees`,
        actionName: "confirmApplicantToEmployeeTransition",
      });
    }

    revalidatePath("/applicant", "layout");
    revalidatePath("/employee", "layout");
    revalidatePath("/employee/dashboard");
    revalidatePath("/employee/onboarding");
    revalidatePath("/hr/applicants");
    revalidatePath("/hr/offers");
    revalidatePath(`/hr/offers/${normalizedOfferId}`);
    revalidatePath(`/hr/offers/${applicationId}`);
    revalidatePath("/hr/employees");
    revalidatePath("/applicant/applications");
    revalidatePath("/applicant/dashboard");
    revalidatePath(`/applicant/offers/${normalizedOfferId}/confirm-transition`);

    return {
      success: true,
      alreadyCompleted: false,
      redirectTo: "/employee/onboarding",
      employeeId: provisionedEmployeeId,
    };
  } catch (error) {
    console.error("[confirmApplicantToEmployeeTransition] Error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to activate Employee Portal.",
    };
  }
}

/**
 * Recruiter / HR Admin recovery action: extends or re-issues an expired/sent offer
 * with a fresh `expires_at` (`now() + additionalDays`), resets status to `'SENT'`,
 * regenerates the contract PDF with the new `Offer Valid Until` deadline, and notifies the applicant.
 */
export async function extendOrReissueOfferAction(
  offerId: string,
  additionalDays = 5
): Promise<{
  success: boolean;
  offerId?: string;
  expiresAt?: string;
  error?: string;
}> {
  try {
    const normalizedOfferId = String(offerId ?? "").trim();
    if (!normalizedOfferId) {
      return { success: false, error: "Offer ID is required." };
    }

    const ctx = await getHrSessionContext();
    if (!ctx || !ctx.tenant_id) {
      return {
        success: false,
        error: "Unauthorized: Active HR workspace session required.",
      };
    }

    const isAllowed =
      ctx.hr_role === "recruiter" ||
      ctx.hr_role === "hr_admin" ||
      Boolean(ctx.is_tenant_owner);
    if (!isAllowed) {
      return {
        success: false,
        error:
          "Forbidden: Only Recruiters or HR Admins can extend or re-issue an offer.",
      };
    }

    const admin = getAdminClient();
    const { data: offerRow, error: offerErr } = await admin
      .from("job_offers")
      .select("*")
      .eq("id", normalizedOfferId)
      .maybeSingle<Record<string, unknown>>();

    if (offerErr || !offerRow) {
      return {
        success: false,
        error: offerErr?.message || "Job offer not found.",
      };
    }

    const currentStatus = String(offerRow.status ?? "").trim().toUpperCase();
    if (["CANDIDATE_SIGNED", "FULLY_SIGNED", "SIGNED", "HIRED"].includes(currentStatus)) {
      return {
        success: false,
        error: "Cannot re-issue an offer that has already been signed.",
      };
    }

    const days = clampOfferValidityDays(additionalDays);
    const newExpiresAtIso = computeOfferExpiresAtPht(days);
    const nowIso = new Date().toISOString();

    const applicationId = String(offerRow.application_id ?? "");
    const { data: application } = await admin
      .from("job_applications")
      .select(
        "id, applicant_id, job_id, profiles!job_applications_applicant_id_fkey(first_name, last_name, email, address, city)"
      )
      .eq("id", applicationId)
      .maybeSingle();

    const jobId = String(offerRow.job_id ?? application?.job_id ?? "");
    const { data: jobPosting } = jobId
      ? await admin
        .from("job_postings")
        .select("*")
        .eq("id", jobId)
        .maybeSingle<Record<string, unknown>>()
      : { data: null };

    const resolvedTenantId =
      (offerRow.tenant_id as string | null) ??
      (jobPosting?.tenant_id as string | null) ??
      ctx.tenant_id;

    const { data: tenantRow } = resolvedTenantId
      ? await admin
        .from("tenants")
        .select("*")
        .eq("id", resolvedTenantId)
        .maybeSingle<Record<string, unknown>>()
      : { data: null };

    const tenantName =
      (typeof tenantRow?.name === "string" && tenantRow.name.trim()) ||
      "Kayod Organization";
    const tenantAddress =
      (typeof tenantRow?.address === "string" && tenantRow.address.trim()) ||
      null;

    const offerMeta =
      offerRow.job_metadata && typeof offerRow.job_metadata === "object"
        ? (offerRow.job_metadata as Record<string, unknown>)
        : {};

    const rawCandProf = Array.isArray(application?.profiles)
      ? application.profiles[0]
      : application?.profiles;
    const candProf = (rawCandProf ?? null) as {
      first_name?: string | null;
      last_name?: string | null;
      email?: string | null;
      address?: string | null;
      city?: string | null;
    } | null;

    const candidateName =
      [candProf?.first_name, candProf?.last_name]
        .filter(Boolean)
        .join(" ")
        .trim() || "Candidate";
    const jobTitle =
      (typeof offerMeta.job_title === "string" && offerMeta.job_title.trim()) ||
      (typeof jobPosting?.title === "string" && jobPosting.title.trim()) ||
      "Employment Position";

    const workSetup =
      (typeof offerRow.work_setup === "string" && offerRow.work_setup) ||
      (typeof offerRow.work_mode === "string" && offerRow.work_mode) ||
      "onsite";

    const resolvedBranch = await resolveHumanReadableOfficeBranch({
      admin,
      branchId: (offerRow.work_location_id as string | null) ?? null,
      fallbackLocationText: (jobPosting?.location as string | null) ?? null,
      workSetup,
    });

    const offeredSalary = Number(
      offerRow.salary ?? offerRow.base_salary ?? offerMeta.base_salary ?? 0
    );
    const compPkg = parseCompensationPackage(offerMeta.compensation_package, offerMeta);
    const compTotals = computeCompensationTotals(compPkg, offeredSalary);
    const resolvedLeave = resolveLeavePolicyFromSources(offerRow, {
      ...(jobPosting ?? {}),
      ...offerMeta,
    });

    const companyPoliciesSnapshot = normalizeCompanyPolicies(
      offerRow.company_policies_snapshot ??
      offerMeta.company_policies_snapshot ??
      tenantRow?.company_policies
    );
    const rolePoliciesSnapshot = normalizeRolePolicies(
      offerRow.role_policies_snapshot ??
      offerMeta.role_policies_snapshot ??
      jobPosting?.role_policies
    );

    const regeneratedPdf = await generatePhilippineJobOfferPdf({
      offerId: normalizedOfferId,
      companyName: tenantName,
      companyAddress: tenantAddress ?? resolvedBranch.branchAddress,
      candidateName,
      candidateEmail: candProf?.email?.trim() || null,
      candidateAddress:
        [candProf?.address, candProf?.city].filter(Boolean).join(", ").trim() || null,
      position: jobTitle,
      department:
        (typeof offerRow.department === "string" && offerRow.department.trim()) ||
        "General Operations",
      startDate:
        (typeof offerRow.start_date === "string" && offerRow.start_date) ||
        nowIso.split("T")[0],
      probationDays: Number(offerRow.probation_days ?? 180) || 180,
      branchName: resolvedBranch.branchName,
      branchAddress: resolvedBranch.branchAddress,
      workSetup,
      shiftStart:
        (typeof offerRow.shift_start === "string" && offerRow.shift_start) ||
        "08:00",
      shiftEnd:
        (typeof offerRow.shift_end === "string" && offerRow.shift_end) ||
        "17:00",
      workDays: normalizeWorkDays(offerRow.work_days).days,
      workDaysPerWeek: normalizeWorkDays(offerRow.work_days).count,
      monthlyBasicSalary: offeredSalary,
      allowances: compTotals.itemizedAllowances.map((item) => ({
        label: item.label,
        amount: item.amount,
        cadence: "per month (BIR De Minimis)",
      })),
      monthlyAllowanceTotal: compTotals.monthlyAllowancesTotal,
      attendanceIncentive: compTotals.attendanceIncentiveAmount,
      performanceBonus: compTotals.performanceBonusAmount,
      thirteenthMonthPay: compPkg.thirteenth_month_pay,
      leaveCreditsSummary: formatLeaveCreditsDisplay(resolvedLeave),
      vacationLeaveDays: resolvedLeave.vacation_leave_days,
      sickLeaveDays: resolvedLeave.sick_leave_days,
      serviceIncentiveLeaveDays: resolvedLeave.service_incentive_leave_days,
      leaveEligibility: resolvedLeave.leave_eligibility,
      companyPolicies: companyPoliciesSnapshot,
      rolePolicies: rolePoliciesSnapshot,
      hrSignerName:
        (typeof offerRow.hr_signer_name === "string" && offerRow.hr_signer_name) ||
        companyPoliciesSnapshot.default_hr_signatory_name,
      hrSignerTitle:
        (typeof offerMeta.hr_signer_title === "string" && offerMeta.hr_signer_title) ||
        companyPoliciesSnapshot.default_hr_signatory_title,
      expiresAt: newExpiresAtIso,
    });

    const folderTenant = resolvedTenantId || "default-tenant";
    const contractPdfPath = `${folderTenant}/${normalizedOfferId}/offer-draft.pdf`;
    await ensureContractsBucket(admin);
    try {
      if (admin.storage) {
        await admin.storage
          .from(CONTRACTS_BUCKET)
          .upload(contractPdfPath, regeneratedPdf.pdfBytes, {
            contentType: "application/pdf",
            upsert: true,
          });
      }
    } catch (uploadErr) {
      console.warn("[extendOrReissueOfferAction] Storage upload warning:", uploadErr);
    }

    const updatedMeta: Record<string, unknown> = {
      ...offerMeta,
      expires_at: newExpiresAtIso,
      offer_validity_days: days,
      contract_pdf_path: contractPdfPath,
      contract_sha256: regeneratedPdf.sha256,
      reissued_at: nowIso,
      reissued_by: ctx.id,
    };

    const { error: updErr } = await admin
      .from("job_offers")
      .update({
        status: "SENT",
        expires_at: newExpiresAtIso,
        offer_validity_days: days,
        contract_pdf_path: contractPdfPath,
        contract_sha256: regeneratedPdf.sha256,
        job_metadata: updatedMeta,
        updated_at: nowIso,
      })
      .eq("id", normalizedOfferId);

    if (updErr) {
      await admin
        .from("job_offers")
        .update({
          status: "SENT",
          job_metadata: updatedMeta,
          updated_at: nowIso,
        })
        .eq("id", normalizedOfferId);
    }

    if (application?.applicant_id) {
      await sendNotification({
        recipientId: application.applicant_id,
        senderId: ctx.id,
        type: "offer_letter",
        portalScope: "applicant",
        title: `Job Offer Re-Issued / Extended: ${jobTitle}`,
        body: `${tenantName} extended your job offer for ${jobTitle}. New deadline: ${formatOfferExpirationPht(newExpiresAtIso)}.`,
        actionUrl: `/applicant/offer/${applicationId}`,
        actionName: "extendOrReissueOfferAction",
      });
    }

    revalidatePath("/hr/applicants");
    revalidatePath("/hr/offers");
    revalidatePath(`/hr/offers/${normalizedOfferId}`);
    revalidatePath(`/applicant/applications`);
    revalidatePath(`/applicant/dashboard`);
    revalidatePath(`/applicant/applications/${applicationId}`);
    revalidatePath(`/applicant/offer/${applicationId}`);
    revalidatePath(`/job-offer/${normalizedOfferId}`);

    return {
      success: true,
      offerId: normalizedOfferId,
      expiresAt: newExpiresAtIso,
    };
  } catch (error) {
    console.error("[extendOrReissueOfferAction] Error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to extend or re-issue offer.",
    };
  }
}

/**
 * Secondary recovery action on expired offers: withdraws the offer and releases the headcount slot.
 */
export async function withdrawExpiredOfferAction(
  offerId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const normalizedOfferId = String(offerId ?? "").trim();
    if (!normalizedOfferId) {
      return { success: false, error: "Offer ID is required." };
    }

    const ctx = await getHrSessionContext();
    if (!ctx || !ctx.tenant_id) {
      return { success: false, error: "Unauthorized" };
    }

    const isAllowed =
      ctx.hr_role === "recruiter" ||
      ctx.hr_role === "hr_admin" ||
      Boolean(ctx.is_tenant_owner);
    if (!isAllowed) {
      return {
        success: false,
        error: "Forbidden: Only Recruiters or HR Admins can withdraw an expired offer.",
      };
    }

    const admin = getAdminClient();
    const nowIso = new Date().toISOString();

    const { data: offerRow } = await admin
      .from("job_offers")
      .select("id, application_id, status")
      .eq("id", normalizedOfferId)
      .maybeSingle<{ id: string; application_id: string; status?: string | null }>();

    if (!offerRow) {
      return { success: false, error: "Job offer not found." };
    }

    const { error: updErr } = await admin
      .from("job_offers")
      .update({
        status: "WITHDRAWN",
        is_active: false,
        updated_at: nowIso,
      })
      .eq("id", normalizedOfferId);

    if (updErr) {
      return { success: false, error: updErr.message };
    }

    await admin
      .from("job_applications")
      .update({
        status: "rejected",
        updated_at: nowIso,
      })
      .eq("id", offerRow.application_id)
      .neq("status", "hired");

    revalidatePath("/hr/applicants");
    revalidatePath("/hr/offers");
    revalidatePath(`/hr/offers/${normalizedOfferId}`);

    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to withdraw offer.",
    };
  }
}

export interface GetJobOfferContractUrlResult {
  success: boolean;
  url?: string | null;
  isSigned?: boolean;
  sha256?: string | null;
  fileName?: string;
  error?: string;
}

/**
 * Phase 4C: Returns a signed URL (or data URL fallback) for draft or signed contract PDFs.
 * Automatically generates the 7-section PDF on the fly if a legacy dev offer has `contract_pdf_path IS NULL`.
 */
export async function getJobOfferContractUrlAction(params: {
  offerIdOrApplicationId: string;
  preferSigned?: boolean;
}): Promise<GetJobOfferContractUrlResult> {
  try {
    const supabase = await createClient();
    const admin = getAdminClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return { success: false, error: "Unauthorized" };
    }

    let { data: offerRow } = await admin
      .from("job_offers")
      .select("*")
      .eq("id", params.offerIdOrApplicationId)
      .maybeSingle<Record<string, unknown>>();

    if (!offerRow) {
      const { data: offerByApp } = await admin
        .from("job_offers")
        .select("*")
        .eq("application_id", params.offerIdOrApplicationId)
        .order("is_active", { ascending: false })
        .order("version_id", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle<Record<string, unknown>>();
      offerRow = offerByApp;
    }

    if (!offerRow) {
      return { success: false, error: "Job offer not found." };
    }

    const offerId = String(offerRow.id);
    const applicationId = String(offerRow.application_id);

    const [{ data: viewerProfile }, { data: application }] = await Promise.all([
      admin
        .from("profiles")
        .select("role, tenant_id")
        .eq("id", user.id)
        .maybeSingle<{ role?: string | null; tenant_id?: string | null }>(),
      admin
        .from("job_applications")
        .select(
          "id, applicant_id, job_id, tenant_id, profiles!job_applications_applicant_id_fkey(first_name, last_name, email, address, city)"
        )
        .eq("id", applicationId)
        .maybeSingle(),
    ]);

    let offerTenantId: string | null =
      (typeof offerRow.tenant_id === "string" && offerRow.tenant_id.trim()) ||
      (typeof (application as { tenant_id?: unknown } | null)?.tenant_id === "string" &&
        String((application as { tenant_id?: unknown }).tenant_id).trim()) ||
      null;

    if (!offerTenantId) {
      const resolvedJobId =
        (typeof offerRow.job_id === "string" && offerRow.job_id.trim()) ||
        (typeof offerRow.job_posting_id === "string" && offerRow.job_posting_id.trim()) ||
        (typeof application?.job_id === "string" && application.job_id.trim()) ||
        null;
      if (resolvedJobId) {
        const { data: jobRow } = await admin
          .from("job_postings")
          .select("tenant_id")
          .eq("id", resolvedJobId)
          .maybeSingle<{ tenant_id?: string | null }>();
        offerTenantId = jobRow?.tenant_id?.trim() || null;
      }
    }

    const isHrViewer =
      ["hr", "hr_manager", "admin"].includes(String(viewerProfile?.role ?? "")) &&
      Boolean(
        viewerProfile?.tenant_id &&
        offerTenantId &&
        viewerProfile.tenant_id === offerTenantId
      );
    const isCandidateViewer =
      Boolean(application?.applicant_id) &&
      application?.applicant_id === user.id;

    if (!isHrViewer && !isCandidateViewer) {
      return { success: false, error: "Forbidden" };
    }

    // Post-signing confidentiality: recruiters lose access to signed contract & compensation
    if (isHrViewer && !isCandidateViewer) {
      const hrCtx = await getHrSessionContext().catch(() => null);
      const signedStatus = ["SIGNED", "ACCEPTED", "HIRED", "HIRE_CONFIRMED"].includes(
        String(offerRow.status ?? "").toUpperCase()
      );
      if (
        hrCtx &&
        hrCtx.hr_role === "recruiter" &&
        !hrCtx.is_tenant_owner &&
        (signedStatus || Boolean(offerRow.candidate_signed_at))
      ) {
        return {
          success: false,
          error:
            "Hired — Contract Locked in HRIS 201 File. Signed contracts are restricted to HR Admin and HR Generalist.",
        };
      }
    }

    const offerMeta = ((offerRow.job_metadata ?? offerRow.metadata) ||
      {}) as Record<string, unknown>;
    const offerFinancial = (offerRow.financial_package ?? {}) as Record<
      string,
      unknown
    >;

    const signedPath =
      (typeof offerRow.signed_contract_pdf_path === "string" &&
        offerRow.signed_contract_pdf_path.trim()) ||
      (typeof offerMeta.signed_contract_pdf_path === "string" &&
        offerMeta.signed_contract_pdf_path.trim()) ||
      null;

    const draftPath =
      (typeof offerRow.contract_pdf_path === "string" &&
        offerRow.contract_pdf_path.trim()) ||
      (typeof offerMeta.contract_pdf_path === "string" &&
        offerMeta.contract_pdf_path.trim()) ||
      null;

    const isOfferSigned =
      Boolean(signedPath) ||
      Boolean(offerRow.candidate_signed_at) ||
      Boolean(offerMeta.candidate_signed_at) ||
      ["SIGNED", "ACCEPTED", "HIRED", "HIRE_CONFIRMED"].includes(
        String(offerRow.status ?? "").toUpperCase()
      );

    const offerStatusUpper = String(offerRow.status ?? "").toUpperCase();
    const isDraftOffer = offerStatusUpper === "DRAFT" && !isOfferSigned;

    const targetPath =
      params.preferSigned !== false && signedPath
        ? signedPath
        : isDraftOffer
          ? null
          : draftPath;

    if (targetPath && admin.storage) {
      const { data: signedUrlData } = await admin.storage
        .from(CONTRACTS_BUCKET)
        .createSignedUrl(targetPath, 3600);

      if (signedUrlData?.signedUrl) {
        return {
          success: true,
          url: signedUrlData.signedUrl,
          isSigned: targetPath === signedPath,
          sha256:
            targetPath === signedPath
              ? ((offerRow.signed_contract_sha256 as string | null) ??
                (offerMeta.signed_contract_sha256 as string | null) ??
                null)
              : ((offerRow.contract_sha256 as string | null) ??
                (offerMeta.contract_sha256 as string | null) ??
                null),
          fileName:
            targetPath === signedPath
              ? `Signed-Employment-Contract-${offerId.slice(0, 8)}.pdf`
              : `Employment-Contract-Offer-${offerId.slice(0, 8)}.pdf`,
        };
      }
    }

    // Legacy / Dev Offer On-the-Fly Generation when `contract_pdf_path IS NULL` or storage object not yet uploaded
    const jobId = String(offerRow.job_id ?? application?.job_id ?? "");
    const { data: jobPosting } = jobId
      ? await admin
        .from("job_postings")
        .select("*")
        .eq("id", jobId)
        .maybeSingle<Record<string, unknown>>()
      : { data: null };

    const resolvedTenantId =
      (offerRow.tenant_id as string | null) ??
      (jobPosting?.tenant_id as string | null) ??
      viewerProfile?.tenant_id ??
      null;

    let tenantName =
      (typeof offerMeta.company_name === "string" &&
        offerMeta.company_name.trim()) ||
      "Kayod Organization";
    let tenantPoliciesRaw: unknown = null;

    if (resolvedTenantId) {
      const { data: tenantRow } = await admin
        .from("tenants")
        .select("*")
        .eq("id", resolvedTenantId)
        .maybeSingle<Record<string, unknown>>();
      if (tenantRow) {
        if (typeof tenantRow.name === "string" && tenantRow.name.trim()) {
          tenantName = tenantRow.name.trim();
        }
        tenantPoliciesRaw = tenantRow.company_policies ?? null;
      }
    }

    const rawCandProf = Array.isArray(application?.profiles)
      ? application.profiles[0]
      : application?.profiles;
    const candProf = (rawCandProf ?? null) as {
      first_name?: string | null;
      last_name?: string | null;
      email?: string | null;
    } | null;
    const candidateName =
      [candProf?.first_name, candProf?.last_name]
        .filter(Boolean)
        .join(" ")
        .trim() || "Candidate";

    const workSetup = String(
      offerRow.work_setup ??
      offerRow.work_mode ??
      (jobPosting?.work_setup as string | null) ??
      "onsite"
    );

    const resolvedBranch = await resolveHumanReadableOfficeBranch({
      admin,
      branchId:
        (offerRow.work_location_id as string | null) ??
        (jobPosting?.work_location_id as string | null) ??
        null,
      fallbackLocationText: (jobPosting?.location as string | null) ?? null,
      tenantId: resolvedTenantId,
      workSetup,
    });

    const offerSettings = (jobPosting?.offer_letter_settings ?? null) as Record<
      string,
      unknown
    > | null;

    const companyPoliciesSnapshot = normalizeCompanyPolicies(
      offerRow.company_policies_snapshot ??
      offerMeta.company_policies_snapshot ??
      tenantPoliciesRaw
    );
    const rolePoliciesSnapshot = normalizeRolePolicies(
      offerRow.role_policies_snapshot ??
      offerMeta.role_policies_snapshot ??
      jobPosting?.role_policies ??
      offerSettings?.role_policies
    );

    const offeredSalary =
      Number(
        offerRow.salary ??
        offerFinancial.offered_salary ??
        offerSettings?.phMonthlyBasicSalary ??
        jobPosting?.salary_min ??
        35000
      ) || 35000;

    const compPkg = parseCompensationPackage(
      offerFinancial.compensation_package ??
      offerMeta.compensation_package ??
      offerSettings?.compensation_package,
      { ...(offerSettings ?? {}), ...offerMeta, ...offerFinancial }
    );
    const compTotals = computeCompensationTotals(compPkg, offeredSalary);
    const allowancesList: ContractAllowanceItem[] =
      compTotals.itemizedAllowances.map((item) => ({
        label: item.label,
        amount: item.amount,
        cadence: "per month (BIR De Minimis)",
      }));

    const resolvedLeave = resolveLeavePolicyFromSources(offerRow, {
      ...(offerSettings ?? {}),
      ...(jobPosting ?? {}),
      ...offerMeta,
    });
    const leaveSummary = formatLeaveCreditsDisplay(resolvedLeave);

    const hrCountersignedAt =
      (typeof offerRow.hr_countersigned_at === "string" &&
        offerRow.hr_countersigned_at.trim()) ||
      (typeof offerMeta.hr_countersigned_at === "string" &&
        offerMeta.hr_countersigned_at.trim()) ||
      null;
    const isFullySignedOffer =
      offerStatusUpper === "FULLY_SIGNED" || Boolean(hrCountersignedAt);

    let hrSignatureBytes: Uint8Array | null = null;
    if (isFullySignedOffer && resolvedTenantId && admin.storage) {
      const { data: tenantSigRow } = await admin
        .from("tenants")
        .select("default_hr_signatory_signature_path, company_policies")
        .eq("id", resolvedTenantId)
        .maybeSingle<{
          default_hr_signatory_signature_path?: string | null;
          company_policies?: Record<string, unknown> | null;
        }>();
      const sigPath =
        (typeof tenantSigRow?.default_hr_signatory_signature_path === "string" &&
          tenantSigRow.default_hr_signatory_signature_path.trim()) ||
        (typeof tenantSigRow?.company_policies?.default_hr_signatory_signature_path ===
          "string" &&
          tenantSigRow.company_policies.default_hr_signatory_signature_path.trim()) ||
        null;
      if (sigPath) {
        try {
          const { data: sigBlob } = await admin.storage
            .from(CONTRACTS_BUCKET)
            .download(sigPath);
          if (sigBlob) {
            hrSignatureBytes = new Uint8Array(await sigBlob.arrayBuffer());
          }
        } catch {
          hrSignatureBytes = null;
        }
      }
    }

    const generated = await generatePhilippineJobOfferPdf({
      offerId,
      companyName: tenantName,
      companyAddress: resolvedBranch.branchAddress,
      candidateName,
      candidateEmail: candProf?.email ?? null,
      position:
        (typeof offerMeta.job_title === "string" && offerMeta.job_title) ||
        (typeof jobPosting?.title === "string" && jobPosting.title) ||
        "Employee",
      department:
        (typeof offerRow.department === "string" && offerRow.department) ||
        "General Operations",
      reportingSupervisor:
        (typeof offerMeta.reports_to_label === "string" &&
          offerMeta.reports_to_label) ||
        (typeof offerMeta.reports_to === "string" && offerMeta.reports_to) ||
        null,
      startDate:
        (typeof offerRow.start_date === "string" && offerRow.start_date) ||
        null,
      employmentClassification: "probationary",
      probationDays: Math.min(180, Number(offerRow.probation_days ?? 180) || 180),
      branchName: resolvedBranch.branchName,
      branchAddress: resolvedBranch.branchAddress,
      workSetup,
      workScheduleSummary:
        typeof offerMeta.work_schedule_summary === "string"
          ? offerMeta.work_schedule_summary
          : null,
      shiftStart:
        (typeof offerRow.shift_start === "string" && offerRow.shift_start) ||
        "08:00",
      shiftEnd:
        (typeof offerRow.shift_end === "string" && offerRow.shift_end) ||
        "17:00",
      workDays: normalizeWorkDays(offerRow.work_days).days,
      workDaysPerWeek: normalizeWorkDays(offerRow.work_days).count,
      monthlyBasicSalary: offeredSalary,
      allowances: allowancesList,
      monthlyAllowanceTotal: compTotals.monthlyAllowancesTotal,
      attendanceIncentive: compTotals.attendanceIncentiveAmount,
      performanceBonus: compTotals.performanceBonusAmount,
      thirteenthMonthPay: compPkg.thirteenth_month_pay,
      leaveCreditsSummary: leaveSummary,
      companyPolicies: companyPoliciesSnapshot,
      rolePolicies: rolePoliciesSnapshot,
      hrSignerName:
        (typeof offerRow.hr_signer_name === "string" &&
          offerRow.hr_signer_name) ||
        companyPoliciesSnapshot.default_hr_signatory_name ||
        `${tenantName} Human Resources`,
      hrSignerTitle:
        (typeof offerMeta.hr_signer_title === "string" &&
          offerMeta.hr_signer_title) ||
        companyPoliciesSnapshot.default_hr_signatory_title ||
        "Authorized HR Signatory",
      hrSignedAt:
        (typeof offerRow.hr_signed_at === "string" && offerRow.hr_signed_at) ||
        (offerRow.created_at as string | null) ||
        null,
      hrCountersignedAt: isFullySignedOffer ? hrCountersignedAt : null,
      hrSignatureBytes: isFullySignedOffer ? hrSignatureBytes : null,
      candidateSignaturePngBase64:
        isOfferSigned && typeof offerMeta.candidate_signature_data_url === "string"
          ? offerMeta.candidate_signature_data_url
          : null,
      candidateSignedAt: isOfferSigned
        ? ((offerRow.candidate_signed_at as string | null) ??
          (offerMeta.candidate_signed_at as string | null) ??
          (offerRow.updated_at as string | null))
        : null,
      candidateSignerIp:
        (offerRow.candidate_signer_ip as string | null) ??
        (offerMeta.candidate_signer_ip as string | null) ??
        null,
      expiresAt: resolveOfferExpiresAt({
        expires_at:
          typeof offerRow.expires_at === "string" ? offerRow.expires_at : null,
        job_metadata: offerMeta,
      }),
    });

    const folderTenant = resolvedTenantId || "default-tenant";
    const onTheFlyPath = `${folderTenant}/${offerId}/${isOfferSigned ? "signed-contract.pdf" : "offer-draft.pdf"
      }`;

    await ensureContractsBucket(admin);
    let signedUrl: string | null = null;
    if (admin.storage) {
      const { error: upErr } = await admin.storage
        .from(CONTRACTS_BUCKET)
        .upload(onTheFlyPath, generated.pdfBytes, {
          contentType: "application/pdf",
          upsert: true,
        });

      if (!upErr) {
        await admin
          .from("job_offers")
          .update({
            ...(isOfferSigned
              ? {
                signed_contract_pdf_path: onTheFlyPath,
                signed_contract_sha256: generated.sha256,
              }
              : {
                contract_pdf_path: onTheFlyPath,
                contract_sha256: generated.sha256,
              }),
          })
          .eq("id", offerId);

        const { data: urlData } = await admin.storage
          .from(CONTRACTS_BUCKET)
          .createSignedUrl(onTheFlyPath, 3600);
        signedUrl = urlData?.signedUrl ?? null;
      }
    }

    if (!signedUrl) {
      const base64Pdf = Buffer.from(generated.pdfBytes).toString("base64");
      signedUrl = `data:application/pdf;base64,${base64Pdf}`;
    }

    return {
      success: true,
      url: signedUrl,
      isSigned: isOfferSigned,
      sha256: generated.sha256,
      fileName: isOfferSigned
        ? `Signed-Employment-Contract-${offerId.slice(0, 8)}.pdf`
        : `Employment-Contract-Offer-${offerId.slice(0, 8)}.pdf`,
    };
  } catch (error) {
    console.error("[getJobOfferContractUrlAction] Error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to generate contract PDF URL.",
    };
  }
}

/**
 * Exception-only approval: HR Admin / Generalist approves a `pending_approval` offer,
 * which immediately generates and issues the 7-section contract PDF.
 */
export async function approveAndIssueExceptionOfferAction(
  offerId: string
): Promise<CreateAndSendJobOfferResult> {
  const hrSession = await getHrSessionContext().catch(() => null);
  if (
    !hrSession ||
    !canHr(hrSession.hr_role, "offers:approve_and_send", hrSession.is_tenant_owner)
  ) {
    return {
      success: false,
      error: "Forbidden: Only HR Admin or HR Generalist can approve exception offers.",
    };
  }
  const admin = getAdminClient();
  const offerCols = "id, application_id, job_id, job_posting_id";
  type OfferLookup = {
    id: string;
    application_id: string;
    job_id?: string | null;
    job_posting_id?: string | null;
  };
  let { data: offer } = await admin
    .from("job_offers")
    .select(offerCols)
    .eq("id", offerId)
    .maybeSingle<OfferLookup>();
  if (!offer) {
    const byApp = await admin
      .from("job_offers")
      .select(offerCols)
      .eq("application_id", offerId)
      .order("is_active", { ascending: false })
      .order("version_id", { ascending: false })
      .limit(1)
      .maybeSingle<OfferLookup>();
    offer = byApp.data;
  }
  if (!offer) return { success: false, error: "Job offer not found." };
  return createAndSendJobOfferAction({
    jobId: String(offer.job_posting_id ?? offer.job_id ?? ""),
    applicationId: offer.application_id,
    offerId: offer.id,
  });
}

/**
 * Legacy (pre-Phase 4C) accepted/signed offers: generates an archival 7-section record copy
 * WITHOUT re-running hire-cascade.
 */
export async function generateLegacyOfferRecordPdfAction(
  offerIdOrApplicationId: string
): Promise<GetJobOfferContractUrlResult> {
  return getJobOfferContractUrlAction({
    offerIdOrApplicationId,
    preferSigned: true,
  });
}

export interface ZeroTouchStandardOfferResult {
  success: boolean;
  offerId?: string;
  status?: "sent" | "pending_approval";
  baseSalary?: number;
  candidateName?: string;
  jobTitle?: string;
  error?: string;
}

export interface BulkZeroTouchOffersResult {
  sentCount: number;
  failed: Array<{ applicationId: string; reason: string }>;
  sentOfferIds: string[];
}

function resolveStandardJobSalary(job: {
  salary_min?: number | null;
  salary_max?: number | null;
  salary_range?: string | null;
  offer_letter_settings?: Record<string, unknown> | null;
}): number {
  const settings = (job.offer_letter_settings ?? null) as Record<string, unknown> | null;
  const explicitBasic = Number(
    settings?.phMonthlyBasicSalary ?? settings?.basic_salary ?? 0
  );
  if (Number.isFinite(explicitBasic) && explicitBasic > 0) {
    return Math.round(explicitBasic);
  }

  const minVal = typeof job.salary_min === "number" && job.salary_min > 0 ? job.salary_min : 0;
  const maxVal = typeof job.salary_max === "number" && job.salary_max > 0 ? job.salary_max : 0;
  if (minVal > 0 && maxVal > 0) {
    return Math.round((minVal + maxVal) / 2);
  }
  if (minVal > 0) return Math.round(minVal);
  if (maxVal > 0) return Math.round(maxVal);

  const rangeStr = typeof job.salary_range === "string" ? job.salary_range.trim() : "";
  if (rangeStr) {
    const nums = rangeStr
      .replace(/,/g, "")
      .match(/\d+(\.\d+)?/g)
      ?.map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (nums && nums.length >= 2) {
      return Math.round((nums[0] + nums[1]) / 2);
    }
    if (nums && nums.length === 1) {
      return Math.round(nums[0]);
    }
  }

  return 0;
}

function resolveDefaultStartDateIso(daysAhead = 14): string {
  const target = new Date(Date.now() + daysAhead * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(target);
}

/**
 * Phase 4C Zero-Touch Standard Offer:
 * Constructs a within-band standard offer directly from the job posting's pre-approved defaults
 * + tenant Tier 1/Tier 2 policies + Default HR Signatory, generates the 7-section PH Contract PDF,
 * uploads it to `'job-offer-contracts'`, marks `job_offers.status = 'SENT'`, and notifies the applicant.
 */
export async function sendZeroTouchStandardOfferAction(
  applicationId: string
): Promise<ZeroTouchStandardOfferResult> {
  try {
    const normalizedAppId = String(applicationId ?? "").trim();
    if (!normalizedAppId) {
      return { success: false, error: "Application ID is required." };
    }

    const supabase = await createClient();
    const admin = getAdminClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return {
        success: false,
        error: "Must be logged in to send a standard job offer.",
      };
    }

    const hrSession = await getHrSessionContext().catch(() => null);
    if (
      hrSession &&
      !canHr(hrSession.hr_role, "offers:send_standard", hrSession.is_tenant_owner)
    ) {
      return {
        success: false,
        error: "Forbidden: You do not have permission to send job offers.",
      };
    }

    const { data: appRow, error: appErr } = await admin
      .from("job_applications")
      .select(
        "id, job_id, applicant_id, status, profiles!job_applications_applicant_id_fkey(first_name, last_name, email)"
      )
      .eq("id", normalizedAppId)
      .maybeSingle();

    if (appErr || !appRow) {
      return {
        success: false,
        error: appErr?.message ?? "Job application not found.",
      };
    }

    const rawProf = Array.isArray(appRow.profiles)
      ? appRow.profiles[0]
      : appRow.profiles;
    const prof = (rawProf ?? null) as {
      first_name?: string | null;
      last_name?: string | null;
    } | null;
    const candidateName =
      [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() ||
      "Candidate";

    const jobId = String(appRow.job_id ?? "").trim();
    if (!jobId) {
      return { success: false, error: "Application has no associated job posting." };
    }

    const { data: job, error: jobErr } = await admin
      .from("job_postings")
      .select("*")
      .eq("id", jobId)
      .maybeSingle();

    if (jobErr || !job) {
      return {
        success: false,
        error: jobErr?.message ?? "Parent job posting not found.",
      };
    }

    const jobRecord = job as Record<string, unknown> & {
      id: string;
      title?: string | null;
      tenant_id?: string | null;
      created_by?: string | null;
      salary_min?: number | null;
      salary_max?: number | null;
      salary_range?: string | null;
      work_setup?: string | null;
      work_mode?: string | null;
      work_location_id?: string | null;
      location?: string | null;
      shift_start?: string | null;
      shift_end?: string | null;
      work_days?: string[] | null;
      schedule_type?: string | null;
      rest_days_type?: string | null;
      target_job_level?: string | null;
      default_supervisor_id?: string | null;
      policy_tag_ids?: string[] | null;
      offer_letter_settings?: Record<string, unknown> | null;
    };

    const baseSalary = resolveStandardJobSalary(jobRecord);
    if (baseSalary <= 0) {
      return {
        success: false,
        error:
          "Job posting has no valid basic salary or salary range configured. Please customize the offer terms.",
      };
    }

    // Prevent duplicate send if an active offer is already sent or signed
    const { data: existingActiveOffer } = await admin
      .from("job_offers")
      .select("id, status")
      .eq("application_id", normalizedAppId)
      .eq("is_active", true)
      .maybeSingle<{ id: string; status?: string | null }>();

    const existingStatusUpper = String(existingActiveOffer?.status ?? "")
      .trim()
      .toUpperCase();
    if (
      existingActiveOffer &&
      [
        "SENT",
        "PENDING_SIGNATURE",
        "CANDIDATE_SIGNED",
        "FULLY_SIGNED",
        "ACCEPTED",
        "SIGNED",
        "HIRED",
        "HIRE_CONFIRMED",
      ].includes(existingStatusUpper)
    ) {
      return {
        success: false,
        error: "An active offer has already been sent for this candidate.",
      };
    }

    const offerSettings = (jobRecord.offer_letter_settings ?? null) as Record<
      string,
      unknown
    > | null;

    let resolvedTenantId =
      jobRecord.tenant_id ?? hrSession?.tenant_id ?? null;
    if (!resolvedTenantId && jobRecord.created_by) {
      const { data: creatorProfile } = await admin
        .from("profiles")
        .select("tenant_id")
        .eq("id", jobRecord.created_by)
        .maybeSingle<{ tenant_id?: string | null }>();
      resolvedTenantId = creatorProfile?.tenant_id ?? null;
    }

    const { data: tenantRow } = resolvedTenantId
      ? await admin
        .from("tenants")
        .select("name")
        .eq("id", resolvedTenantId)
        .maybeSingle<{ name?: string | null }>()
      : { data: null };
    const tenantName = tenantRow?.name?.trim() || null;

    const compensationPackage = parseCompensationPackage(
      offerSettings?.compensation_package,
      offerSettings
    );
    const compTotals = computeCompensationTotals(compensationPackage, baseSalary);
    const monthlyAllowance =
      compTotals.monthlyAllowancesTotal > 0
        ? compTotals.monthlyAllowancesTotal
        : Math.max(
          0,
          Number(
            offerSettings?.monthly_allowance ??
            offerSettings?.phMonthlyAllowance ??
            0
          ) || 0
        );
    const attendanceIncentive =
      compTotals.attendanceIncentiveAmount > 0
        ? compTotals.attendanceIncentiveAmount
        : Math.max(
          0,
          Number(
            offerSettings?.attendance_incentive ??
            offerSettings?.phAttendanceIncentive ??
            0
          ) || 0
        );

    const resolvedStartDate =
      (typeof offerSettings?.expected_start_date === "string" &&
        offerSettings.expected_start_date.trim()) ||
      (typeof offerSettings?.phStartDate === "string" &&
        offerSettings.phStartDate.trim()) ||
      resolveDefaultStartDateIso(14);

    const resolvedDepartment =
      (typeof offerSettings?.department === "string" &&
        offerSettings.department.trim()) ||
      (typeof offerSettings?.phDepartment === "string" &&
        offerSettings.phDepartment.trim()) ||
      null;
    const resolvedProbationDays =
      Number(
        offerSettings?.probation_days ??
        offerSettings?.phProbationPeriodDays ??
        180
      ) || 180;

    const resolvedScheduleType = normalizeScheduleType(
      offerSettings?.schedule_type ?? jobRecord.schedule_type
    );
    const resolvedShiftStart =
      (typeof jobRecord.shift_start === "string" && jobRecord.shift_start) ||
      (typeof offerSettings?.shift_start === "string" &&
        offerSettings.shift_start) ||
      "08:00";
    const resolvedShiftEnd =
      (typeof jobRecord.shift_end === "string" && jobRecord.shift_end) ||
      (typeof offerSettings?.shift_end === "string" && offerSettings.shift_end) ||
      "17:00";
    const rawResolvedWorkDays = normalizeShortWorkDays(
      Array.isArray(jobRecord.work_days) && jobRecord.work_days.length > 0
        ? jobRecord.work_days
        : offerSettings?.work_days
    );
    const resolvedWorkDaysPerWeek = clampWorkDaysPerWeek(
      offerSettings?.work_days_per_week,
      rawResolvedWorkDays.length > 0 ? rawResolvedWorkDays.length : 5
    );
    const resolvedRestDaysPolicy = normalizeRestDaysPolicy(
      offerSettings?.rest_days_policy ?? jobRecord.rest_days_type,
      resolvedScheduleType
    );
    const resolvedShiftRotationPattern = normalizeShiftRotationPattern(
      offerSettings?.shift_rotation_pattern,
      resolvedScheduleType
    );
    const resolvedWorkDays =
      rawResolvedWorkDays.length > 0
        ? rawResolvedWorkDays
        : resolvedScheduleType === "rotating"
          ? resolveDefaultWorkDaysForCount(resolvedWorkDaysPerWeek)
          : ["Mon", "Tue", "Wed", "Thu", "Fri"];
    const workScheduleSummary = buildWorkScheduleSummary({
      scheduleType: resolvedScheduleType,
      workDaysPerWeek: resolvedWorkDaysPerWeek,
      restDaysPolicy: resolvedRestDaysPolicy,
      shiftRotationPattern: resolvedShiftRotationPattern,
      shiftStart: resolvedShiftStart,
      shiftEnd: resolvedShiftEnd,
      workDays: resolvedWorkDays,
    });

    const leaveConfig = resolveLeavePolicyFromSources(jobRecord, offerSettings);
    const resolvedWorkLocationId =
      (typeof jobRecord.work_location_id === "string" &&
        jobRecord.work_location_id) ||
      (typeof offerSettings?.work_location_id === "string" &&
        offerSettings.work_location_id) ||
      null;
    const resolvedPolicyTagIds = Array.isArray(jobRecord.policy_tag_ids)
      ? jobRecord.policy_tag_ids
      : Array.isArray(offerSettings?.policy_tag_ids)
        ? (offerSettings.policy_tag_ids as string[])
        : [];

    const offerFieldsPayload = {
      job_id: jobRecord.id,
      job_posting_id: jobRecord.id,
      hr_id: user.id,
      ...(resolvedTenantId ? { tenant_id: resolvedTenantId } : {}),
      salary: baseSalary,
      start_date: resolvedStartDate,
      work_mode: jobRecord.work_mode || jobRecord.work_setup || "onsite",
      work_location_id: resolvedWorkLocationId,
      shift_start: resolvedShiftStart,
      shift_end: resolvedShiftEnd,
      work_days: resolvedWorkDays,
      department: resolvedDepartment,
      probation_days: resolvedProbationDays,
      financial_package: {
        offered_salary: baseSalary,
        monthly_allowance: monthlyAllowance,
        attendance_incentive: attendanceIncentive,
        performance_bonus: compTotals.performanceBonusAmount,
        compensation_package: compensationPackage,
      },
      job_metadata: {
        company_name: tenantName,
        start_date: resolvedStartDate,
        expected_start_date: resolvedStartDate,
        job_title: jobRecord.title ?? "Position",
        target_job_level: normalizeJobLevel(jobRecord.target_job_level),
        reports_to_employee_id: jobRecord.default_supervisor_id ?? null,
        benefits:
          compTotals.selectedBenefitLabels.length > 0
            ? compTotals.selectedBenefitLabels
            : offerSettings?.selectedBenefits ?? null,
        monthly_allowance: monthlyAllowance,
        attendance_incentive: attendanceIncentive,
        performance_bonus: compTotals.performanceBonusAmount,
        compensation_package: compensationPackage,
        leave_policy_type: leaveConfig.leave_policy_type,
        service_incentive_leave: leaveConfig.service_incentive_leave_days,
        vacation_leave_days: leaveConfig.vacation_leave_days,
        sick_leave_days: leaveConfig.sick_leave_days,
        policy_tag_ids: resolvedPolicyTagIds,
        schedule_type: resolvedScheduleType,
        work_days_per_week: resolvedWorkDaysPerWeek,
        rest_days_policy: resolvedRestDaysPolicy,
        shift_rotation_pattern: resolvedShiftRotationPattern,
        shift_start: resolvedShiftStart,
        shift_end: resolvedShiftEnd,
        work_days: resolvedWorkDays,
        work_schedule_summary: workScheduleSummary,
        zero_touch_standard_offer: true,
      },
    };

    // Reuse an existing DRAFT offer for this application if present; otherwise insert a fresh one
    let existingDraftOffer: { id: string } | null =
      existingActiveOffer && existingStatusUpper === "DRAFT"
        ? { id: existingActiveOffer.id }
        : null;

    if (!existingDraftOffer) {
      const { data: latestDraft } = await admin
        .from("job_offers")
        .select("id")
        .eq("application_id", normalizedAppId)
        .eq("status", "DRAFT")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle<{ id: string }>();
      if (latestDraft?.id) {
        existingDraftOffer = latestDraft;
      }
    }

    let targetOfferId: string;
    let didInsertFreshOffer = false;

    if (existingDraftOffer) {
      const { data: updatedDraft, error: draftUpdateError } = await admin
        .from("job_offers")
        .update({
          ...offerFieldsPayload,
          is_active: true,
          contract_pdf_path: null,
          contract_sha256: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existingDraftOffer.id)
        .select("id")
        .single<{ id: string }>();

      if (draftUpdateError || !updatedDraft) {
        return {
          success: false,
          error:
            draftUpdateError?.message ??
            "Failed to update existing draft job offer.",
        };
      }
      targetOfferId = updatedDraft.id;
    } else {
      // Archive any stale non-draft active offers before inserting
      const { error: archiveError } = await admin
        .from("job_offers")
        .update({
          is_active: false,
          updated_at: new Date().toISOString(),
        })
        .eq("application_id", normalizedAppId)
        .eq("is_active", true);

      if (archiveError) {
        return {
          success: false,
          error: `Failed to archive existing draft offers: ${archiveError.message}`,
        };
      }

      const { data: insertedOffer, error: offerInsertError } = await admin
        .from("job_offers")
        .insert({
          application_id: normalizedAppId,
          ...offerFieldsPayload,
          status: "DRAFT",
          version_id: 1,
          is_active: true,
          created_by: user.id,
        })
        .select("id")
        .single<{ id: string }>();

      if (offerInsertError || !insertedOffer) {
        return {
          success: false,
          error:
            offerInsertError?.message ?? "Failed to create standard job offer.",
        };
      }
      targetOfferId = insertedOffer.id;
      didInsertFreshOffer = true;
    }

    const sendResult = await createAndSendJobOfferAction({
      jobId: jobRecord.id,
      applicationId: normalizedAppId,
      offerId: targetOfferId,
    });

    if (!sendResult.success) {
      if (didInsertFreshOffer) {
        await admin.from("job_offers").delete().eq("id", targetOfferId);
      }
      return {
        success: false,
        error: sendResult.error ?? "Failed to send standard employment contract.",
      };
    }

    return {
      success: true,
      offerId: targetOfferId,
      status: sendResult.pendingApproval ? "pending_approval" : "sent",
      baseSalary,
      candidateName,
      jobTitle: jobRecord.title ?? "Position",
    };
  } catch (error) {
    console.error("[sendZeroTouchStandardOfferAction] Error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to send zero-touch standard offer.",
    };
  }
}

/**
 * Batch Zero-Touch Standard Offer issuance across multiple Offer-stage applications.
 */
export async function sendBulkZeroTouchOffersAction(
  applicationIds: string[]
): Promise<BulkZeroTouchOffersResult> {
  const uniqueIds = Array.from(
    new Set(
      (applicationIds ?? [])
        .map((id) => String(id ?? "").trim())
        .filter(Boolean)
    )
  );

  let sentCount = 0;
  const failed: Array<{ applicationId: string; reason: string }> = [];
  const sentOfferIds: string[] = [];

  const CHUNK_SIZE = 5;
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const results = await Promise.all(
      chunk.map(async (appId) => {
        const res = await sendZeroTouchStandardOfferAction(appId);
        return { appId, res };
      })
    );

    for (const { appId, res } of results) {
      if (res.success && res.offerId) {
        sentCount += 1;
        sentOfferIds.push(res.offerId);
      } else {
        failed.push({
          applicationId: appId,
          reason: res.error ?? "Failed to send standard offer.",
        });
      }
    }
  }

  revalidatePath("/hr/applicants");
  revalidatePath("/hr/offers");

  return {
    sentCount,
    failed,
    sentOfferIds,
  };
}

export async function refreshDraftOfferFromJobPostingAction(params: {
  offerIdOrApplicationId: string;
  force?: boolean;
}): Promise<{
  success: boolean;
  synced: boolean;
  offer?: Record<string, unknown> | null;
  contractUrl?: string | null;
  sha256?: string | null;
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const admin = getAdminClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return { success: false, synced: false, error: "Unauthorized" };
    }

    let { data: offerRow } = await admin
      .from("job_offers")
      .select("*")
      .eq("id", params.offerIdOrApplicationId)
      .maybeSingle<Record<string, unknown>>();

    if (!offerRow) {
      const { data: offerByApp } = await admin
        .from("job_offers")
        .select("*")
        .eq("application_id", params.offerIdOrApplicationId)
        .order("is_active", { ascending: false })
        .order("version_id", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle<Record<string, unknown>>();
      offerRow = offerByApp;
    }

    if (!offerRow) {
      return { success: false, synced: false, error: "Job offer not found." };
    }

    const offerId = String(offerRow.id);
    const applicationId = String(offerRow.application_id ?? "");
    const statusUpper = String(offerRow.status ?? "").toUpperCase();
    if (statusUpper !== "DRAFT") {
      return {
        success: true,
        synced: false,
        offer: offerRow,
      };
    }

    const existingMeta = ((offerRow.job_metadata ?? offerRow.metadata) ||
      {}) as Record<string, unknown>;
    const existingFinancial = (offerRow.financial_package ?? {}) as Record<
      string,
      unknown
    >;

    const force = params.force !== false;
    if (!force && existingMeta.draft_manually_edited === true) {
      return {
        success: true,
        synced: false,
        offer: offerRow,
      };
    }

    let jobId = String(offerRow.job_posting_id ?? offerRow.job_id ?? "").trim();
    if (!jobId && applicationId) {
      const { data: appRow } = await admin
        .from("job_applications")
        .select("job_id")
        .eq("id", applicationId)
        .maybeSingle<{ job_id?: string | null }>();
      jobId = String(appRow?.job_id ?? "").trim();
    }

    if (!jobId) {
      return {
        success: false,
        synced: false,
        offer: offerRow,
        error: "Parent job posting not found.",
      };
    }

    const { data: jobPosting } = await admin
      .from("job_postings")
      .select("*")
      .eq("id", jobId)
      .maybeSingle<Record<string, unknown>>();

    if (!jobPosting) {
      return {
        success: false,
        synced: false,
        offer: offerRow,
        error: "Parent job posting not found.",
      };
    }

    if (!force) {
      const jobUpdatedMs = jobPosting.updated_at
        ? Date.parse(String(jobPosting.updated_at))
        : NaN;
      const offerTimestampRaw = offerRow.updated_at ?? offerRow.created_at;
      const offerUpdatedMs = offerTimestampRaw
        ? Date.parse(String(offerTimestampRaw))
        : NaN;
      const isJobNewer =
        Number.isFinite(jobUpdatedMs) &&
        Number.isFinite(offerUpdatedMs) &&
        jobUpdatedMs > offerUpdatedMs;
      if (!isJobNewer) {
        return {
          success: true,
          synced: false,
          offer: offerRow,
        };
      }
    }

    const offerSettings = (jobPosting.offer_letter_settings ?? null) as Record<
      string,
      unknown
    > | null;
    const baseSalary =
      Number(offerSettings?.phMonthlyBasicSalary || jobPosting.salary_min || 0) || 0;
    const compensationPackage = parseCompensationPackage(
      offerSettings?.compensation_package,
      offerSettings
    );
    const compTotals = computeCompensationTotals(compensationPackage, baseSalary);
    const monthlyAllowance =
      compTotals.monthlyAllowancesTotal > 0
        ? compTotals.monthlyAllowancesTotal
        : Math.max(
          0,
          Number(
            offerSettings?.monthly_allowance ??
            offerSettings?.phMonthlyAllowance ??
            0
          ) || 0
        );
    const attendanceIncentive =
      compTotals.attendanceIncentiveAmount > 0
        ? compTotals.attendanceIncentiveAmount
        : Math.max(
          0,
          Number(
            offerSettings?.attendance_incentive ??
            offerSettings?.phAttendanceIncentive ??
            0
          ) || 0
        );

    const resolvedScheduleType = normalizeScheduleType(
      offerSettings?.schedule_type ?? jobPosting.schedule_type
    );
    const resolvedShiftStart =
      (typeof jobPosting.shift_start === "string" && jobPosting.shift_start) ||
      (typeof offerSettings?.shift_start === "string" && offerSettings.shift_start) ||
      "08:00";
    const resolvedShiftEnd =
      (typeof jobPosting.shift_end === "string" && jobPosting.shift_end) ||
      (typeof offerSettings?.shift_end === "string" && offerSettings.shift_end) ||
      "17:00";
    const rawResolvedWorkDays = normalizeShortWorkDays(
      Array.isArray(jobPosting.work_days) && jobPosting.work_days.length > 0
        ? jobPosting.work_days
        : offerSettings?.work_days
    );
    const resolvedWorkDaysPerWeek = clampWorkDaysPerWeek(
      offerSettings?.work_days_per_week,
      rawResolvedWorkDays.length > 0 ? rawResolvedWorkDays.length : 5
    );
    const resolvedRestDaysPolicy = normalizeRestDaysPolicy(
      offerSettings?.rest_days_policy ?? jobPosting.rest_days_type,
      resolvedScheduleType
    );
    const resolvedShiftRotationPattern = normalizeShiftRotationPattern(
      offerSettings?.shift_rotation_pattern,
      resolvedScheduleType
    );
    const resolvedWorkDays =
      rawResolvedWorkDays.length > 0
        ? rawResolvedWorkDays
        : resolvedScheduleType === "rotating"
          ? resolveDefaultWorkDaysForCount(resolvedWorkDaysPerWeek)
          : ["Mon", "Tue", "Wed", "Thu", "Fri"];
    const workScheduleSummary = buildWorkScheduleSummary({
      scheduleType: resolvedScheduleType,
      workDaysPerWeek: resolvedWorkDaysPerWeek,
      restDaysPolicy: resolvedRestDaysPolicy,
      shiftRotationPattern: resolvedShiftRotationPattern,
      shiftStart: resolvedShiftStart,
      shiftEnd: resolvedShiftEnd,
      workDays: resolvedWorkDays,
    });

    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, unknown> = {
      salary: baseSalary,
      shift_start: resolvedShiftStart,
      shift_end: resolvedShiftEnd,
      work_days: resolvedWorkDays,
      work_mode:
        (typeof jobPosting.work_setup === "string" && jobPosting.work_setup) ||
        (offerRow.work_mode as string | null) ||
        "onsite",
      work_location_id:
        (typeof offerSettings?.work_location_id === "string" &&
          offerSettings.work_location_id) ||
        (typeof jobPosting.work_location_id === "string" &&
          jobPosting.work_location_id) ||
        (offerRow.work_location_id as string | null) ||
        null,
      financial_package: {
        ...existingFinancial,
        offered_salary: baseSalary,
        monthly_allowance: monthlyAllowance,
        attendance_incentive: attendanceIncentive,
        performance_bonus: compTotals.performanceBonusAmount,
        compensation_package: compensationPackage,
      },
      job_metadata: {
        ...existingMeta,
        monthly_allowance: monthlyAllowance,
        attendance_incentive: attendanceIncentive,
        performance_bonus: compTotals.performanceBonusAmount,
        compensation_package: compensationPackage,
        benefits:
          compTotals.selectedBenefitLabels.length > 0
            ? compTotals.selectedBenefitLabels
            : (offerSettings?.selectedBenefits ?? existingMeta.benefits ?? null),
        schedule_type: resolvedScheduleType,
        work_days_per_week: resolvedWorkDaysPerWeek,
        rest_days_policy: resolvedRestDaysPolicy,
        shift_rotation_pattern: resolvedShiftRotationPattern,
        shift_start: resolvedShiftStart,
        shift_end: resolvedShiftEnd,
        work_days: resolvedWorkDays,
        work_schedule_summary: workScheduleSummary,
        draft_manually_edited: false,
        synced_from_job_at: nowIso,
      },
      contract_pdf_path: null,
      contract_sha256: null,
      updated_at: nowIso,
    };

    const { data: updatedOffer, error: updateErr } = await admin
      .from("job_offers")
      .update(updatePayload)
      .eq("id", offerId)
      .select()
      .maybeSingle<Record<string, unknown>>();

    if (updateErr) {
      return {
        success: false,
        synced: false,
        error: updateErr.message || "Failed to sync draft offer.",
      };
    }

    const pdfRes = await getJobOfferContractUrlAction({
      offerIdOrApplicationId: offerId,
      preferSigned: false,
    });

    if (force) {
      try {
        revalidatePath(`/hr/offers/${offerId}`);
        if (applicationId) {
          revalidatePath(`/hr/offers/${applicationId}`);
        }
      } catch {
        // Ignore when invoked during Server Component render
      }
    }

    return {
      success: true,
      synced: true,
      offer: updatedOffer ?? { ...offerRow, ...updatePayload },
      contractUrl: pdfRes.success ? pdfRes.url ?? null : null,
      sha256: pdfRes.success ? pdfRes.sha256 ?? null : null,
    };
  } catch (error) {
    console.error("[refreshDraftOfferFromJobPostingAction] Error:", error);
    return {
      success: false,
      synced: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to refresh draft offer from job posting.",
    };
  }
}

export interface JobOfferBlueprintUpdatePayload {
  basicSalary: number;
  salaryMin?: number | null;
  salaryMax?: number | null;
  expectedStartDate?: string | null;
  department?: string | null;
  workSetup?: string | null;
  workLocationId?: string | null;
  shiftStart?: string | null;
  shiftEnd?: string | null;
  workDays?: string[] | null;
  scheduleType?: string | null;
  workDaysPerWeek?: number | null;
  restDaysPolicy?: string | null;
  shiftRotationPattern?: string | null;
  probationDays?: number | null;
  compensationPackage?: PhilippineCompensationPackage | Record<string, unknown> | null;
  monthlyAllowance?: number | null;
  attendanceIncentive?: number | null;
  performanceBonus?: number | null;
  rolePolicies?: Partial<RolePoliciesConfig> | null;
  policyTagIds?: string[] | null;
  offerNotes?: string | null;
  offerValidityDays?: number | null;
}

/**
 * Generates an in-memory / signed preview PDF of the 7-section Philippine Employment Contract
 * for a Job Posting's standard Offer Blueprint using sample candidate placeholders.
 */
export async function previewJobOfferBlueprintPdfAction(
  jobId: string
): Promise<GetJobOfferContractUrlResult> {
  try {
    const normalizedJobId = String(jobId ?? "").trim();
    if (!normalizedJobId) {
      return { success: false, error: "Job ID is required." };
    }

    const supabase = await createClient();
    const admin = getAdminClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return { success: false, error: "Unauthorized" };
    }

    const hrSession = await getHrSessionContext().catch(() => null);
    if (
      hrSession &&
      !canHr(hrSession.hr_role, "offers:draft", hrSession.is_tenant_owner)
    ) {
      return {
        success: false,
        error: "Forbidden: You do not have permission to preview job offer blueprints.",
      };
    }

    const { data: jobPosting, error: jobErr } = await admin
      .from("job_postings")
      .select("*")
      .eq("id", normalizedJobId)
      .maybeSingle<Record<string, unknown>>();

    if (jobErr || !jobPosting) {
      return {
        success: false,
        error: jobErr?.message ?? "Job posting not found.",
      };
    }

    const resolvedTenantId =
      (jobPosting.tenant_id as string | null) ?? hrSession?.tenant_id ?? null;

    let tenantName = "Kayod Organization";
    let tenantPoliciesRaw: unknown = null;
    let roleClauseLibraryRaw: unknown = null;
    let defaultHrSignatoryName: string | null = null;
    let defaultHrSignatoryTitle: string | null = null;

    if (resolvedTenantId) {
      const { data: tenantRow } = await admin
        .from("tenants")
        .select("*")
        .eq("id", resolvedTenantId)
        .maybeSingle<Record<string, unknown>>();
      if (tenantRow) {
        if (typeof tenantRow.name === "string" && tenantRow.name.trim()) {
          tenantName = tenantRow.name.trim();
        }
        tenantPoliciesRaw = tenantRow.company_policies ?? null;
        roleClauseLibraryRaw = tenantRow.role_clause_library ?? null;
        if (typeof tenantRow.default_hr_signatory_name === "string") {
          defaultHrSignatoryName = tenantRow.default_hr_signatory_name.trim() || null;
        }
        if (typeof tenantRow.default_hr_signatory_title === "string") {
          defaultHrSignatoryTitle = tenantRow.default_hr_signatory_title.trim() || null;
        }
      }
    }

    const offerSettings = (jobPosting.offer_letter_settings ?? null) as Record<
      string,
      unknown
    > | null;
    const workSetup = String(
      jobPosting.work_setup ?? jobPosting.work_mode ?? "onsite"
    );

    const resolvedBranch = await resolveHumanReadableOfficeBranch({
      admin,
      branchId:
        (jobPosting.work_location_id as string | null) ??
        (typeof offerSettings?.work_location_id === "string"
          ? offerSettings.work_location_id
          : null),
      fallbackLocationText: (jobPosting.location as string | null) ?? null,
      tenantId: resolvedTenantId,
      workSetup,
    });

    const baseSalary =
      resolveStandardJobSalary(jobPosting) ||
      Number(jobPosting.salary_min ?? 0) ||
      35000;

    const compPkg = parseCompensationPackage(
      offerSettings?.compensation_package,
      offerSettings ?? {}
    );
    const compTotals = computeCompensationTotals(compPkg, baseSalary);
    const allowancesList: ContractAllowanceItem[] =
      compTotals.itemizedAllowances.map((item) => ({
        label: item.label,
        amount: item.amount,
        cadence: "per month (BIR De Minimis)",
      }));

    const companyPolicies = normalizeCompanyPolicies(tenantPoliciesRaw);
    const baseRolePolicies = normalizeRolePolicies(
      jobPosting.role_policies ?? offerSettings?.role_policies
    );
    const policyTagIds = Array.isArray(jobPosting.policy_tag_ids)
      ? (jobPosting.policy_tag_ids as string[])
      : Array.isArray(offerSettings?.policy_tag_ids)
        ? (offerSettings.policy_tag_ids as string[])
        : [];
    const roleClauseLibrary = normalizeRoleClauseLibrary(roleClauseLibraryRaw);
    const mergedRolePolicies = mergePolicyTagsIntoRolePolicies({
      tagIds: policyTagIds,
      library: roleClauseLibrary,
      baseRolePolicies,
      title: (jobPosting.title as string | null) ?? null,
    });

    const resolvedScheduleType = normalizeScheduleType(
      offerSettings?.schedule_type ?? jobPosting.schedule_type
    );
    const resolvedShiftStart =
      (typeof jobPosting.shift_start === "string" && jobPosting.shift_start) ||
      (typeof offerSettings?.shift_start === "string" && offerSettings.shift_start) ||
      "08:00";
    const resolvedShiftEnd =
      (typeof jobPosting.shift_end === "string" && jobPosting.shift_end) ||
      (typeof offerSettings?.shift_end === "string" && offerSettings.shift_end) ||
      "17:00";
    const rawWorkDays = normalizeShortWorkDays(
      Array.isArray(jobPosting.work_days) && jobPosting.work_days.length > 0
        ? jobPosting.work_days
        : offerSettings?.work_days
    );
    const resolvedWorkDaysPerWeek = clampWorkDaysPerWeek(
      offerSettings?.work_days_per_week,
      rawWorkDays.length > 0 ? rawWorkDays.length : 5
    );
    const resolvedRestDaysPolicy = normalizeRestDaysPolicy(
      offerSettings?.rest_days_policy ?? jobPosting.rest_days_type,
      resolvedScheduleType
    );
    const resolvedShiftRotationPattern = normalizeShiftRotationPattern(
      offerSettings?.shift_rotation_pattern,
      resolvedScheduleType
    );
    const resolvedWorkDays =
      rawWorkDays.length > 0
        ? rawWorkDays
        : resolvedScheduleType === "rotating"
          ? resolveDefaultWorkDaysForCount(resolvedWorkDaysPerWeek)
          : ["Mon", "Tue", "Wed", "Thu", "Fri"];
    const workScheduleSummary = buildWorkScheduleSummary({
      scheduleType: resolvedScheduleType,
      workDaysPerWeek: resolvedWorkDaysPerWeek,
      restDaysPolicy: resolvedRestDaysPolicy,
      shiftRotationPattern: resolvedShiftRotationPattern,
      shiftStart: resolvedShiftStart,
      shiftEnd: resolvedShiftEnd,
      workDays: resolvedWorkDays,
    });

    const resolvedLeave = resolveLeavePolicyFromSources(
      jobPosting,
      offerSettings ?? {}
    );
    const leaveSummary = formatLeaveCreditsDisplay(resolvedLeave);

    const generated = await generatePhilippineJobOfferPdf({
      offerId: `BLUEPRINT-${normalizedJobId.slice(0, 8)}`,
      referenceNumber: `BP-${normalizedJobId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase()}`,
      companyName: tenantName,
      companyAddress: resolvedBranch.branchAddress,
      candidateName: "[Candidate Full Name]",
      candidateEmail: "[candidate@email.com]",
      candidateAddress: "[Candidate Residential Address]",
      position:
        (typeof jobPosting.title === "string" && jobPosting.title) ||
        "Role Position",
      jobLevelLabel:
        JOB_LEVEL_LABELS[
        normalizeJobLevel(
          (jobPosting.target_job_level as string | null) ?? undefined
        )
        ],
      department:
        (typeof offerSettings?.department === "string" &&
          offerSettings.department) ||
        (typeof offerSettings?.phDepartment === "string" &&
          offerSettings.phDepartment) ||
        "General Operations",
      reportingSupervisor:
        (typeof offerSettings?.supervisor_name === "string" &&
          offerSettings.supervisor_name) ||
        (typeof offerSettings?.phSupervisorName === "string" &&
          offerSettings.phSupervisorName) ||
        null,
      startDate:
        (typeof offerSettings?.expected_start_date === "string" &&
          offerSettings.expected_start_date) ||
        (typeof offerSettings?.phStartDate === "string" &&
          offerSettings.phStartDate) ||
        resolveDefaultStartDateIso(14),
      employmentClassification: "probationary",
      probationDays: Math.min(
        180,
        Number(
          offerSettings?.probation_days ??
          offerSettings?.phProbationPeriodDays ??
          180
        ) || 180
      ),
      branchName: resolvedBranch.branchName,
      branchAddress: resolvedBranch.branchAddress,
      workSetup,
      workScheduleSummary,
      shiftStart: resolvedShiftStart,
      shiftEnd: resolvedShiftEnd,
      workDays: normalizeWorkDays(resolvedWorkDays).days,
      workDaysPerWeek: resolvedWorkDaysPerWeek,
      monthlyBasicSalary: baseSalary,
      allowances: allowancesList,
      monthlyAllowanceTotal: compTotals.monthlyAllowancesTotal,
      attendanceIncentive: compTotals.attendanceIncentiveAmount,
      performanceBonus: compTotals.performanceBonusAmount,
      thirteenthMonthPay: compPkg.thirteenth_month_pay,
      leaveCreditsSummary: leaveSummary,
      offerNotes:
        typeof offerSettings?.offer_notes === "string"
          ? offerSettings.offer_notes
          : null,
      companyPolicies,
      rolePolicies: mergedRolePolicies,
      hrSignerName: defaultHrSignatoryName || `${tenantName} Human Resources`,
      hrSignerTitle: defaultHrSignatoryTitle || "Authorized HR Signatory",
      hrSignedAt: new Date().toISOString(),
    });

    const folderTenant = resolvedTenantId || "default-tenant";
    const blueprintPath = `${folderTenant}/blueprints/${normalizedJobId}/blueprint-preview.pdf`;

    await ensureContractsBucket(admin);
    let signedUrl: string | null = null;
    if (admin.storage) {
      const { error: upErr } = await admin.storage
        .from(CONTRACTS_BUCKET)
        .upload(blueprintPath, generated.pdfBytes, {
          contentType: "application/pdf",
          upsert: true,
        });

      if (!upErr) {
        const { data: urlData } = await admin.storage
          .from(CONTRACTS_BUCKET)
          .createSignedUrl(blueprintPath, 3600);
        signedUrl = urlData?.signedUrl ?? null;
      }
    }

    if (!signedUrl) {
      const base64Pdf = Buffer.from(generated.pdfBytes).toString("base64");
      signedUrl = `data:application/pdf;base64,${base64Pdf}`;
    }

    return {
      success: true,
      url: signedUrl,
      isSigned: false,
      sha256: generated.sha256,
      fileName: `Offer-Blueprint-${normalizedJobId.slice(0, 8)}.pdf`,
    };
  } catch (error) {
    console.error("[previewJobOfferBlueprintPdfAction] Error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to generate job offer blueprint PDF.",
    };
  }
}

/**
 * Updates a Job Posting's standard Offer Blueprint (compensation, allowances, schedule defaults).
 * Preserves HR Admin governance over Tier 1/Tier 2 policy wording and probation caps.
 */
export async function updateJobOfferBlueprintAction(
  jobId: string,
  payload: JobOfferBlueprintUpdatePayload
): Promise<{
  success: boolean;
  jobPosting?: Record<string, unknown> | null;
  error?: string;
}> {
  try {
    const normalizedJobId = String(jobId ?? "").trim();
    if (!normalizedJobId) {
      return { success: false, error: "Job ID is required." };
    }

    const supabase = await createClient();
    const admin = getAdminClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return { success: false, error: "Unauthorized" };
    }

    const hrSession = await getHrSessionContext().catch(() => null);
    const canDraft = hrSession
      ? canHr(hrSession.hr_role, "offers:draft", hrSession.is_tenant_owner)
      : true;
    const canApproveAndSend = hrSession
      ? canHr(
        hrSession.hr_role,
        "offers:approve_and_send",
        hrSession.is_tenant_owner
      )
      : true;

    if (!canDraft && !canApproveAndSend) {
      return {
        success: false,
        error: "Forbidden: You do not have permission to edit job offer blueprints.",
      };
    }

    const { data: existingJob, error: fetchErr } = await admin
      .from("job_postings")
      .select("*")
      .eq("id", normalizedJobId)
      .maybeSingle<Record<string, unknown>>();

    if (fetchErr || !existingJob) {
      return {
        success: false,
        error: fetchErr?.message ?? "Job posting not found.",
      };
    }

    const existingSettings = ((existingJob.offer_letter_settings ?? {}) ||
      {}) as Record<string, unknown>;

    if (canApproveAndSend && payload.probationDays != null) {
      const probCheck = validateProbationaryPeriodCap({
        employmentStatus: "probationary",
        probationDays: payload.probationDays,
      });
      if (!probCheck.valid) {
        return {
          success: false,
          error: probCheck.error ?? "Invalid probationary period.",
        };
      }
    }

    const basicSalary = Math.max(0, Number(payload.basicSalary) || 0);
    const compPkg = parseCompensationPackage(
      payload.compensationPackage ?? existingSettings.compensation_package,
      existingSettings
    );
    const compTotals = computeCompensationTotals(compPkg, basicSalary);
    const monthlyAllowance =
      payload.monthlyAllowance != null
        ? Math.max(0, Number(payload.monthlyAllowance) || 0)
        : compTotals.monthlyAllowancesTotal;
    const attendanceIncentive =
      payload.attendanceIncentive != null
        ? Math.max(0, Number(payload.attendanceIncentive) || 0)
        : compTotals.attendanceIncentiveAmount;
    const performanceBonus =
      payload.performanceBonus != null
        ? Math.max(0, Number(payload.performanceBonus) || 0)
        : compTotals.performanceBonusAmount;

    const resolvedWorkSetup =
      (typeof payload.workSetup === "string" && payload.workSetup.trim()) ||
      (existingJob.work_setup as string | null) ||
      "onsite";
    const resolvedShiftStart =
      (typeof payload.shiftStart === "string" && payload.shiftStart.trim()) ||
      (existingJob.shift_start as string | null) ||
      "08:00";
    const resolvedShiftEnd =
      (typeof payload.shiftEnd === "string" && payload.shiftEnd.trim()) ||
      (existingJob.shift_end as string | null) ||
      "17:00";
    const resolvedScheduleType = normalizeScheduleType(
      payload.scheduleType ?? existingSettings.schedule_type ?? existingJob.schedule_type
    );
    const rawWorkDays = normalizeShortWorkDays(
      Array.isArray(payload.workDays) && payload.workDays.length > 0
        ? payload.workDays
        : existingJob.work_days
    );
    const resolvedWorkDays =
      rawWorkDays.length > 0 ? rawWorkDays : ["Mon", "Tue", "Wed", "Thu", "Fri"];
    const resolvedWorkDaysPerWeek = clampWorkDaysPerWeek(
      payload.workDaysPerWeek ?? existingSettings.work_days_per_week,
      resolvedWorkDays.length
    );
    const resolvedRestDaysPolicy = normalizeRestDaysPolicy(
      payload.restDaysPolicy ??
      existingSettings.rest_days_policy ??
      existingJob.rest_days_type,
      resolvedScheduleType
    );
    const resolvedShiftRotationPattern = normalizeShiftRotationPattern(
      payload.shiftRotationPattern ?? existingSettings.shift_rotation_pattern,
      resolvedScheduleType
    );

    const nextSettings: Record<string, unknown> = {
      ...existingSettings,
      phMonthlyBasicSalary: basicSalary,
      monthly_allowance: monthlyAllowance,
      phMonthlyAllowance: monthlyAllowance,
      attendance_incentive: attendanceIncentive,
      phAttendanceIncentive: attendanceIncentive,
      performance_bonus: performanceBonus,
      compensation_package: compPkg,
      department:
        payload.department !== undefined
          ? payload.department
          : existingSettings.department ?? existingSettings.phDepartment ?? null,
      expected_start_date:
        payload.expectedStartDate !== undefined
          ? payload.expectedStartDate
          : existingSettings.expected_start_date ?? existingSettings.phStartDate ?? null,
      work_location_id:
        payload.workLocationId !== undefined
          ? payload.workLocationId
          : existingJob.work_location_id ?? existingSettings.work_location_id ?? null,
      schedule_type: resolvedScheduleType,
      work_days_per_week: resolvedWorkDaysPerWeek,
      rest_days_policy: resolvedRestDaysPolicy,
      shift_rotation_pattern: resolvedShiftRotationPattern,
      shift_start: resolvedShiftStart,
      shift_end: resolvedShiftEnd,
      work_days: resolvedWorkDays,
      offer_notes:
        payload.offerNotes !== undefined
          ? payload.offerNotes
          : existingSettings.offer_notes ?? null,
      offer_validity_days: clampOfferValidityDays(
        payload.offerValidityDays ??
        existingJob.offer_validity_days ??
        existingSettings.offer_validity_days
      ),
    };

    const resolvedValidityDays = clampOfferValidityDays(
      payload.offerValidityDays ??
      existingJob.offer_validity_days ??
      existingSettings.offer_validity_days
    );

    const updateFields: Record<string, unknown> = {
      salary_min:
        payload.salaryMin !== undefined
          ? payload.salaryMin
          : basicSalary > 0
            ? basicSalary
            : existingJob.salary_min ?? null,
      salary_max:
        payload.salaryMax !== undefined
          ? payload.salaryMax
          : existingJob.salary_max ?? null,
      work_setup: resolvedWorkSetup,
      work_mode: resolvedWorkSetup.toLowerCase(),
      work_location_id:
        payload.workLocationId !== undefined
          ? payload.workLocationId
          : existingJob.work_location_id ?? null,
      shift_start: resolvedShiftStart,
      shift_end: resolvedShiftEnd,
      work_days: resolvedWorkDays,
      schedule_type: resolvedScheduleType,
      rest_days_type: resolvedRestDaysPolicy,
      offer_validity_days: resolvedValidityDays,
      offer_letter_settings: nextSettings,
      updated_at: new Date().toISOString(),
    };

    // HR Admin governance: only approvers may modify Tier 2 role_policies, policy_tag_ids, and probation_days
    if (canApproveAndSend) {
      if (payload.probationDays != null) {
        const cappedProb = Math.min(180, Math.max(0, Number(payload.probationDays) || 0));
        nextSettings.probation_days = cappedProb;
        nextSettings.phProbationPeriodDays = cappedProb;
      }
      if (payload.rolePolicies) {
        const normalizedRole = normalizeRolePolicies(payload.rolePolicies);
        nextSettings.role_policies = normalizedRole;
        updateFields.role_policies = normalizedRole;
      }
      if (Array.isArray(payload.policyTagIds)) {
        nextSettings.policy_tag_ids = payload.policyTagIds;
        updateFields.policy_tag_ids = payload.policyTagIds;
      }
    }

    const { data: updatedJob, error: updateErr } = await admin
      .from("job_postings")
      .update(updateFields)
      .eq("id", normalizedJobId)
      .select()
      .maybeSingle<Record<string, unknown>>();

    if (updateErr) {
      return {
        success: false,
        error: updateErr.message || "Failed to update job offer blueprint.",
      };
    }

    revalidatePath("/hr/offers");
    revalidatePath(`/hr/offers/blueprint/${normalizedJobId}`);
    revalidatePath("/hr/jobs");

    return {
      success: true,
      jobPosting: updatedJob ?? { ...existingJob, ...updateFields },
    };
  } catch (error) {
    console.error("[updateJobOfferBlueprintAction] Error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to update job offer blueprint.",
    };
  }
}

/**
 * Saves draft edits to an offer only when it is not yet issued (DRAFT / PENDING_APPROVAL).
 * Enforces immutability for SENT, CANDIDATE_SIGNED, FULLY_SIGNED, and EXPIRED offers.
 */
export async function saveJobOfferDraftAction(
  offerId: string,
  updates: Record<string, unknown>
): Promise<{ success: boolean; offer?: Record<string, unknown> | null; error?: string }> {
  try {
    const normalizedId = String(offerId ?? "").trim();
    if (!normalizedId) {
      return { success: false, error: "Offer ID is required." };
    }

    const ctx = await getHrSessionContext();
    if (!ctx) {
      return { success: false, error: "Unauthorized" };
    }

    const admin = getAdminClient();
    const { data: existing } = await admin
      .from("job_offers")
      .select("id, status")
      .eq("id", normalizedId)
      .maybeSingle<{ id: string; status?: string | null }>();

    if (!existing) {
      return { success: false, error: "Job offer not found." };
    }

    const statusUpper = String(existing.status ?? "").trim().toUpperCase();
    if (IMMUTABLE_ISSUED_OFFER_STATUSES.has(statusUpper)) {
      return {
        success: false,
        error:
          "Issued Contract Locked — Any adjustments require an HR Admin–approved Revision (v2).",
      };
    }

    const { data, error } = await admin
      .from("job_offers")
      .update({
        ...updates,
        updated_at: new Date().toISOString(),
      })
      .eq("id", normalizedId)
      .select()
      .maybeSingle<Record<string, unknown>>();

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true, offer: data };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to save offer draft.",
    };
  }
}

/**
 * Creates a PENDING_APPROVAL v2 revision draft linked to an issued offer (`parent_offer_id`),
 * without mutating v1 in-place, and notifies HR Admin (`portal_scope: 'hr'`).
 */
export async function createRevisionDraftAction(input: {
  parentOfferId: string;
  proposedSalary?: number | null;
  proposedStartDate?: string | null;
  proposedWorkSetup?: string | null;
  proposedMonthlyAllowance?: number | null;
  notes?: string | null;
}): Promise<{
  success: boolean;
  revisionOfferId?: string;
  version?: number;
  error?: string;
}> {
  try {
    const ctx = await getHrSessionContext();
    if (!ctx || !ctx.tenant_id) {
      return { success: false, error: "Unauthorized" };
    }

    const canDraft =
      ctx.hr_role === "hr_admin" ||
      ctx.hr_role === "hr_generalist" ||
      ctx.hr_role === "recruiter" ||
      Boolean(ctx.is_tenant_owner);
    if (!canDraft) {
      return { success: false, error: "Forbidden" };
    }

    const admin = getAdminClient();
    const { data: parentOffer, error: parentErr } = await admin
      .from("job_offers")
      .select("*")
      .eq("id", input.parentOfferId)
      .maybeSingle<Record<string, unknown>>();

    if (parentErr || !parentOffer) {
      return { success: false, error: parentErr?.message || "Parent offer not found." };
    }

    const parentMeta =
      parentOffer.job_metadata && typeof parentOffer.job_metadata === "object"
        ? (parentOffer.job_metadata as Record<string, unknown>)
        : {};
    const parentPkg =
      parentOffer.financial_package && typeof parentOffer.financial_package === "object"
        ? (parentOffer.financial_package as Record<string, unknown>)
        : {};

    const nextVersion = (Number(parentOffer.version_id ?? 1) || 1) + 1;
    const nextSalary =
      input.proposedSalary != null && Number.isFinite(Number(input.proposedSalary))
        ? Number(input.proposedSalary)
        : Number(parentOffer.salary ?? parentOffer.base_salary ?? 0) || 0;
    const nextStartDate =
      input.proposedStartDate?.trim() ||
      (typeof parentOffer.start_date === "string" ? parentOffer.start_date : null);
    const nextWorkSetup =
      input.proposedWorkSetup?.trim() ||
      (typeof parentOffer.work_setup === "string" ? parentOffer.work_setup : "onsite");
    const nextAllowance =
      input.proposedMonthlyAllowance != null &&
        Number.isFinite(Number(input.proposedMonthlyAllowance))
        ? Number(input.proposedMonthlyAllowance)
        : Number(parentOffer.monthly_allowance ?? parentMeta.monthly_allowance ?? 0) || 0;

    const nowIso = new Date().toISOString();
    const revisionMeta: Record<string, unknown> = {
      ...parentMeta,
      base_salary: nextSalary,
      monthly_allowance: nextAllowance,
      start_date: nextStartDate,
      expected_start_date: nextStartDate,
      approval_status: "pending_approval",
      revision_diff: {
        parent_offer_id: parentOffer.id,
        previous_salary: parentOffer.salary ?? null,
        proposed_salary: nextSalary,
        previous_allowance: parentOffer.monthly_allowance ?? parentMeta.monthly_allowance ?? 0,
        proposed_allowance: nextAllowance,
        previous_start_date: parentOffer.start_date ?? null,
        proposed_start_date: nextStartDate,
        previous_work_setup: parentOffer.work_setup ?? parentOffer.work_mode ?? null,
        proposed_work_setup: nextWorkSetup,
        notes: input.notes?.trim() || null,
        submitted_by: ctx.id,
        submitted_at: nowIso,
      },
    };

    const insertPayload: Record<string, unknown> = {
      application_id: parentOffer.application_id,
      job_id: parentOffer.job_id,
      tenant_id: parentOffer.tenant_id ?? ctx.tenant_id,
      hr_id: ctx.id,
      created_by: ctx.id,
      parent_offer_id: parentOffer.id,
      version_id: nextVersion,
      is_active: false,
      status: "PENDING_APPROVAL",
      approval_status: "pending_approval",
      requires_hr_approval: true,
      salary: nextSalary,
      base_salary: nextSalary,
      monthly_allowance: nextAllowance,
      attendance_incentive: parentOffer.attendance_incentive ?? 0,
      start_date: nextStartDate,
      work_setup: nextWorkSetup,
      work_mode: nextWorkSetup.toLowerCase(),
      work_location_id: parentOffer.work_location_id ?? null,
      department: parentOffer.department ?? null,
      probation_days: parentOffer.probation_days ?? 180,
      shift_start: parentOffer.shift_start ?? "08:00",
      shift_end: parentOffer.shift_end ?? "17:00",
      work_days: parentOffer.work_days ?? ["Mon", "Tue", "Wed", "Thu", "Fri"],
      offer_validity_days: parentOffer.offer_validity_days ?? 7,
      financial_package: {
        ...parentPkg,
        offered_salary: nextSalary,
        monthly_allowance: nextAllowance,
      },
      job_metadata: revisionMeta,
      updated_at: nowIso,
    };

    const { data: createdRev, error: insErr } = await admin
      .from("job_offers")
      .insert(insertPayload)
      .select("id")
      .maybeSingle<{ id: string }>();

    if (insErr || !createdRev) {
      return {
        success: false,
        error: insErr?.message || "Failed to create revision draft.",
      };
    }

    const { data: hrAdmins } = await admin
      .from("profiles")
      .select("id")
      .eq("tenant_id", ctx.tenant_id)
      .eq("hr_role", "hr_admin");

    for (const row of hrAdmins ?? []) {
      const adminId = typeof row.id === "string" ? row.id : null;
      if (!adminId || adminId === ctx.id) continue;
      await sendNotification({
        recipientId: adminId,
        senderId: ctx.id,
        type: "offer_letter",
        portalScope: "hr",
        title: `Offer Revision v${nextVersion} Pending HR Admin Approval`,
        body: `A revised offer (v${nextVersion}) was submitted for HR Admin approval.`,
        actionUrl: `/hr/offers/${parentOffer.application_id}`,
        actionName: "createRevisionDraftAction",
      });
    }

    revalidatePath("/hr/offers");
    revalidatePath(`/hr/offers/${parentOffer.application_id}`);

    return {
      success: true,
      revisionOfferId: createdRev.id,
      version: nextVersion,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to create revision draft.",
    };
  }
}

/**
 * Strictly HR Admin–only: Approves and sends a PENDING_APPROVAL v2 revision,
 * supersedes v1 (WITHDRAWN / is_active = false), activates v2 (SENT / is_active = true),
 * computes fresh expires_at, regenerates the 7-section contract PDF, and notifies
 * both the candidate and the job's recruiter.
 */
export async function approveAndSendRevisionAction(
  revisionOfferId: string
): Promise<{
  success: boolean;
  offerId?: string;
  expiresAt?: string;
  error?: string;
}> {
  try {
    const normalizedId = String(revisionOfferId ?? "").trim();
    if (!normalizedId) {
      return { success: false, error: "Revision Offer ID is required." };
    }

    const ctx = await getHrSessionContext();
    if (!ctx || !ctx.tenant_id) {
      return { success: false, error: "Unauthorized" };
    }

    if (ctx.hr_role !== "hr_admin") {
      return {
        success: false,
        error:
          "Forbidden: Only HR Admin can approve and re-issue revised job offers",
      };
    }

    const admin = getAdminClient();
    const { data: revOffer, error: revErr } = await admin
      .from("job_offers")
      .select("*")
      .eq("id", normalizedId)
      .maybeSingle<Record<string, unknown>>();

    if (revErr || !revOffer) {
      return { success: false, error: revErr?.message || "Revision offer not found." };
    }

    const applicationId = String(revOffer.application_id ?? "");
    const { data: application } = await admin
      .from("job_applications")
      .select(
        "id, applicant_id, job_id, profiles!job_applications_applicant_id_fkey(first_name, last_name, email, address, city)"
      )
      .eq("id", applicationId)
      .maybeSingle();

    const jobId = String(revOffer.job_id ?? application?.job_id ?? "");
    const { data: jobPosting } = jobId
      ? await admin
        .from("job_postings")
        .select("*")
        .eq("id", jobId)
        .maybeSingle<Record<string, unknown>>()
      : { data: null };

    const resolvedTenantId =
      (revOffer.tenant_id as string | null) ??
      (jobPosting?.tenant_id as string | null) ??
      ctx.tenant_id;

    const { data: tenantRow } = resolvedTenantId
      ? await admin
        .from("tenants")
        .select("*")
        .eq("id", resolvedTenantId)
        .maybeSingle<Record<string, unknown>>()
      : { data: null };

    const tenantName =
      (typeof tenantRow?.name === "string" && tenantRow.name.trim()) ||
      "Kayod Organization";
    const tenantAddress =
      (typeof tenantRow?.address === "string" && tenantRow.address.trim()) ||
      null;

    const revMeta =
      revOffer.job_metadata && typeof revOffer.job_metadata === "object"
        ? (revOffer.job_metadata as Record<string, unknown>)
        : {};

    const validityDays = clampOfferValidityDays(
      revOffer.offer_validity_days ??
      jobPosting?.offer_validity_days ??
      revMeta.offer_validity_days
    );
    const expiresAtIso = computeOfferExpiresAtPht(validityDays);
    const nowIso = new Date().toISOString();

    const rawCandProf = Array.isArray(application?.profiles)
      ? application.profiles[0]
      : application?.profiles;
    const candProf = (rawCandProf ?? null) as {
      first_name?: string | null;
      last_name?: string | null;
      email?: string | null;
      address?: string | null;
      city?: string | null;
    } | null;
    const candidateName =
      [candProf?.first_name, candProf?.last_name]
        .filter(Boolean)
        .join(" ")
        .trim() || "Candidate";
    const jobTitle =
      (typeof revMeta.job_title === "string" && revMeta.job_title.trim()) ||
      (typeof jobPosting?.title === "string" && jobPosting.title.trim()) ||
      "Employment Position";
    const workSetup =
      (typeof revOffer.work_setup === "string" && revOffer.work_setup) ||
      (typeof revOffer.work_mode === "string" && revOffer.work_mode) ||
      "onsite";

    const resolvedBranch = await resolveHumanReadableOfficeBranch({
      admin,
      branchId: (revOffer.work_location_id as string | null) ?? null,
      fallbackLocationText: (jobPosting?.location as string | null) ?? null,
      workSetup,
    });

    const offeredSalary = Number(
      revOffer.salary ?? revOffer.base_salary ?? revMeta.base_salary ?? 0
    );
    const compPkg = parseCompensationPackage(revMeta.compensation_package, revMeta);
    const compTotals = computeCompensationTotals(compPkg, offeredSalary);
    const resolvedLeave = resolveLeavePolicyFromSources(revOffer, {
      ...(jobPosting ?? {}),
      ...revMeta,
    });

    const companyPoliciesSnapshot = normalizeCompanyPolicies(
      revOffer.company_policies_snapshot ??
      revMeta.company_policies_snapshot ??
      tenantRow?.company_policies
    );
    const rolePoliciesSnapshot = normalizeRolePolicies(
      revOffer.role_policies_snapshot ??
      revMeta.role_policies_snapshot ??
      jobPosting?.role_policies
    );

    const generatedPdf = await generatePhilippineJobOfferPdf({
      offerId: normalizedId,
      companyName: tenantName,
      companyAddress: tenantAddress ?? resolvedBranch.branchAddress,
      candidateName,
      candidateEmail: candProf?.email?.trim() || null,
      candidateAddress:
        [candProf?.address, candProf?.city].filter(Boolean).join(", ").trim() ||
        null,
      position: jobTitle,
      department:
        (typeof revOffer.department === "string" && revOffer.department.trim()) ||
        "General Operations",
      startDate:
        (typeof revOffer.start_date === "string" && revOffer.start_date) ||
        nowIso.split("T")[0],
      probationDays: Number(revOffer.probation_days ?? 180) || 180,
      branchName: resolvedBranch.branchName,
      branchAddress: resolvedBranch.branchAddress,
      workSetup,
      shiftStart:
        (typeof revOffer.shift_start === "string" && revOffer.shift_start) ||
        "08:00",
      shiftEnd:
        (typeof revOffer.shift_end === "string" && revOffer.shift_end) ||
        "17:00",
      workDays: normalizeWorkDays(revOffer.work_days).days,
      workDaysPerWeek: normalizeWorkDays(revOffer.work_days).count,
      monthlyBasicSalary: offeredSalary,
      allowances: compTotals.itemizedAllowances.map((item) => ({
        label: item.label,
        amount: item.amount,
        cadence: "per month (BIR De Minimis)",
      })),
      monthlyAllowanceTotal: compTotals.monthlyAllowancesTotal,
      attendanceIncentive: compTotals.attendanceIncentiveAmount,
      performanceBonus: compTotals.performanceBonusAmount,
      thirteenthMonthPay: compPkg.thirteenth_month_pay,
      leaveCreditsSummary: formatLeaveCreditsDisplay(resolvedLeave),
      companyPolicies: companyPoliciesSnapshot,
      rolePolicies: rolePoliciesSnapshot,
      hrSignerName:
        companyPoliciesSnapshot.default_hr_signatory_name ||
        `${tenantName} Human Resources`,
      hrSignerTitle:
        companyPoliciesSnapshot.default_hr_signatory_title ||
        "Authorized HR Signatory",
      hrSignedAt: nowIso,
      hrCountersignedAt: null,
      hrSignatureBytes: null,
      expiresAt: expiresAtIso,
    });

    const folderTenant = resolvedTenantId || "default-tenant";
    const contractPdfPath = `${folderTenant}/${normalizedId}/offer-draft.pdf`;
    await ensureContractsBucket(admin);
    try {
      if (admin.storage) {
        await admin.storage
          .from(CONTRACTS_BUCKET)
          .upload(contractPdfPath, generatedPdf.pdfBytes, {
            contentType: "application/pdf",
            upsert: true,
          });
      }
    } catch {
      // Non-fatal in tests
    }

    // 1. Supersede v1 (and any prior active offer for this application)
    await admin
      .from("job_offers")
      .update({
        status: "WITHDRAWN",
        is_active: false,
        updated_at: nowIso,
      })
      .eq("application_id", applicationId)
      .neq("id", normalizedId);

    // 2. Activate v2
    const updatedMeta: Record<string, unknown> = {
      ...revMeta,
      approval_status: "approved",
      approved_by: ctx.id,
      approved_at: nowIso,
      expires_at: expiresAtIso,
      offer_validity_days: validityDays,
      contract_pdf_path: contractPdfPath,
      contract_sha256: generatedPdf.sha256,
    };

    const { error: actErr } = await admin
      .from("job_offers")
      .update({
        status: "SENT",
        is_active: true,
        approval_status: "approved",
        expires_at: expiresAtIso,
        offer_validity_days: validityDays,
        contract_pdf_path: contractPdfPath,
        contract_sha256: generatedPdf.sha256,
        job_metadata: updatedMeta,
        updated_at: nowIso,
      })
      .eq("id", normalizedId);

    if (actErr) {
      return { success: false, error: actErr.message };
    }

    // Resolve pending negotiation rows
    try {
      await admin
        .from("job_offer_negotiations")
        .update({
          status: "approved",
          resolved_by: ctx.id,
          resolved_at: nowIso,
        })
        .eq("application_id", applicationId)
        .eq("status", "pending");
    } catch {
      // Best effort
    }

    if (application?.applicant_id) {
      await sendNotification({
        recipientId: application.applicant_id,
        senderId: ctx.id,
        type: "offer_letter",
        portalScope: "applicant",
        title: `Revised Job Offer Issued: ${jobTitle}`,
        body: `${tenantName} approved and issued your revised employment offer for ${jobTitle}. Valid until ${formatOfferExpirationPht(expiresAtIso)}.`,
        actionUrl: `/applicant/offer/${applicationId}`,
        actionName: "approveAndSendRevisionAction",
      });
    }

    const recruiterId =
      (typeof jobPosting?.created_by === "string" && jobPosting.created_by) ||
      (typeof revOffer.created_by === "string" && revOffer.created_by) ||
      null;
    if (recruiterId && recruiterId !== ctx.id) {
      await sendNotification({
        recipientId: recruiterId,
        senderId: ctx.id,
        type: "offer_letter",
        portalScope: "hr",
        title: `Revised Offer Sent: ${candidateName} (${jobTitle})`,
        body: `HR Admin approved and sent the revised offer (v${revOffer.version_id ?? 2}) to ${candidateName}.`,
        actionUrl: `/hr/offers/${applicationId}`,
        actionName: "approveAndSendRevisionAction",
      });
    }

    revalidatePath("/hr/offers");
    revalidatePath(`/hr/offers/${applicationId}`);
    revalidatePath(`/hr/offers/${normalizedId}`);
    revalidatePath("/hr/applicants");
    revalidatePath(`/applicant/offer/${applicationId}`);
    revalidatePath(`/applicant/applications/${applicationId}`);

    return {
      success: true,
      offerId: normalizedId,
      expiresAt: expiresAtIso,
    };
  } catch (err) {
    return {
      success: false,
      error:
        err instanceof Error ? err.message : "Failed to approve and send revision.",
    };
  }
}

/**
 * HR Admin–only: Declines a pending revision request / v2 draft and keeps v1 active in SENT status.
 */
export async function declineRevisionKeepV1Action(
  applicationId: string,
  reason?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const ctx = await getHrSessionContext();
    if (!ctx || !ctx.tenant_id) {
      return { success: false, error: "Unauthorized" };
    }
    if (ctx.hr_role !== "hr_admin") {
      return {
        success: false,
        error: "Forbidden: Only HR Admin can decline offer revisions.",
      };
    }

    const admin = getAdminClient();
    const nowIso = new Date().toISOString();

    await admin
      .from("job_offers")
      .update({
        status: "WITHDRAWN",
        is_active: false,
        updated_at: nowIso,
      })
      .eq("application_id", applicationId)
      .eq("status", "PENDING_APPROVAL");

    await admin
      .from("job_offer_negotiations")
      .update({
        status: "rejected",
        hr_comment: reason?.trim() || "Original offer terms maintained.",
        resolved_by: ctx.id,
        resolved_at: nowIso,
      })
      .eq("application_id", applicationId)
      .eq("status", "pending");

    const { data: appRow } = await admin
      .from("job_applications")
      .select("applicant_id")
      .eq("id", applicationId)
      .maybeSingle<{ applicant_id?: string | null }>();

    if (appRow?.applicant_id) {
      await sendNotification({
        recipientId: appRow.applicant_id,
        senderId: ctx.id,
        type: "offer_letter",
        portalScope: "applicant",
        title: "Offer Revision Declined — Original Offer Remains Active",
        body:
          reason?.trim() ||
          "HR Admin maintained the original job offer terms. You may review and e-sign the active offer.",
        actionUrl: `/applicant/offer/${applicationId}`,
        actionName: "declineRevisionKeepV1Action",
      });
    }

    revalidatePath("/hr/offers");
    revalidatePath(`/hr/offers/${applicationId}`);
    revalidatePath(`/applicant/offer/${applicationId}`);

    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to decline revision.",
    };
  }
}
