"use server";

import { isHRRole } from "@/lib/roles";
import {
  resolveHrNotificationRecipients,
  sendNotification,
  sendNotifications,
} from "@/lib/notifications";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import type {
  EmployeeOnboardingProgress,
  OnboardingDocumentRequirement,
  EmployeeOnboardingDocument,
  OnboardingDocumentItem,
  OnboardingDocumentStatus,
} from "@/lib/types";

export interface ActionResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

const DEFAULT_TENANT_ID = "00000000-0000-0000-0000-000000000001";
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB
const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/jpg",
];

/**
 * Returns the list of document requirements joined with submitted document records,
 * overall completion percentage, and itemized status counts.
 */
export async function getEmployeeOnboardingProgress(
  employeeId?: string
): Promise<ActionResult<EmployeeOnboardingProgress>> {
  const supabase = await createClient();
  const admin = getAdminClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Not authenticated" };
  }

  let targetEmployee: any = null;

  if (employeeId) {
    const { data: emp } = await admin
      .from("employees")
      .select("*, profiles ( first_name, last_name, email )")
      .eq("id", employeeId)
      .maybeSingle();

    if (!emp) {
      return { success: false, error: "Employee record not found" };
    }

    if (emp.profile_id !== user.id) {
      const { data: callerProfile } = await admin
        .from("profiles")
        .select("role, tenant_id")
        .eq("id", user.id)
        .maybeSingle<{ role?: string | null; tenant_id?: string | null }>();

      const isSameTenantHr =
        isHRRole(callerProfile?.role) &&
        Boolean(callerProfile?.tenant_id && emp.tenant_id && callerProfile.tenant_id === emp.tenant_id);

      if (!isSameTenantHr) {
        return { success: false, error: "Forbidden" };
      }
    }

    targetEmployee = emp;
  } else {
    // Resolve logged in user's employee record
    const { data: emp } = await admin
      .from("employees")
      .select("*, profiles ( first_name, last_name, email )")
      .eq("profile_id", user.id)
      .maybeSingle();
    targetEmployee = emp;
  }

  if (!targetEmployee) {
    return { success: false, error: "Employee record not found" };
  }

  const tenantId = targetEmployee.tenant_id || DEFAULT_TENANT_ID;

  // 1. Fetch document requirements for this tenant (or default tenant fallback)
  let { data: requirements } = await admin
    .from("onboarding_document_requirements")
    .select("*")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });

  if (!requirements || requirements.length === 0) {
    const { data: defaultReqs } = await admin
      .from("onboarding_document_requirements")
      .select("*")
      .eq("tenant_id", DEFAULT_TENANT_ID)
      .order("created_at", { ascending: true });

    requirements = defaultReqs || [];
  }

  // 2. Fetch submitted onboarding documents for this employee
  const { data: submittedDocs } = await admin
    .from("employee_onboarding_documents")
    .select("*")
    .eq("employee_id", targetEmployee.id);

  const docsMap = new Map<string, EmployeeOnboardingDocument>();
  if (submittedDocs) {
    for (const doc of submittedDocs) {
      docsMap.set(doc.requirement_id, doc as EmployeeOnboardingDocument);
    }
  }

  const items: OnboardingDocumentItem[] = (requirements || []).map((req) => {
    const doc = docsMap.get(req.id) || null;
    const status: OnboardingDocumentStatus = doc
      ? (doc.status as OnboardingDocumentStatus)
      : "pending";

    return {
      requirement: req as OnboardingDocumentRequirement,
      document: doc,
      status,
    };
  });

  const counts = {
    pending: 0,
    submitted: 0,
    approved: 0,
    rejected: 0,
  };

  for (const item of items) {
    counts[item.status] = (counts[item.status] || 0) + 1;
  }

  const totalRequirements = items.length;
  const approvedCount = counts.approved;
  const completionPercentage =
    totalRequirements > 0
      ? Math.round((approvedCount / totalRequirements) * 100)
      : 0;

  return {
    success: true,
    data: {
      items,
      completionPercentage,
      totalRequirements,
      approvedCount,
      counts,
      employee: targetEmployee,
    },
  };
}

/**
 * Validates file size (Max 5 MB) & MIME type, uploads to Supabase Storage bucket `employee-documents`,
 * inserts/updates `employee_onboarding_documents` setting status = 'submitted',
 * and revalidates relevant portal paths.
 */
