import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Job Details",
};
import { redirect, notFound } from "next/navigation";
import { resolveUserRoutingContext } from "@/lib/offboarding-server";
import type { JobPosting, Profile, Resume } from "@/lib/types";
import JobDetailContent from "@/components/jobs/job-detail-content";
import {
  computeCanonicalJobMatch,
  fetchCachedMatchScore,
  persistCanonicalMatchCache,
} from "@/lib/match-scoring";

export default async function ApplicantJobDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: job } = await supabase
    .from("job_postings")
    .select("*, tenant:tenants(name)")
    .eq("id", id)
    .single<JobPosting>();

  if (!job) notFound();

  const { data: existingApplicationRow } = await supabase
    .from("job_applications")
    .select("id, status, match_score")
    .eq("applicant_id", user.id)
    .eq("job_id", id)
    .maybeSingle();

  const existingApplication =
    existingApplicationRow &&
      String(existingApplicationRow.status ?? "").trim().toLowerCase() !== "withdrawn"
      ? existingApplicationRow
      : null;

  const hasApplied = !!existingApplication;

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, city_id, province_id, work_setup, city")
    .eq("id", user.id)
    .single<Pick<Profile, "role" | "city_id" | "province_id" | "work_setup" | "city">>();

  const routing = await resolveUserRoutingContext(user.id, authRole);
  const isCandidate = routing.role === "candidate";

  let matchScore = (existingApplication?.match_score as number | null) ?? null;

  if (matchScore === null && isCandidate) {
    const cached = await fetchCachedMatchScore(user.id, id);
    if (cached) {
      matchScore = cached.score_total;
    } else {
      const { data: resumes } = await supabase
        .from("resumes")
        .select("*")
        .eq("candidate_id", user.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .returns<Resume[]>();

      const primaryResume = resumes?.[0] ?? null;
      if (primaryResume) {
        const result = computeCanonicalJobMatch({
          resume: primaryResume,
          job,
          jobEmbedding: job.embedding,
          resumeEmbedding: primaryResume.embedding,
          candidate: {
            city_id: profile?.city_id ?? null,
            province_id: profile?.province_id ?? null,
            preferred_work_setup: profile?.work_setup ?? null,
            location: profile?.city ?? null,
          },
        });
        matchScore = result.score;
        void persistCanonicalMatchCache({
          applicantId: user.id,
          jobId: id,
          result,
        });
      }
    }
  }

  return (
    <JobDetailContent
      job={job}
      hasApplied={hasApplied}
      matchScore={matchScore}
      isCandidate={isCandidate}
    />
  );
}
