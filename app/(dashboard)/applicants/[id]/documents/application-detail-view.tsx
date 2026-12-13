"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Calendar,
  Check,
  ClipboardCheck,
  FileText,
  Globe,
  Info,
  Phone,
  Video,
  XCircle,
} from "lucide-react";
import type { OfferNegotiationRow } from "@/app/actions/offer-negotiation";
import type { Application } from "@/lib/types";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { PortalHeroBanner } from "@/components/pwa/PortalHeroBanner";
import { CardHeader } from "@/components/ui/CardHeader";
import { PwaModal } from "@/components/ui/PwaModal";
import { updateApplicationResume } from "@/app/(dashboard)/applications/actions";
import {
  APPLICANT_PIPELINE_STAGES,
  getApplicantStageKey,
} from "@/app/(pwa)/applicant/applications/_components/ApplicationPipelineTrack";
import { WithdrawModal } from "@/app/(pwa)/applicant/applications/_components/WithdrawModal";
import { getDisplayMatchScore } from "@/lib/match-scoring";
import { formatInterviewStatus, formatInterviewType } from "@/lib/interview-labels";
import { isPastConfirmedInterview } from "@/lib/interview-guardrails";
import ApplicantNegotiationCard, {
  type ApplicantNegotiationSchedule,
} from "@/components/interviews/ApplicantNegotiationCard";

interface InterviewProfile {
  first_name: string | null;
  last_name: string | null;
  email: string | null;
}

interface Interview {
  id: string;
  application_id: string;
  status: string | null;
  interview_type: string | null;
  scheduled_at: string | null;
  timezone: string | null;
  video_room_url: string | null;
  location_notes: string | null;
  profiles: InterviewProfile | null;
}

interface ContractTemplate {
  id: string;
  template_name: string;
  docuseal_template_id: number;
}

interface ActiveContractOffer {
  id: string;
  status: string;
  docuseal_submission_url: string | null;
  embed_src?: string | null;
  salary?: number | null;
  start_date?: string | null;
  work_setup?: string | null;
  department?: string | null;
  location?: string | null;
  company_name?: string | null;
  contract_templates: ContractTemplate[] | null;
}

interface ApplicationDetailViewProps {
  application: Application;
  interviews: Interview[];
  userRole: string | undefined;
  isCurrentUser: boolean;
  contractTemplates: ContractTemplate[];
  activeContractOffer: ActiveContractOffer | null;
  offerId: string | null;
  offerRouteId: string | null;
  negotiations?: OfferNegotiationRow[];
  interviewNegotiations?: ApplicantNegotiationSchedule[];
  companyName?: string | null;
  availableResumes?: Array<{
    id: string;
    title: string | null;
    is_primary?: boolean;
    created_at?: string;
  }>;
}