export async function uploadOnboardingDocument(
  formData: FormData
): Promise<ActionResult<EmployeeOnboardingDocument>> {
  const supabase = await createClient();
  const admin = getAdminClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Not authenticated" };
  }

  const requirementId = formData.get("requirement_id") as string;
  const requirementCode = (formData.get("requirement_code") as string) || "doc";
  const explicitEmployeeId = formData.get("employee_id") as string | null;
  const file = formData.get("file") as File | null;

  if (!file) {
    return { success: false, error: "No file uploaded" };
  }

  if (!requirementId) {
    return { success: false, error: "Requirement ID is required" };
  }

  // 1. File size validation (Max 5 MB)
  if (file.size > MAX_FILE_SIZE) {
    return { success: false, error: "File size exceeds maximum limit of 5 MB" };
  }

  // 2. MIME type validation (application/pdf, image/jpeg, image/png)
  const fileMime = file.type?.toLowerCase();
  if (!fileMime || !ALLOWED_MIME_TYPES.includes(fileMime)) {
    return {
      success: false,
      error: "Invalid file type. Only PDF, JPEG, and PNG files are allowed.",
    };
  }

  // 3. Resolve target employee with strict ownership / tenant HR check
  let targetEmployee: any = null;
  if (explicitEmployeeId) {
    const { data: emp } = await admin
      .from("employees")
      .select("id, tenant_id, profile_id")
      .eq("id", explicitEmployeeId)
      .maybeSingle();

    if (!emp) {
      return { success: false, error: "Employee record not found" };
    }

    if (emp.profile_id !== user.id) {
      const { data: callerProfile } = await admin
        .from("profiles")
        .select("role, tenant_id")
        .eq("id", user.id)
        .maybeSingle<{ role?: string | null; tenant_id?: string | null }>();

      const isSameTenantHr =
        isHRRole(callerProfile?.role) &&
        Boolean(callerProfile?.tenant_id && emp.tenant_id && callerProfile.tenant_id === emp.tenant_id);

      if (!isSameTenantHr) {
        return { success: false, error: "Forbidden" };
      }
    }

    targetEmployee = emp;
  } else {
    const { data: emp } = await admin
      .from("employees")
      .select("id, tenant_id, profile_id")
      .eq("profile_id", user.id)
      .maybeSingle();
    targetEmployee = emp;
  }

  if (!targetEmployee) {
    return { success: false, error: "Employee record not found" };
  }

  const tenantId = targetEmployee.tenant_id || DEFAULT_TENANT_ID;
  const employeeId = targetEmployee.id;

  // Derive file extension
  let ext = "pdf";
  if (fileMime.includes("png")) ext = "png";
  else if (fileMime.includes("jpeg") || fileMime.includes("jpg")) ext = "jpg";
  else if (file.name.includes(".")) ext = file.name.split(".").pop() || "pdf";

  const sanitizedCode = requirementCode.toLowerCase().replace(/[^a-z0-9_]/g, "_");
  const timestamp = Date.now();
  const filePath = `${tenantId}/${employeeId}/${sanitizedCode}_${timestamp}.${ext}`;

  try {
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Upload to employee-documents bucket
    const { error: uploadErr } = await admin.storage
      .from("employee-documents")
      .upload(filePath, buffer, {
        contentType: file.type,
        upsert: true,
      });

    if (uploadErr) {
      console.error("Storage upload error:", uploadErr);
      return {
        success: false,
        error: `Failed to upload file to storage: ${uploadErr.message}`,
      };
    }

    // Upsert database record in employee_onboarding_documents
    const docPayload = {
      tenant_id: tenantId,
      employee_id: employeeId,
      requirement_id: requirementId,
      file_path: filePath,
      file_name: file.name,
      file_size_bytes: file.size,
      mime_type: file.type,
      status: "submitted",
      rejection_reason: null,
      reviewed_by: null,
      reviewed_at: null,
      updated_at: new Date().toISOString(),
    };

    const { data: insertedDoc, error: dbErr } = await admin
      .from("employee_onboarding_documents")
      .upsert(docPayload, { onConflict: "employee_id, requirement_id" })
      .select("*")
      .single();

    if (dbErr) {
      console.error("DB upsert error:", dbErr);
      return {
        success: false,
        error: `Failed to record document metadata: ${dbErr.message}`,
      };
    }

    try {
      const recipientIds = await resolveHrNotificationRecipients({
        tenantId,
        domain: "employee_relations",
        excludeUserId: user.id,
      });
      if (recipientIds.length > 0) {
        await sendNotifications(
          recipientIds.map((recipientId) => ({
            recipientId,
            senderId: user.id,
            type: "general",
            portalScope: "hr",
            title: "Onboarding Document Uploaded",
            body: `An employee uploaded an onboarding document (${file.name}) for review.`,
            actionUrl: `/hr/employees/${employeeId}`,
          })),
          "uploadOnboardingDocument"
        );
      }
    } catch (notifyErr) {
      console.error("uploadOnboardingDocument: HR notification warning:", notifyErr);
    }

    revalidatePath("/employee/onboarding");
    revalidatePath(`/hr/employees/${employeeId}`);

    return {
      success: true,
      message: "Document uploaded successfully",
      data: insertedDoc as EmployeeOnboardingDocument,
    };
  } catch (error) {
    console.error("Upload error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "An unknown error occurred during document upload",
    };
  }
}

/**
 * HR-only action to approve or reject a submitted document with an optional rejection reason.
 */
