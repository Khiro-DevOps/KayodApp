"use server";

import { notifyJobApplicationSubmitted, notifyJobCreator } from "@/lib/notifications";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isBlockedFromJobApplication } from "@/lib/auth-routing";
import {
  computeCanonicalJobMatch,
  fetchCachedMatchScore,
  persistCanonicalMatchCache,
  type CanonicalJobInput,
  type CanonicalResumeInput,
} from "@/lib/match-scoring";

export async function submitApplication(formData: FormData) {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Unauthorized. Please log in." };
  }

  const { checkRateLimit } = await import("@/lib/rate-limit");
  const rl = await checkRateLimit({
    scope: "app:submit-application",
    identifier: user.id,
    limit: 20,
    windowSeconds: 3600,
  });
  if (!rl.allowed) {
    return { success: false, error: "Too many application submissions. Please try again later." };
  }

  const jobId = String(formData.get("job_id") ?? "").trim();
  const resumeId = String(formData.get("resume_id") ?? "").trim();
  const coverLetter = String(formData.get("cover_letter") ?? "").trim().slice(0, 5000);

  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRe.test(jobId) || !uuidRe.test(resumeId)) {
    return { success: false, error: "Invalid job or resume identifier" };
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
      .is("deleted_at", null)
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
  if (!applicationId) redirect("/applications");

  const { data: application } = await supabase
    .from("job_applications")
    .select("id, applicant_id, status, job_id")
    .eq("id", applicationId)
    .single();

  if (!application || application.applicant_id !== user.id) {
    redirect("/applications");
  }

  if (application.status !== "applied") {
    redirect("/applications");
  }

  await supabase
    .from("job_applications")
    .update({ status: "withdrawn", withdrawn_at: new Date().toISOString() })
    .eq("id", applicationId);

  if (application.job_id) {
    await notifyJobCreator({
      jobId: application.job_id,
      type: "application_status_changed",
      title: "Application Withdrawn",
      body: "A candidate has withdrawn their application.",
      link: `/hr/applicants?job=${application.job_id}&scope=all`,
      metadata: { applicationId },
      senderId: user.id,
    });
  }

  revalidatePath("/applications");
  revalidatePath("/applicant/applications");
  revalidatePath("/applicant/dashboard");
  redirect("/applications?success=Application+withdrawn+successfully");
}