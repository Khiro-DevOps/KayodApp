"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PageHeroHeader } from "@/components/ui/option-b-surfaces";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { computeJobHeadcount, formatHeadcountPillText } from "@/lib/job-headcount";
import { closeJobPosting, updateWalkInHireCount } from "./actions";

const PAGE_BATCH_SIZE = 20;

type ManageJobPosting = {
  id: string;
  title: string;
  description: string;
  requirements: string | null;
  employment_type: string;
  work_setup?: string | null;
  work_location_id?: string | null;
  branch_name?: string | null;
  location: string | null;
  salary_min: number | null;
  salary_max: number | null;
  currency: string;
  slots: number;
  hired_walkin_count?: number;
  onlineHiredCount?: number;
  isLegacy?: boolean;
  is_published: boolean;
  created_at: string;
  closes_at: string | null;
  departments?: { name?: string | null } | null;
  applicantCount: number;
  required_skills?: string[] | null;
  created_by?: string | null;
  ownerName?: string | null;
};

type ManageJobsWorkspaceProps = {
  jobs: ManageJobPosting[];
  companyName: string;
  nextCursor?: string | null;
  currentCursor?: string | null;
  canManageWalkIn?: boolean;
};

function formatEmploymentType(value: string) {
  return value
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatWorkSetup(value: string | null | undefined) {
  if (!value) return null;
  const normalized = value.toLowerCase().trim();
  if (normalized === "onsite" || normalized === "on_site" || normalized === "on-site") {
    return "Onsite";
  }
  if (normalized === "hybrid") {
    return "Hybrid";
  }
  if (normalized === "remote" || normalized === "wfh") {
    return "Remote";
  }
  return normalized
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatCurrencyRange(job: ManageJobPosting) {
  const hasMin = typeof job.salary_min === "number";
  const hasMax = typeof job.salary_max === "number";

  if (!hasMin && !hasMax) {
    return "Not specified";
  }

  const formatter = new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: job.currency || "PHP",
    maximumFractionDigits: 0,
  });

  if (hasMin && hasMax) {
    return `${formatter.format(job.salary_min!)} – ${formatter.format(job.salary_max!)}`;
  }

  if (hasMin) {
    return `From ${formatter.format(job.salary_min!)}`;
  }

  return `Up to ${formatter.format(job.salary_max!)}`;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

function matchesSearch(job: ManageJobPosting, query: string) {
  if (!query) return true;

  const haystack = [
    job.title,
    job.location ?? "",
    job.branch_name ?? "",
    job.description,
    job.requirements ?? "",
    job.employment_type,
    job.departments?.name ?? "",
    ...(job.required_skills ?? []),
  ]
    .join(" ")
    .toLowerCase();

  return haystack.includes(query);
}

export default function ManageJobsWorkspace({
  jobs,
  nextCursor,
  currentCursor,
  canManageWalkIn = false,
}: ManageJobsWorkspaceProps) {
  const router = useRouter();
  const [jobRows, setJobRows] = useState<ManageJobPosting[]>(jobs);
  const [search, setSearch] = useState("");
  const [activeJobId, setActiveJobId] = useState(jobs[0]?.id ?? "");
  const [visibleCount, setVisibleCount] = useState(PAGE_BATCH_SIZE);
  const [walkInModalJobId, setWalkInModalJobId] = useState<string | null>(null);
  const [walkInDraftCount, setWalkInDraftCount] = useState<number>(0);
  const [walkInNote, setWalkInNote] = useState<string>("");
  const [isSavingWalkIn, setIsSavingWalkIn] = useState(false);
  const [isClosingJob, setIsClosingJob] = useState(false);
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setJobRows(jobs);
  }, [jobs]);

  useEffect(() => {
    if (!walkInModalJobId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isSavingWalkIn) {
        setWalkInModalJobId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [walkInModalJobId, isSavingWalkIn]);

  const normalizedSearch = search.trim().toLowerCase();
  const visibleJobs = useMemo(
    () => jobRows.filter((job) => matchesSearch(job, normalizedSearch)),
    [jobRows, normalizedSearch]
  );

  const handleSearchChange = (value: string) => {
    setSearch(value);
    setVisibleCount(PAGE_BATCH_SIZE);
    if (listContainerRef.current) {
      listContainerRef.current.scrollTop = 0;
    }
  };

  const paginatedJobs = useMemo(
    () => visibleJobs.slice(0, visibleCount),
    [visibleJobs, visibleCount]
  );
  const hasMore = paginatedJobs.length < visibleJobs.length;

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    const root = listContainerRef.current;
    if (!sentinel || !root || !hasMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(prev + PAGE_BATCH_SIZE, visibleJobs.length));
        }
      },
      {
        root,
        rootMargin: "80px 0px",
        threshold: 0.1,
      }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, visibleJobs.length]);

  if (jobs.length === 0) {
    return (
      <WorkspaceCard variant="glass" className="flex items-center justify-center px-6 py-16 font-sans">
        <div className="max-w-xl space-y-5 text-center">
          <WorkspaceIconBadge tone="indigo" className="mx-auto h-14 w-14 rounded-2xl">
            <span className="material-symbols-outlined text-[28px]">work</span>
          </WorkspaceIconBadge>
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#5B5896]">
              RECRUITMENT &amp; HIRING
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-[#1E1B4B] sm:text-3xl">
              Manage Jobs
            </h1>
            <p className="text-sm leading-6 text-text-muted">
              No job postings found for this company workspace. Click &quot;+ New Job&quot; to create your first listing.
            </p>
          </div>
          <Link
            href="/hr/jobs/new"
            className="inline-flex items-center justify-center rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-indigo-900"
          >
            + New Job
          </Link>
        </div>
      </WorkspaceCard>
    );
  }

  const selectedJob = visibleJobs.find((job) => job.id === activeJobId) ?? visibleJobs[0] ?? null;
  const selectedSkills = (selectedJob?.required_skills ?? []).filter(
    (skill): skill is string => typeof skill === "string" && skill.trim().length > 0
  );
  const selectedHeadcount = selectedJob
    ? computeJobHeadcount({
        slots: selectedJob.slots,
        onlineHiredCount: selectedJob.onlineHiredCount ?? 0,
        hiredWalkinCount: selectedJob.hired_walkin_count ?? 0,
      })
    : null;
  const walkInModalJob = walkInModalJobId
    ? jobRows.find((job) => job.id === walkInModalJobId) ?? null
    : null;
  const walkInModalHeadcount = walkInModalJob
    ? computeJobHeadcount({
        slots: walkInModalJob.slots,
        onlineHiredCount: walkInModalJob.onlineHiredCount ?? 0,
        hiredWalkinCount: walkInModalJob.hired_walkin_count ?? 0,
      })
    : null;

  const openWalkInModal = (job: ManageJobPosting) => {
    setWalkInModalJobId(job.id);
    setWalkInDraftCount(job.hired_walkin_count ?? 0);
    setWalkInNote("");
  };

  const handleSaveWalkIn = async () => {
    if (!walkInModalJob) return;
    setIsSavingWalkIn(true);
    try {
      const res = await updateWalkInHireCount({
        jobId: walkInModalJob.id,
        nextWalkInCount: walkInDraftCount,
        note: walkInNote,
      });
      if (!res.success) {
        toast.error(res.error || "Failed to update walk-in headcount");
        return;
      }

      setJobRows((prev) =>
        prev.map((row) =>
          row.id === walkInModalJob.id
            ? { ...row, hired_walkin_count: res.hired_walkin_count ?? walkInDraftCount }
            : row
        )
      );
      toast.success("Walk-in headcount updated");
      setWalkInModalJobId(null);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update walk-in headcount");
    } finally {
      setIsSavingWalkIn(false);
    }
  };

  const handleCloseFullJob = async (jobId: string) => {
    setIsClosingJob(true);
    try {
      const res = await closeJobPosting(jobId);
      if (!res.success) {
        toast.error(res.error || "Failed to mark job as closed");
        return;
      }
      setJobRows((prev) =>
        prev.map((row) => (row.id === jobId ? { ...row, is_published: false } : row))
      );
      toast.success("Job posting marked as closed");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to mark job as closed");
    } finally {
      setIsClosingJob(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.08em] text-[#5B5896]">
            RECRUITMENT &amp; HIRING
          </p>
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-[#1E1B4B]">
            Manage Jobs
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            Create, publish, and manage open roles across your workspace
          </p>
        </div>
        <Link
          href="/hr/jobs/new"
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-indigo-900"
        >
          <span className="material-symbols-outlined text-[18px]">add</span>
          New Job
        </Link>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(340px,400px)_minmax(0,1fr)] lg:items-start">
        {/* Left Master List */}
        <aside className="flex min-w-0 flex-col gap-3.5">
          <div className="relative">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-text-muted">
              search
            </span>
            <input
              value={search}
              onChange={(event) => handleSearchChange(event.target.value)}
              className="w-full rounded-2xl border border-[#1E1B4B]/[0.08] bg-white py-2.5 pl-9 pr-4 text-sm text-slate-900 shadow-xs outline-none transition-colors placeholder:text-text-muted/70 focus:border-[#1E1B4B] focus:ring-2 focus:ring-[#1E1B4B]/15"
              placeholder="Search jobs..."
              type="text"
            />
          </div>

          <div
            ref={listContainerRef}
            className="modern-scrollbar max-h-[690px] space-y-2.5 overflow-y-auto pr-1 scrollbar-thin scrollbar-thumb-slate-200 scrollbar-track-transparent"
          >
            {visibleJobs.length === 0 ? (
              <WorkspaceCard variant="glass" className="border-dashed p-6 text-center">
                <p className="text-sm font-semibold text-[#1E1B4B]">No matching jobs</p>
                <p className="mt-1 text-xs text-text-muted">
                  Clear the search to view all listings.
                </p>
              </WorkspaceCard>
            ) : (
              <>
                {paginatedJobs.map((job) => {
                  const departmentName = job.departments?.name?.trim() || "General";
                  const isActive = selectedJob?.id === job.id;
                  const workSetupLabel = formatWorkSetup(job.work_setup);

                  return (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => setActiveJobId(job.id)}
                      className="w-full text-left block"
                    >
                      <div
                        className={`relative rounded-[24px] p-3.5 transition-all duration-150 ${
                          isActive
                            ? "bg-white border-2 border-[#1E1B4B] ring-4 ring-[#1E1B4B]/[0.08] shadow-[0_14px_32px_-8px_rgba(30,27,75,0.18)]"
                            : "bg-white hover:bg-[#F8F9FC] border border-[#1E1B4B]/[0.08] shadow-[0_8px_24px_-8px_rgba(30,27,75,0.05)]"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
                              isActive
                                ? "bg-[#1E1B4B] text-white"
                                : "bg-[#ECEAF9] text-[#1E1B4B]"
                            }`}
                          >
                            <span className="material-symbols-outlined text-[18px]">work</span>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <p className="truncate text-[15px] font-semibold text-[#1E1B4B]">
                                {job.title}
                              </p>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {isActive && (
                                  <span className="rounded-full bg-[#1E1B4B] px-2 py-0.5 text-[10px] font-semibold text-white whitespace-nowrap">
                                    Viewing
                                  </span>
                                )}
                                <span
                                  className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                    job.is_published
                                      ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                                      : "border border-slate-200 bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  {job.is_published ? "Published" : "Draft"}
                                </span>
                              </div>
                            </div>
                            <p className="mt-0.5 truncate text-xs text-text-muted">
                              {departmentName}
                              {workSetupLabel ? ` · ${workSetupLabel}` : ""} ·{" "}
                              {formatEmploymentType(job.employment_type)}
                            </p>
                          </div>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 whitespace-nowrap">
                            {formatCurrencyRange(job)}
                          </span>
                          <span className="rounded-full border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] px-2 py-0.5 font-medium text-[#1E1B4B] whitespace-nowrap">
                            {job.applicantCount} applicant{job.applicantCount === 1 ? "" : "s"}
                          </span>
                          <span className="rounded-full bg-[#ECEAF9]/70 px-2 py-0.5 font-medium text-[#1E1B4B] whitespace-nowrap">
                            {job.ownerName?.trim() || "HR Team"}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}

                <div ref={loadMoreRef} className="pt-1 text-center">
                  <WorkspaceCard
                    variant="inset"
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-text-muted"
                  >
                    <span>
                      Showing {paginatedJobs.length} of {visibleJobs.length} role{visibleJobs.length === 1 ? "" : "s"}
                    </span>
                    <div className="flex items-center gap-3">
                      {currentCursor ? (
                        <Link
                          href="/hr/jobs"
                          className="font-semibold text-slate-700 hover:underline"
                        >
                          Newest Page
                        </Link>
                      ) : null}
                      {hasMore ? (
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleCount((prev) => Math.min(prev + PAGE_BATCH_SIZE, visibleJobs.length))
                          }
                          className="font-semibold text-[#1E1B4B] hover:underline"
                        >
                          Load more
                        </button>
                      ) : nextCursor ? (
                        <Link
                          href={`/hr/jobs?cursor=${encodeURIComponent(nextCursor)}`}
                          className="font-semibold text-[#1E1B4B] hover:underline"
                        >
                          Next 20 →
                        </Link>
                      ) : null}
                    </div>
                  </WorkspaceCard>
                </div>
              </>
            )}
          </div>
        </aside>

        {/* Right Detail Section */}
        <WorkspaceCard variant="glass" className="flex min-w-0 flex-col lg:sticky lg:top-6 overflow-hidden">
          {selectedJob ? (
            <>
              <div className="border-b border-[#1E1B4B]/[0.07] p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-xs font-semibold text-[#1E1B4B]">
                        {selectedJob.departments?.name?.trim() || "General"}
                      </span>
                      {formatWorkSetup(selectedJob.work_setup) && (
                        <span className="rounded-full border border-[#1E1B4B]/10 bg-[#F8F9FC] px-2.5 py-0.5 text-xs font-semibold text-[#1E1B4B]">
                          {formatWorkSetup(selectedJob.work_setup)}
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          selectedJob.is_published
                            ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border border-slate-200 bg-slate-100 text-slate-600"
                        }`}
                      >
                        {selectedJob.is_published ? "Published" : "Draft"}
                      </span>
                    </div>

                    <h2 className="text-xl sm:text-[22px] font-bold tracking-tight text-[#1E1B4B]">
                      {selectedJob.title}
                    </h2>
                    <p className="text-xs font-medium text-text-muted">
                      Posted {formatDate(selectedJob.created_at)}
                      {selectedJob.closes_at ? ` · Closes ${formatDate(selectedJob.closes_at)}` : ""}
                      {" · "}Owner: {selectedJob.ownerName?.trim() || "HR Team"}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2 shrink-0">
                    {canManageWalkIn && !selectedJob.isLegacy && (
                      <button
                        type="button"
                        onClick={() => openWalkInModal(selectedJob)}
                        className="rounded-xl border border-[#1E1B4B]/15 bg-[#ECEAF9]/70 px-3.5 py-2 text-xs font-semibold text-[#1E1B4B] transition-colors hover:bg-[#ECEAF9]"
                      >
                        + Walk-In Hire
                      </button>
                    )}
                    <Link
                      href={`/hr/jobs/${selectedJob.id}/edit`}
                      className="rounded-xl bg-[#1E1B4B] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-900"
                    >
                      Edit Job
                    </Link>
                  </div>
                </div>

                {selectedHeadcount && !selectedJob.isLegacy && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F8F9FC] border border-[#1E1B4B]/[0.06] px-3.5 py-2 text-xs">
                    <span className="font-semibold text-[#1E1B4B]">
                      {formatHeadcountPillText(selectedHeadcount)}
                    </span>
                    <span className="text-text-muted">
                      {selectedJob.applicantCount} active applicant{selectedJob.applicantCount === 1 ? "" : "s"}
                    </span>
                  </div>
                )}

                {selectedHeadcount?.isFull && selectedJob.is_published && !selectedJob.isLegacy && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-900">
                    <p className="font-medium">
                      All {selectedHeadcount.slots} slots filled — Offer/Hired moves are paused until slots increase.
                    </p>
                    {canManageWalkIn && (
                      <button
                        type="button"
                        disabled={isClosingJob}
                        onClick={() => void handleCloseFullJob(selectedJob.id)}
                        className="shrink-0 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-800 disabled:opacity-60"
                      >
                        {isClosingJob ? "Closing..." : "Mark as Closed"}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* 4-Column Quick Stats Bar */}
              <div className="grid grid-cols-2 gap-3 border-b border-[#1E1B4B]/[0.07] p-6 sm:grid-cols-4">
                <WorkspaceCard variant="inset" className="min-w-0 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                    Location
                  </p>
                  <p className="mt-1 truncate text-sm font-semibold text-[#1E1B4B]">
                    {selectedJob.branch_name || selectedJob.location || "Not specified"}
                  </p>
                </WorkspaceCard>
                <WorkspaceCard variant="inset" className="min-w-0 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                    Salary Range
                  </p>
                  <p className="mt-1 truncate text-sm font-semibold text-emerald-700">
                    {formatCurrencyRange(selectedJob)}
                  </p>
                </WorkspaceCard>
                <WorkspaceCard variant="inset" className="min-w-0 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                    Employment Type
                  </p>
                  <p className="mt-1 truncate text-sm font-semibold text-[#1E1B4B]">
                    {formatEmploymentType(selectedJob.employment_type)}
                  </p>
                </WorkspaceCard>
                <WorkspaceCard variant="inset" className="min-w-0 p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                    Available Slots
                  </p>
                  <p className="mt-1 text-sm font-semibold text-[#1E1B4B]">
                    {selectedJob.slots}
                  </p>
                </WorkspaceCard>
              </div>

              {/* Clean Two-Column Body */}
              <div className="grid gap-6 p-6 xl:grid-cols-[1.35fr_0.85fr]">
                <div className="space-y-6 min-w-0">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5B5896]">
                      Job Description
                    </h3>
                    <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-[#4A477A]">
                      {selectedJob.description}
                    </p>
                  </div>

                  <div className="border-t border-[#1E1B4B]/[0.07] pt-5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5B5896]">
                      Requirements &amp; Qualifications
                    </h3>
                    <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-[#4A477A]">
                      {selectedJob.requirements?.trim() || "No requirements were provided for this listing."}
                    </p>
                  </div>
                </div>

                <div className="space-y-5 xl:border-l xl:border-[#1E1B4B]/[0.07] xl:pl-6">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5B5896]">
                      Role Summary &amp; Skills
                    </h3>
                    <dl className="mt-3.5 space-y-3 text-sm">
                      <div className="flex items-center justify-between gap-2 border-b border-[#1E1B4B]/[0.06] pb-2">
                        <dt className="text-xs text-text-muted">Department</dt>
                        <dd className="font-semibold text-[#1E1B4B]">
                          {selectedJob.departments?.name?.trim() || "General"}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-b border-[#1E1B4B]/[0.06] pb-2">
                        <dt className="text-xs text-text-muted">Status</dt>
                        <dd className="font-semibold text-[#1E1B4B]">
                          {selectedJob.is_published ? "Published" : "Draft"}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2 border-b border-[#1E1B4B]/[0.06] pb-2">
                        <dt className="text-xs text-text-muted">Closing Date</dt>
                        <dd className="font-semibold text-[#1E1B4B]">
                          {selectedJob.closes_at ? formatDate(selectedJob.closes_at) : "Not set"}
                        </dd>
                      </div>
                      <div className="pt-1">
                        <dt className="text-xs text-text-muted">Required Skills</dt>
                        <dd className="mt-2 flex flex-wrap gap-1.5">
                          {selectedSkills.length > 0 ? (
                            selectedSkills.map((skill) => (
                              <span
                                key={skill}
                                className="rounded-lg bg-[#ECEAF9] px-2.5 py-1 text-xs font-semibold text-[#1E1B4B]"
                              >
                                {skill}
                              </span>
                            ))
                          ) : (
                            <span className="text-xs text-text-muted">No skills listed</span>
                          )}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex min-h-[360px] items-center justify-center p-8 text-center">
              <div className="max-w-md space-y-2">
                <p className="text-sm font-semibold text-[#1E1B4B]">No job selected</p>
                <p className="text-xs text-text-muted">
                  Pick a job from the left pane to review full details.
                </p>
              </div>
            </div>
          )}
        </WorkspaceCard>
      </div>

      {walkInModalJob && walkInModalHeadcount && (
        <div
          onClick={() => {
            if (!isSavingWalkIn) setWalkInModalJobId(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Headcount Management
                </p>
                <h3 className="mt-0.5 text-lg font-bold text-[#1E1B4B]">Walk-In Hire Counter</h3>
                <p className="text-xs text-slate-500">{walkInModalJob.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setWalkInModalJobId(null)}
                disabled={isSavingWalkIn}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-text-muted">Total Slots</span>
                <span className="font-semibold text-slate-900">{walkInModalHeadcount.slots}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Online Hired</span>
                <span className="font-semibold text-slate-900">{walkInModalHeadcount.onlineHiredCount}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Max Walk-In Hires Allowed</span>
                <span className="font-semibold text-slate-900">{walkInModalHeadcount.maxWalkinCount}</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Walk-In Hired Count
              </label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setWalkInDraftCount((prev) => Math.max(0, prev - 1))}
                  disabled={walkInDraftCount <= 0 || isSavingWalkIn}
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-base font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  −
                </button>
                <input
                  type="number"
                  min={0}
                  max={walkInModalHeadcount.maxWalkinCount}
                  value={walkInDraftCount}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    if (Number.isNaN(parsed)) {
                      setWalkInDraftCount(0);
                    } else {
                      setWalkInDraftCount(
                        Math.min(walkInModalHeadcount.maxWalkinCount, Math.max(0, parsed))
                      );
                    }
                  }}
                  className="w-24 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-sm font-bold text-slate-900 outline-none focus:border-[#1E1B4B]"
                />
                <button
                  type="button"
                  onClick={() =>
                    setWalkInDraftCount((prev) =>
                      Math.min(walkInModalHeadcount.maxWalkinCount, prev + 1)
                    )
                  }
                  disabled={walkInDraftCount >= walkInModalHeadcount.maxWalkinCount || isSavingWalkIn}
                  className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-base font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  +
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="walkin_note" className="text-xs font-semibold text-slate-700">
                Walk-In Candidate Note (Optional)
              </label>
              <textarea
                id="walkin_note"
                rows={2}
                value={walkInNote}
                onChange={(e) => setWalkInNote(e.target.value)}
                placeholder="e.g. Hired Juan Dela Cruz (walk-in interview)"
                className="w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-[#1E1B4B]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setWalkInModalJobId(null)}
                disabled={isSavingWalkIn}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSaveWalkIn()}
                disabled={isSavingWalkIn}
                className="rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-900 disabled:opacity-50"
              >
                {isSavingWalkIn ? "Saving..." : "Save Headcount"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}