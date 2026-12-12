// ============================================================
// SAVE THIS AS: app/(dashboard)/jobs/page.tsx
// ============================================================

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Browse Jobs",
};

import { createClient, getCachedProfile, getCachedUser } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import type { JobPosting, Resume } from "@/lib/types";
import {
  computeCanonicalJobMatch,
  fetchCachedMatchScoresMap,
  getDisplayMatchScore,
  persistBatchCanonicalMatchCache,
  type CachedMatchScoreRow,
  type CanonicalMatchResult,
} from "@/lib/match-scoring";
import { type JobFitAnalysisOutput } from "@/lib/gemini";
import Link from "next/link";
import { JOB_INDUSTRIES } from "@/lib/constants";
import ApplicantJobsClient from "./jobs-client";
import JobsFilterBar from "./jobs-filter-bar";
import { PortalHeroBanner, PortalHeroStatTile } from "@/components/pwa/PortalHeroBanner";
import { resolveUserRoutingContext } from "@/lib/offboarding-server";
import { buildAppliedJobsState } from "@/lib/applicant-jobs";

interface Props {
  searchParams: Promise<{ resume_id?: string; payMin?: string; payMax?: string; location?: string; work_setup?: string; q?: string }>;
}

function filterByPayRange(job: JobPosting, payMin: number | null, payMax: number | null) {
  if (payMin === null && payMax === null) return true;
  if (!job.salary_min && !job.salary_max) return false;

  const minValue = typeof job.salary_min === "number" ? job.salary_min : null;
  const maxValue = typeof job.salary_max === "number" ? job.salary_max : null;

  if (payMin !== null && payMax !== null) {
    return (
      (minValue !== null && minValue >= payMin && minValue <= payMax) ||
      (maxValue !== null && maxValue >= payMin && maxValue <= payMax) ||
      (minValue !== null && maxValue !== null && payMin >= minValue && payMin <= maxValue)
    );
  }

  if (payMin !== null) {
    return (minValue !== null && minValue >= payMin) || (maxValue !== null && maxValue >= payMin);
  }

  if (payMax !== null) {
    return (minValue !== null && minValue <= payMax) || (maxValue !== null && maxValue <= payMax);
  }

  return true;
}

function buildResumeText(resume: Resume): string {
  if (resume.content_text && resume.content_text.trim()) {
    return resume.content_text;
  }

  const inputData = resume.input_data as Record<string, unknown> | undefined;
  if (!inputData) return "";

  const pieces: string[] = [];
  if (typeof inputData.summary === "string") pieces.push(inputData.summary);
  if (typeof inputData.experience === "string") pieces.push(inputData.experience);
  if (typeof inputData.education === "string") pieces.push(inputData.education);
  if (Array.isArray(inputData.skills)) pieces.push(inputData.skills.join(" "));
  if (Array.isArray(inputData.certifications)) pieces.push(inputData.certifications.join(" "));
  if (typeof inputData.personal_info === "object" && inputData.personal_info !== null) {
    const personal = inputData.personal_info as Record<string, unknown>;
    if (typeof personal.full_name === "string") pieces.push(personal.full_name);
    if (typeof personal.location === "string") pieces.push(personal.location);
  }

  return pieces.join(" ");
}

function formatSalaryRange(job: JobPosting): string | null {
  const minValue = typeof job.salary_min === "number" ? job.salary_min : null;
  const maxValue = typeof job.salary_max === "number" ? job.salary_max : null;

  if (minValue === null && maxValue === null) return null;
  if (minValue !== null && maxValue !== null) {
    return `₱${minValue.toLocaleString()} - ₱${maxValue.toLocaleString()}`;
  }

  if (minValue !== null) {
    return `From ₱${minValue.toLocaleString()}`;
  }

  return `Up to ₱${maxValue?.toLocaleString()}`;
}

function formatWorkSetup(workSetup: JobPosting["work_setup"]): string {
  if (workSetup === "remote" || workSetup === "wfh") return "Remote / WFH";
  if (workSetup === "hybrid") return "Hybrid";
  return "Onsite";
}

