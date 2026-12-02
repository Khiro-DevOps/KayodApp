"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Briefcase,
  Building2,
  Calendar,
  FileSignature,
  Laptop,
  MapPin,
  Sparkles,
  Users,
  Video,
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

const HIRING_TIMELINE = [
  {
    step: "01",
    title: "Apply & AI Match",
    description: "Submit your resume and see instant skill alignment.",
    icon: Sparkles,
  },
  {
    step: "02",
    title: "WebRTC Interview",
    description: "Join a built-in browser interview with the hiring team.",
    icon: Video,
  },
  {
    step: "03",
    title: "Digital Offer",
    description: "Review compensation & allowances and e-sign online.",
    icon: FileSignature,
  },
  {
    step: "04",
    title: "Onboarded",
    description: "Countersignature activates your employee profile.",
    icon: Users,
  },
];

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

export default function JobsMasterDetailClient({
  jobs,
  isLoggedIn,
  pagination,
}: JobsMasterDetailClientProps) {
  const [selectedId, setSelectedId] = useState<string>(jobs[0]?.id ?? "");
  const [authModalJobId, setAuthModalJobId] = useState<string | null>(null);
  const selectedJob = jobs.find((j) => j.id === selectedId) ?? jobs[0];

  if (!selectedJob) return null;

  const selectedSalary = formatSalaryRange(
    selectedJob.salary_min,
    selectedJob.salary_max,
    selectedJob.currency ?? "PHP"
  );
  const selectedPosted = formatPostedDate(selectedJob.published_at);
  const selectedAllowances = normalizeBenefits(selectedJob.public_benefits);
  const selectedSkills = Array.isArray(selectedJob.required_skills)
    ? selectedJob.required_skills.filter(Boolean)
    : [];
  const selectedCompany = selectedJob.company_name?.trim() || "Company";

  const applyTarget = (jobId: string) => `/applicant/jobs/${jobId}/apply`;

  const renderApplyCta = (jobId: string, fullWidth = false, inverted = false) => {
    const colorClass = inverted
      ? "bg-white text-[#1E1B4B] hover:bg-indigo-50"
      : "bg-[#1E1B4B] text-white hover:bg-[#282463]";
    const className = `inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[14px] px-5 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-semibold shadow-sm transition-all active:scale-95 ${colorClass} ${
      fullWidth ? "w-full min-h-[40px] rounded-[12px] text-xs" : ""
    }`;

    if (isLoggedIn) {
      return (
        <Link href={applyTarget(jobId)} className={className}>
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
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left Column (5/12): Natural Page Flow Job Listings */}
        <div className="space-y-3.5 lg:col-span-5">
          {jobs.map((job) => {
            const isSelected = job.id === selectedJob.id;
            const salary = formatSalaryRange(job.salary_min, job.salary_max, job.currency ?? "PHP");
            const skills = Array.isArray(job.required_skills)
              ? job.required_skills.filter(Boolean).slice(0, 3)
              : [];
            const companyName = job.company_name?.trim() || "Company";

            return (
              <div
                key={job.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedId(job.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedId(job.id);
                  }
                }}
                aria-pressed={isSelected}
                className={`cursor-pointer rounded-[22px] border p-5 transition-all duration-200 ${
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
                    <p
                      className={`flex items-center gap-1.5 text-xs font-semibold ${
                        isSelected ? "text-white/60" : "text-[#5B5896]"
                      }`}
                    >
                      <Building2 className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{companyName}</span>
                    </p>
                    <h2
                      className={`mt-1 line-clamp-2 font-[family-name:var(--font-poppins)] text-base font-bold ${
                        isSelected ? "text-white" : "text-[#1E1B4B]"
                      }`}
                    >
                      {job.title}
                    </h2>
                  </div>
                </div>

                {skills.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {skills.map((skill, idx) => (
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

        {/* Right Column (7/12): Sticky 3-Tier WorkspaceCard Detail Panel */}
        <aside className="no-scrollbar hidden rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white/95 shadow-[0_16px_36px_-10px_rgba(30,27,75,0.07)] backdrop-blur-xl lg:sticky lg:top-6 lg:col-span-7 lg:block lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto">
          {/* Top Header Section separated by crisp hairline divider */}
          <div className="sticky top-0 z-10 border-b border-[#1E1B4B]/[0.08] bg-white/95 p-7 backdrop-blur-xl">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5 text-xs font-semibold text-[#5B5896]">
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5" />
                    {selectedCompany}
                  </span>
                  {selectedJob.location ? (
                    <span className="inline-flex items-center gap-1 text-[#4E4B73]">
                      <MapPin className="h-3.5 w-3.5" />
                      {selectedJob.location}
                    </span>
                  ) : null}
                  {selectedPosted ? (
                    <span className="inline-flex items-center gap-1 text-[#4E4B73]">
                      <Calendar className="h-3.5 w-3.5" />
                      Posted {selectedPosted}
                    </span>
                  ) : null}
                </div>

                <h2 className="mt-2 font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B]">
                  {selectedJob.title}
                </h2>

                <div className="mt-3 flex flex-wrap gap-2">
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
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1E1B4B]/10 bg-[#F5F6FB] px-3 py-1 text-xs font-semibold text-[#1E1B4B]">
                    <Briefcase className="h-3.5 w-3.5 text-[#5B5896]" />
                    {formatEmploymentType(selectedJob.employment_type)}
                  </span>
                </div>
              </div>

              {renderApplyCta(selectedJob.id)}
            </div>
          </div>

          {/* Tier 2 #F5F6FB Inset Section Containers */}
          <div className="space-y-5 p-7">
            <div className="rounded-[18px] border border-[#1E1B4B]/[0.06] bg-[#F5F6FB]/90 p-5">
              <h3 className="border-b border-[#1E1B4B]/[0.08] pb-2.5 text-xs font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                Allowances &amp; Benefits
              </h3>
              {selectedAllowances.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {selectedAllowances.map((benefit, index) => (
                    <span
                      key={`${selectedJob.id}-allowance-${index}`}
                      className="inline-flex items-center gap-1.5 rounded-[12px] border border-[#1E1B4B]/10 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B]"
                    >
                      <BadgeCheck className="h-3.5 w-3.5 text-[#5B5896]" />
                      {formatBenefitChip(benefit)}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-sm text-[#4E4B73]">
                  Standard PH statutory benefits (SSS, PhilHealth, Pag-IBIG, 13th-month pay) apply.
                </p>
              )}
            </div>

            <div className="rounded-[18px] border border-[#1E1B4B]/[0.06] bg-[#F5F6FB]/90 p-5">
              <h3 className="border-b border-[#1E1B4B]/[0.08] pb-2.5 text-xs font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                Role Overview
              </h3>
              <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-[#4E4B73]">
                {selectedJob.description?.trim() || "No role summary provided."}
              </p>

              {selectedSkills.length > 0 ? (
                <div className="mt-4 flex flex-wrap gap-1.5 border-t border-[#1E1B4B]/[0.08] pt-3">
                  {selectedSkills.map((skill, idx) => (
                    <span
                      key={`${selectedJob.id}-detail-skill-${idx}`}
                      className="rounded-[10px] border border-[#1E1B4B]/10 bg-white px-2.5 py-1 text-xs font-semibold text-[#1E1B4B]"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            {selectedJob.responsibilities ? (
              <div className="rounded-[18px] border border-[#1E1B4B]/[0.06] bg-[#F5F6FB]/90 p-5">
                <h3 className="border-b border-[#1E1B4B]/[0.08] pb-2.5 text-xs font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                  Key Responsibilities
                </h3>
                <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-[#4E4B73]">
                  {selectedJob.responsibilities}
                </p>
              </div>
            ) : null}

            {selectedJob.requirements ? (
              <div className="rounded-[18px] border border-[#1E1B4B]/[0.06] bg-[#F5F6FB]/90 p-5">
                <h3 className="border-b border-[#1E1B4B]/[0.08] pb-2.5 text-xs font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                  Requirements
                </h3>
                <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-[#4E4B73]">
                  {selectedJob.requirements}
                </p>
              </div>
            ) : null}

            <div className="rounded-[18px] border border-[#1E1B4B]/[0.06] bg-[#F5F6FB]/90 p-5">
              <h3 className="border-b border-[#1E1B4B]/[0.08] pb-2.5 text-xs font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                Hiring Process
              </h3>
              <div className="mt-3.5 grid grid-cols-2 gap-3 xl:grid-cols-4">
                {HIRING_TIMELINE.map((stage) => {
                  const Icon = stage.icon;
                  return (
                    <div
                      key={stage.step}
                      className="rounded-[14px] border border-[#1E1B4B]/[0.08] bg-white p-3.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#F5F6FB] text-[#1E1B4B]">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="text-[11px] font-bold text-[#5B5896]">{stage.step}</span>
                      </div>
                      <p className="mt-2.5 text-xs font-bold text-[#1E1B4B]">{stage.title}</p>
                      <p className="mt-1 text-[11px] leading-snug text-[#4E4B73]">
                        {stage.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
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
