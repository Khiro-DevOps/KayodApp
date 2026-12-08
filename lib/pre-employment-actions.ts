"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { effectiveRole, isHRRole } from "@/lib/roles";
import {
  resolveHrNotificationRecipients,
  sendNotification,
  sendNotifications,
} from "@/lib/notifications";
import type { OnboardingDocumentStatus } from "@/lib/types";

const DEFAULT_TENANT_ID = "00000000-0000-0000-0000-000000000001";

export type PreEmploymentChecklistItem = {
  label: string;
  status: OnboardingDocumentStatus;
};

export type PreEmploymentChecklistResult = {
  success: boolean;
  items: PreEmploymentChecklistItem[];
  completed: number;
  total: number;
  error?: string;
};

export async function getPreEmploymentChecklist(
  applicationId: string
): Promise<PreEmploymentChecklistResult> {
  const trimmedId = String(applicationId ?? "").trim();
  if (!trimmedId) {
    return { success: false, items: [], completed: 0, total: 0, error: "Application ID is required" };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, items: [], completed: 0, total: 0, error: "Unauthorized" };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .maybeSingle<{ role: string | null; tenant_id?: string | null }>();

  if (!isHRRole(profile?.role) || !profile?.tenant_id) {
    return { success: false, items: [], completed: 0, total: 0, error: "Forbidden" };
  }

  const admin = getAdminClient();
  const { data: jobApp } = await admin
    .from("job_applications")
    .select("id, job_id, applicant_id, job_postings!job_applications_job_id_fkey(id, tenant_id)")
    .eq("id", trimmedId)
    .maybeSingle<{
      id: string;
      job_id: string;
      applicant_id: string;
      job_postings?:
        | { id: string; tenant_id?: string | null }
        | Array<{ id: string; tenant_id?: string | null }>
        | null;
    }>();

  if (!jobApp) {
    return { success: false, items: [], completed: 0, total: 0, error: "Application not found" };
  }

  const jobPosting = Array.isArray(jobApp.job_postings)
    ? jobApp.job_postings[0]
    : jobApp.job_postings;
  const jobTenantId = jobPosting?.tenant_id ?? null;

  if (!jobPosting || !jobTenantId || profile.tenant_id !== jobTenantId) {
    return { success: false, items: [], completed: 0, total: 0, error: "Forbidden" };
  }

  let { data: targetEmployee } = await admin
    .from("employees")
    .select("id, tenant_id")
    .eq("application_id", trimmedId)
    .maybeSingle<{ id: string; tenant_id?: string | null }>();

  if (!targetEmployee && jobApp.applicant_id) {
    const { data: empByProfile } = await admin
      .from("employees")
      .select("id, tenant_id")
      .eq("profile_id", jobApp.applicant_id)
      .maybeSingle<{ id: string; tenant_id?: string | null }>();
    targetEmployee = empByProfile;
  }

  const tenantId = jobTenantId || targetEmployee?.tenant_id || profile?.tenant_id || DEFAULT_TENANT_ID;

  let { data: requirements } = await admin
    .from("onboarding_document_requirements")
    .select("id, document_name")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true })
    .returns<Array<{ id: string; document_name: string }>>();

  if (!requirements || requirements.length === 0) {
    const { data: defaultReqs } = await admin
      .from("onboarding_document_requirements")
      .select("id, document_name")
      .eq("tenant_id", DEFAULT_TENANT_ID)
      .order("created_at", { ascending: true })
      .returns<Array<{ id: string; document_name: string }>>();
    requirements = defaultReqs || [];
  }

  const statusByReqId = new Map<string, OnboardingDocumentStatus>();
  if (targetEmployee?.id) {
    const { data: submittedDocs } = await admin
      .from("employee_onboarding_documents")
      .select("requirement_id, status")
      .eq("employee_id", targetEmployee.id)
      .returns<Array<{ requirement_id: string; status: OnboardingDocumentStatus }>>();

    for (const doc of submittedDocs ?? []) {
      statusByReqId.set(doc.requirement_id, doc.status);
    }
  }

  const items: PreEmploymentChecklistItem[] = (requirements ?? []).map((req) => ({
    label: req.document_name,
    status: statusByReqId.get(req.id) ?? "pending",
  }));

  const total = items.length;
  const completed = items.filter((item) => item.status === "approved").length;

  return {
    success: true,
    items,
    completed,
    total,
  };
}

