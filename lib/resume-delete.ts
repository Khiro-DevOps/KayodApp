import { getAdminClient } from "@/lib/supabase/admin";
import { getObjectPathFromPublicUrl, getResumeBucketName } from "@/lib/supabase/storage";
import { invalidateStaleMatchScores } from "@/lib/matching-cache";

export type SmartDeleteResumeResult =
  | { status: "not_found" }
  | { status: "soft_deleted"; promotedResumeId: string | null }
  | { status: "hard_deleted"; promotedResumeId: string | null };

/**
 * Smartly deletes a candidate's resume:
 * - If referenced by `applications` or `job_applications`, soft-deletes by setting
 *   `deleted_at` and clearing `is_primary`, preserving the Storage PDF for HR review.
 * - If unlinked, hard-deletes `resume_versions`, the `resumes` row, and the Storage PDF.
 * - If the deleted resume was `is_primary`, promotes the most recent remaining active resume.
 */
export async function smartDeleteResume(params: {
  resumeId: string;
  candidateId: string;
}): Promise<SmartDeleteResumeResult> {
  const { resumeId, candidateId } = params;
  const admin = getAdminClient();
  const resumeBucketName = getResumeBucketName();

  const { data: resume, error: fetchError } = await admin
    .from("resumes")
    .select("id, candidate_id, pdf_url, file_path, is_primary, deleted_at")
    .eq("id", resumeId)
    .eq("candidate_id", candidateId)
    .is("deleted_at", null)
    .maybeSingle<{
      id: string;
      candidate_id: string;
      pdf_url: string | null;
      file_path?: string | null;
      is_primary: boolean;
      deleted_at: string | null;
    }>();

  if (fetchError) {
    throw new Error(`Failed to load resume: ${fetchError.message}`);
  }

  if (!resume) {
    return { status: "not_found" };
  }

  const [
    { count: legacyAppsCount, error: legacyAppsError },
    { count: jobAppsCount, error: jobAppsError },
  ] = await Promise.all([
    admin
      .from("applications")
      .select("id", { count: "exact", head: true })
      .eq("resume_id", resumeId),
    admin
      .from("job_applications")
      .select("id", { count: "exact", head: true })
      .eq("resume_id", resumeId),
  ]);

  if (legacyAppsError) {
    throw new Error(`Failed to verify applications: ${legacyAppsError.message}`);
  }
  if (jobAppsError) {
    throw new Error(`Failed to verify job applications: ${jobAppsError.message}`);
  }

  const isLinkedToApplication = (legacyAppsCount ?? 0) > 0 || (jobAppsCount ?? 0) > 0;

  if (isLinkedToApplication) {
    const { error: softDeleteError } = await admin
      .from("resumes")
      .update({
        deleted_at: new Date().toISOString(),
        is_primary: false,
      })
      .eq("id", resumeId)
      .eq("candidate_id", candidateId);

    if (softDeleteError) {
      throw new Error(`Failed to soft-delete resume: ${softDeleteError.message}`);
    }
  } else {
    const { error: versionsError } = await admin
      .from("resume_versions")
      .delete()
      .eq("resume_id", resumeId);

    if (versionsError) {
      throw new Error(`Failed to delete resume versions: ${versionsError.message}`);
    }

    const { error: deleteError } = await admin
      .from("resumes")
      .delete()
      .eq("id", resumeId)
      .eq("candidate_id", candidateId);

    if (deleteError) {
      throw new Error(`Failed to delete resume: ${deleteError.message}`);
    }

    const storagePaths = new Set<string>();
    if (resume.file_path) {
      storagePaths.add(resume.file_path);
    }
    if (resume.pdf_url) {
      const objectPath = getObjectPathFromPublicUrl(resume.pdf_url, resumeBucketName);
      if (objectPath) {
        storagePaths.add(objectPath);
      }
    }

    if (storagePaths.size > 0) {
      const { error: storageError } = await admin.storage
        .from(resumeBucketName)
        .remove(Array.from(storagePaths));
      if (storageError) {
        console.error("[smartDeleteResume] Storage removal warning:", storageError);
      }
    }
  }

  let promotedResumeId: string | null = null;
  if (resume.is_primary) {
    const { data: nextResume } = await admin
      .from("resumes")
      .select("id")
      .eq("candidate_id", candidateId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (nextResume) {
      const { error: promoteError } = await admin
        .from("resumes")
        .update({ is_primary: true })
        .eq("id", nextResume.id)
        .eq("candidate_id", candidateId);

      if (!promoteError) {
        promotedResumeId = nextResume.id;
      }
    }
  }

  await invalidateStaleMatchScores({
    applicantId: candidateId,
    clearApplicationScores: true,
  });

  return {
    status: isLinkedToApplication ? "soft_deleted" : "hard_deleted",
    promotedResumeId,
  };
}
