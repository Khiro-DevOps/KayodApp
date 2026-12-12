"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Briefcase,
  Building2,
  Calendar,
  ChevronDown,
  Clock,
  Laptop,
  MapPin,
  Sparkles,
  Tag,
  Users,
  Wallet,
  X,
} from "lucide-react";

import {
  formatBenefitChip,
  formatEmploymentType,
  formatPostedDate,
  formatSalaryRange,
  formatWorkSetup,
  normalizeBenefits,
  type PublicJobPosting,
} from "@/lib/public-jobs";
import { WorkspaceCard } from "@/components/hr/WorkspaceCard";

interface JobsMasterDetailClientProps {
  jobs: PublicJobPosting[];
  isLoggedIn: boolean;
  pagination?: {
    currentPage: number;
    totalPages: number;
    prevHref: string | null;
    nextHref: string | null;
  };
}

function getWorkSetupBadgeClass(
  workSetup: string | null | undefined,
  isRemote?: boolean | null
): string {
  const normalized = (workSetup ?? "").trim().toLowerCase();
  if (normalized === "remote" || normalized === "wfh" || (!normalized && isRemote)) {
    return "border-sky-200/80 bg-sky-50/90 text-sky-700";
  }
  if (normalized === "hybrid") {
    return "border-[#1E1B4B]/15 bg-[#ECEAF9]/80 text-[#5B5896]";
  }
  return "border-amber-200/80 bg-amber-50/90 text-amber-700";
}

function parseBulletLines(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-•*]\s+/, "").trim())
    .filter(Boolean);
}

function formatSlotsLabel(slots: number | null | undefined): string | null {
  if (typeof slots !== "number" || !Number.isFinite(slots) || slots <= 0) return null;
  return slots === 1 ? "1 slot" : `${slots} slots`;
}