export type RequiredDocumentDraft = {
  id?: string;
  name: string;
  is_required: boolean;
};

function parseRequiredDocuments(value: FormDataEntryValue | null): RequiredDocumentDraft[] {
  if (!value) {
    return [];
  }

  try {
    const parsed = JSON.parse(String(value)) as RequiredDocumentDraft[];
    return Array.isArray(parsed)
      ? parsed
          .map((document) => ({
            id: typeof document.id === "string" ? document.id : undefined,
            name: String(document.name ?? "").trim(),
            is_required: Boolean(document.is_required),
          }))
          .filter((document) => document.name.length > 0)
      : [];
  } catch {
    return [];
  }
}

async function verifyHRForJob(jobPostingId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false as const, error: "Unauthorized" };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle<{ role: string | null }>();

  if (!isHRRole(effectiveRole(profile?.role, (user.user_metadata?.role as string | undefined) ?? null))) {
    return { ok: false as const, error: "Forbidden" };
  }

  const admin = getAdminClient();
  const { data: jobPosting, error } = await admin
    .from("job_postings")
    .select("id, created_by, title")
    .eq("id", jobPostingId)
    .maybeSingle<{ id: string; created_by: string; title: string }>();

  if (error || !jobPosting) {
    return { ok: false as const, error: "Job posting not found" };
  }

  if (jobPosting.created_by !== user.id) {
    return { ok: false as const, error: "Forbidden" };
  }

  return { ok: true as const, userId: user.id, jobPosting };
}

async function syncJobDocuments(jobPostingId: string, documents: RequiredDocumentDraft[]) {
  const admin = getAdminClient();

  await admin.from("job_required_documents").delete().eq("job_posting_id", jobPostingId);

  if (documents.length === 0) {
    return;
  }

  await admin.from("job_required_documents").insert(
    documents.map((document) => ({
      job_posting_id: jobPostingId,
      name: document.name,
      is_required: document.is_required,
    }))
  );
}

export async function saveJobRequiredDocuments(jobPostingId: string, value: FormDataEntryValue | null) {
  const authCheck = await verifyHRForJob(jobPostingId);
  if (!authCheck.ok) {
    throw new Error(authCheck.error || "Forbidden");
  }
  const documents = parseRequiredDocuments(value);
  await syncJobDocuments(jobPostingId, documents);
}

