"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Briefcase, Building2, CheckCircle2, FileText, Laptop, Sparkles, Wallet, X } from "lucide-react";
import type { JobPosting } from "@/lib/types";
import type { JobFitAnalysisOutput } from "@/lib/gemini";
import { getDisplayMatchScore } from "@/lib/match-scoring";
import { formatApplicationStageLabel, type AppliedJobInfo } from "@/lib/applicant-jobs";
import JobDetailModal from "@/components/jobs/job-detail-modal";
import { MatchScorePill } from "@/components/ui/match-score-pill";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";

interface ApplicantJobsClientProps {
  recommendedJobs: Array<{ job: JobPosting; fit: JobFitAnalysisOutput }>;
  allJobs: JobPosting[];
  jobScoresMap?: Record<string, number>;
  selectedResumeTitle?: string;
  appliedJobIds?: string[];
  applicationsMap: Record<string, AppliedJobInfo>;
  isCandidate: boolean;
  hasResume?: boolean;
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

function getWorkSetupPillClass(workSetup: JobPosting["work_setup"]): string {
  if (workSetup === "remote" || workSetup === "wfh") {
    return "border-sky-200/80 bg-sky-50/80 text-sky-700";
  }
  if (workSetup === "hybrid") {
    return "border-indigo-200/80 bg-indigo-50/80 text-indigo-700";
  }
  return "border-amber-200/80 bg-amber-50/80 text-amber-700";
}

function formatEmploymentType(employmentType: JobPosting["employment_type"]): string {
  return String(employmentType ?? "")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function resolveCompanyName(job: JobPosting): string {
  if (job.companyName && job.companyName.trim()) {
    return job.companyName.trim();
  }
  const tenantRel = Array.isArray(job.tenant) ? job.tenant[0] : job.tenant;
  if (tenantRel?.name && tenantRel.name.trim()) {
    return tenantRel.name.trim();
  }
  return "Company";
}

function PaginationControls({
  currentPage,
  totalPages,
  onPageChange,
}: {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}) {
  if (totalPages <= 1) return null;

  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
      <button
        type="button"
        disabled={currentPage <= 1}
        onClick={() => onPageChange(currentPage - 1)}
        className="rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        Previous
      </button>
      <span className="text-xs font-semibold text-slate-600">
        Page {currentPage} of {totalPages}
      </span>
      <button
        type="button"
        disabled={currentPage >= totalPages}
        onClick={() => onPageChange(currentPage + 1)}
        className="rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        Next
      </button>
    </div>
  );
}

function formatPostedRelative(dateStr: string): string {
  const diffMs = Date.now() - new Date(dateStr).getTime();
  const days = Math.floor(diffMs / 86_400_000);
  if (days <= 0) return "Posted today";
  if (days === 1) return "Posted 1d ago";
  if (days < 7) return `Posted ${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 4) return `Posted ${weeks}w ago`;
  return `Posted ${new Date(dateStr).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

const JOBS_FOR_YOU_PAGE_SIZE = 5;
const ALL_JOBS_PAGE_SIZE = 10;

export default function ApplicantJobsClient({
  recommendedJobs,
  allJobs,
  jobScoresMap = {},
  selectedResumeTitle,
  appliedJobIds = [],
  applicationsMap,
  isCandidate,
  hasResume = true,
}: ApplicantJobsClientProps) {
  const searchParams = useSearchParams();
  const [manualJob, setManualJob] = useState<JobPosting | null>(null);
  const [closedJobId, setClosedJobId] = useState<string | null>(null);
  const [jobsForYouPage, setJobsForYouPage] = useState(1);
  const [allJobsPage, setAllJobsPage] = useState(1);
  const [optimisticAppliedIds, setOptimisticAppliedIds] = useState<string[]>([]);
  const [resumePromptJobTitle, setResumePromptJobTitle] = useState<string | null>(null);

  useEffect(() => {
    if (!resumePromptJobTitle) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setResumePromptJobTitle(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [resumePromptJobTitle]);

  const appliedJobIdSet = useMemo(() => {
    const set = new Set<string>(appliedJobIds);
    for (const [jobId, info] of Object.entries(applicationsMap)) {
      if (info?.hasApplied) {
        set.add(jobId);
      }
    }
    for (const jobId of optimisticAppliedIds) {
      set.add(jobId);
    }
    return set;
  }, [appliedJobIds, applicationsMap, optimisticAppliedIds]);

  const sortedRecommendedJobs = useMemo(() => {
    return [...recommendedJobs]
      .filter(({ job, fit }) => {
        const info = applicationsMap[job.id];
        const score =
          getDisplayMatchScore({
            applied: Boolean(info?.hasApplied),
            stored: info?.matchScore ?? null,
            estimate: jobScoresMap[job.id] ?? (fit.is_fallback ? null : fit.fit_score),
          }).value ?? -1;
        return score >= 50;
      })
      .sort((a, b) => {
        const aInfo = applicationsMap[a.job.id];
        const bInfo = applicationsMap[b.job.id];
        const aScore =
          getDisplayMatchScore({
            applied: Boolean(aInfo?.hasApplied),
            stored: aInfo?.matchScore ?? null,
            estimate: jobScoresMap[a.job.id] ?? (a.fit.is_fallback ? null : a.fit.fit_score),
          }).value ?? -1;
        const bScore =
          getDisplayMatchScore({
            applied: Boolean(bInfo?.hasApplied),
            stored: bInfo?.matchScore ?? null,
            estimate: jobScoresMap[b.job.id] ?? (b.fit.is_fallback ? null : b.fit.fit_score),
          }).value ?? -1;
        return bScore - aScore;
      });
  }, [recommendedJobs, applicationsMap, jobScoresMap]);

  const jobsForYouTotalPages = Math.max(1, Math.ceil(sortedRecommendedJobs.length / JOBS_FOR_YOU_PAGE_SIZE));
  const safeJobsForYouPage = Math.min(jobsForYouPage, jobsForYouTotalPages);
  const pagedRecommendedJobs = sortedRecommendedJobs.slice(
    (safeJobsForYouPage - 1) * JOBS_FOR_YOU_PAGE_SIZE,
    safeJobsForYouPage * JOBS_FOR_YOU_PAGE_SIZE,
  );

  const allJobsTotalPages = Math.max(1, Math.ceil(allJobs.length / ALL_JOBS_PAGE_SIZE));
  const safeAllJobsPage = Math.min(allJobsPage, allJobsTotalPages);
  const pagedAllJobs = allJobs.slice(
    (safeAllJobsPage - 1) * ALL_JOBS_PAGE_SIZE,
    safeAllJobsPage * ALL_JOBS_PAGE_SIZE,
  );

  const estimatedScoresMap = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const [jobId, score] of Object.entries(jobScoresMap)) {
      map.set(jobId, score);
    }
    recommendedJobs.forEach(({ job, fit }) => {
      if (!map.has(job.id)) {
        map.set(job.id, fit.is_fallback ? null : fit.fit_score);
      }
    });
    return map;
  }, [recommendedJobs, jobScoresMap]);

  const allJobsMap = useMemo(() => {
    const map = new Map<string, JobPosting>();
    allJobs.forEach((j) => map.set(j.id, j));
    recommendedJobs.forEach(({ job }) => map.set(job.id, job));
    return map;
  }, [allJobs, recommendedJobs]);

  const jobIdParam = searchParams.get("jobId");
  const selectedJob = useMemo(() => {
    if (manualJob) return manualJob;
    if (jobIdParam && jobIdParam !== closedJobId && allJobsMap.has(jobIdParam)) {
      return allJobsMap.get(jobIdParam) || null;
    }
    return null;
  }, [manualJob, jobIdParam, closedJobId, allJobsMap]);

  const openJobModal = (job: JobPosting) => {
    setClosedJobId(null);
    setManualJob(job);
    const params = new URLSearchParams(window.location.search);
    params.set("jobId", job.id);
    window.history.pushState(null, "", `${window.location.pathname}?${params.toString()}`);
  };

  const closeJobModal = () => {
    if (jobIdParam) setClosedJobId(jobIdParam);
    setManualJob(null);
    const params = new URLSearchParams(window.location.search);
    params.delete("jobId");
    const newSearch = params.toString();
    const newUrl = newSearch ? `${window.location.pathname}?${newSearch}` : window.location.pathname;
    window.history.pushState(null, "", newUrl);
  };

  return (
    <>
      <section className="space-y-5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900">
                Jobs For You
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-[#E0D9FC] bg-[#F0ECFF] px-2.5 py-0.5 text-xs font-semibold text-[#1F195E]">
                <Sparkles className="h-3.5 w-3.5" />
                Top Matches
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-600">
              Ranked by match score using {selectedResumeTitle ?? "your selected resume"}
            </p>
          </div>
          {selectedResumeTitle ? (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#E0D9FC] bg-[#F0ECFF] px-3 py-1 text-xs font-semibold text-[#1F195E]">
              <span className="material-symbols-outlined text-[15px]" style={{ fontVariationSettings: "'FILL' 1" }}>check_circle</span>
              <span className="max-w-[180px] truncate">{selectedResumeTitle}</span>
            </div>
          ) : null}
        </div>

        {!hasResume ? (
          <WorkspaceCard variant="glass" className="p-6 flex flex-col items-center justify-between gap-4 text-center sm:flex-row sm:text-left">
            <div className="flex flex-col sm:flex-row items-center gap-4">
              <WorkspaceIconBadge tone="indigo" className="h-11 w-11">
                <FileText className="h-5 w-5" />
              </WorkspaceIconBadge>
              <div className="space-y-1">
                <p className="text-sm font-bold text-[#1E1B4B]">
                  Unlock AI Job Matching
                </p>
                <p className="text-sm text-[#5B5896]">
                  Upload or create your resume to unlock AI match scores and streamline finding roles tailored to your skills
                </p>
              </div>
            </div>
            <Link
              href="/applicant/resume"
              className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#2a2666]"
            >
              <span>Create or Upload Resume</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </WorkspaceCard>
        ) : sortedRecommendedJobs.length > 0 ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
              {pagedRecommendedJobs.map(({ job, fit }) => {
                const companyName = resolveCompanyName(job);
                const salaryRange = formatSalaryRange(job);
                const appliedInfo = applicationsMap[job.id];
                const hasApplied = appliedJobIdSet.has(job.id);
                const displayScore = getDisplayMatchScore({
                  applied: hasApplied,
                  stored: appliedInfo?.matchScore ?? null,
                  estimate: jobScoresMap[job.id] ?? (fit.is_fallback ? null : fit.fit_score),
                });
                return (
                  <article
                    key={job.id}
                    onClick={() => openJobModal(job)}
                    className="min-w-0 rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-4 sm:p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] hover:border-[#1E1B4B]/25 hover:shadow-[0_16px_36px_-10px_rgba(30,27,75,0.12)] transition-all cursor-pointer group flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3 min-w-0">
                      {/* Top Row */}
                      <div className="flex items-start justify-between gap-3 min-w-0">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-base sm:text-lg font-bold text-slate-900 group-hover:text-[#1F195E] transition-colors truncate">
                            {job.title}
                          </h3>
                          <p className="mt-1 flex items-center gap-1.5 text-xs sm:text-sm text-slate-600 truncate">
                            <Building2 className="h-3.5 w-3.5 shrink-0 text-[#1F195E]" />
                            <span className="truncate font-medium text-slate-700">{companyName}</span>
                            {job.location ? <span className="truncate text-slate-500">• {job.location}</span> : null}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <MatchScorePill score={displayScore.value} emptyLabel="Recommended" />
                          {hasApplied ? (
                            <span className="inline-flex items-center gap-1 shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              {formatApplicationStageLabel(appliedInfo?.status)}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Middle Row */}
                      <div className="flex flex-wrap gap-2">
                        {salaryRange ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/80 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                            <Wallet className="h-3.5 w-3.5 shrink-0" />
                            {salaryRange}
                          </span>
                        ) : null}
                        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${getWorkSetupPillClass(job.work_setup)}`}>
                          <Laptop className="h-3.5 w-3.5 shrink-0" />
                          {formatWorkSetup(job.work_setup)}
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E0D9FC] bg-[#F4F1FF] px-2.5 py-1 text-xs font-semibold text-[#1F195E]">
                          <Briefcase className="h-3.5 w-3.5 shrink-0" />
                          {formatEmploymentType(job.employment_type)}
                        </span>
                      </div>

                      <p className="line-clamp-2 text-sm text-slate-600">
                        {fit.top_reasons[0] || job.description}
                      </p>
                    </div>

                    {/* Bottom Row */}
                    <div className="flex items-center justify-between gap-3 border-t border-[#F0ECFF] pt-3">
                      <span className="text-xs text-slate-500">{formatPostedRelative(job.created_at)}</span>
                      {hasApplied ? (
                        <Link
                          href="/applicant/applications"
                          onClick={(e) => e.stopPropagation()}
                          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors"
                        >
                          View Application
                        </Link>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openJobModal(job);
                          }}
                          className="rounded-lg bg-[#1F195E] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2a2376] transition-colors"
                        >
                          Quick Apply
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
            <PaginationControls
              currentPage={safeJobsForYouPage}
              totalPages={jobsForYouTotalPages}
              onPageChange={setJobsForYouPage}
            />
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center bg-white">
            <p className="text-sm text-slate-600">No recommended jobs matching your criteria.</p>
          </div>
        )}
      </section>

      <section className="space-y-4 min-w-0">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-bold text-[#1E1B4B]">All Open Roles</h2>
          <span className="rounded-full bg-[#ECEAF9] border border-[#1E1B4B]/10 text-[#1E1B4B] px-3 py-0.5 text-xs font-semibold">
            {allJobs.length} openings
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
          {pagedAllJobs.map((job) => {
            const companyName = resolveCompanyName(job);
            const salaryRange = formatSalaryRange(job);
            const appliedInfo = applicationsMap[job.id];
            const hasApplied = appliedJobIdSet.has(job.id);
            const displayScore = getDisplayMatchScore({
              applied: hasApplied,
              stored: appliedInfo?.matchScore ?? null,
              estimate: jobScoresMap[job.id] ?? null,
            });
            return (
              <article
                key={job.id}
                className="min-w-0 rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-4 sm:p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] hover:border-[#1E1B4B]/25 hover:shadow-[0_16px_36px_-10px_rgba(30,27,75,0.12)] transition-all cursor-pointer group flex flex-col justify-between gap-4"
                onClick={() => openJobModal(job)}
              >
                <div className="space-y-3 min-w-0">
                  {/* Top Row */}
                  <div className="flex items-start justify-between gap-3 min-w-0">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-base sm:text-lg font-bold text-slate-900 group-hover:text-[#1F195E] transition-colors truncate">
                        {job.title}
                      </h3>
                      <p className="mt-1 flex items-center gap-1.5 text-xs sm:text-sm text-slate-600 truncate">
                        <Building2 className="h-3.5 w-3.5 shrink-0 text-[#1F195E]" />
                        <span className="truncate font-medium text-slate-700">{companyName}</span>
                        {job.location ? <span className="truncate text-slate-500">• {job.location}</span> : null}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {hasResume && displayScore.value !== null ? (
                        <MatchScorePill score={displayScore.value} />
                      ) : null}
                      {hasApplied ? (
                        <span className="inline-flex items-center gap-1 shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" />
                          {formatApplicationStageLabel(appliedInfo?.status)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Middle Row */}
                  <div className="flex flex-wrap gap-2">
                    {salaryRange ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/80 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                        <Wallet className="h-3.5 w-3.5 shrink-0" />
                        {salaryRange}
                      </span>
                    ) : null}
                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${getWorkSetupPillClass(job.work_setup)}`}>
                      <Laptop className="h-3.5 w-3.5 shrink-0" />
                      {formatWorkSetup(job.work_setup)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E0D9FC] bg-[#F4F1FF] px-2.5 py-1 text-xs font-semibold text-[#1F195E]">
                      <Briefcase className="h-3.5 w-3.5 shrink-0" />
                      {formatEmploymentType(job.employment_type)}
                    </span>
                  </div>

                  <p className="line-clamp-2 text-sm text-slate-600">
                    {job.description}
                  </p>
                </div>

                {/* Bottom Row */}
                <div className="flex items-center justify-between gap-3 border-t border-[#F0ECFF] pt-3">
                  <span className="text-xs text-slate-500">{formatPostedRelative(job.created_at)}</span>
                  {hasApplied ? (
                    <Link
                      href="/applicant/applications"
                      onClick={(e) => e.stopPropagation()}
                      className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors"
                    >
                      View Application
                    </Link>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openJobModal(job);
                        }}
                        className="rounded-lg border border-[#E0D9FC] bg-[#F0ECFF] px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] hover:bg-[#ECEAF9] transition-colors cursor-pointer"
                      >
                        View Details
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!hasResume) {
                            setResumePromptJobTitle(job.title);
                            return;
                          }
                          openJobModal(job);
                        }}
                        className="rounded-lg bg-[#1E1B4B] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors cursor-pointer"
                      >
                        Apply
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        <PaginationControls
          currentPage={safeAllJobsPage}
          totalPages={allJobsTotalPages}
          onPageChange={setAllJobsPage}
        />
      </section>

      <JobDetailModal
        job={selectedJob}
        onClose={closeJobModal}
        appliedJobIds={Array.from(appliedJobIdSet)}
        applicationsMap={applicationsMap}
        estimatedMatchScore={selectedJob && hasResume ? (estimatedScoresMap.get(selectedJob.id) ?? null) : null}
        isCandidate={isCandidate}
        onApplicationSubmitted={(jobId) =>
          setOptimisticAppliedIds((prev) =>
            prev.includes(jobId) ? prev : [...prev, jobId]
          )
        }
      />

      {/* Resume Required Modal when hasResume === false */}
      {resumePromptJobTitle && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1E1B4B]/45 p-4 sm:p-8 backdrop-blur-xs"
          onClick={() => setResumePromptJobTitle(null)}
        >
          <WorkspaceCard
            variant="glass"
            className="w-full max-w-md p-6 space-y-5 shadow-[0_24px_48px_-12px_rgba(30,27,75,0.25)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <WorkspaceIconBadge tone="indigo">
                  <FileText className="h-5 w-5" />
                </WorkspaceIconBadge>
                <div>
                  <h3 className="text-base font-bold text-[#1E1B4B]">
                    Resume Required to Apply
                  </h3>
                  <p className="text-xs text-[#5B5896] truncate max-w-[260px]">
                    {resumePromptJobTitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResumePromptJobTitle(null)}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-[#5B5896] hover:bg-[#F5F6FB] hover:text-[#1E1B4B] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-sm text-[#5B5896] leading-relaxed">
              Before submitting your application, please upload a PDF resume or build one with our AI Resume Builder so employers can review your qualifications and match score.
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setResumePromptJobTitle(null)}
                className="rounded-xl border border-[#1E1B4B]/12 bg-white px-4 py-2.5 text-xs font-semibold text-[#5B5896] hover:bg-[#F8F9FC] transition-colors cursor-pointer"
              >
                Keep Browsing
              </button>
              <Link
                href="/applicant/resume"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
              >
                <span>Create or Upload Resume</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </WorkspaceCard>
        </div>
      )}
    </>
  );
}