export async function reviewOnboardingDocument(
  documentId: string,
  status: "approved" | "rejected",
  reason?: string
): Promise<ActionResult<EmployeeOnboardingDocument>> {
  const supabase = await createClient();
  const admin = getAdminClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Not authenticated" };
  }

  // Check HR role & tenant scope
  const { data: hrProfile } = await supabase
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .single<{ role?: string | null; tenant_id?: string | null }>();

  const isHR = isHRRole(hrProfile?.role);
  if (!isHR || !hrProfile?.tenant_id) {
    return {
      success: false,
      error: "Forbidden: Only HR personnel can review onboarding documents",
    };
  }

  const sanitizedReason = typeof reason === "string" ? reason.trim().slice(0, 1000) : undefined;

  try {
    const reviewData = {
      status,
      rejection_reason: status === "rejected" ? sanitizedReason || "Document rejected by HR" : null,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { data: updatedDoc, error: updateErr } = await admin
      .from("employee_onboarding_documents")
      .update(reviewData)
      .eq("id", documentId)
      .eq("tenant_id", hrProfile.tenant_id)
      .select("*")
      .single();

    if (updateErr || !updatedDoc) {
      return {
        success: false,
        error: `Failed to update document status: ${updateErr?.message || "Document not found"}`,
      };
    }

    if (status === "rejected" && updatedDoc.employee_id) {
      const [{ data: empRow }, { data: reqRow }] = await Promise.all([
        admin
          .from("employees")
          .select("profile_id")
          .eq("id", updatedDoc.employee_id)
          .maybeSingle(),
        admin
          .from("onboarding_document_requirements")
          .select("document_name")
          .eq("id", updatedDoc.requirement_id)
          .maybeSingle(),
      ]);

      if (empRow?.profile_id) {
        const docName = reqRow?.document_name || "Onboarding document";
        await sendNotification({
          recipientId: empRow.profile_id,
          type: "onboarding_document_rejected",
          title: `${docName} requires re-upload`,
          body: `Your ${docName} submission was rejected: ${reviewData.rejection_reason}. Please upload a new copy.`,
          actionUrl: "/employee/onboarding",
          senderId: user.id,
          portalScope: "employee",
          metadata: {
            document_id: updatedDoc.id,
            requirement_id: updatedDoc.requirement_id,
            employee_id: updatedDoc.employee_id,
          },
        });
      }
    }

    revalidatePath("/employee/onboarding");
    revalidatePath(`/hr/employees/${updatedDoc.employee_id}`);
    revalidatePath("/hr/applicants");

    return {
      success: true,
      message: `Document successfully ${status}`,
      data: updatedDoc as EmployeeOnboardingDocument,
    };
  } catch (error) {
    console.error("Review error:", error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Failed to review onboarding document",
    };
  }
}

/**
 * Generates a short-lived Supabase Storage signed URL (15-minute expiry) for safe document viewing.
 */
export async function getSignedDocumentUrl(
  filePath: string
): Promise<ActionResult<string>> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Not authenticated" };
  }

  const trimmedPath = typeof filePath === "string" ? filePath.trim() : "";
  if (!trimmedPath || trimmedPath.includes("..") || trimmedPath.startsWith("/")) {
    return { success: false, error: "Invalid file path" };
  }

  const admin = getAdminClient();

  // Verify the filePath corresponds to an onboarding document owned by the caller or their HR tenant
  const [{ data: callerProfile }, { data: docRow }] = await Promise.all([
    admin
      .from("profiles")
      .select("role, tenant_id")
      .eq("id", user.id)
      .maybeSingle<{ role?: string | null; tenant_id?: string | null }>(),
    admin
      .from("employee_onboarding_documents")
      .select("id, tenant_id, employee_id, employees(profile_id, tenant_id)")
      .eq("file_url", trimmedPath)
      .limit(1)
      .maybeSingle<{
        id: string;
        tenant_id?: string | null;
        employee_id?: string | null;
        employees?:
          | { profile_id?: string | null; tenant_id?: string | null }
          | Array<{ profile_id?: string | null; tenant_id?: string | null }>
          | null;
      }>(),
  ]);

  if (!docRow) {
    return { success: false, error: "Document not found" };
  }

  const empRel = Array.isArray(docRow.employees) ? docRow.employees[0] : docRow.employees;
  const docTenantId = docRow.tenant_id ?? empRel?.tenant_id ?? null;
  const isOwner = Boolean(empRel?.profile_id && empRel.profile_id === user.id);
  const isSameTenantHr =
    isHRRole(callerProfile?.role) &&
    Boolean(callerProfile?.tenant_id && docTenantId && callerProfile.tenant_id === docTenantId);

  if (!isOwner && !isSameTenantHr) {
    return { success: false, error: "Forbidden" };
  }

  try {
    // 15-minute expiry = 900 seconds
    const { data, error } = await admin.storage
      .from("employee-documents")
      .createSignedUrl(trimmedPath, 900);

    if (error || !data?.signedUrl) {
      return {
        success: false,
        error: "Failed to generate preview URL",
      };
    }

    return {
      success: true,
      data: data.signedUrl,
    };
  } catch (error) {
    console.error("Signed URL error:", error);
    return {
      success: false,
      error: "Failed to generate signed URL",
    };
  }
}
