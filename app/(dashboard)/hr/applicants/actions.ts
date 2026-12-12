"use server";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  computeCanonicalJobMatch,
  computeAndStoreApplicationMatch,
  fetchCachedMatchScore,
  persistCanonicalMatchCache,
  type CanonicalJobInput,
  type CanonicalResumeInput,
} from "@/lib/match-scoring";
import { notifyJobApplicationSubmitted } from "@/lib/notifications";
import { getHrJobScope } from "@/lib/hr-job-scope";
import { isBlockedFromJobApplication } from "@/lib/auth-routing";

export async function recalculateMatchScores() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };
  const { data: profile } = await supabase.from("profiles").select("role, tenant_id").eq("id", user.id).single();
  if (!profile || !["hr", "hr_manager", "admin"].includes(String(profile.role))) return { success: false, error: "Forbidden" };

  const admin = getAdminClient();
  const jobScope = await getHrJobScope(admin, user.id);
  const { data: jobs } = await admin.from("job_postings").select("id").or(jobScope.filter);
  const tenantJobIds = (jobs ?? []).map((j) => j.id);

  if (tenantJobIds.length === 0) {
    return { success: true, scored: 0, skipped: 0, failed: 0 };
  }

  const { data: rows, error } = await admin
    .from("job_applications")
    .select("id")
    .in("job_id", tenantJobIds);

  if (error) return { success: false, error: error.message };
  const ids = (rows ?? []).map((row) => row.id);
  let scored = 0;
  let failed = 0;
  for (let index = 0; index < ids.length; index += 10) {
    const results = await Promise.all(
      ids.slice(index, index + 10).map((id) => computeAndStoreApplicationMatch(id, true))
    );
    scored += results.filter((result) => result.success).length;
    failed += results.filter((result) => !result.success).length;
  }
  revalidatePath("/hr/applicants");
  revalidatePath("/applicant/jobs");
  return { success: true, scored, skipped: 0, failed };
}

