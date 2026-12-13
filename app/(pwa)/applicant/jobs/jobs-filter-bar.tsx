"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, SlidersHorizontal } from "lucide-react";
import { PHILIPPINE_CITIES } from "@/lib/constants";
import { WorkspaceCard } from "@/components/hr/WorkspaceCard";
import { WorkspaceSelect, type WorkspaceSelectOption } from "@/components/ui/WorkspaceSelect";

interface ResumeOption {
  id: string;
  title: string | null;
  created_at: string;
}

interface JobsFilterBarProps {
  resumes: ResumeOption[];
  selectedResumeId: string;
  initialQuery: string;
  initialPayMin: number | null;
  initialPayMax: number | null;
  initialLocation: string;
  initialWorkSetup: string;
}

const WORK_SETUP_OPTIONS: WorkspaceSelectOption[] = [
  { value: "", label: "Any Setup" },
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
  { value: "wfh", label: "WFH" },
];

export default function JobsFilterBar({
  resumes,
  selectedResumeId,
  initialQuery,
  initialPayMin,
  initialPayMax,
  initialLocation,
  initialWorkSetup,
}: JobsFilterBarProps) {
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [resumeId, setResumeId] = useState(selectedResumeId);
  const [location, setLocation] = useState(initialLocation || "all");
  const [workSetup, setWorkSetup] = useState(initialWorkSetup);

  const resumeOptions = useMemo<WorkspaceSelectOption[]>(() => {
    return resumes.map((resume) => ({
      value: resume.id,
      label: resume.title || new Date(resume.created_at).toLocaleDateString(),
    }));
  }, [resumes]);

  const locationOptions = useMemo<WorkspaceSelectOption[]>(() => {
    const seen = new Set<string>();
    const opts: WorkspaceSelectOption[] = [{ value: "all", label: "All Locations" }];
    for (const city of PHILIPPINE_CITIES) {
      if (!seen.has(city)) {
        seen.add(city);
        opts.push({ value: city, label: city });
      }
    }
    return opts;
  }, []);

  const activeFilterCount = [
    initialPayMin !== null || initialPayMax !== null,
    Boolean(initialLocation && initialLocation !== "all"),
    Boolean(initialWorkSetup),
  ].filter(Boolean).length;

  return (
    <div className="space-y-2.5">
      {/* Mobile: Embedded Search + Filters toggle inside hero */}
      <form method="get" className="md:hidden space-y-2.5">
        <div className="flex items-center gap-1.5 rounded-xl bg-white p-1.5 text-slate-900 shadow-sm">
          <div className="relative flex-1 min-w-0">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#5B5896]" />
            <input
              name="q"
              defaultValue={initialQuery}
              placeholder="Search jobs..."
              className="w-full rounded-lg bg-transparent py-2 pl-8 pr-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setMobileFiltersOpen((prev) => !prev)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
              mobileFiltersOpen || activeFilterCount > 0
                ? "border-[#1E1B4B]/20 bg-[#ECEAF9] text-[#1E1B4B]"
                : "border-slate-200 bg-slate-50 text-[#1E1B4B] hover:bg-slate-100"
            }`}
            aria-expanded={mobileFiltersOpen}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Filters</span>
            {activeFilterCount > 0 ? (
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#1E1B4B] px-1 text-[10px] font-bold text-white">
                {activeFilterCount}
              </span>
            ) : null}
          </button>

          <button
            type="submit"
            className="shrink-0 rounded-lg bg-[#1E1B4B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
          >
            Go
          </button>
        </div>

        {/* Compact Resume selector pill on mobile (only when applicant has >= 1 resume) */}
        {(resumes.length > 0 || activeFilterCount > 0 || initialQuery) ? (
          <div className="flex items-center justify-between gap-2">
            {resumes.length > 0 ? (
              <div className="w-[220px] max-w-full">
                <WorkspaceSelect
                  name="resume_id"
                  value={resumeId}
                  onChange={setResumeId}
                  options={resumeOptions}
                  ariaLabel="Select resume for matching"
                  triggerClassName="!rounded-full !border-white/20 !bg-white/15 !py-1.5 !px-3.5 !text-xs !font-semibold !text-white"
                />
              </div>
            ) : (
              <span />
            )}
            {activeFilterCount > 0 || initialQuery ? (
              <Link
                href="/applicant/jobs"
                className="text-xs font-medium text-indigo-200 hover:text-white underline-offset-2 hover:underline"
              >
                Reset
              </Link>
            ) : null}
          </div>
        ) : null}

        {/* Collapsible Mobile Filter Drawer */}
        {mobileFiltersOpen ? (
          <WorkspaceCard variant="glass" className="p-4 space-y-3 rounded-2xl">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">
                  Min Salary
                </label>
                <input
                  name="payMin"
                  defaultValue={initialPayMin ?? ""}
                  placeholder="Min ₱"
                  type="number"
                  className="w-full rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3 py-2 text-xs text-[#1E1B4B] focus:border-[#1E1B4B]/30 focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">
                  Max Salary
                </label>
                <input
                  name="payMax"
                  defaultValue={initialPayMax ?? ""}
                  placeholder="Max ₱"
                  type="number"
                  className="w-full rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3 py-2 text-xs text-[#1E1B4B] focus:border-[#1E1B4B]/30 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">
                  Location
                </label>
                <WorkspaceSelect
                  name="location"
                  value={location}
                  onChange={setLocation}
                  options={locationOptions}
                  ariaLabel="Location"
                  triggerClassName="!py-2 !px-3 !text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">
                  Work Setup
                </label>
                <WorkspaceSelect
                  name="work_setup"
                  value={workSetup}
                  onChange={setWorkSetup}
                  options={WORK_SETUP_OPTIONS}
                  ariaLabel="Work Setup"
                  triggerClassName="!py-2 !px-3 !text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="rounded-xl border border-[#1E1B4B]/12 bg-white px-3.5 py-2 text-xs font-semibold text-[#5B5896]"
              >
                Close
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a2666]"
              >
                Apply Filters
              </button>
            </div>
          </WorkspaceCard>
        ) : null}
      </form>

      {/* Desktop: Single horizontal compact filter bar embedded in hero */}
      <div className="hidden md:block rounded-xl bg-white p-2.5 text-slate-900 shadow-sm">
        <form method="get" className="flex items-center gap-2">
          <div className="relative min-w-[160px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#5B5896]" />
            <input
              name="q"
              defaultValue={initialQuery}
              placeholder="Search role or keyword..."
              className="w-full rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] py-2 pl-9 pr-3 text-xs text-[#1E1B4B] placeholder:text-[#5B5896] focus:border-[#1E1B4B]/30 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E1B4B]/15"
            />
          </div>

          {resumes.length > 0 ? (
            <div className="w-[175px] shrink-0">
              <WorkspaceSelect
                name="resume_id"
                value={resumeId}
                onChange={setResumeId}
                options={resumeOptions}
                ariaLabel="Resume"
                triggerClassName="!py-2 !px-3 !text-xs"
              />
            </div>
          ) : null}

          <div className="flex items-center gap-1.5 shrink-0">
            <input
              name="payMin"
              defaultValue={initialPayMin ?? ""}
              placeholder="Min ₱"
              type="number"
              aria-label="Minimum salary"
              className="w-24 rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-2.5 py-2 text-xs text-[#1E1B4B] placeholder:text-[#5B5896] focus:border-[#1E1B4B]/30 focus:bg-white focus:outline-none"
            />
            <span className="text-xs text-[#5B5896]">-</span>
            <input
              name="payMax"
              defaultValue={initialPayMax ?? ""}
              placeholder="Max ₱"
              type="number"
              aria-label="Maximum salary"
              className="w-24 rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-2.5 py-2 text-xs text-[#1E1B4B] placeholder:text-[#5B5896] focus:border-[#1E1B4B]/30 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="w-[155px] shrink-0">
            <WorkspaceSelect
              name="location"
              value={location}
              onChange={setLocation}
              options={locationOptions}
              ariaLabel="Location"
              triggerClassName="!py-2 !px-3 !text-xs"
            />
          </div>

          <div className="w-[135px] shrink-0">
            <WorkspaceSelect
              name="work_setup"
              value={workSetup}
              onChange={setWorkSetup}
              options={WORK_SETUP_OPTIONS}
              ariaLabel="Work Setup"
              triggerClassName="!py-2 !px-3 !text-xs"
            />
          </div>

          <button
            type="submit"
            className="shrink-0 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors cursor-pointer"
          >
            Apply
          </button>

          {activeFilterCount > 0 || initialQuery ? (
            <Link
              href="/applicant/jobs"
              className="shrink-0 px-2 text-xs font-medium text-[#5B5896] hover:text-[#1E1B4B]"
            >
              Reset
            </Link>
          ) : null}
        </form>
      </div>
    </div>
  );
}
