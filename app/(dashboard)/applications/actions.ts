"use server";

import { notifyJobApplicationSubmitted, notifyJobCreator } from "@/lib/notifications";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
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
  let resumeId = String(formData.get("resume_id") ?? "").trim();
  const coverLetter = String(formData.get("cover_letter") ?? "").trim().slice(0, 5000);

  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRe.test(jobId)) {
    return { success: false, error: "Invalid job or resume identifier" };
  }
  if (resumeId && !uuidRe.test(resumeId)) {
    return { success: false, error: "Invalid job or resume identifier" };
  }

  if (!resumeId) {
    const { data: primaryResume } = await supabase
      .from("resumes")
      .select("id")
      .eq("candidate_id", user.id)
      .is("deleted_at", null)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (!primaryResume?.id) {
      return { success: false, error: "Please upload or create an active resume first." };
    }
    resumeId = primaryResume.id;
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
    .select("id, status")
    .eq("applicant_id", user.id)
    .eq("job_id", jobId)
    .maybeSingle<{ id: string; status: string | null }>();

  const existingStatus = String(existingJA?.status ?? "").trim().toLowerCase();
  const isReactivatingWithdrawn = Boolean(existingJA && existingStatus === "withdrawn");

  if (existingJA && !isReactivatingWithdrawn) {
    return { success: false, error: "Already applied", alreadyApplied: true };
  }

  const [{ data: resume }, { data: candidateProfile }] = await Promise.all([
    supabase
      .from("resumes")
      .select("*")
      .eq("id", resumeId)
      .eq("candidate_id", user.id)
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

  if (!resume) {
    return { success: false, error: "Selected resume was not found or has been deleted." };
  }

  const canonicalMatch = computeCanonicalJobMatch({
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
  });

  const cachedMatch = !canonicalMatch
    ? await fetchCachedMatchScore(user.id, jobId)
    : null;
  const resolvedMatchScore = canonicalMatch?.score ?? cachedMatch?.score_total ?? null;

  const now = new Date().toISOString();
  let createdJA: { id: string } | null = null;
  let jaError: { message?: string } | null = null;

  if (isReactivatingWithdrawn && existingJA) {
    const admin = getAdminClient();
    const { data, error } = await admin
      .from("job_applications")
      .update({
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
        withdrawn_at: null,
        created_at: now,
        status_updated_at: now,
        updated_at: now,
      })
      .eq("id", existingJA.id)
      .eq("applicant_id", user.id)
      .select("id")
      .single();
    createdJA = data;
    jaError = error;
  } else {
    const { data, error } = await supabase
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
    createdJA = data;
    jaError = error;
  }

  if (jaError || !createdJA) {
    console.error("Job application submission error:", jaError);
    return { success: false, error: jaError?.message || "Failed to submit application" };
  }

  // Keep legacy applications table in sync if a row exists for this candidate + job
  if (isReactivatingWithdrawn) {
    try {
      const admin = getAdminClient();
      await admin
        .from("applications")
        .update({ resume_id: resumeId })
        .eq("candidate_id", user.id)
        .eq("job_posting_id", jobId);
    } catch {
      // Non-blocking legacy sync
    }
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

export async function updateApplicationResume(params: {
  applicationId: string;
  resumeId: string;
}): Promise<{
  success: boolean;
  error?: string;
  resumeTitle?: string;
  matchScore?: number | null;
}> {
  const applicationId = String(params.applicationId ?? "").trim();
  const resumeId = String(params.resumeId ?? "").trim();
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuidRe.test(applicationId) || !uuidRe.test(resumeId)) {
    return { success: false, error: "Invalid application or resume identifier." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Unauthorized. Please log in." };
  }

  const { data: application, error: appError } = await supabase
    .from("job_applications")
    .select("id, applicant_id, job_id, resume_id, status")
    .eq("id", applicationId)
    .eq("applicant_id", user.id)
    .maybeSingle<{
      id: string;
      applicant_id: string;
      job_id: string;
      resume_id: string | null;
      status: string | null;
    }>();

  if (appError || !application) {
    return { success: false, error: "Application not found." };
  }

  const normalizedStatus = String(application.status ?? "").trim().toLowerCase();
  if (normalizedStatus !== "applied" && normalizedStatus !== "new") {
    return {
      success: false,
      error: "Resume can only be changed while your application is in New & Screening.",
    };
  }

  const [{ data: resume }, { data: job }, { data: candidateProfile }] =
    await Promise.all([
      supabase
        .from("resumes")
        .select("*")
        .eq("id", resumeId)
        .eq("candidate_id", user.id)
        .is("deleted_at", null)
        .maybeSingle<CanonicalResumeInput & { title?: string | null }>(),
      supabase
        .from("job_postings")
        .select(
          "id, title, description, requirements, required_skills, industry, job_category, work_setup, location, city_id, province_id, min_experience, target_job_level, employment_type, embedding"
        )
        .eq("id", application.job_id)
        .maybeSingle<CanonicalJobInput & { id: string }>(),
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

  if (!resume) {
    return {
      success: false,
      error: "Selected resume was not found or has been deleted.",
    };
  }

  const canonicalMatch = job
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

  const admin = getAdminClient();
  const now = new Date().toISOString();
  const { error: updateError } = await admin
    .from("job_applications")
    .update({
      resume_id: resumeId,
      ...(canonicalMatch
        ? {
          match_score: canonicalMatch.score,
          technical_alignment: canonicalMatch.technical_alignment,
          role_fit: canonicalMatch.role_fit,
        }
        : {}),
      updated_at: now,
    })
    .eq("id", applicationId)
    .eq("applicant_id", user.id);

  if (updateError) {
    return {
      success: false,
      error: updateError.message || "Failed to update application resume.",
    };
  }

  try {
    await admin
      .from("applications")
      .update({ resume_id: resumeId })
      .eq("candidate_id", user.id)
      .eq("job_posting_id", application.job_id);
  } catch {
    // Non-blocking legacy sync
  }

  if (canonicalMatch && job) {
    try {
      await persistCanonicalMatchCache({
        applicantId: user.id,
        jobId: job.id,
        result: canonicalMatch,
      });
    } catch (cacheError) {
      console.warn("Match score cache persistence failed:", cacheError);
    }
  }

  revalidatePath(`/applicant/applications/${applicationId}`);
  revalidatePath("/applicant/applications");
  revalidatePath("/applicant/dashboard");
  revalidatePath("/hr/applicants");

  return {
    success: true,
    resumeTitle: resume.title?.trim() || "Resume",
    matchScore: canonicalMatch?.score ?? null,
  };
}