export default function JobsMasterDetailClient({
  jobs,
  isLoggedIn,
  pagination,
}: JobsMasterDetailClientProps) {
  const [selectedId, setSelectedId] = useState<string>(jobs[0]?.id ?? "");
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [authModalJobId, setAuthModalJobId] = useState<string | null>(null);
  const selectedJob = jobs.find((j) => j.id === selectedId) ?? jobs[0];

  if (!selectedJob) return null;

  const handleCardSelect = (jobId: string) => {
    setSelectedId(jobId);
    setExpandedJobId((prev) => (prev === jobId ? null : jobId));
  };

  const selectedSalary = formatSalaryRange(
    selectedJob.salary_min,
    selectedJob.salary_max,
    selectedJob.currency ?? "PHP"
  );
  const selectedPosted = formatPostedDate(selectedJob.published_at);
  const selectedCloses = formatPostedDate(selectedJob.closes_at);
  const selectedAllowances = normalizeBenefits(selectedJob.public_benefits);
  const selectedSkills = Array.isArray(selectedJob.required_skills)
    ? selectedJob.required_skills.filter(Boolean)
    : [];
  const selectedCompany = selectedJob.company_name?.trim() || "Company";
  const selectedSlotsLabel = formatSlotsLabel(selectedJob.slots);
  const selectedResponsibilities = parseBulletLines(selectedJob.responsibilities);
  const selectedRequirements = parseBulletLines(selectedJob.requirements);

  const applyTarget = (jobId: string) => `/applicant/jobs/${jobId}/apply`;

  const renderApplyCta = (jobId: string, fullWidth = false, inverted = false) => {
    const colorClass = inverted
      ? "bg-white text-[#1E1B4B] hover:bg-indigo-50"
      : "bg-[#1E1B4B] text-white hover:bg-[#282463]";
    const className = `inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-[13px] px-4 py-2 font-[family-name:var(--font-poppins)] text-xs sm:text-sm font-semibold shadow-sm transition-all active:scale-95 ${colorClass} ${
      fullWidth ? "w-full min-h-[40px] rounded-[12px] text-xs" : ""
    }`;

    if (isLoggedIn) {
      return (
        <Link
          href={applyTarget(jobId)}
          onClick={(e) => e.stopPropagation()}
          className={className}
        >
          <span>Apply for this Role</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      );
    }

    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setAuthModalJobId(jobId);
        }}
        className={`${className} cursor-pointer`}
      >
        <span>Apply for this Role</span>
        <ArrowRight className="h-4 w-4" />
      </button>
    );
  };

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* Left Column (5/12): Sticky Independently Scrollable Job Listings on Desktop + Expandable Cards on Mobile */}
        <div className="modern-scrollbar space-y-3.5 lg:sticky lg:top-[88px] lg:col-span-5 lg:max-h-[calc(100dvh-6.5rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1.5 lg:pb-2">
          {jobs.map((job) => {
            const isSelected = job.id === selectedJob.id;
            const isExpanded = expandedJobId === job.id;
            const salary = formatSalaryRange(job.salary_min, job.salary_max, job.currency ?? "PHP");
            const allSkills = Array.isArray(job.required_skills)
              ? job.required_skills.filter(Boolean)
              : [];
            const previewSkills = allSkills.slice(0, 3);
            const companyName = job.company_name?.trim() || "Company";
            const jobPosted = formatPostedDate(job.published_at);
            const jobCloses = formatPostedDate(job.closes_at);
            const jobAllowances = normalizeBenefits(job.public_benefits);

            return (
              <div
                key={job.id}
                role="button"
                tabIndex={0}
                onClick={() => handleCardSelect(job.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleCardSelect(job.id);
                  }
                }}
                aria-pressed={isSelected}
                aria-expanded={isExpanded}
                className={`cursor-pointer rounded-[22px] border p-4 sm:p-5 transition-all duration-200 ${
                  isSelected
                    ? "border-white/10 bg-[#1E1B4B] text-white shadow-[0_20px_40px_-10px_rgba(30,27,75,0.32)]"
                    : "border-[#1E1B4B]/[0.08] bg-white/92 shadow-[0_10px_28px_-8px_rgba(30,27,75,0.05)] hover:bg-white"
                }`}
              >
                <div className="flex items-start gap-3.5">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] transition-colors ${
                      isSelected
                        ? "bg-white/10 text-white"
                        : "bg-[#ECEAF9] text-[#1E1B4B]"
                    }`}
                  >
                    <Briefcase className="h-4.5 w-4.5" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className={`flex min-w-0 items-center gap-1.5 text-xs font-semibold ${
                          isSelected ? "text-white/60" : "text-[#5B5896]"
                        }`}
                      >
                        <Building2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{companyName}</span>
                      </p>

                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold lg:hidden ${
                          isSelected
                            ? "border-white/15 bg-white/10 text-white/90"
                            : "border-[#1E1B4B]/10 bg-[#F5F6FB] text-[#5B5896]"
                        }`}
                      >
                        <span>{isExpanded ? "Hide details" : "View details"}</span>
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform duration-200 ${
                            isExpanded ? "rotate-180" : ""
                          }`}
                        />
                      </span>
                    </div>
                    <h2
                      className={`mt-1 line-clamp-2 font-[family-name:var(--font-poppins)] text-base font-bold ${
                        isSelected ? "text-white" : "text-[#1E1B4B]"
                      }`}
                    >
                      {job.title}
                    </h2>
                  </div>
                </div>

                {previewSkills.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {previewSkills.map((skill, idx) => (
                      <span
                        key={`${job.id}-skill-${idx}`}
                        className={`rounded-[8px] border px-2.5 py-0.5 text-[11px] font-medium ${
                          isSelected
                            ? "border-white/12 bg-white/[0.08] text-white/85"
                            : "border-[#1E1B4B]/[0.06] bg-[#F5F6FB] text-[#4E4B73]"
                        }`}
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                ) : null}

                <div
                  className={`mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 ${
                    isSelected ? "border-white/12" : "border-[#1E1B4B]/[0.07]"
                  }`}
                >
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      isSelected
                        ? "border-white/15 bg-white/10 text-emerald-300"
                        : "border-emerald-200/70 bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    <Wallet
                      className={`h-3.5 w-3.5 ${
                        isSelected ? "text-emerald-300" : "text-emerald-700"
                      }`}
                    />
                    {salary ?? "Competitive"}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                      isSelected
                        ? "border-white/15 bg-white/[0.08] text-white/85"
                        : getWorkSetupBadgeClass(job.work_setup, job.is_remote)
                    }`}
                  >
                    <Laptop className="h-3 w-3" />
                    {formatWorkSetup(job.work_setup, job.is_remote)}
                  </span>
                </div>

                {/* Mobile (< lg) Inline Collapsible Job Detail Accordion */}
                {isExpanded ? (
                  <div className="mt-4 space-y-5 rounded-2xl border border-slate-100 bg-white p-4 text-[#1E1B4B] shadow-xs lg:hidden">
                    {/* Meta Line */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500">
                      {job.location ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-slate-400" />
                          {job.location}
                        </span>
                      ) : null}
                      {jobPosted ? (
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 text-slate-400" />
                          Posted {jobPosted}
                        </span>
                      ) : null}
                      {jobCloses ? (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          Closes {jobCloses}
                        </span>
                      ) : null}
                    </div>

                    {/* Supplementary Inline Pills */}
                    <div className="flex flex-wrap gap-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                        <Briefcase className="h-3 w-3 text-slate-500" />
                        {formatEmploymentType(job.employment_type)}
                      </span>
                      {job.job_category ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          <Tag className="h-3 w-3 text-slate-500" />
                          {job.job_category}
                        </span>
                      ) : null}
                      {formatSlotsLabel(job.slots) ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          <Users className="h-3 w-3 text-slate-500" />
                          {formatSlotsLabel(job.slots)}
                        </span>
                      ) : null}
                    </div>

                    {/* Allowances & Benefits Box */}
                    <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Allowances &amp; Benefits
                      </h3>
                      {jobAllowances.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {jobAllowances.map((benefit, index) => (
                            <span
                              key={`${job.id}-mobile-allowance-${index}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white px-2.5 py-1 text-xs font-semibold text-[#1E1B4B]"
                            >
                              <BadgeCheck className="h-3.5 w-3.5 text-[#5B5896]" />
                              {formatBenefitChip(benefit)}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-2 text-xs leading-relaxed text-slate-600">
                          Standard PH statutory benefits (SSS, PhilHealth, Pag-IBIG, 13th-month pay)
                          apply.
                        </p>
                      )}
                    </div>

                    {/* Single-Column Content Sections */}
                    <div className="space-y-4">
                      <div>
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Role Overview
                        </h3>
                        <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-slate-600">
                          {job.description?.trim() || "No role summary provided."}
                        </p>
                      </div>

                      {parseBulletLines(job.responsibilities).length > 0 ? (
                        <div>
                          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Key Responsibilities
                          </h3>
                          <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm leading-relaxed text-slate-600">
                            {parseBulletLines(job.responsibilities).map((line, idx) => (
                              <li key={`${job.id}-mobile-resp-${idx}`}>{line}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}

                      <div>
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Requirements &amp; Qualifications
                        </h3>
                        {parseBulletLines(job.requirements).length > 0 ? (
                          <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm leading-relaxed text-slate-600">
                            {parseBulletLines(job.requirements).map((line, idx) => (
                              <li key={`${job.id}-mobile-req-${idx}`}>{line}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="mt-1.5 text-sm leading-relaxed text-slate-500">
                            No requirements were provided for this listing.
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Skills Footer */}
                    {allSkills.length > 0 ? (
                      <div className="border-t border-slate-100 pt-3.5">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Required Skills
                        </h3>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {allSkills.map((skill, idx) => (
                            <span
                              key={`${job.id}-mobile-skill-${idx}`}
                              className="rounded-lg bg-[#ECEAF9] px-2.5 py-1 text-xs font-semibold text-[#1E1B4B]"
                            >
                              {skill}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div className="mt-3 lg:hidden">{renderApplyCta(job.id, true, isSelected)}</div>
              </div>
            );
          })}

          {pagination && pagination.totalPages > 1 ? (
            <div className="flex items-center justify-between gap-3 rounded-[20px] border border-white/90 bg-white/75 px-4 py-3 shadow-[0_16px_36px_-10px_rgba(30,27,75,0.08)] backdrop-blur-xl">
              <span className="text-xs font-semibold text-[#4E4B73]">
                Page {pagination.currentPage} of {pagination.totalPages}
              </span>
              <div className="flex items-center gap-2">
                {pagination.prevHref ? (
                  <Link
                    href={pagination.prevHref}
                    className="inline-flex min-h-[36px] items-center rounded-[10px] border border-[#1E1B4B]/15 bg-white px-3.5 text-xs font-semibold text-[#1E1B4B] transition-colors hover:border-[#1E1B4B]"
                  >
                    Previous
                  </Link>
                ) : null}
                {pagination.nextHref ? (
                  <Link
                    href={pagination.nextHref}
                    className="inline-flex min-h-[36px] items-center rounded-[10px] border border-[#1E1B4B]/15 bg-white px-3.5 text-xs font-semibold text-[#1E1B4B] transition-colors hover:border-[#1E1B4B]"
                  >
                    Next
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {/* Right Column (7/12): Clean Single-Column Sticky Detail Card (no internal scroll) */}
        <aside className="hidden min-w-0 overflow-visible lg:sticky lg:top-[88px] lg:col-span-7 lg:block lg:self-start">
          <WorkspaceCard variant="glass" className="flex min-w-0 flex-col overflow-visible p-7 lg:p-8">
            <div className="space-y-6">
              {/* Header: Top Meta Line + Title + Inline Pills + Apply CTA */}
              <div>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs font-medium text-slate-500">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#5B5896]">
                        <Building2 className="h-3.5 w-3.5 shrink-0" />
                        {selectedCompany}
                      </span>
                      {selectedJob.location ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          {selectedJob.location}
                        </span>
                      ) : null}
                      {selectedPosted ? (
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          Posted {selectedPosted}
                        </span>
                      ) : null}
                      {selectedCloses ? (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          Closes {selectedCloses}
                        </span>
                      ) : null}
                    </div>

                    <h2 className="mt-2 font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B]">
                      {selectedJob.title}
                    </h2>
                  </div>

                  <div className="flex shrink-0 flex-wrap gap-2">
                    {renderApplyCta(selectedJob.id)}
                  </div>
                </div>

                {/* Inline Icon Pills */}
                <div className="mt-4 flex flex-wrap gap-2">
                  {selectedSalary ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/70 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                      <Wallet className="h-3.5 w-3.5 text-emerald-600" />
                      {selectedSalary}
                    </span>
                  ) : null}
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${getWorkSetupBadgeClass(
                      selectedJob.work_setup,
                      selectedJob.is_remote
                    )}`}
                  >
                    <Laptop className="h-3.5 w-3.5" />
                    {formatWorkSetup(selectedJob.work_setup, selectedJob.is_remote)}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700">
                    <Briefcase className="h-3.5 w-3.5 text-slate-500" />
                    {formatEmploymentType(selectedJob.employment_type)}
                  </span>
                  {selectedJob.job_category ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700">
                      <Tag className="h-3.5 w-3.5 text-slate-500" />
                      {selectedJob.job_category}
                    </span>
                  ) : null}
                  {selectedSlotsLabel ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700">
                      <Users className="h-3.5 w-3.5 text-slate-500" />
                      {selectedSlotsLabel}
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Allowances & Benefits Soft-Tinted Box */}
              <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Allowances &amp; Benefits
                </h3>
                {selectedAllowances.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {selectedAllowances.map((benefit, index) => (
                      <span
                        key={`${selectedJob.id}-allowance-${index}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white px-3 py-1 text-xs font-semibold text-[#1E1B4B]"
                      >
                        <BadgeCheck className="h-3.5 w-3.5 text-[#5B5896]" />
                        {formatBenefitChip(benefit)}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">
                    Standard PH statutory benefits (SSS, PhilHealth, Pag-IBIG, 13th-month pay)
                    apply.
                  </p>
                )}
              </div>

              {/* Single-Column Content Sections */}
              <div className="space-y-6">
                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Role Overview
                  </h3>
                  <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600">
                    {selectedJob.description?.trim() || "No role summary provided."}
                  </p>
                </div>

                {selectedResponsibilities.length > 0 ? (
                  <div>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Key Responsibilities
                    </h3>
                    <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-sm leading-relaxed text-slate-600">
                      {selectedResponsibilities.map((line, idx) => (
                        <li key={`${selectedJob.id}-resp-${idx}`}>{line}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Requirements &amp; Qualifications
                  </h3>
                  {selectedRequirements.length > 0 ? (
                    <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-sm leading-relaxed text-slate-600">
                      {selectedRequirements.map((line, idx) => (
                        <li key={`${selectedJob.id}-req-${idx}`}>{line}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-sm leading-relaxed text-slate-500">
                      No requirements were provided for this listing.
                    </p>
                  )}
                </div>
              </div>

              {/* Required Skills Footer */}
              {selectedSkills.length > 0 ? (
                <div className="border-t border-slate-100 pt-4">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Required Skills
                  </h3>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {selectedSkills.map((skill, idx) => (
                      <span
                        key={`${selectedJob.id}-detail-skill-${idx}`}
                        className="rounded-lg bg-[#ECEAF9] px-3 py-1 text-xs font-semibold text-[#1E1B4B]"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </WorkspaceCard>
        </aside>
      </div>

      {/* Frosted Auth Modal for Logged-Out Applicants */}
      {authModalJobId && typeof document !== "undefined"
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="apply-auth-modal-title"
              onClick={() => setAuthModalJobId(null)}
              className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1E1B4B]/45 p-4 backdrop-blur-md"
            >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md rounded-[24px] border border-white/90 bg-white/90 p-7 shadow-[0_24px_60px_rgba(30,27,75,0.22)] backdrop-blur-xl"
          >
            <button
              type="button"
              onClick={() => setAuthModalJobId(null)}
              aria-label="Close modal"
              className="absolute right-4 top-4 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[#4E4B73] transition-colors hover:bg-[#ECEAF9] hover:text-[#1E1B4B]"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#ECEAF9] text-[#5B5896]">
              <Sparkles className="h-5 w-5" />
            </div>

            <h3
              id="apply-auth-modal-title"
              className="mt-4 font-[family-name:var(--font-poppins)] text-xl font-bold text-[#1E1B4B]"
            >
              Create an account to apply
            </h3>

            <p className="mt-2 text-sm leading-relaxed text-[#4E4B73]">
              You need an account to apply. Use Kayod AI score-matching to streamline your job
              application process by using your resume!
            </p>

            <div className="mt-6 flex flex-col gap-3">
              <Link
                href={`/register?next=${encodeURIComponent(applyTarget(authModalJobId))}`}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#1E1B4B] px-5 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-colors hover:bg-[#282463]"
              >
                <span>Create Applicant Account</span>
                <ArrowRight className="h-4 w-4" />
              </Link>

              <Link
                href={`/login?next=${encodeURIComponent(applyTarget(authModalJobId))}`}
                className="inline-flex min-h-[42px] w-full items-center justify-center rounded-[14px] border border-[#1E1B4B]/15 bg-white px-5 text-sm font-semibold text-[#1E1B4B] transition-colors hover:bg-[#F5F6FB]"
              >
                Sign In
              </Link>
            </div>
          </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