export async function submitApplication(formData: FormData) {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Unauthorized. Please log in." };
  }

  const jobId = formData.get("job_id") as string;
  const resumeId = formData.get("resume_id") as string;
  const coverLetter = formData.get("cover_letter") as string;

  if (!jobId || !resumeId) {
    return { success: false, error: "Missing required fields" };
  }

  const [{ data: applicantProfile }, { data: employeeRows }] = await Promise.all([
    supabase
      .from("profiles")
      .select("role, first_name, last_name")
      .eq("id", user.id)
      .maybeSingle<{
        role?: string | null;
        first_name?: string | null;
        last_name?: string | null;
      }>(),
    supabase
      .from("employees")
      .select("id, employment_status")
      .eq("profile_id", user.id),
  ]);

  if (
    isBlockedFromJobApplication({
      profileRole: applicantProfile?.role,
      employeeRows: employeeRows as Array<{ employment_status?: string | null }> | null,
    })
  ) {
    return { success: false, error: "You are already onboarded as an active employee." };
  }

  const { data: job } = await supabase
    .from("job_postings")
    .select("id, tenant_id, is_published, closes_at, created_by, title, description, requirements, required_skills, industry, job_category, work_setup, location, city_id, province_id, min_experience, target_job_level, employment_type, embedding")
    .eq("id", jobId)
    .single<CanonicalJobInput & { id: string; tenant_id: string | null; is_published: boolean; closes_at: string | null; created_by: string | null; title: string }>();

  if (!job) {
    return { success: false, error: "Job not found" };
  }

  if (job.closes_at && new Date(job.closes_at) < new Date()) {
    return { success: false, error: "Job posting has closed" };
  }

  const { data: existingJA } = await supabase
    .from("job_applications")
    .select("id")
    .eq("applicant_id", user.id)
    .eq("job_id", jobId)
    .maybeSingle();

  if (existingJA) {
    return { success: false, error: "Already applied", alreadyApplied: true };
  }

  const [{ data: resume }, { data: candidateProfile }] = await Promise.all([
    supabase
      .from("resumes")
      .select("*")
      .eq("id", resumeId)
      .maybeSingle<CanonicalResumeInput>(),
    supabase
      .from("profiles")
      .select("work_setup, city_id, province_id, city")
      .eq("id", user.id)
      .maybeSingle<{
        work_setup?: string | null;
        city_id?: string | null;
        province_id?: string | null;
        city?: string | null;
      }>(),
  ]);

  const canonicalMatch = resume
    ? computeCanonicalJobMatch({
        resume,
        job,
        jobEmbedding: job.embedding,
        resumeEmbedding: resume.embedding,
        candidate: {
          city_id: candidateProfile?.city_id ?? null,
          province_id: candidateProfile?.province_id ?? null,
          preferred_work_setup: candidateProfile?.work_setup ?? null,
          location: candidateProfile?.city ?? null,
        },
      })
    : null;

  const cachedMatch = !canonicalMatch
    ? await fetchCachedMatchScore(user.id, jobId)
    : null;
  const resolvedMatchScore = canonicalMatch?.score ?? cachedMatch?.score_total ?? null;

  const now = new Date().toISOString();
  const { data: createdJA, error: jaError } = await supabase
    .from("job_applications")
    .insert({
      applicant_id: user.id,
      job_id: jobId,
      resume_id: resumeId,
      cover_letter: coverLetter || null,
      status: "applied",
      match_score: resolvedMatchScore,
      ...(canonicalMatch
        ? {
            technical_alignment: canonicalMatch.technical_alignment,
            role_fit: canonicalMatch.role_fit,
          }
        : {}),
      created_at: now,
      status_updated_at: now,
    })
    .select("id")
    .single();

  if (jaError || !createdJA) {
    console.error("Job application submission error:", jaError);
    return { success: false, error: jaError?.message || "Failed to submit application" };
  }

  if (canonicalMatch) {
    try {
      await persistCanonicalMatchCache({
        applicantId: user.id,
        jobId,
        result: canonicalMatch,
      });
    } catch (cacheError) {
      console.warn("Match score cache persistence failed:", cacheError);
    }
  }

  const applicantFullName = [
    applicantProfile?.first_name,
    applicantProfile?.last_name,
  ]
    .filter(Boolean)
    .join(" ")
    .trim();

  await notifyJobApplicationSubmitted({
    jobId: job.id,
    jobTitle: job.title,
    tenantId: job.tenant_id,
    jobCreatorId: job.created_by,
    applicantId: user.id,
    applicantName: applicantFullName || user.email || null,
    applicationId: createdJA.id,
    matchScore: resolvedMatchScore,
  });

  revalidatePath("/applicant/jobs");
  revalidatePath("/applicant/applications");
  revalidatePath("/applicant/dashboard");
  revalidatePath("/hr/applicants");

  return { success: true };
}

export async function withdrawApplication(formData: FormData) {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const applicationId = formData.get("application_id") as string;
  if (!applicationId) redirect("/applicant/applications");

  // Verify ownership on the canonical table — applicant can only withdraw their own
  const { data: application } = await supabase
    .from("job_applications")
    .select("id, applicant_id, status")
    .eq("id", applicationId)
    .single();

  if (!application || application.applicant_id !== user.id) {
    redirect("/applicant/applications");
  }

  // Can only withdraw from active (non-closed) statuses
  const closedStatuses = ["hired", "hire_confirmed", "rejected", "withdrawn"];
  if (closedStatuses.includes(application.status)) {
    redirect("/applicant/applications");
  }

  await supabase
    .from("job_applications")
    .update({
      status: "withdrawn",
      withdrawn_at: new Date().toISOString(),
      status_updated_at: new Date().toISOString(),
    })
    .eq("id", applicationId)
    .eq("applicant_id", user.id);

  revalidatePath("/hr/applicants");
  revalidatePath("/hr", "layout");
  revalidatePath("/applicant/applications");
  redirect("/applicant/applications?success=Application+withdrawn+successfully");
}