function formatEmploymentType(raw: string | null | undefined): string {
  const val = String(raw ?? "").trim().toLowerCase();
  if (!val || val === "full_time" || val === "full-time") return "Full-Time";
  if (val === "part_time" || val === "part-time") return "Part-Time";
  if (val === "contract") return "Contract";
  if (val === "internship" || val === "intern") return "Internship";
  return val
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatWorkSetup(raw: string | null | undefined): string {
  const val = String(raw ?? "").trim().toLowerCase();
  if (!val) return "Onsite";
  return val
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

function formatConciseLocation(raw: string | null | undefined): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "Cebu City";
  return trimmed.split(/\s+[—–-]\s+/)[0]?.trim() || trimmed;
}

export default function ApplicationDetailView({
  application,
  interviews,
  isCurrentUser,
  activeContractOffer,
  interviewNegotiations = [],
  companyName: companyNameProp,
  availableResumes = [],
}: ApplicationDetailViewProps) {
  const router = useRouter();
  const [isWithdrawOpen, setIsWithdrawOpen] = useState(false);
  const [isChangeResumeOpen, setIsChangeResumeOpen] = useState(false);
  const attachedResume = (
    application as unknown as {
      resumes?: {
        id?: string | null;
        title?: string | null;
        deleted_at?: string | null;
      } | null;
    }
  ).resumes;
  const attachedResumeId =
    (application as unknown as { resume_id?: string | null }).resume_id ??
    attachedResume?.id ??
    null;
  const [selectedResumeId, setSelectedResumeId] = useState<string>(
    attachedResumeId ?? availableResumes[0]?.id ?? ""
  );
  const [isUpdatingResume, setIsUpdatingResume] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);

  const jobPosting = (
    application as unknown as {
      job_postings?: {
        id?: string | null;
        title?: string | null;
        is_published?: boolean | null;
        closes_at?: string | null;
        location?: string | null;
        employment_type?: string | null;
        work_setup?: string | null;
        salary_min?: number | null;
        salary_max?: number | null;
        currency?: string | null;
        profiles?:
        | { tenants?: { name?: string | null } | { name?: string | null }[] | null }
        | { tenants?: { name?: string | null } | { name?: string | null }[] | null }[]
        | null;
      } | null;
    }
  ).job_postings;

  const creatorProfile = Array.isArray(jobPosting?.profiles)
    ? jobPosting?.profiles[0]
    : jobPosting?.profiles;
  const creatorTenantName = Array.isArray(creatorProfile?.tenants)
    ? creatorProfile?.tenants[0]?.name
    : creatorProfile?.tenants?.name;

  const jobTitle = jobPosting?.title ?? "Job Application";
  const resolvedCompanyName =
    companyNameProp?.trim() ||
    activeContractOffer?.company_name?.trim() ||
    creatorTenantName?.trim() ||
    null;
  const locationLabel = jobPosting?.location?.trim() || "Cebu City";
  const conciseLocationLabel = formatConciseLocation(jobPosting?.location);
  const employmentTypeLabel = formatEmploymentType(jobPosting?.employment_type);
  const workSetupLabel = formatWorkSetup(jobPosting?.work_setup);

  const rawStatus = String(application.status ?? "new").toLowerCase().trim();
  const normalizedOfferStatus = String(activeContractOffer?.status ?? "").toUpperCase();
  const isAlreadySignedOffer =
    normalizedOfferStatus === "SIGNED" || normalizedOfferStatus === "HIRED";
  const isSentJobOffer =
    normalizedOfferStatus === "SENT" ||
    normalizedOfferStatus === "NEGOTIATING" ||
    isAlreadySignedOffer;

  const applicationStageKey = getApplicantStageKey(application.status);
  const currentStageKey =
    applicationStageKey === "hired" ||
      applicationStageKey === "rejected" ||
      normalizedOfferStatus === "HIRED"
      ? applicationStageKey === "rejected"
        ? "rejected"
        : "hired"
      : isSentJobOffer
        ? "offer"
        : applicationStageKey;

  const isHired = currentStageKey === "hired";
  const isRejected = currentStageKey === "rejected";
  const isWithdrawn = rawStatus === "withdrawn";
  const isJobStillOpen = Boolean(
    jobPosting?.id &&
      jobPosting.is_published !== false &&
      (!jobPosting.closes_at || new Date(jobPosting.closes_at) > new Date())
  );
  const visibleStages = APPLICANT_PIPELINE_STAGES.filter((stage) =>
    stage.key === "rejected" ? isRejected : true
  );

  const currentStageIndex = visibleStages.findIndex((stage) => stage.key === currentStageKey);
  const activeIndex = currentStageIndex === -1 ? 0 : currentStageIndex;
  const currentStage = visibleStages[activeIndex] ?? visibleStages[0];

  const totalSteps = 5;
  const currentStep = isRejected ? 0 : Math.min(activeIndex + 1, totalSteps);

  const submittedDate = formatShortDate(
    (application as unknown as { submitted_at?: string | null; created_at?: string | null })
      .submitted_at ??
    (application as unknown as { created_at?: string | null }).created_at
  );

  const displayScore = getDisplayMatchScore({
    applied: true,
    stored: (application as unknown as { match_score?: number | null }).match_score ?? null,
  });

  const awaitingPanelistSchedule = interviews.find(
    (i) => i.status?.toLowerCase() === "awaiting_panelist_schedule"
  );
  const upcomingInterview = interviews.find((i) =>
    ["scheduled", "confirmed", "rescheduled"].includes(i.status?.toLowerCase() ?? "")
  );
  const pastInterviews = interviews.filter(
    (i) =>
      !["scheduled", "confirmed", "rescheduled", "awaiting_panelist_schedule"].includes(
        i.status?.toLowerCase() ?? ""
      )
  );

  const statusBadgeText = isRejected
    ? rawStatus === "withdrawn"
      ? "WITHDRAWN"
      : "CLOSED"
    : isHired
      ? "HIRED"
      : currentStageKey === "offer"
        ? "OFFER"
        : rawStatus.replace(/_/g, " ").toUpperCase();

  const statusBadgeClasses = isRejected
    ? "border-rose-400/40 bg-rose-500/20 text-rose-100"
    : isHired
      ? "border-emerald-400/40 bg-emerald-500/20 text-emerald-100"
      : "border-white/25 bg-white/15 text-white";

  const formatDateTime = (isoString: string | null | undefined, zone?: string | null) => {
    if (!isoString) return "Date pending";
    try {
      return new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: zone ?? undefined,
      }).format(new Date(isoString));
    } catch {
      return new Date(isoString).toLocaleDateString();
    }
  };

  const stageActions: Partial<Record<string, React.ReactNode>> = {};
  if (
    (currentStageKey === "hr_interview" || currentStageKey === "technical_interview") &&
    upcomingInterview?.video_room_url &&
    !isPastConfirmedInterview(upcomingInterview)
  ) {
    stageActions[currentStageKey] = (
      <Link
        href={upcomingInterview.video_room_url}
        className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
      >
        <Video className="h-3.5 w-3.5" />
        <span>Join Interview</span>
      </Link>
    );
  }
  if (currentStageKey === "offer" && activeContractOffer) {
    stageActions.offer = (
      <Link
        href={`/applicant/offer/${encodeURIComponent(application.id)}`}
        className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
      >
        <span>{isAlreadySignedOffer ? "View Offer" : "Review Offer"}</span>
      </Link>
    );
  }
  if (isHired) {
    stageActions.hired = (
      <a
        href={`/api/applicant/activate-employee?applicationId=${encodeURIComponent(application.id)}`}
        className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
      >
        <span>Go to Employee Portal</span>
      </a>
    );
  }

  const metadataLine = [resolvedCompanyName, conciseLocationLabel, employmentTypeLabel]
    .filter(Boolean)
    .join(" · ");

  const activeStageAction = currentStage ? stageActions[currentStage.key] : null;
  const completedStages = isRejected ? [] : visibleStages.slice(0, activeIndex);
  const upcomingStages = isRejected ? [] : visibleStages.slice(activeIndex + 1);
  const canWithdraw = !isRejected && !isHired;
  const canChangeResume =
    isCurrentUser &&
    !isRejected &&
    !isHired &&
    currentStageKey === "applied" &&
    (rawStatus === "applied" || rawStatus === "new");
  const attachedResumeLabel = attachedResume
    ? attachedResume.deleted_at
      ? "Archived Resume"
      : attachedResume.title?.trim() || "Resume"
    : "Not attached";

  async function handleSaveResume() {
    if (!selectedResumeId) {
      setResumeError("Please select a resume.");
      return;
    }
    setResumeError(null);
    setIsUpdatingResume(true);
    try {
      const result = await updateApplicationResume({
        applicationId: application.id,
        resumeId: selectedResumeId,
      });
      if (!result.success) {
        setResumeError(result.error || "Failed to update resume.");
        return;
      }
      setIsChangeResumeOpen(false);
      router.refresh();
    } catch (err) {
      setResumeError(
        err instanceof Error ? err.message : "Failed to update resume."
      );
    } finally {
      setIsUpdatingResume(false);
    }
  }

  return (
    <div className="w-full space-y-6 min-w-0">
      {/* Midnight Indigo Hero Banner */}
      <PortalHeroBanner
        allowWrap
        topSlot={
          <div className="flex items-center justify-between gap-3">
            <Link
              href="/applicant/applications"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold text-indigo-100 transition-colors hover:bg-white/20 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Applications</span>
            </Link>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wider ${statusBadgeClasses}`}
            >
              {isHired ? <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" /> : null}
              {statusBadgeText}
            </span>
          </div>
        }
        title={jobTitle}
        subtitle={
          <p className="text-sm text-indigo-100/85 line-clamp-1 leading-relaxed">
            {metadataLine}
          </p>
        }
      >
        <div className="pt-1">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-indigo-200">
            <span>
              {isRejected
                ? isWithdrawn
                  ? "Application Withdrawn"
                  : "Application Closed"
                : `Stage ${currentStep} of ${totalSteps} · ${currentStage?.label ?? "New & Screening"}`}
            </span>
          </div>
          <div
            className="mt-2 grid gap-1.5"
            style={{ gridTemplateColumns: `repeat(${totalSteps}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: totalSteps }, (_, idx) => {
              const barClass = isRejected
                ? idx === 0
                  ? "bg-rose-400"
                  : "bg-white/15"
                : idx <= activeIndex
                  ? "bg-indigo-500"
                  : "bg-white/15";
              return (
                <div
                  key={idx}
                  className={`h-1.5 rounded-full transition-colors ${barClass}`}
                />
              );
            })}
          </div>
        </div>
      </PortalHeroBanner>

      {/* 2-Column Desktop / Stacked Mobile Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pb-24 md:pb-8 items-start">
        {/* Left / Main Column: Application Pipeline + Interview History */}
        <div className="lg:col-span-2 space-y-6 min-w-0">
          <WorkspaceCard variant="glass" className="p-5 sm:p-6 space-y-5">
            <CardHeader
              title={
                <span className="text-base sm:text-lg font-bold normal-case tracking-tight text-slate-900">
                  Application Pipeline
                </span>
              }
              action={
                <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-indigo-200/80 bg-indigo-50 px-3 py-1 text-[11px] font-semibold text-[#4F46E5]">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#4F46E5] opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-[#4F46E5]" />
                  </span>
                  Live Tracking
                </span>
              }
            />

            <div className="space-y-4">
              {/* Completed Stages (above active callout, if any) */}
              {completedStages.length > 0 && (
                <div className="space-y-0">
                  {completedStages.map((stage) => (
                    <div key={stage.key} className="relative flex items-start gap-3.5 pb-5">
                      <div
                        aria-hidden="true"
                        className="absolute left-4 top-8 bottom-0 w-0.5 bg-indigo-200"
                      />
                      <div className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#4F46E5] text-white shadow-xs">
                        <Check className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1 pt-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-[#1E1B4B]">{stage.label}</p>
                          <span className="shrink-0 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#4F46E5]">
                            Completed
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">{stage.shortSubtext}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Highlighted Active Stage Callout */}
              {currentStage && (
                <div
                  className={`rounded-2xl border p-4 sm:p-5 ${isRejected
                    ? "border-rose-200/80 bg-rose-50/70"
                    : "border-indigo-200/80 bg-indigo-50/70"
                    }`}
                >
                  <div className="flex items-start gap-3.5">
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-xs ${isRejected ? "bg-rose-600" : "bg-[#4F46E5]"
                        }`}
                    >
                      {isRejected ? (
                        <XCircle className="h-5 w-5" />
                      ) : (
                        <currentStage.icon className="h-5 w-5" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="text-sm sm:text-base font-bold text-[#1E1B4B] leading-snug">
                          {isWithdrawn ? "Withdrawn" : currentStage.label}
                        </h3>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white ${isRejected ? "bg-rose-600" : "bg-[#1E1B4B]"
                            }`}
                        >
                          {isWithdrawn ? "WITHDRAWN" : isRejected ? "CLOSED" : "ACTIVE"}
                        </span>
                      </div>

                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                        {isWithdrawn
                          ? "You withdrew this application. You can re-apply anytime while this role remains open."
                          : isRejected
                            ? "This application process has concluded."
                            : currentStage.key === "new_screening"
                              ? "Your application is under review by the hiring team."
                              : currentStage.subtext}
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
                          <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span>Applied {submittedDate}</span>
                        </span>
                        {activeStageAction ? <div>{activeStageAction}</div> : null}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Upcoming Milestones: Strictly Neutral Slate/Gray */}
              {upcomingStages.length > 0 && (
                <div className="pt-1">
                  {upcomingStages.map((stage, idx) => {
                    const Icon = stage.icon;
                    const isLast = idx === upcomingStages.length - 1;
                    const isImmediateNext = idx === 0;

                    return (
                      <div
                        key={stage.key}
                        className={`relative flex items-start gap-3.5 ${isLast ? "pb-0" : "pb-5"}`}
                      >
                        {!isLast && (
                          <div
                            aria-hidden="true"
                            className="absolute left-[17px] top-9 bottom-0 w-0.5 bg-slate-200"
                          />
                        )}
                        <div className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-slate-200 bg-white text-slate-400">
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1 pt-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-slate-600">{stage.label}</p>
                            {isImmediateNext && (
                              <span className="hidden sm:inline-flex shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-500">
                                Upcoming
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-400">{stage.shortSubtext}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Active Offer Action Strip */}
            {currentStageKey === "offer" && activeContractOffer && (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-indigo-200/80 bg-indigo-50/70 p-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#4F46E5] text-white">
                    <ClipboardCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[#1E1B4B]">
                      Onboarding document package ready
                    </p>
                    <p className="text-xs text-slate-600">
                      {isAlreadySignedOffer
                        ? "Your offer contract has been signed. You can review your copy anytime."
                        : "Review your employment offer terms and complete digital signing."}
                    </p>
                  </div>
                </div>
                <Link
                  href={`/applicant/offer/${encodeURIComponent(application.id)}`}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#2a2666]"
                >
                  {isAlreadySignedOffer ? "View Signed Offer" : "View Offer"}
                </Link>
              </div>
            )}
          </WorkspaceCard>

          {/* Interview History & Active Negotiations (shown when relevant or active) */}
          {(interviewNegotiations.length > 0 ||
            upcomingInterview ||
            pastInterviews.length > 0 ||
            awaitingPanelistSchedule ||
            currentStageKey === "technical_interview") && (
              <WorkspaceCard
                id="interview-section"
                variant="glass"
                className="p-5 sm:p-6 flex flex-col scroll-mt-24"
              >
                <h3 className="text-base font-bold text-[#1E1B4B] mb-4">Interview History</h3>

                {interviewNegotiations.length > 0 ? (
                  <div className="mb-4 [&>div]:mb-0">
                    <ApplicantNegotiationCard schedules={interviewNegotiations} />
                  </div>
                ) : null}

                {upcomingInterview ? (
                  <WorkspaceCard variant="inset" className="overflow-hidden">
                    <div className="p-5 space-y-4">
                      <div className="flex justify-between items-start gap-3">
                        <h4 className="font-semibold text-[#1E1B4B] text-base">
                          {formatInterviewType(upcomingInterview.interview_type)}
                        </h4>
                        <span className="shrink-0 bg-amber-100 text-amber-800 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider">
                          Scheduled
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-[#5B5896] text-xs sm:text-sm font-medium">
                        <Calendar className="h-4 w-4 text-[#1E1B4B] shrink-0" />
                        <span>
                          {formatDateTime(
                            upcomingInterview.scheduled_at,
                            upcomingInterview.timezone ?? "Asia/Manila"
                          )}{" "}
                          (PHT)
                        </span>
                      </div>

                      <div className="bg-amber-50 border border-amber-200/80 p-3 rounded-xl flex items-start gap-2.5">
                        <Info className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                        <p className="text-xs text-amber-900 leading-relaxed">
                          {upcomingInterview.location_notes ??
                            "Room opens 10 minutes before the scheduled start time."}
                        </p>
                      </div>

                      {upcomingInterview.video_room_url &&
                        !isPastConfirmedInterview(upcomingInterview) ? (
                        <Link
                          href={upcomingInterview.video_room_url}
                          className="w-full flex items-center justify-center gap-2 bg-[#1E1B4B] text-white py-2.5 rounded-xl font-semibold hover:bg-[#2a2666] transition-colors shadow-xs text-sm"
                        >
                          <Video className="h-4 w-4" />
                          <span>Join Interview Room</span>
                        </Link>
                      ) : isPastConfirmedInterview(upcomingInterview) ? (
                        <div className="w-full text-center text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 p-3 rounded-xl">
                          This interview session has ended
                        </div>
                      ) : (
                        <div className="w-full text-center text-xs text-[#5B5896] bg-white border border-[#1E1B4B]/10 p-3 rounded-xl">
                          Meeting room access link pending generation
                        </div>
                      )}
                    </div>

                    <div className="bg-white border-t border-[#1E1B4B]/[0.06] px-5 py-3 flex justify-between items-center text-[#5B5896] text-[11px] font-semibold">
                      <div className="flex items-center gap-1.5 uppercase tracking-wider">
                        <Globe className="h-3.5 w-3.5" />
                        <span>{upcomingInterview.timezone ?? "Asia/Manila"}</span>
                      </div>
                      <span className="text-[#1E1B4B]">Confirmed Slot</span>
                    </div>
                  </WorkspaceCard>
                ) : interviewNegotiations.length > 0 ? null : awaitingPanelistSchedule ||
                  currentStageKey === "technical_interview" ? (
                  <div className="flex-1 flex flex-col items-center justify-center border border-dashed border-amber-300 bg-amber-50/50 p-6 text-center rounded-2xl">
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-100 text-amber-800 mb-3">
                      <Calendar className="h-5 w-5" />
                    </div>
                    <p className="text-sm font-bold text-[#1E1B4B]">
                      Awaiting Technical Interview Schedule from Hiring Team
                    </p>
                    <p className="mt-1 text-xs text-[#5B5896] max-w-sm">
                      Our technical panelist is confirming a conflict-free time slot. You&apos;ll
                      receive a notification with your confirmed PHT schedule and interview room link.
                    </p>
                  </div>
                ) : null}

                {pastInterviews.length > 0 && (
                  <div className="mt-5 pt-4 border-t border-[#1E1B4B]/[0.08]">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#5B5896] mb-3">
                      Previous Interviews
                    </p>
                    <div className="divide-y divide-[#1E1B4B]/[0.06]">
                      {pastInterviews.map((past) => (
                        <div
                          key={past.id}
                          className="flex items-center justify-between py-3 first:pt-0 last:pb-0"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <WorkspaceIconBadge tone="indigo" className="h-8 w-8 rounded-lg">
                              {past.interview_type?.toLowerCase().includes("call") ? (
                                <Phone className="h-4 w-4" />
                              ) : (
                                <Video className="h-4 w-4" />
                              )}
                            </WorkspaceIconBadge>
                            <div className="min-w-0">
                              <p className="font-semibold text-[#1E1B4B] text-sm truncate">
                                {formatInterviewType(past.interview_type)}
                              </p>
                              <p className="text-[11px] text-[#5B5896] font-medium">
                                {past.scheduled_at ? formatShortDate(past.scheduled_at) : ""}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`shrink-0 text-xs font-semibold px-2.5 py-0.5 rounded-full ${String(past.status ?? "").includes("Superseded")
                              ? "bg-amber-100 text-amber-800"
                              : String(past.status ?? "").toLowerCase() === "cancelled"
                                ? "bg-rose-100 text-rose-700"
                                : "text-[#1E1B4B] bg-[#ECEAF9]"
                              }`}
                          >
                            {String(past.status ?? "").includes("Superseded") ||
                              ["Completed", "Cancelled", "No Show"].includes(String(past.status ?? ""))
                              ? past.status
                              : formatInterviewStatus(past.status)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </WorkspaceCard>
            )}
        </div>

        {/* Right Column: Application Summary */}
        <aside className="lg:col-span-1 rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 h-fit space-y-4">
          <h2 className="text-base font-bold text-[#1E1B4B]">Application Summary</h2>

          <div className="space-y-3">
            {displayScore.value !== null && (
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-slate-500">Match Score</span>
                <span className="inline-flex shrink-0 items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                  {displayScore.value}% match
                </span>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="shrink-0 text-slate-500">Role</span>
              <span className="min-w-0 truncate text-right font-medium text-slate-900">
                {jobTitle}
              </span>
            </div>

            {resolvedCompanyName && (
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="shrink-0 text-slate-500">Company</span>
                <span className="min-w-0 truncate text-right font-medium text-slate-900">
                  {resolvedCompanyName}
                </span>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="shrink-0 text-slate-500">Location</span>
              <span className="min-w-0 truncate text-right font-medium text-slate-900">
                {locationLabel}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="shrink-0 text-slate-500">Work Setup</span>
              <span className="min-w-0 truncate text-right font-medium text-slate-900">
                {workSetupLabel} · {employmentTypeLabel}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="shrink-0 text-slate-500">Submitted</span>
              <span className="shrink-0 font-medium text-slate-900">{submittedDate}</span>
            </div>

            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="shrink-0 text-slate-500">Resume</span>
              <span className="min-w-0 truncate text-right font-medium text-slate-900">
                {attachedResumeLabel}
              </span>
            </div>
          </div>

          {canChangeResume && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  setResumeError(null);
                  setSelectedResumeId(
                    availableResumes.some((r) => r.id === attachedResumeId)
                      ? (attachedResumeId as string)
                      : availableResumes[0]?.id ?? ""
                  );
                  setIsChangeResumeOpen(true);
                }}
                className="w-full rounded-xl border border-[#1E1B4B]/15 bg-[#F5F6FB] hover:bg-[#ECEAF9] text-[#1E1B4B] font-semibold py-2 text-xs transition-colors cursor-pointer"
              >
                Change Resume
              </button>
            </div>
          )}

          {isWithdrawn && isJobStillOpen && jobPosting?.id && (
            <div className="pt-2">
              <Link
                href={`/applicant/jobs/${encodeURIComponent(jobPosting.id)}/apply`}
                className="w-full inline-flex items-center justify-center rounded-xl bg-[#1E1B4B] hover:bg-[#2a2666] text-white font-semibold py-2.5 text-sm transition-colors"
              >
                Re-apply for this Role
              </Link>
            </div>
          )}

          {canWithdraw && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setIsWithdrawOpen(true)}
                className="w-full rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 font-semibold py-2.5 text-sm transition-colors cursor-pointer"
              >
                Withdraw Application
              </button>
            </div>
          )}
        </aside>
      </div>

      <WithdrawModal
        isOpen={isWithdrawOpen}
        onClose={() => setIsWithdrawOpen(false)}
        applicationId={application.id}
        jobTitle={jobTitle}
      />

      <PwaModal
        open={isChangeResumeOpen}
        onClose={() => {
          if (!isUpdatingResume) setIsChangeResumeOpen(false);
        }}
        variant="card"
        size="sm"
        title="Change Resume"
        subtitle="Select an active resume to attach to this application."
        headerIcon={<FileText className="h-4 w-4 text-[#1E1B4B]" />}
        closeDisabled={isUpdatingResume}
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              disabled={isUpdatingResume}
              onClick={() => setIsChangeResumeOpen(false)}
              className="w-full sm:w-auto rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isUpdatingResume || !selectedResumeId || availableResumes.length === 0}
              onClick={handleSaveResume}
              className="w-full sm:w-auto rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isUpdatingResume ? "Saving..." : "Save"}
            </button>
          </div>
        }
      >
        {availableResumes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-[#F8F9FC] p-4 text-center">
            <p className="text-xs text-slate-600">
              You have no active resumes available. Upload or create a resume first.
            </p>
            <Link
              href="/applicant/resume"
              className="mt-2 inline-block text-xs font-semibold text-[#1E1B4B] hover:underline"
            >
              Go to My Resumes
            </Link>
          </div>
        ) : (
          <div className="space-y-2">
            {availableResumes.map((res) => {
              const isSelected = selectedResumeId === res.id;
              return (
                <label
                  key={res.id}
                  className={`flex items-center justify-between gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${
                    isSelected
                      ? "border-[#1E1B4B] bg-[#ECEAF9]/50"
                      : "border-slate-200 bg-white hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="radio"
                      name="application_resume"
                      value={res.id}
                      checked={isSelected}
                      onChange={() => setSelectedResumeId(res.id)}
                      className="h-4 w-4 accent-[#1E1B4B]"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#1E1B4B]">
                        {res.title || "Untitled Resume"}
                      </p>
                      {res.created_at ? (
                        <p className="text-[11px] text-slate-500">
                          {formatShortDate(res.created_at)}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {res.is_primary ? (
                    <span className="shrink-0 rounded-full bg-[#ECEAF9] px-2 py-0.5 text-[10px] font-semibold text-[#1E1B4B]">
                      Primary
                    </span>
                  ) : null}
                </label>
              );
            })}
            {resumeError ? (
              <p className="text-xs text-rose-600 pt-1">{resumeError}</p>
            ) : null}
          </div>
        )}
      </PwaModal>
    </div>
  );
}