export async function moveApplicantToPreEmployment(formData: FormData) {
  const applicationId = String(formData.get("application_id") ?? "").trim();
  const jobPostingId = String(formData.get("job_posting_id") ?? formData.get("job_id") ?? "").trim();
  const docDeadline = String(formData.get("doc_deadline") ?? "").trim() || null;
  const docSubmissionNote = String(formData.get("doc_submission_note") ?? "").trim() || null;
  const documents = parseRequiredDocuments(formData.get("documents_json"));

  if (!applicationId || !jobPostingId) {
    return { success: false, error: "Missing required fields" };
  }

  const authCheck = await verifyHRForJob(jobPostingId);
  if (!authCheck.ok) {
    return { success: false, error: authCheck.error };
  }

  const admin = getAdminClient();
  const { data: application, error: applicationError } = await admin
    .from("applications")
    .select("id, candidate_id, job_posting_id, status, profiles(first_name, last_name, email), job_postings(title)")
    .eq("id", applicationId)
    .maybeSingle<{ id: string; candidate_id: string; job_posting_id: string; status: string; profiles?: { first_name?: string | null; last_name?: string | null; email?: string | null } | null; job_postings?: { title?: string | null } | null }>();

  if (applicationError || !application) {
    return { success: false, error: "Application not found" };
  }

  if (application.job_posting_id !== jobPostingId) {
    return { success: false, error: "Application does not belong to the selected job" };
  }

  const finalDocuments = documents.length > 0
    ? documents
    : (await admin
        .from("job_required_documents")
        .select("id, name, is_required")
        .eq("job_posting_id", jobPostingId)
        .order("created_at", { ascending: true })
      ).data?.map((document) => ({
        id: document.id,
        name: document.name,
        is_required: document.is_required,
      })) ?? [];

  const now = new Date().toISOString();

  const [{ error: updateError }, { error: deleteError }, { error: insertError }] = await Promise.all([
    admin
      .from("applications")
      .update({
        status: "pre_employment",
        doc_deadline: docDeadline,
        doc_submission_note: docSubmissionNote,
        updated_at: now,
      })
      .eq("id", applicationId),
    admin.from("applicant_documents").delete().eq("application_id", applicationId),
    finalDocuments.length > 0
      ? admin.from("applicant_documents").insert(
          finalDocuments.map((document) => ({
            application_id: applicationId,
            applicant_id: application.candidate_id,
            document_id: document.id,
            file_url: null,
            submission_type: null,
            submitted_at: null,
            hr_verified: false,
            hr_verified_at: null,
            hr_verified_by: null,
            notes: null,
          }))
        )
      : Promise.resolve({ error: null }),
  ]);

  if (updateError || deleteError || insertError) {
    return {
      success: false,
      error: updateError?.message || deleteError?.message || insertError?.message || "Failed to move applicant to pre-employment",
    };
  }

  await sendNotification({
    supabase: admin,
    recipientId: application.candidate_id,
    type: "application_status_changed",
    title: "Pre-employment requirements ready",
    body: "Please submit your pre-employment documents to continue your application.",
    actionUrl: `/apply/applications/${applicationId}/documents`,
  });

  revalidatePath(`/jobs/manage/${jobPostingId}/applicants`);
  revalidatePath(`/jobs/manage/${jobPostingId}/applicants/${applicationId}/documents`);
  revalidatePath(`/apply/applications/${applicationId}/documents`);

  return {
    success: true,
    applicantName: [application.profiles?.first_name, application.profiles?.last_name].filter(Boolean).join(" ") || "Applicant",
  };
}

