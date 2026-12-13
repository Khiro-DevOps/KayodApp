"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Building2, Calendar, CheckCircle2, FileText, MapPin, Wallet, Briefcase, Laptop, X } from "lucide-react";
import type { JobPosting, Resume } from "@/lib/types";
import {
  computeCompensationTotals,
  parseCompensationPackage,
} from "@/lib/compensation-package";
import { submitApplication } from "@/app/(dashboard)/applications/actions";
import { createClient } from "@/lib/supabase/client";
import { MatchScorePill } from "@/components/ui/match-score-pill";
import { PwaModal } from "@/components/ui/PwaModal";

function formatEmploymentType(employmentType: JobPosting["employment_type"]): string {
  return String(employmentType ?? "")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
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

interface JobDetailContentProps {
  job: JobPosting;
  hasApplied: boolean;
  matchScore: number | null;
  isCandidate: boolean;
  hasResume?: boolean;
  onClose?: () => void;
  onApplicationSubmitted?: (jobId: string) => void;
  onRequireResume?: (jobTitle: string) => void;
}

export default function JobDetailContent({
  job,
  hasApplied: initialHasApplied,
  matchScore,
  isCandidate,
  hasResume = true,
  onClose,
  onApplicationSubmitted,
  onRequireResume,
}: JobDetailContentProps) {
  const [view, setView] = useState<"details" | "resume_required">("details");
  const [isApplying, setIsApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [justAppliedJobId, setJustAppliedJobId] = useState<string | null>(null);
  const hasApplied = initialHasApplied || justAppliedJobId === job.id;

  const router = useRouter();
  const searchParams = useSearchParams();
  const urlResumeId = searchParams.get("resume_id") ?? undefined;

  const deptName = (job.departments as unknown as { name: string } | null)?.name ?? "General";

  const handleApplyClick = async () => {
    if (isApplying || hasApplied) return;
    if (!hasResume && onRequireResume) {
      onRequireResume(job.title);
      return;
    }
    setIsApplying(true);
    setApplyError(null);

    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();

      if (!user) {
        window.location.href = "/login";
        return;
      }

      const { data } = await supabase
        .from("resumes")
        .select("id")
        .eq("candidate_id", user.id)
        .is("deleted_at", null)
        .order("is_primary", { ascending: false })
        .order("created_at", { ascending: false });

      const resumesList = (data ?? []) as Array<Pick<Resume, "id">>;
      if (resumesList.length === 0) {
        if (onRequireResume) {
          onRequireResume(job.title);
        } else {
          setView("resume_required");
        }
        return;
      }

      const chosenResumeId =
        urlResumeId && resumesList.some((r) => r.id === urlResumeId)
          ? urlResumeId
          : resumesList[0].id;

      const formData = new FormData();
      formData.set("job_id", job.id);
      formData.set("resume_id", chosenResumeId);

      const result = await submitApplication(formData);
      if (result.success || result.alreadyApplied) {
        setJustAppliedJobId(job.id);
        onApplicationSubmitted?.(job.id);
        router.refresh();
      } else {
        setApplyError(result.error || "Failed to submit application.");
      }
    } catch (err) {
      console.error("Error submitting application", err);
      setApplyError("An unexpected error occurred while submitting.");
    } finally {
      setIsApplying(false);
    }
  };

  const handleBackToDetails = () => setView("details");

  const companyName = resolveCompanyName(job);
  const salaryLabel =
    job.salary_min && job.salary_max
      ? `₱${job.salary_min.toLocaleString()} – ₱${job.salary_max.toLocaleString()}`
      : job.salary_min
        ? `From ₱${job.salary_min.toLocaleString()}`
        : job.salary_max
          ? `Up to ₱${job.salary_max.toLocaleString()}`
          : null;

  return (
    <div className="flex flex-col flex-1 min-h-0 max-h-[90dvh] relative bg-white">
      {isApplying && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/70 backdrop-blur-xs">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#1F195E] border-t-transparent"></div>
        </div>
      )}

      {/* Header */}
      <div className="px-5 py-4 sm:px-8 sm:py-6 border-b border-slate-100 bg-slate-50/60 shrink-0 flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-700">
              <Building2 className="h-3.5 w-3.5 text-[#1F195E]" />
              {companyName}
            </span>
            {matchScore !== null && (
              <MatchScorePill score={matchScore} />
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 leading-snug">
            {job.title}
          </h1>
        </div>

        {onClose ? (
          <button
            onClick={onClose}
            type="button"
            className="rounded-full p-2 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 transition-colors shrink-0"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          <Link
            href="/applicant/jobs"
            className="rounded-full p-2 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 transition-colors shrink-0"
            aria-label="Back to jobs"
          >
            <X className="h-5 w-5" />
          </Link>
        )}
      </div>

      {/* Metadata Strip */}
      <div className="px-5 py-3.5 sm:px-8 border-b border-slate-100 flex flex-wrap gap-2 shrink-0 bg-white">
        {job.location && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700">
            <MapPin className="h-3.5 w-3.5 text-slate-500" />
            {job.location}
          </span>
        )}
        {salaryLabel && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/80 px-2.5 py-1 text-xs font-semibold text-emerald-700">
            <Wallet className="h-3.5 w-3.5" />
            {salaryLabel}
          </span>
        )}
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${getWorkSetupPillClass(job.work_setup)}`}>
          <Laptop className="h-3.5 w-3.5" />
          {formatWorkSetup(job.work_setup)}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E0D9FC] bg-[#F4F1FF] px-2.5 py-1 text-xs font-semibold text-[#1F195E]">
          <Briefcase className="h-3.5 w-3.5" />
          {formatEmploymentType(job.employment_type)}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">
          <Calendar className="h-3.5 w-3.5 text-slate-500" />
          Posted {new Date(job.created_at).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}
        </span>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-8 sm:py-6 space-y-6 text-sm text-slate-700 leading-relaxed">
        <section className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            About the Role
          </h2>
          <p className="whitespace-pre-wrap text-sm text-slate-700 leading-relaxed">
            {job.description}
          </p>
        </section>

        {job.requirements && (
          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Requirements
            </h2>
            <p className="whitespace-pre-wrap text-sm text-slate-700 leading-relaxed">
              {job.requirements}
            </p>
          </section>
        )}

        {(() => {
          const settings =
            (
              job as JobPosting & {
                offer_letter_settings?: Record<string, unknown> | null;
              }
            ).offer_letter_settings ?? null;
          const pkg = settings
            ? parseCompensationPackage(settings.compensation_package, settings)
            : null;
          const selectedBenefitLabels = pkg
            ? computeCompensationTotals(pkg).selectedBenefitLabels
            : [];
          const hasSkills = Boolean(job.required_skills && job.required_skills.length > 0);
          const hasBenefits = selectedBenefitLabels.length > 0;
          if (!hasSkills && !hasBenefits) return null;

          return (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {hasSkills && (
                <section className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Skills
                  </h2>
                  <div className="flex flex-wrap gap-1.5">
                    {job.required_skills!.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-full border border-[#E0D9FC] bg-[#F0ECFF] px-3 py-1 text-xs font-medium text-[#1F195E]"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {hasBenefits && (
                <section className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Allowances &amp; Benefits
                  </h2>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedBenefitLabels.map((label) => (
                      <span
                        key={label}
                        className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                </section>
              )}
            </div>
          );
        })()}
      </div>

      {/* Sticky Footer */}
      {isCandidate && (
        <div className="px-5 py-4 sm:px-8 border-t border-slate-100 bg-white flex flex-col gap-2 shrink-0">
          {applyError && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {applyError}
            </p>
          )}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            {hasApplied ? (
              <>
                <button
                  type="button"
                  disabled
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700 cursor-not-allowed"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Already Applied
                </button>
                <Link
                  href="/applicant/applications"
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  View Application
                </Link>
              </>
            ) : (
              <>
                <p className="text-xs text-slate-500">
                  {hasResume
                    ? "Submit your application directly with your selected resume."
                    : "Upload or create a resume to apply for this role."}
                </p>
                <button
                  type="button"
                  disabled={isApplying}
                  onClick={handleApplyClick}
                  className="w-full sm:w-auto shrink-0 whitespace-nowrap rounded-xl bg-[#1F195E] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#2a2376] disabled:opacity-60 disabled:cursor-not-allowed transition-colors shadow-xs"
                >
                  {isApplying ? "Submitting..." : "Apply with Selected Resume"}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <PwaModal
        open={view === "resume_required"}
        onClose={handleBackToDetails}
        variant="card"
        size="sm"
        title="Resume Required to Apply"
        subtitle={job.title}
        headerIcon={<FileText className="h-7 w-7" />}
        footer={
          <>
            <Link
              href="/applicant/resume"
              className="w-full py-2.5 rounded-xl bg-[#1E1B4B] text-white text-sm font-semibold hover:bg-[#1E1B4B]/90 transition-colors text-center"
            >
              Create or Upload Resume
            </Link>
            <button
              type="button"
              onClick={handleBackToDetails}
              className="w-full py-2 text-xs font-medium text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
            >
              Maybe Later
            </button>
          </>
        }
      >
        Upload a PDF resume or build one with AI so employers can review your qualifications and match score.
      </PwaModal>
    </div>
  );
}