function formatEmploymentType(employmentType: JobPosting["employment_type"]): string {
  return employmentType
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatIndustry(industry: string | null): string | null {
  if (!industry) return null;

  return JOB_INDUSTRIES.find((item) => item.id === industry)?.label ?? industry;
}

export default async function JobsPage({ searchParams }: Props) {
  const [supabase, user, resolvedSearchParams] = await Promise.all([
    createClient(),
    getCachedUser(),
    searchParams,
  ]);
  const { resume_id: resumeId, payMin: payMinStr, payMax: payMaxStr, location, work_setup, q } = resolvedSearchParams;
  const searchQuery = q?.trim() ?? "";

  const payMin = payMinStr ? parseInt(payMinStr) : null;
  const payMax = payMaxStr ? parseInt(payMaxStr) : null;

  if (!user) redirect("/login");

  let query = supabase
    .from("job_postings")
    .select("*, departments(name), tenant:tenants(name)")
    .eq("is_published", true);

  if (location && location !== "all") {
    query = query.eq("location", location);
  }

  if (work_setup && work_setup !== "") {
    query = query.eq("work_setup", work_setup);
  }

  const [profile, { data: resumes }, { data: jobs }] = await Promise.all([
    getCachedProfile(user.id),
    supabase
      .from("resumes")
      .select("id, candidate_id, title, content_text, input_data, generated_content, pdf_url, is_primary, gemini_model, created_at, updated_at")
      .eq("candidate_id", user.id)
      .order("created_at", { ascending: false })
      .returns<Resume[]>(),
    query.order("created_at", { ascending: false }),
  ]);

  const isHR = profile?.role === "hr_manager" || profile?.role === "admin";
  if (isHR) redirect("/hr/jobs");

  const selectedResume = (resumeId
    ? resumes?.find((resume) => resume.id === resumeId)
    : resumes?.[0]) ?? null;

  // Server-side admin lookup for tenant names (bypasses tenants RLS for applicants)
  const tenantMap = new Map<string, string>();
  const creatorTenantMap = new Map<string, string>();

  try {
    const admin = getAdminClient();
    const rawJobs = (jobs ?? []) as Array<JobPosting & { created_by?: string | null }>;
    const creatorIds = Array.from(
      new Set(
        rawJobs
          .filter((j) => !j.tenant_id && j.created_by)
          .map((j) => j.created_by as string)
      )
    );

    if (creatorIds.length > 0) {
      const { data: creatorProfiles } = await admin
        .from("profiles")
        .select("id, tenant_id")
        .in("id", creatorIds);

      for (const cp of creatorProfiles ?? []) {
        if (cp.tenant_id) {
          creatorTenantMap.set(cp.id, cp.tenant_id);
        }
      }
    }

    const tenantIds = Array.from(
      new Set([
        ...rawJobs.map((j) => j.tenant_id).filter((id): id is string => Boolean(id)),
        ...Array.from(creatorTenantMap.values()),
      ])
    );

    if (tenantIds.length > 0) {
      const { data: tenants } = await admin
        .from("tenants")
        .select("id, name")
        .in("id", tenantIds);

      for (const t of tenants ?? []) {
        if (t.name?.trim()) {
          tenantMap.set(t.id, t.name.trim());
        }
      }
    }
  } catch (err) {
    console.error("ApplicantJobsPage tenant lookup error:", err);
  }

  const normalizedQuery = searchQuery.toLowerCase();
  const jobsWithCompany = (jobs ?? []).map((rawJob) => {
    const job = rawJob as JobPosting & { created_by?: string | null };
    const tenantRel = Array.isArray(job.tenant) ? job.tenant[0] : job.tenant;
    const creatorTenantId = job.created_by ? creatorTenantMap.get(job.created_by) : undefined;
    const companyName =
      tenantRel?.name?.trim() ||
      (job.tenant_id ? tenantMap.get(job.tenant_id) : undefined) ||
      (creatorTenantId ? tenantMap.get(creatorTenantId) : undefined) ||
      "Company";
    return {
      ...job,
      companyName,
    };
  });
  const filteredJobs = jobsWithCompany.filter((job) => {
    if (!filterByPayRange(job, payMin, payMax)) return false;
    if (!normalizedQuery) return true;
    const haystack = `${job.title ?? ""} ${job.companyName ?? ""} ${job.description ?? ""} ${job.location ?? ""} ${job.job_category ?? ""}`.toLowerCase();
    return haystack.includes(normalizedQuery);
  });
  const resumeText = selectedResume ? buildResumeText(selectedResume) : "";

  // Fetch candidate application statuses for all jobs shown from canonical table
  const { data: userApplications } = await supabase
    .from("job_applications")
    .select("id, job_id, status, match_score")
    .eq("applicant_id", user.id)
    .neq("status", "withdrawn");

  const { appliedJobIds, applicationsMap } =
    buildAppliedJobsState(userApplications);

<<<<<<< HEAD
  const isDefaultResume = Boolean(
    selectedResume && (!resumeId || selectedResume.id === resumes?.[0]?.id)
  );
  const cachedScoresMap: Map<string, CachedMatchScoreRow> =
    isDefaultResume && filteredJobs.length > 0
      ? await fetchCachedMatchScoresMap(
        user.id,
        filteredJobs.map((j) => (j as JobPosting).id)
      )
      : new Map<string, CachedMatchScoreRow>();

  const uncachedToPersist: Array<{ jobId: string; result: CanonicalMatchResult }> = [];

  const scoredJobs: Array<{
    job: JobPosting;
    score: number;
    fitMeta: {
      match_level: "High" | "Medium" | "Low";
      top_reasons: string[];
      gap_analysis: string;
      card_color_hex: string;
    };
  }> = selectedResume
      ? filteredJobs.map((job) => {
        const j = job as JobPosting;
        const cached = isDefaultResume ? cachedScoresMap.get(j.id) : undefined;

        let computedScore: number;
        let fitMeta: {
          match_level: "High" | "Medium" | "Low";
          top_reasons: string[];
          gap_analysis: string;
          card_color_hex: string;
        };

        if (cached) {
          computedScore = cached.score_total;
          const level: "High" | "Medium" | "Low" =
            computedScore >= 75 ? "High" : computedScore >= 50 ? "Medium" : "Low";
          const color =
            computedScore >= 75 ? "#10B981" : computedScore >= 50 ? "#F59E0B" : "#F43F5E";
          const reasons = Array.isArray(cached.reasons)
            ? cached.reasons.filter((r): r is string => typeof r === "string" && r.trim().length > 0)
            : [];
          fitMeta = {
            match_level: level,
            top_reasons:
              reasons.length >= 2
                ? reasons.slice(0, 2)
                : reasons.length === 1
                  ? [reasons[0], `Overall role alignment: ${computedScore}%`]
                  : [`Overall role alignment: ${computedScore}%`, `Matched to ${j.title}`],
            gap_analysis:
              level === "High"
                ? `Strong fit for ${j.title}.`
                : level === "Medium"
                  ? `Good foundational fit for ${j.title}.`
                  : `Partial match for ${j.title}.`,
            card_color_hex: color,
          };
        } else {
          const matchResult = computeCanonicalJobMatch({
            resume: selectedResume,
            job: j,
            jobEmbedding: j.embedding,
            resumeEmbedding: selectedResume.embedding,
            candidate: {
              city_id: profile?.city_id ?? null,
              province_id: profile?.province_id ?? null,
              preferred_work_setup: work_setup || profile?.work_setup || null,
              location: profile?.city ?? null,
            },
          });
          computedScore = matchResult.score;
          fitMeta = {
            match_level: matchResult.match_level,
            top_reasons: matchResult.top_reasons,
            gap_analysis: matchResult.gap_analysis,
            card_color_hex: matchResult.card_color_hex,
          };
          if (isDefaultResume) {
            uncachedToPersist.push({ jobId: j.id, result: matchResult });
          }
        }

        const appliedInfo = applicationsMap[j.id];
        const effectiveScore =
          appliedInfo?.hasApplied && typeof appliedInfo.matchScore === "number" && appliedInfo.matchScore > 0
            ? Math.round(Number(appliedInfo.matchScore))
            : computedScore;

        return {
          job: j,
          score: effectiveScore,
          fitMeta,
        };
      })
      : [];
=======
  const scoredJobs: Array<{ job: JobPosting; score: number; matchResult: CanonicalMatchResult }> = selectedResume
    ? filteredJobs.map((job) => {
      const j = job as JobPosting;
      const matchResult = computeCanonicalJobMatch({
        resume: selectedResume,
        job: j,
        candidate: {
          city_id: profile?.city_id ?? null,
          province_id: profile?.province_id ?? null,
          preferred_work_setup: work_setup || profile?.work_setup || null,
          location: profile?.city ?? null,
        },
      });

      const appliedInfo = applicationsMap[j.id];
      const effectiveScore =
        appliedInfo?.hasApplied && typeof appliedInfo.matchScore === "number" && appliedInfo.matchScore > 0
          ? Math.round(Number(appliedInfo.matchScore))
          : matchResult.score;

      return {
        job: j,
        score: effectiveScore,
        matchResult,
      };
    })
    : [];
>>>>>>> pwa-fix

  // Persist only uncached canonical match scores in background cache
  if (uncachedToPersist.length > 0) {
    void persistBatchCanonicalMatchCache(user.id, uncachedToPersist);
  }

  const jobScoresMap: Record<string, number> = {};
  for (const item of scoredJobs) {
    jobScoresMap[item.job.id] = item.score;
  }

  // "Jobs For You · Top Matches" strictly shows roles with score >= 50, sorted descending
  const recommendedJobs: Array<{ job: JobPosting; fit: JobFitAnalysisOutput }> = selectedResume
    ? scoredJobs
      .filter((item) => item.score >= 50)
      .sort((a, b) => b.score - a.score)
<<<<<<< HEAD
      .map(({ job, score, fitMeta }) => {
=======
      .map(({ job, score, matchResult }) => {
>>>>>>> pwa-fix
        const appliedInfo = applicationsMap[job.id];
        const isApplied = Boolean(appliedInfo?.hasApplied);
        const displayScore = getDisplayMatchScore({
          applied: isApplied,
          stored: appliedInfo?.matchScore ?? null,
          estimate: score,
        });
        return {
          job,
          fit: {
            fit_score: displayScore.value ?? score,
<<<<<<< HEAD
            match_level: fitMeta.match_level,
            top_reasons: fitMeta.top_reasons,
            gap_analysis: fitMeta.gap_analysis,
            card_color_hex: fitMeta.card_color_hex,
=======
            match_level: matchResult.match_level,
            top_reasons: matchResult.top_reasons,
            gap_analysis: matchResult.gap_analysis,
            card_color_hex: matchResult.card_color_hex,
>>>>>>> pwa-fix
          },
        };
      })
    : [];
  const allJobs: JobPosting[] = selectedResume
    ? [...scoredJobs].sort((a, b) => b.score - a.score).map((s) => s.job)
    : (filteredJobs as JobPosting[]);

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;
  const routing = await resolveUserRoutingContext(user.id, authRole);
  const isCandidate = routing.role === "candidate";

  const hasResume = (resumes?.length ?? 0) > 0;

  return (
    <div className="space-y-6">
      <PortalHeroBanner
        title="Browse Jobs"
        subtitle={
          hasResume
            ? "Explore open roles matched to your resume and skills"
            : "Explore all open roles or upload a resume for AI score-matching"
        }
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          <PortalHeroStatTile label="Top Matches" value={recommendedJobs.length} />
          <PortalHeroStatTile label="All Open Roles" value={allJobs.length} />
          <PortalHeroStatTile
            label="Active Resume"
            value={selectedResume?.title || (hasResume ? "Default Resume" : "No resume yet")}
            className="col-span-2 sm:col-span-1"
          />
        </div>
      </PortalHeroBanner>

      <JobsFilterBar
        resumes={(resumes ?? []).map((r) => ({ id: r.id, title: r.title, created_at: r.created_at }))}
        selectedResumeId={selectedResume?.id ?? ""}
        initialQuery={searchQuery}
        initialPayMin={payMin}
        initialPayMax={payMax}
        initialLocation={location ?? "all"}
        initialWorkSetup={work_setup ?? ""}
      />

      <ApplicantJobsClient
        recommendedJobs={recommendedJobs}
        allJobs={allJobs}
        jobScoresMap={jobScoresMap}
        selectedResumeTitle={selectedResume?.title ?? undefined}
        appliedJobIds={appliedJobIds}
        applicationsMap={applicationsMap}
        isCandidate={isCandidate}
        hasResume={hasResume}
      />
    </div>
  );
}