export async function reviewApplicantDocument(formData: FormData) {
  const applicationId = String(formData.get("application_id") ?? "").trim();
  const documentId = String(formData.get("document_id") ?? "").trim();
  const action = String(formData.get("action") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim() || null;

  if (!applicationId || !documentId || !action) {
    return { success: false, error: "Missing required fields" };
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const admin = getAdminClient();

  // Strictly verify caller is HR in the same tenant as the application's job posting
  const [{ data: reviewerProfile }, { data: targetApp }] = await Promise.all([
    admin
      .from("profiles")
      .select("role, tenant_id")
      .eq("id", user.id)
      .maybeSingle<{ role?: string | null; tenant_id?: string | null }>(),
    admin
      .from("applications")
      .select("id, job_postings!inner(tenant_id)")
      .eq("id", applicationId)
      .maybeSingle<{
        id: string;
        job_postings?: { tenant_id?: string | null } | Array<{ tenant_id?: string | null }> | null;
      }>(),
  ]);

  const jp = Array.isArray(targetApp?.job_postings)
    ? targetApp?.job_postings[0]
    : targetApp?.job_postings;

  if (
    !isHRRole(reviewerProfile?.role) ||
    !reviewerProfile?.tenant_id ||
    !jp?.tenant_id ||
    reviewerProfile.tenant_id !== jp.tenant_id
  ) {
    return { success: false, error: "Forbidden" };
  }

  const sanitizedNote = note ? note.slice(0, 1000) : null;
  const now = new Date().toISOString();

  const updatePayload: Record<string, unknown> = {
    updated_at: now,
    notes: sanitizedNote,
  };

  if (action === "approve") {
    updatePayload.hr_verified = true;
    updatePayload.hr_verified_at = now;
    updatePayload.hr_verified_by = user.id;
    updatePayload.submission_type = "digital";
  } else if (action === "request_resubmission") {
    updatePayload.hr_verified = false;
    updatePayload.hr_verified_at = null;
    updatePayload.hr_verified_by = null;
  } else if (action === "mark_received_in_person") {
    updatePayload.hr_verified = true;
    updatePayload.hr_verified_at = now;
    updatePayload.hr_verified_by = user.id;
    updatePayload.submission_type = "in_person";
  } else {
    return { success: false, error: "Invalid action" };
  }

  const { error } = await admin
    .from("applicant_documents")
    .update(updatePayload)
    .eq("application_id", applicationId)
    .eq("document_id", documentId);

  if (error) {
    return { success: false, error: error.message };
  }

  // Revalidate the job applicants listing and the specific documents page.
  // If we have the job posting id, use the job-scoped paths; otherwise fall back
  // to the generic jobs manage path.
  const { data: applicationRow } = await admin
    .from("applications")
    .select("job_posting_id, candidate_id")
    .eq("id", applicationId)
    .maybeSingle<{ job_posting_id: string | null; candidate_id: string | null }>();
  const jobPostingId = applicationRow?.job_posting_id ?? null;

  if (applicationRow?.candidate_id) {
    const title =
      action === "approve"
        ? "Pre-Employment Document Approved"
        : action === "mark_received_in_person"
          ? "Pre-Employment Document Received"
          : "Pre-Employment Document Needs Re-upload";
    const body =
      action === "approve"
        ? "HR verified and approved your pre-employment document."
        : action === "mark_received_in_person"
          ? "HR marked your pre-employment document as received in person."
          : `HR requested a re-upload of your pre-employment document.${note ? ` Note: ${note}` : ""}`;
    await sendNotification({
      recipientId: applicationRow.candidate_id,
      senderId: user.id,
      type: "application_status_changed",
      portalScope: "applicant",
      title,
      body,
      actionUrl: `/apply/applications/${applicationId}/documents`,
      actionName: "reviewApplicantDocument",
    });
  }

  if (jobPostingId) {
    revalidatePath(`/jobs/manage/${jobPostingId}/applicants`);
    revalidatePath(`/jobs/manage/${jobPostingId}/applicants/${applicationId}/documents`);
  } else {
    revalidatePath(`/jobs/manage`);
  }
  revalidatePath(`/apply/applications/${applicationId}/documents`);

  return { success: true };
}

export async function submitApplicantDocument(formData: FormData) {
  const applicationId = String(formData.get("application_id") ?? "").trim();
  const documentId = String(formData.get("document_id") ?? "").trim();
  const file = formData.get("file");

  if (!applicationId || !documentId || !(file instanceof File)) {
    return { success: false, error: "Missing required fields" };
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const admin = getAdminClient();
  const { data: application } = await admin
    .from("applications")
    .select("id, candidate_id, status, job_posting_id")
    .eq("id", applicationId)
    .maybeSingle<{ id: string; candidate_id: string; status: string; job_posting_id: string }>();

  if (!application || application.candidate_id !== user.id) {
    return { success: false, error: "Unauthorized" };
  }

  // Only allow uploads when the application is in pre_employment state
  if (String(application.status ?? "").toLowerCase() !== "pre_employment") {
    return { success: false, error: "Uploads are only allowed during pre-employment" };
  }

  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRe.test(applicationId) || !uuidRe.test(documentId)) {
    return { success: false, error: "Invalid application or document identifier" };
  }

  const normalizedName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  const allowedTypes = new Set(["application/pdf", "image/jpeg", "image/jpg", "image/png"]);
  if (!allowedTypes.has(file.type)) {
    return { success: false, error: "File must be a PDF, JPG, or PNG" };
  }

  if (file.size > 10 * 1024 * 1024) {
    return { success: false, error: "File must be 10MB or smaller" };
  }

  const uploadBody = Buffer.from(await file.arrayBuffer());
  const isPdfMagic = uploadBody.length >= 4 && uploadBody.subarray(0, 4).toString("ascii") === "%PDF";
  const isPngMagic =
    uploadBody.length >= 4 &&
    uploadBody[0] === 0x89 &&
    uploadBody[1] === 0x50 &&
    uploadBody[2] === 0x4e &&
    uploadBody[3] === 0x47;
  const isJpgMagic =
    uploadBody.length >= 3 &&
    uploadBody[0] === 0xff &&
    uploadBody[1] === 0xd8 &&
    uploadBody[2] === 0xff;

  if (
    (file.type === "application/pdf" && !isPdfMagic) ||
    (file.type === "image/png" && !isPngMagic) ||
    ((file.type === "image/jpeg" || file.type === "image/jpg") && !isJpgMagic)
  ) {
    return { success: false, error: "File content does not match declared file type" };
  }

  const bucketName = "pre-employment-docs";
  const storagePath = `${applicationId}/${documentId}/${Date.now()}-${normalizedName}`;

  const { error: uploadError } = await admin.storage
    .from(bucketName)
    .upload(storagePath, uploadBody, {
      contentType: file.type === "image/jpg" ? "image/jpeg" : file.type,
      upsert: true,
    });

  if (uploadError) {
    console.error("[pre-employment upload] Storage error:", uploadError.message);
    return { success: false, error: "Failed to upload document" };
  }

  const now = new Date().toISOString();
  const { error } = await admin
    .from("applicant_documents")
    .upsert(
      {
        application_id: applicationId,
        applicant_id: application.candidate_id,
        document_id: documentId,
        file_url: storagePath,
        submission_type: "digital",
        submitted_at: now,
        hr_verified: false,
        hr_verified_at: null,
        hr_verified_by: null,
        notes: null,
        updated_at: now,
      },
      { onConflict: "application_id,document_id" }
    );

  if (error) {
    return { success: false, error: error.message };
  }

  try {
    const recipientIds = await resolveHrNotificationRecipients({
      domain: "recruitment",
      jobId: application.job_posting_id,
      excludeUserId: user.id,
    });
    if (recipientIds.length > 0) {
      await sendNotifications(
        recipientIds.map((recipientId) => ({
          recipientId,
          senderId: user.id,
          type: "application_status_changed",
          portalScope: "hr",
          title: "Pre-Employment Document Uploaded",
          body: "An applicant uploaded a pre-employment requirement document for review.",
          actionUrl: `/jobs/manage/${application.job_posting_id}/applicants/${applicationId}/documents`,
        })),
        "submitApplicantDocument"
      );
    }
  } catch (notifyErr) {
    console.error("submitApplicantDocument: HR notification warning:", notifyErr);
  }

  revalidatePath(`/apply/applications/${applicationId}/documents`);
  revalidatePath(`/jobs/manage/${application.job_posting_id}/applicants/${applicationId}/documents`);

  return { success: true, fileUrl: storagePath };
}

export async function markDocumentForInPersonSubmission(formData: FormData) {
  const applicationId = String(formData.get("application_id") ?? "").trim();
  const documentId = String(formData.get("document_id") ?? "").trim();

  if (!applicationId || !documentId) {
    return { success: false, error: "Missing required fields" };
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Unauthorized" };
  }

  const admin = getAdminClient();
  const { data: application } = await admin
    .from("applications")
    .select("id, candidate_id, job_posting_id")
    .eq("id", applicationId)
    .maybeSingle<{ id: string; candidate_id: string; job_posting_id: string }>();

  if (!application || application.candidate_id !== user.id) {
    return { success: false, error: "Unauthorized" };
  }

  const now = new Date().toISOString();
  const { error } = await admin
    .from("applicant_documents")
    .upsert(
      {
        application_id: applicationId,
        applicant_id: user.id,
        document_id: documentId,
        file_url: null,
        submission_type: "in_person",
        submitted_at: null,
        hr_verified: false,
        hr_verified_at: null,
        hr_verified_by: null,
        notes: null,
        updated_at: now,
      },
      { onConflict: "application_id,document_id" }
    );

  if (error) {
    return { success: false, error: error.message };
  }

  try {
    const recipientIds = await resolveHrNotificationRecipients({
      domain: "recruitment",
      jobId: application.job_posting_id,
      excludeUserId: user.id,
    });
    if (recipientIds.length > 0) {
      await sendNotifications(
        recipientIds.map((recipientId) => ({
          recipientId,
          senderId: user.id,
          type: "application_status_changed",
          portalScope: "hr",
          title: "Pre-Employment Document Marked In-Person",
          body: "An applicant marked a pre-employment requirement for in-person submission.",
          actionUrl: `/jobs/manage/${application.job_posting_id}/applicants/${applicationId}/documents`,
        })),
        "markDocumentForInPersonSubmission"
      );
    }
  } catch (notifyErr) {
    console.error("markDocumentForInPersonSubmission: HR notification warning:", notifyErr);
  }

  revalidatePath(`/apply/applications/${applicationId}/documents`);
  revalidatePath(`/jobs/manage/${application.job_posting_id}/applicants/${applicationId}/documents`);

  return { success: true };
}
