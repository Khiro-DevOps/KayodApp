"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { createClient } from "@/lib/supabase/client";
import { getDisplayMatchScore } from "@/lib/match-scoring";
import { MatchScorePill } from "@/components/ui/match-score-pill";
import { updateApplicationStatus as updateApplicationStatusAction } from "./hr-applications-actions";
import {
  countersignAndConfirmHireAction,
  extendOrReissueOfferAction,
  sendBulkZeroTouchOffersAction,
  sendZeroTouchStandardOfferAction,
  withdrawExpiredOfferAction,
} from "@/app/actions/offers";
import { formatOfferExpirationPht } from "@/lib/offer-expiration";
import {
  getCanonicalOfferMeta,
  resolveCanonicalOfferStage,
} from "@/lib/offer-status";
import {
  getStageForStatus,
  getNextDbStatus,
  ACTIVE_STAGES,
  UI_STAGES,
  type UiStageKey,
  type UiStage,
} from "@/lib/application-stages";
import HRInterviewCardSection, { type InterviewScheduleItem } from "@/components/hr/HRInterviewCardSection";
import NewStageBody from "@/components/hr/stage-bodies/NewStageBody";
import InterviewStageBody from "@/components/hr/stage-bodies/InterviewStageBody";
import TechnicalInterviewStageBody from "@/components/hr/stage-bodies/TechnicalInterviewStageBody";
import OfferStageBody from "@/components/hr/stage-bodies/OfferStageBody";
import HiredStageBody from "@/components/hr/stage-bodies/HiredStageBody";
import RejectedStageBody from "@/components/hr/stage-bodies/RejectedStageBody";
import AssignTechnicalInterviewModal from "@/components/hr/AssignTechnicalInterviewModal";
import { ScheduleInterviewDrawer } from "@/app/(dashboard)/hr/interviews/_components/ScheduleInterviewDrawer";
import { getApplicationInterviewsForHub } from "@/app/actions/interviews";
import { formatPhtDate, formatPhtTime } from "@/lib/interview-date";
import {
  getTechnicalRecommendationMeta,
  type TechnicalScorecardRecord,
} from "@/lib/technical-interviews";
import {
  getNegotiationStatusMeta,
  type InterviewModality,
  type NegotiationStatus,
} from "@/lib/interview-negotiation";
import { formatInterviewStatus, formatModality } from "@/lib/interview-labels";
import { isPastConfirmedInterview, isProposalExpired } from "@/lib/interview-guardrails";


type CandidateProfile = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  city: string | null;
  country: string | null;
};

type JobPostingSummary = {
  id: string;
  title: string;
  location: string | null;
  tenant_id?: string | null;
};

export type ApplicationHubCard = {
  id: string;
  job_id: string;
  candidate_id?: string;
  applicant_id?: string;
  employee_id?: string | null;
  resume_id: string;
  status: string;
  cover_letter: string | null;
  match_score: number | null;
  hr_notes: string | null;
  rejection_reason?: string | null;
  submitted_at: string;
  updated_at: string;
  offer_id?: string | null;
  offer_status?: string | null;
  offer_expires_at?: string | null;
  offer_candidate_signed_at?: string | null;
  offer_hr_countersigned_at?: string | null;
  // Supabase .select('*, candidate:profiles(*), job:job_postings(*)')
  candidate?: CandidateProfile | CandidateProfile[] | null;
  job?: JobPostingSummary | JobPostingSummary[] | null;
  // Legacy fallback shape
  profiles?: CandidateProfile | CandidateProfile[] | null;
  job_postings?: JobPostingSummary | JobPostingSummary[] | null;
};

type ApplicationsKanbanBoardProps = {
  applications: ApplicationHubCard[];
  currentCompanyId: string;
  currentHrRole?: string;
  hasHrSignatureOnFile?: boolean;
  tenantJobIds: string[];
  showJobSubtitle?: boolean;
};

function normalizeRelation<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }

  return value ?? null;
}

function resolveProfile(application: ApplicationHubCard | null | undefined): CandidateProfile | null {
  if (!application) return null;
  return (
    normalizeRelation(application.candidate) ??
    normalizeRelation(application.profiles) ??
    null
  );
}

function resolveJob(application: ApplicationHubCard | null | undefined): JobPostingSummary | null {
  if (!application) return null;
  return (
    normalizeRelation(application.job) ??
    normalizeRelation(application.job_postings) ??
    null
  );
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function getApplicantName(profile: CandidateProfile | null): string {
  if (!profile) {
    return "Unknown Candidate";
  }

  const fullNameField = normalizeText((profile as { full_name?: string }).full_name);
  if (fullNameField) return fullNameField;

  const fullName = [normalizeText(profile.first_name), normalizeText(profile.last_name)]
    .filter(Boolean)
    .join(" ")
    .trim();

  if (fullName) {
    return fullName;
  }

  const emailHandle = normalizeText((profile.email ?? "").split("@")[0]).replace(/[._-]+/g, " ").trim();
  return emailHandle || "Unknown Candidate";
}

function getApplicantInitials(profile: CandidateProfile | null): string {
  const name = getApplicantName(profile);
  const parts = name.split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "A";
}

/**
 * Format match_score for display.
 * The DB stores match_score as NUMERIC(5,2) which is 0–100 scale.
 * Returns null when the value is null (shows "Not scored yet").
 * Returns a rounded integer string like "72" when scored.
 */
function formatMatchScore(score: number | null | undefined): string | null {
  const { value } = getDisplayMatchScore({ applied: true, stored: score ?? null });
  return value !== null ? String(value) : null;
}

function formatApplicationTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Recently applied";
  }

  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function sortApplications(items: ApplicationHubCard[]): ApplicationHubCard[] {
  return [...items].sort((left, right) => {
    const leftTime = new Date(left.submitted_at).getTime();
    const rightTime = new Date(right.submitted_at).getTime();
    return rightTime - leftTime;
  });
}

type GroupedApplications = Record<UiStageKey, ApplicationHubCard[]>;

function groupApplicationsByStage(items: ApplicationHubCard[]): GroupedApplications {
  const grouped: GroupedApplications = {
    new_screening:       [],
    hr_interview:        [],
    technical_interview: [],
    offer:               [],
    hired:               [],
    closed:              [],
    other:               [],
  };

  for (const item of items) {
    const stageKey = getStageForStatus(item.status);
    grouped[stageKey].push(item);
  }

  // Sort each bucket by applied time (newest first)
  for (const key of Object.keys(grouped) as UiStageKey[]) {
    grouped[key] = sortApplications(grouped[key]);
  }

  return grouped;
}

function mergeRealtimeApplication(
  current: ApplicationHubCard[] | null | undefined,
  nextRow: ApplicationHubCard,
): ApplicationHubCard[] {
  const rows = current ? [...current] : [];
  const index = rows.findIndex((row) => row.id === nextRow.id);

  if (index === -1) {
    rows.unshift(nextRow);
    return sortApplications(rows);
  }

  rows[index] = {
    ...rows[index],
    ...nextRow,
  };

  return sortApplications(rows);
}

function getCandidateLocation(application: ApplicationHubCard): string {
  const profile = resolveProfile(application);
  const jobPosting = resolveJob(application);
  return profile?.city?.trim() || jobPosting?.location?.trim() || "Remote";
}

function getRoleTitle(application: ApplicationHubCard): string {
  const jobPosting = resolveJob(application);
  return jobPosting?.title?.trim() || "Untitled role";
}

function getStageLabel(stageKey: UiStageKey): string {
  return UI_STAGES.find((stage) => stage.key === stageKey)?.label ?? "New";
}

function getCardCanonicalOfferMeta(application: ApplicationHubCard) {
  return getCanonicalOfferMeta({
    status: application.offer_status,
    candidate_signed_at: application.offer_candidate_signed_at,
    hr_countersigned_at: application.offer_hr_countersigned_at,
    expires_at: application.offer_expires_at,
  });
}

function isOfferSignedOrAccepted(application: ApplicationHubCard): boolean {
  const stage = resolveCanonicalOfferStage({
    status: application.offer_status,
    candidate_signed_at: application.offer_candidate_signed_at,
    hr_countersigned_at: application.offer_hr_countersigned_at,
    expires_at: application.offer_expires_at,
  });
  return stage === "CANDIDATE_SIGNED";
}

function isOfferExpired(application: ApplicationHubCard): boolean {
  const stage = resolveCanonicalOfferStage({
    status: application.offer_status,
    candidate_signed_at: application.offer_candidate_signed_at,
    hr_countersigned_at: application.offer_hr_countersigned_at,
    expires_at: application.offer_expires_at,
  });
  return stage === "EXPIRED";
}

function isOfferAlreadySent(application: ApplicationHubCard): boolean {
  const stage = resolveCanonicalOfferStage({
    status: application.offer_status,
    candidate_signed_at: application.offer_candidate_signed_at,
    hr_countersigned_at: application.offer_hr_countersigned_at,
    expires_at: application.offer_expires_at,
  });
  return (
    stage === "SENT" ||
    stage === "PENDING_APPROVAL" ||
    stage === "NEGOTIATION"
  );
}

function getPrimaryActionLabel(stageKey: UiStageKey, application: ApplicationHubCard): string {
  switch (stageKey) {
    case "new_screening":
      return "Move to HR Interview";
    case "hr_interview":
      return "Schedule HR Interview";
    case "technical_interview":
      return "Review Technical";
    case "offer":
      return isOfferSignedOrAccepted(application) ? "Countersign & Confirm Hire" : "Send Offer";
    case "hired":
      return "View Employee";
    case "closed":
      return "Review Candidate";
    default:
      return "View Candidate";
  }
}

type ExtendedInterviewScheduleItem = InterviewScheduleItem & {
  interview_type?: string | null;
  panelist_user_id?: string | null;
  modality?: InterviewModality | null;
  negotiation_status?: NegotiationStatus | null;
  reschedule_count?: number | null;
  requires_recruiter_intervention?: boolean | null;
  confirmed_slot?: string | null;
  job_postings?: { is_strict_onsite?: boolean | null } | Array<{ is_strict_onsite?: boolean | null }> | null;
};

function ApplicationCard({
  application,
  showJobSubtitle = false,
  currentHrRole = "recruiter",
  interviewSchedule,
  technicalInterview,
  technicalScorecard,
  panelistName,
  isSendingOffer = false,
  onSelect,
  onPrimaryAction,
  onSchedule,
  onOverrideTechnical,
  onCustomizeOffer,
  onCountersignHire,
  onExtendOffer,
  onWithdrawOffer,
}: {
  application: ApplicationHubCard;
  showJobSubtitle?: boolean;
  currentHrRole?: string;
  interviewSchedule?: ExtendedInterviewScheduleItem | null;
  technicalInterview?: ExtendedInterviewScheduleItem | null;
  technicalScorecard?: TechnicalScorecardRecord | null;
  panelistName?: string | null;
  isSendingOffer?: boolean;
  onSelect: (applicationId: string) => void;
  onPrimaryAction: (application: ApplicationHubCard) => void;
  onSchedule: (application: ApplicationHubCard) => void;
  onOverrideTechnical: (application: ApplicationHubCard, interview?: ExtendedInterviewScheduleItem | null) => void;
  onCustomizeOffer?: (application: ApplicationHubCard) => void;
  onCountersignHire?: (application: ApplicationHubCard) => void;
  onExtendOffer?: (application: ApplicationHubCard) => void;
  onWithdrawOffer?: (application: ApplicationHubCard) => void;
}) {
  const profile = resolveProfile(application);
  const stageKey = getStageForStatus(application.status);
  const actionLabel = getPrimaryActionLabel(stageKey, application);
  const isHrAdmin = currentHrRole === "hr_admin";
  const isConfirmHireCta = stageKey === "offer" && isOfferSignedOrAccepted(application);
  const isExpiredOfferCard = stageKey === "offer" && !isConfirmHireCta && isOfferExpired(application);
  const isSentOfferCard =
    stageKey === "offer" && !isConfirmHireCta && !isExpiredOfferCard && isOfferAlreadySent(application);
  const isQuickSendOfferCard =
    stageKey === "offer" && !isConfirmHireCta && !isExpiredOfferCard && !isSentOfferCard;
  const scoreDisplay = formatMatchScore(application.match_score);

  return (
    <article
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(application.id);
        }
      }}
      className="flex min-h-[148px] cursor-pointer flex-col justify-between gap-2.5 rounded-xl border border-border bg-card-bg p-3.5 shadow-xs transition-all duration-200 hover:border-primary hover:shadow-md focus:outline-none focus:ring-2 focus:ring-primary/40"
      onClick={() => onSelect(application.id)}
    >
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {profile?.avatar_url ? (
              <img
                alt={getApplicantName(profile)}
                src={profile.avatar_url}
                className="h-8 w-8 shrink-0 rounded-full object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-light text-primary-dark font-bold text-xs">
                {getApplicantInitials(profile)}
              </div>
            )}

            <p className="truncate text-sm font-semibold text-text-main">
              {getApplicantName(profile)}
            </p>
          </div>

          <MatchScorePill
            score={scoreDisplay}
            suffix="match"
            emptyLabel="—"
            size="xs"
            className="shrink-0"
          />
        </div>

        <p className="truncate pl-[42px] text-[10px] uppercase tracking-wider text-text-muted">
          Applied {formatApplicationTime(application.submitted_at)}
        </p>
      </div>

      {showJobSubtitle ? (
        <div className="space-y-0.5">
          <p className="truncate text-xs font-medium text-text-main">{getRoleTitle(application)}</p>
          <p className="truncate text-xs text-text-muted">{getCandidateLocation(application)}</p>
        </div>
      ) : null}

      {stageKey === "hr_interview" ? (
        <div>
          <HRInterviewCardSection
            interview={interviewSchedule}
            applicationId={application.id}
            compact={true}
            onReschedule={() => onSchedule(application)}
          />
        </div>
      ) : stageKey === "technical_interview" ? (
        (() => {
          const isProposalExp = technicalInterview
            ? isProposalExpired({
                status: technicalInterview.status,
                negotiation_status: technicalInterview.negotiation_status,
                scheduled_at: technicalInterview.scheduled_at,
                proposed_slots:
                  (technicalInterview as {
                    proposed_slots?: Array<string | { start_time?: string | null }>;
                  }).proposed_slots ?? [],
              })
            : false;
          const isElapsed = technicalInterview
            ? isPastConfirmedInterview({
                status: technicalInterview.status,
                negotiation_status: technicalInterview.negotiation_status,
                scheduled_at: technicalInterview.scheduled_at,
              })
            : false;
          const canJoinRoom = Boolean(
            technicalInterview?.scheduled_at &&
              ["scheduled", "confirmed", "rescheduled"].includes(technicalInterview.status) &&
              !isElapsed
          );

          return (
            <div className="space-y-2">
              {technicalScorecard ? (
                <div className="truncate rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-semibold text-emerald-800">
                  Scorecard Ready · {getTechnicalRecommendationMeta(technicalScorecard.recommendation).label} (
                  {Number(technicalScorecard.overall_score).toFixed(1)}/5)
                </div>
              ) : isElapsed ? (
                <div className="flex items-center gap-1.5">
                  <span className="truncate rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                    Session Elapsed · Needs Wrap-Up
                  </span>
                  <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    Scorecard Needed
                  </span>
                </div>
              ) : isProposalExp ? (
                <div className="truncate rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-semibold text-rose-700">
                  Proposal Expired
                </div>
              ) : technicalInterview?.requires_recruiter_intervention ||
                (technicalInterview?.reschedule_count ?? 0) >= 3 ? (
                <div className="truncate rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-800">
                  HR Escalation Required ({technicalInterview?.reschedule_count ?? 3}/3)
                </div>
              ) : technicalInterview?.negotiation_status &&
                technicalInterview.negotiation_status !== "CONFIRMED" ? (
                <div className="flex items-center gap-1.5">
                  <span
                    className={`truncate rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      getNegotiationStatusMeta(technicalInterview.negotiation_status).badgeClassName
                    }`}
                  >
                    {formatInterviewStatus(technicalInterview.negotiation_status, false)}
                  </span>
                  {technicalInterview.modality ? (
                    <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                      {formatModality(technicalInterview.modality)}
                    </span>
                  ) : null}
                </div>
              ) : technicalInterview?.scheduled_at ? (
                <div className="truncate rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-[#1C1A4E]">
                  Confirmed · {formatPhtDate(technicalInterview.scheduled_at)}, {formatPhtTime(technicalInterview.scheduled_at)}
                </div>
              ) : (
                <div className="truncate rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                  Panelist Unassigned
                </div>
              )}

              {panelistName ? (
                <p className="truncate text-[11px] text-text-muted">
                  Panelist: <span className="font-semibold text-text-main">{panelistName}</span>
                </p>
              ) : null}

              <div className="flex items-center gap-2">
                {canJoinRoom && technicalInterview ? (
                  <a
                    href={`/hr/interviews/${encodeURIComponent(technicalInterview.id)}/room`}
                    onClick={(e) => e.stopPropagation()}
                    className="flex-1 rounded-lg bg-[#1C1A4E] px-2.5 py-1.5 text-center text-[11px] font-semibold text-white transition-colors hover:bg-[#2a276e]"
                  >
                    Join Room
                  </a>
                ) : isProposalExp ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOverrideTechnical(application, technicalInterview);
                    }}
                    className="flex-1 rounded-lg bg-[#1C1A4E] px-2.5 py-1.5 text-center text-[11px] font-semibold text-white transition-colors hover:bg-[#2a276e]"
                  >
                    Propose New Time
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOverrideTechnical(application, technicalInterview);
                  }}
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1C1A4E] transition-colors hover:bg-slate-50"
                >
                  {technicalInterview ? "Manage" : "Schedule"}
                </button>
              </div>
            </div>
          );
        })()
      ) : isConfirmHireCta ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                getCardCanonicalOfferMeta(application).badgeClassName
              }`}
            >
              {getCardCanonicalOfferMeta(application).label}
            </span>
          </div>
          {isHrAdmin ? (
            <button
              type="button"
              disabled={isSendingOffer}
              onClick={(event) => {
                event.stopPropagation();
                onCountersignHire?.(application);
              }}
              className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60 shadow-xs"
            >
              {isSendingOffer ? "Countersigning..." : "Countersign & Confirm Hire"}
            </button>
          ) : (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-center text-[11px] font-semibold text-amber-800">
              Awaiting HR Admin Countersignature
            </div>
          )}
        </div>
      ) : isExpiredOfferCard ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700">
              Offer Expired
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isSendingOffer}
              onClick={(event) => {
                event.stopPropagation();
                onExtendOffer?.(application);
              }}
              className="flex-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
            >
              Extend / Re-Issue (+5d)
            </button>
            <button
              type="button"
              disabled={isSendingOffer}
              onClick={(event) => {
                event.stopPropagation();
                onWithdrawOffer?.(application);
              }}
              className="shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-60"
            >
              Release Slot
            </button>
          </div>
        </div>
      ) : isSentOfferCard ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                getCardCanonicalOfferMeta(application).badgeClassName
              }`}
            >
              {application.offer_expires_at
                ? `Offer Sent — Expires ${formatOfferExpirationPht(application.offer_expires_at)}`
                : getCardCanonicalOfferMeta(application).label}
            </span>
          </div>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onCustomizeOffer?.(application);
            }}
            className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs font-semibold text-text-main transition-colors hover:bg-surface-bg"
          >
            Customize / View Offer
          </button>
        </div>
      ) : isQuickSendOfferCard ? (
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isSendingOffer}
            onClick={(event) => {
              event.stopPropagation();
              onPrimaryAction(application);
            }}
            className="flex-1 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-primary-hover disabled:opacity-60 shadow-xs"
          >
            {isSendingOffer ? "Sending..." : "Send Offer"}
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onCustomizeOffer?.(application);
            }}
            title="Customize salary or contract clauses"
            className="shrink-0 rounded-lg border border-border bg-white px-2.5 py-2 text-xs font-semibold text-text-main transition-colors hover:bg-surface-bg"
          >
            Customize
          </button>
        </div>
      ) : stageKey === "hired" ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
              Dual-Signed &amp; Hired
            </span>
          </div>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onPrimaryAction(application);
            }}
            className="w-full rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-primary-hover shadow-xs"
          >
            {actionLabel}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onPrimaryAction(application);
          }}
          className="w-full rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-primary-hover shadow-xs"
        >
          {actionLabel}
        </button>
      )}
    </article>
  );
}

function PipelineColumn({
  stage,
  applications,
  showJobSubtitle = false,
  currentHrRole = "recruiter",
  interviewMap,
  technicalInterviewMap,
  scorecardMap,
  panelistNameMap,
  sendingOfferIds,
  bulkSendingOffers = false,
  onSelect,
  onPrimaryAction,
  onSchedule,
  onOverrideTechnical,
  onCustomizeOffer,
  onBulkSendOffers,
  onCountersignHire,
  onExtendOffer,
  onWithdrawOffer,
}: {
  stage: UiStage;
  applications: ApplicationHubCard[];
  showJobSubtitle?: boolean;
  currentHrRole?: string;
  interviewMap: Record<string, ExtendedInterviewScheduleItem>;
  technicalInterviewMap: Record<string, ExtendedInterviewScheduleItem>;
  scorecardMap: Record<string, TechnicalScorecardRecord>;
  panelistNameMap: Record<string, string>;
  sendingOfferIds: Set<string>;
  bulkSendingOffers?: boolean;
  onSelect: (applicationId: string) => void;
  onPrimaryAction: (application: ApplicationHubCard) => void;
  onSchedule: (application: ApplicationHubCard) => void;
  onOverrideTechnical: (application: ApplicationHubCard, interview?: ExtendedInterviewScheduleItem | null) => void;
  onCustomizeOffer: (application: ApplicationHubCard) => void;
  onBulkSendOffers: (applicationIds: string[]) => Promise<void>;
  onCountersignHire: (application: ApplicationHubCard) => void;
  onExtendOffer: (application: ApplicationHubCard) => void;
  onWithdrawOffer: (application: ApplicationHubCard) => void;
}) {
  const [confirmBatchOpen, setConfirmBatchOpen] = useState(false);
  const unofferedApps =
    stage.key === "offer"
      ? applications.filter(
          (app) => !isOfferSignedOrAccepted(app) && !isOfferExpired(app) && !isOfferAlreadySent(app)
        )
      : [];

  return (
    <section className="flex min-h-0 max-h-[calc(100vh-280px)] flex-col rounded-xl border border-border bg-card-bg p-4 min-w-[310px] max-w-[310px] shrink-0 shadow-xs">
      <div className="mb-3 flex items-center justify-between gap-2 px-1 relative">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-text-main">{stage.label}</span>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${stage.badgeClassName}`}>
            {applications.length}
          </span>
        </div>

        {stage.key === "offer" && unofferedApps.length > 0 ? (
          <div className="relative">
            <button
              type="button"
              disabled={bulkSendingOffers}
              onClick={() => setConfirmBatchOpen((v) => !v)}
              className="rounded-lg bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary/20 transition-colors disabled:opacity-50"
            >
              {bulkSendingOffers
                ? "Sending..."
                : `Send All Standard Offers (${unofferedApps.length})`}
            </button>

            {confirmBatchOpen && (
              <div className="absolute right-0 top-8 z-30 w-64 rounded-xl border border-border bg-white p-3 shadow-lg space-y-2.5">
                <p className="text-xs font-semibold text-text-main">
                  Send standard pre-approved offers &amp; contracts to{" "}
                  <span className="text-primary">{unofferedApps.length}</span>{" "}
                  candidate{unofferedApps.length === 1 ? "" : "s"}?
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmBatchOpen(false)}
                    className="rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-text-secondary hover:bg-surface-bg"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={bulkSendingOffers}
                    onClick={async () => {
                      setConfirmBatchOpen(false);
                      await onBulkSendOffers(unofferedApps.map((a) => a.id));
                    }}
                    className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
                  >
                    Confirm Send ({unofferedApps.length})
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <button type="button" className="text-text-muted transition-colors hover:text-text-main" aria-label={`${stage.label} options`}>
            <span className="material-symbols-outlined text-[18px]">more_horiz</span>
          </button>
        )}
      </div>

      <p className="mb-3 px-1 text-xs text-text-muted">{stage.description}</p>

      <div className="flex flex-1 min-h-0 flex-col space-y-3 overflow-y-auto pr-1 modern-scrollbar">
        {applications.length === 0 ? (
          <div className="flex h-[128px] items-center justify-center rounded-lg border border-dashed border-border bg-surface-bg px-4 text-center text-xs text-text-muted">
            No candidates yet
          </div>
        ) : (
          applications.map((application) => {
            const techIv = technicalInterviewMap[application.id];
            const panelistName = techIv?.panelist_user_id
              ? panelistNameMap[techIv.panelist_user_id] ?? null
              : null;
            return (
              <ApplicationCard
                key={application.id}
                application={application}
                showJobSubtitle={showJobSubtitle}
                currentHrRole={currentHrRole}
                interviewSchedule={interviewMap[application.id]}
                technicalInterview={techIv}
                technicalScorecard={scorecardMap[application.id]}
                panelistName={panelistName}
                isSendingOffer={sendingOfferIds.has(application.id)}
                onSelect={onSelect}
                onPrimaryAction={onPrimaryAction}
                onSchedule={onSchedule}
                onOverrideTechnical={onOverrideTechnical}
                onCustomizeOffer={onCustomizeOffer}
                onCountersignHire={onCountersignHire}
                onExtendOffer={onExtendOffer}
                onWithdrawOffer={onWithdrawOffer}
              />
            );
          })
        )}
      </div>
    </section>
  );
}

function ClosedSection({
  applications,
  onSelect,
}: {
  applications: ApplicationHubCard[];
  onSelect: (applicationId: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);

  if (applications.length === 0) return null;

  return (
    <div className="mt-4 rounded-xl border border-border bg-card-bg shadow-xs">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold text-text-main hover:bg-surface-bg transition-colors rounded-xl"
      >
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-[18px] text-text-muted">
            {isOpen ? "expand_less" : "expand_more"}
          </span>
          <span>Closed</span>
          <span className="rounded-full bg-error-bg text-error border border-error/20 px-2 py-0.5 text-[10px] font-bold">
            {applications.length}
          </span>
        </div>
        <span className="text-[11px] font-normal text-text-muted">Rejected &amp; Withdrawn</span>
      </button>

      {isOpen && (
        <div className="px-4 pb-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {applications.map((app) => {
            const profile = resolveProfile(app);
            const scoreDisplay = formatMatchScore(app.match_score);
            return (
              <article
                key={app.id}
                className="cursor-pointer rounded-xl border border-border bg-surface-bg p-4 hover:border-primary transition-colors"
                onClick={() => onSelect(app.id)}
              >
                <div className="flex items-center gap-3 mb-2">
                  {profile?.avatar_url ? (
                    <img
                      alt={getApplicantName(profile)}
                      src={profile.avatar_url}
                      className="h-8 w-8 rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-error-bg text-error font-bold text-xs">
                      {getApplicantInitials(profile)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-text-main">{getApplicantName(profile)}</p>
                    <p className="text-xs text-text-muted">{getRoleTitle(app)}</p>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  {(() => {
                    const reasonText = `${app.rejection_reason ?? ""} ${app.hr_notes ?? ""}`.toLowerCase();
                    const isAutoClosed =
                      app.status === "withdrawn" && reasonText.includes("automatically closed");
                    const badgeLabel = isAutoClosed
                      ? "Withdrawn — Hired in another role"
                      : app.status === "withdrawn"
                        ? "Withdrawn"
                        : app.status === "rejected"
                          ? "Rejected"
                          : app.status;
                    const badgeClass =
                      app.status === "rejected"
                        ? "border-rose-200 bg-rose-50 text-rose-700"
                        : isAutoClosed
                          ? "border-amber-200 bg-amber-50 text-amber-700"
                          : "border-slate-200 bg-slate-100 text-slate-700";
                    return (
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badgeClass}`}>
                        {badgeLabel}
                      </span>
                    );
                  })()}
                  <MatchScorePill
                    score={scoreDisplay}
                    suffix=""
                    emptyLabel="—"
                    size="xs"
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ApplicationDrawer({
  application,
  interview,
  technicalInterview,
  technicalScorecard,
  panelistName,
  currentHrRole = "recruiter",
  hasHrSignatureOnFile = false,
  isOpen,
  onClose,
  onReject,
  onAdvance,
  onOpenFullApplication,
  onSchedule,
  onAssignTechnical,
  onOverrideTechnical,
  onViewEmployee,
  onInterviewUpdated,
}: {
  application: ApplicationHubCard | null;
  interview?: ExtendedInterviewScheduleItem | null;
  technicalInterview?: ExtendedInterviewScheduleItem | null;
  technicalScorecard?: TechnicalScorecardRecord | null;
  panelistName?: string | null;
  currentHrRole?: string;
  hasHrSignatureOnFile?: boolean;
  isOpen: boolean;
  onClose: () => void;
  onReject: (applicationId: string) => void;
  onAdvance: (applicationId: string) => void;
  onOpenFullApplication: (applicationId: string) => void;
  onSchedule: (application: ApplicationHubCard) => void;
  onAssignTechnical: (application: ApplicationHubCard) => void;
  onOverrideTechnical: (application: ApplicationHubCard, interview?: ExtendedInterviewScheduleItem | null) => void;
  onViewEmployee: (application: ApplicationHubCard) => void;
  onInterviewUpdated?: () => void;
}) {
  const stageKey = application ? getStageForStatus(application.status) : "new_screening";
  const scoreDisplay = formatMatchScore(application?.match_score);

  const renderStageBody = (app: ApplicationHubCard) => {
    switch (stageKey) {
      case "new_screening":
        return (
          <NewStageBody
            application={app}
            scoreDisplay={scoreDisplay}
            onReject={onReject}
            onAdvance={onAdvance}
            onOpenFullApplication={onOpenFullApplication}
          />
        );
      case "hr_interview":
        return (
          <InterviewStageBody
            application={app}
            interview={interview}
            scoreDisplay={scoreDisplay}
            onReject={onReject}
            onAdvance={onAdvance}
            onOpenFullApplication={onOpenFullApplication}
            onSchedule={onSchedule}
            onAssignTechnical={onAssignTechnical}
            onInterviewUpdated={onInterviewUpdated}
          />
        );
      case "technical_interview":
        return (
          <TechnicalInterviewStageBody
            application={app}
            interview={technicalInterview}
            technicalScorecard={technicalScorecard}
            panelistName={panelistName}
            scoreDisplay={scoreDisplay}
            onReject={onReject}
            onAdvance={onAdvance}
            onOpenFullApplication={onOpenFullApplication}
            onOverrideTechnical={onOverrideTechnical}
          />
        );
      case "offer":
        return (
          <OfferStageBody
            application={app}
            currentHrRole={currentHrRole}
            hasHrSignatureOnFile={hasHrSignatureOnFile}
            interview={interview}
            technicalInterview={technicalInterview}
            scoreDisplay={scoreDisplay}
            onReject={onReject}
            onOpenFullApplication={onOpenFullApplication}
          />
        );
      case "hired":
        return (
          <HiredStageBody
            application={app}
            interview={interview}
            scoreDisplay={scoreDisplay}
            onViewEmployee={onViewEmployee}
            onOpenFullApplication={onOpenFullApplication}
          />
        );
      case "closed":
      case "other":
      default:
        return (
          <RejectedStageBody
            application={app}
            interview={interview}
            scoreDisplay={scoreDisplay}
            onOpenFullApplication={onOpenFullApplication}
          />
        );
    }
  };

  return (
    <>
      {isOpen ? (
        <div
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 top-[56px] z-[105] bg-slate-950/20 backdrop-blur-[1px]"
        />
      ) : null}
      <aside
        className={`fixed right-0 top-[56px] z-[110] flex h-[calc(100dvh-56px)] w-full max-w-[440px] transform flex-col border-l border-card-border bg-white shadow-2xl transition-transform duration-300 ease-in-out ${
          isOpen ? "translate-x-0" : "translate-x-full"
        }`}
        aria-hidden={!isOpen}
      >
      <div className="flex items-center justify-between border-b border-card-border p-6">
        <button type="button" className="text-outline transition-colors hover:text-on-surface" onClick={onClose} aria-label="Close drawer">
          <span className="material-symbols-outlined">close</span>
        </button>

        <div className="flex gap-2">
          {/* Placeholder for future share/options actions */}
        </div>
      </div>

      {application ? (
        renderStageBody(application)
      ) : (
        <div className="flex-1 overflow-y-auto p-6 modern-scrollbar">
          <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-card-border bg-surface p-6 text-center text-[14px] text-secondary">
            Select a candidate to inspect their application details.
          </div>
        </div>
      )}
      </aside>
    </>
  );
}

export default function ApplicationsKanbanBoard({
  applications: initialApplications,
  currentCompanyId,
  currentHrRole = "recruiter",
  hasHrSignatureOnFile = false,
  tenantJobIds,
  showJobSubtitle = false,
}: ApplicationsKanbanBoardProps) {
  const router = useRouter();
  const [applications, setApplications] = useState<ApplicationHubCard[]>(() => sortApplications(initialApplications));
  const [selectedApplicationId, setSelectedApplicationId] = useState<string | null>(null);
  const [isSavingId, setIsSavingId] = useState<string | null>(null);

  const selectedApplication = useMemo(
    () => applications.find((application) => application.id === selectedApplicationId) ?? null,
    [applications, selectedApplicationId],
  );

  const stageColumns = useMemo(() => groupApplicationsByStage(applications), [applications]);
  const totalApplications = applications.length;

  const [interviewMap, setInterviewMap] = useState<Record<string, ExtendedInterviewScheduleItem>>({});
  const [technicalInterviewMap, setTechnicalInterviewMap] = useState<Record<string, ExtendedInterviewScheduleItem>>({});
  const [scorecardMap, setScorecardMap] = useState<Record<string, TechnicalScorecardRecord>>({});
  const [panelistNameMap, setPanelistNameMap] = useState<Record<string, string>>({});
  const [scheduleDrawer, setScheduleDrawer] = useState<{
    isOpen: boolean;
    application: ApplicationHubCard | null;
  }>({ isOpen: false, application: null });
  const [interviewers, setInterviewers] = useState<Array<{ id: string; name: string }>>([]);
  const [assignModal, setAssignModal] = useState<{
    isOpen: boolean;
    mode: "assign" | "override";
    application: ApplicationHubCard | null;
    interview?: ExtendedInterviewScheduleItem | null;
  }>({ isOpen: false, mode: "assign", application: null, interview: null });
  const [employeeIdByAppId, setEmployeeIdByAppId] = useState<Record<string, string>>({});
  const [employeeIdByProfileId, setEmployeeIdByProfileId] = useState<Record<string, string>>({});
  const [interviewRefreshTick, setInterviewRefreshTick] = useState(0);
  const applicationIds = useMemo(() => applications.map((a) => a.id), [applications]);

  useEffect(() => {
    setApplications(sortApplications(initialApplications));
  }, [initialApplications]);

  useEffect(() => {
    if (applicationIds.length === 0) {
      setInterviewMap({});
      setTechnicalInterviewMap({});
      setScorecardMap({});
      setPanelistNameMap({});
      setEmployeeIdByAppId({});
      setEmployeeIdByProfileId({});
      return;
    }

    const supabase = createClient();
    void getApplicationInterviewsForHub(applicationIds).then((res) => {
      if (!res.success || !res.schedules) return;
      const map: Record<string, ExtendedInterviewScheduleItem> = {};
      const techMap: Record<string, ExtendedInterviewScheduleItem> = {};

      for (const row of res.schedules as unknown as ExtendedInterviewScheduleItem[]) {
        if (row.interview_type === "technical_interview") {
          if (!techMap[row.application_id]) {
            techMap[row.application_id] = row;
          }
        } else if (!map[row.application_id]) {
          map[row.application_id] = row;
        }
      }
      setInterviewMap(map);
      setTechnicalInterviewMap(techMap);
      if (res.panelistNames) {
        setPanelistNameMap(res.panelistNames);
      }
    });

    supabase
      .from("technical_scorecards")
      .select("*")
      .in("application_id", applicationIds)
      .then(({ data }: { data: TechnicalScorecardRecord[] | null }) => {
        if (!data) return;
        const scMap: Record<string, TechnicalScorecardRecord> = {};
        for (const row of data) {
          scMap[row.application_id] = row;
        }
        setScorecardMap(scMap);
      });

    const profileIds = Array.from(
      new Set(
        applications
          .map((a) => a.applicant_id ?? a.candidate_id ?? resolveProfile(a)?.id)
          .filter((v): v is string => Boolean(v)),
      ),
    );
    if (profileIds.length > 0) {
      supabase
        .from("employees")
        .select("id, application_id, profile_id")
        .in("profile_id", profileIds)
        .then(({ data, error }: { data: Array<{ id: string; application_id?: string | null; profile_id?: string | null }> | null; error: unknown }) => {
          if (error || !data) return;
          const byApp: Record<string, string> = {};
          const byProfile: Record<string, string> = {};
          for (const row of data) {
            if (row.application_id && !byApp[row.application_id]) {
              byApp[row.application_id] = row.id;
            }
            if (row.profile_id && !byProfile[row.profile_id]) {
              byProfile[row.profile_id] = row.id;
            }
          }
          setEmployeeIdByAppId(byApp);
          setEmployeeIdByProfileId(byProfile);
        });
    }
  }, [applicationIds, applications, interviewRefreshTick]);

  useEffect(() => {
    if (selectedApplicationId && !selectedApplication) {
      setSelectedApplicationId(null);
    }
  }, [selectedApplication, selectedApplicationId]);

  useEffect(() => {
    if (tenantJobIds.length === 0) {
      return;
    }

    let isMounted = true;
    const supabase = createClient();
    const tenantJobIdSet = new Set(tenantJobIds);
    const useServerFilter = tenantJobIds.length <= 20;
    const channelConfig: {
      event: "*";
      schema: string;
      table: string;
      filter?: string;
    } = {
      event: "*",
      schema: "public",
      table: "job_applications",
      ...(useServerFilter ? { filter: `job_id=in.(${tenantJobIds.join(",")})` } : {}),
    };

    const channel = supabase
      .channel(`application-hub-${currentCompanyId || "tenant"}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        "postgres_changes",
        channelConfig,
        async (payload: {
          eventType?: string;
          old?: Record<string, unknown>;
          new?: Record<string, unknown>;
        }) => {
          if (!isMounted) {
            return;
          }

          const eventJobId = normalizeText(payload?.new?.job_id ?? payload?.old?.job_id);
          if (!useServerFilter && eventJobId && !tenantJobIdSet.has(eventJobId)) {
            return;
          }

          const eventType = payload?.eventType;

          if (eventType === "DELETE") {
            const deletedId = normalizeText(payload?.old?.id);
            if (!deletedId) {
              return;
            }

            setApplications((prev) => prev.filter((application) => application.id !== deletedId));
            return;
          }

          const changedId = normalizeText(payload?.new?.id);
          if (!changedId) {
            return;
          }

          if (eventType === "INSERT") {
            const { data: inserted } = await supabase
              .from("job_applications")
              .select(`
                id,
                job_id,
                applicant_id,
                resume_id,
                status,
                cover_letter,
                match_score,
                hr_notes,
                created_at,
                updated_at,
                candidate:profiles ( id, first_name, last_name, email, phone, avatar_url, city, country ),
                job:job_postings ( id, title, location, tenant_id )
              `)
              .eq("id", changedId)
              .maybeSingle();

            const raw = inserted as (ApplicationHubCard & { created_at?: string }) | null;
            const insertedRow: ApplicationHubCard | null = raw ? {
              ...raw,
              submitted_at: raw.created_at ?? new Date().toISOString(),
            } : null;

            if (!isMounted || !insertedRow) {
              return;
            }

            toast.info("🎉 New Application Received!", {
              description: "A candidate just applied to an open position.",
            });

            setApplications((prev) => mergeRealtimeApplication(prev, insertedRow));
            router.refresh();
            return;
          }

          setApplications((prev) => {
            const existingIndex = prev.findIndex((application) => application.id === changedId);
            if (existingIndex === -1) {
              return prev;
            }

            const next = [...prev];
            next[existingIndex] = {
              ...next[existingIndex],
              status: typeof payload?.new?.status === "string" ? payload.new.status : next[existingIndex].status,
              match_score:
                typeof payload?.new?.match_score === "number"
                  ? payload.new.match_score
                  : next[existingIndex].match_score,
              cover_letter:
                typeof payload?.new?.cover_letter === "string"
                  ? payload.new.cover_letter
                  : next[existingIndex].cover_letter,
              hr_notes:
                typeof payload?.new?.hr_notes === "string"
                  ? payload.new.hr_notes
                  : payload?.new?.hr_notes === null
                    ? null
                    : next[existingIndex].hr_notes,
              updated_at:
                typeof payload?.new?.updated_at === "string"
                  ? payload.new.updated_at
                  : next[existingIndex].updated_at,
            };

            return sortApplications(next);
          });
        }
      )
      .subscribe((status: string, err?: unknown) => {
        if (status === "CHANNEL_ERROR") {
          console.warn(
            `application-hub-${currentCompanyId || "tenant"} realtime subscription unavailable; falling back to manual refresh.`,
            err instanceof Error ? err.message : ""
          );
        }

        if (status === "TIMED_OUT") {
          console.warn(`application-hub-${currentCompanyId || "tenant"} channel timed out, retrying...`);
        }
      });

    return () => {
      isMounted = false;
      void supabase.removeChannel(channel);
    };
  }, [currentCompanyId, router, tenantJobIds]);

  const updateApplicationStatus = async (
    applicationId: string,
    nextStatus: string,
    options?: { keepDrawerOpen?: boolean; closeDrawer?: boolean },
  ) => {
    if (!tenantJobIds.length) {
      return;
    }

    const previousState = applications;
    const nextTimestamp = new Date().toISOString();

    setIsSavingId(applicationId);
    setApplications((prev) =>
      sortApplications(
        prev.map((application) =>
          application.id === applicationId
            ? {
                ...application,
                status: nextStatus,
                updated_at: nextTimestamp,
              }
            : application,
        ),
      ),
    );

    const formData = new FormData();
    formData.set("application_id", applicationId);
    formData.set("status", nextStatus);

    try {
      await updateApplicationStatusAction(formData);
    } catch (error) {
      console.error("Failed to update application status:", error);
      toast.error("Failed to update candidate stage.");
      setApplications(previousState);
      setIsSavingId(null);
      return;
    }

    setIsSavingId(null);

    if (options?.closeDrawer) {
      setSelectedApplicationId(null);
    }

    if (options?.keepDrawerOpen) {
      setSelectedApplicationId(applicationId);
    }
  };

  const handleSelectApplication = (applicationId: string) => {
    setSelectedApplicationId(applicationId);
  };

  const [sendingOfferIds, setSendingOfferIds] = useState<Set<string>>(() => new Set());
  const [bulkSendingOffers, setBulkSendingOffers] = useState(false);

  const handleCustomizeOffer = (application: ApplicationHubCard) => {
    router.push(`/hr/offers/${encodeURIComponent(application.id)}`);
  };

  const handleQuickSendOffer = async (application: ApplicationHubCard) => {
    setSendingOfferIds((prev) => new Set(prev).add(application.id));
    try {
      const res = await sendZeroTouchStandardOfferAction(application.id);
      if (!res.success) {
        toast.error(res.error ?? "Failed to send standard offer.");
        return;
      }
      const nextOfferStatus =
        res.status === "pending_approval" ? "pending_approval" : "sent";
      setApplications((prev) =>
        prev.map((a) =>
          a.id === application.id ? { ...a, offer_status: nextOfferStatus } : a
        )
      );
      const name = res.candidateName ?? getApplicantName(resolveProfile(application));
      const salaryText =
        typeof res.baseSalary === "number" && res.baseSalary > 0
          ? ` (₱${res.baseSalary.toLocaleString()}/mo)`
          : "";
      toast.success(`Standard offer & contract sent to ${name}${salaryText}`);
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to send standard offer."
      );
    } finally {
      setSendingOfferIds((prev) => {
        const next = new Set(prev);
        next.delete(application.id);
        return next;
      });
    }
  };

  const handleBulkSendOffers = async (applicationIds: string[]) => {
    if (applicationIds.length === 0) return;
    setBulkSendingOffers(true);
    try {
      const res = await sendBulkZeroTouchOffersAction(applicationIds);
      const failedSet = new Set(res.failed.map((f) => f.applicationId));
      const sentIds = applicationIds.filter((id) => !failedSet.has(id));
      if (sentIds.length > 0) {
        const sentSet = new Set(sentIds);
        setApplications((prev) =>
          prev.map((a) =>
            sentSet.has(a.id) ? { ...a, offer_status: "sent" } : a
          )
        );
      }
      if (res.sentCount > 0 && res.failed.length === 0) {
        toast.success(
          `Sent ${res.sentCount} standard offer${res.sentCount === 1 ? "" : "s"} & contract${res.sentCount === 1 ? "" : "s"}.`
        );
      } else if (res.sentCount > 0) {
        toast.warning(
          `Sent ${res.sentCount} offer(s); ${res.failed.length} failed (${res.failed[0]?.reason ?? "check salary configuration"}).`
        );
      } else {
        toast.error(
          res.failed[0]?.reason ?? "Failed to send standard offers."
        );
      }
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Batch offer send failed."
      );
    } finally {
      setBulkSendingOffers(false);
    }
  };

  const handleViewEmployee = (application: ApplicationHubCard) => {
    const profileId = application.applicant_id ?? application.candidate_id ?? resolveProfile(application)?.id;
    const employeeId =
      application.employee_id ||
      employeeIdByAppId[application.id] ||
      (profileId ? employeeIdByProfileId[profileId] : undefined);
    if (employeeId) {
      router.push(`/hr/employees/${encodeURIComponent(employeeId)}`);
    } else {
      router.push("/hr/employees");
    }
  };

  const handlePrimaryAction = async (application: ApplicationHubCard) => {
    const stageKey = getStageForStatus(application.status);

    if (stageKey === "new_screening") {
      const nextStatus = getNextDbStatus(stageKey);
      if (nextStatus) {
        await updateApplicationStatus(application.id, nextStatus, { keepDrawerOpen: true });
      }
      return;
    }

    if (stageKey === "offer") {
      if (isOfferSignedOrAccepted(application)) {
        setSelectedApplicationId(application.id);
      } else if (isOfferAlreadySent(application)) {
        router.push(`/hr/offers/${encodeURIComponent(application.id)}`);
      } else {
        await handleQuickSendOffer(application);
      }
      return;
    }

    if (stageKey === "hired") {
      handleViewEmployee(application);
      return;
    }

    setSelectedApplicationId(application.id);
  };

  const handleOpenAssignTechnical = (application: ApplicationHubCard) => {
    setAssignModal({
      isOpen: true,
      mode: "assign",
      application,
      interview: null,
    });
  };

  const handleOpenOverrideTechnical = (
    application: ApplicationHubCard,
    interview?: ExtendedInterviewScheduleItem | null
  ) => {
    setAssignModal({
      isOpen: true,
      mode: interview ? "override" : "assign",
      application,
      interview: interview ?? null,
    });
  };

  const handleScheduleInterview = (application: ApplicationHubCard) => {
    setScheduleDrawer({ isOpen: true, application });
  };

  useEffect(() => {
    let mounted = true;
    const supabase = createClient();
    const loadInterviewers = async () => {
      const { data: authData } = await supabase.auth.getUser();
      const currentUserId = authData.user?.id;
      let query = supabase
        .from("profiles")
        .select("id, first_name, last_name, email, role")
        .in("role", ["hr_manager", "admin", "interviewer", "hr"]);
      if (currentCompanyId) {
        query = query.eq("tenant_id", currentCompanyId);
      }
      const { data } = await query;
      if (!mounted) return;
      const list = (data ?? []).map(
        (item: {
          id: string;
          first_name?: string | null;
          last_name?: string | null;
          email?: string | null;
        }) => ({
          id: item.id,
          name: `${item.first_name || ""} ${item.last_name || ""}`.trim() || item.email || "Interviewer",
        }),
      );
      if (currentUserId && !list.some((item: { id: string; name: string }) => item.id === currentUserId)) {
        list.unshift({ id: currentUserId, name: "Current HR User" });
      }
      setInterviewers(list);
    };
    void loadInterviewers();
    return () => {
      mounted = false;
    };
  }, [currentCompanyId]);

  const handleRejectApplication = async (applicationId: string) => {
    await updateApplicationStatus(applicationId, "rejected", { closeDrawer: true });
  };

  const handleCountersignHire = async (application: ApplicationHubCard) => {
    if (!application.offer_id) {
      router.push(`/hr/offers/${encodeURIComponent(application.id)}`);
      return;
    }
    setSendingOfferIds((prev) => new Set(prev).add(application.id));
    try {
      const res = await countersignAndConfirmHireAction(application.offer_id);
      if (!res.success) {
        toast.error(res.error || "Failed to countersign and confirm hire.");
        return;
      }
      setApplications((prev) =>
        sortApplications(
          prev.map((item) =>
            item.id === application.id
              ? { ...item, status: "hired", offer_status: "FULLY_SIGNED" }
              : item
          )
        )
      );
      toast.success("Contract dual-signed and candidate moved to Hired!");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to countersign contract.");
    } finally {
      setSendingOfferIds((prev) => {
        const next = new Set(prev);
        next.delete(application.id);
        return next;
      });
    }
  };

  const handleExtendOffer = async (application: ApplicationHubCard) => {
    if (!application.offer_id) {
      router.push(`/hr/offers/${encodeURIComponent(application.id)}`);
      return;
    }
    setSendingOfferIds((prev) => new Set(prev).add(application.id));
    try {
      const res = await extendOrReissueOfferAction(application.offer_id, 5);
      if (!res.success) {
        toast.error(res.error || "Failed to extend offer.");
        return;
      }
      setApplications((prev) =>
        prev.map((item) =>
          item.id === application.id
            ? { ...item, offer_status: "SENT", offer_expires_at: res.expiresAt ?? null }
            : item
        )
      );
      toast.success("Offer extended & re-issued (+5 days).");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to extend offer.");
    } finally {
      setSendingOfferIds((prev) => {
        const next = new Set(prev);
        next.delete(application.id);
        return next;
      });
    }
  };

  const handleWithdrawOffer = async (application: ApplicationHubCard) => {
    if (!application.offer_id) return;
    setSendingOfferIds((prev) => new Set(prev).add(application.id));
    try {
      const res = await withdrawExpiredOfferAction(application.offer_id);
      if (!res.success) {
        toast.error(res.error || "Failed to release slot.");
        return;
      }
      setApplications((prev) =>
        sortApplications(
          prev.map((item) =>
            item.id === application.id
              ? { ...item, status: "rejected", offer_status: "WITHDRAWN" }
              : item
          )
        )
      );
      toast.success("Expired offer withdrawn and slot released.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to withdraw offer.");
    } finally {
      setSendingOfferIds((prev) => {
        const next = new Set(prev);
        next.delete(application.id);
        return next;
      });
    }
  };

  const handleAdvanceApplication = async (applicationId: string) => {
    const application = applications.find((item) => item.id === applicationId);
    if (!application) {
      return;
    }

    const stageKey = getStageForStatus(application.status);
    const nextStatus = getNextDbStatus(stageKey);

    if (!nextStatus) {
      return;
    }

    await updateApplicationStatus(applicationId, nextStatus);
  };

  const handleOpenFullApplication = (applicationId: string) => {
    router.push(`/hr/applicants/${encodeURIComponent(applicationId)}`);
  };

  // Closed bucket = rejected + withdrawn + other
  const closedApplications = [
    ...stageColumns.closed,
    ...stageColumns.other,
  ];

  return (
    <div className="relative flex h-full w-full flex-1 min-h-0 min-w-0 overflow-hidden">
      <div className="flex h-full w-full flex-1 min-h-0 flex-col gap-4">
        {/* Active pipeline columns */}
        <div className="flex-1 w-full min-h-0 overflow-x-auto overflow-y-hidden pb-2 modern-scrollbar">
          <div className="inline-flex min-w-full items-start gap-4 p-4 bg-surface-bg border border-border rounded-xl">
            {ACTIVE_STAGES.map((stage) => (
              <PipelineColumn
                key={stage.key}
                stage={stage}
                applications={stageColumns[stage.key]}
                showJobSubtitle={showJobSubtitle}
                currentHrRole={currentHrRole}
                interviewMap={interviewMap}
                technicalInterviewMap={technicalInterviewMap}
                scorecardMap={scorecardMap}
                panelistNameMap={panelistNameMap}
                sendingOfferIds={sendingOfferIds}
                bulkSendingOffers={bulkSendingOffers}
                onSelect={handleSelectApplication}
                onPrimaryAction={handlePrimaryAction}
                onSchedule={handleScheduleInterview}
                onOverrideTechnical={handleOpenOverrideTechnical}
                onCustomizeOffer={handleCustomizeOffer}
                onBulkSendOffers={handleBulkSendOffers}
                onCountersignHire={handleCountersignHire}
                onExtendOffer={handleExtendOffer}
                onWithdrawOffer={handleWithdrawOffer}
              />
            ))}
          </div>
        </div>

        {/* Collapsed "Closed" section for rejected + withdrawn */}
        <ClosedSection
          applications={closedApplications}
          onSelect={handleSelectApplication}
        />
      </div>

      <ApplicationDrawer
        application={selectedApplication}
        interview={selectedApplication ? interviewMap[selectedApplication.id] : null}
        technicalInterview={selectedApplication ? technicalInterviewMap[selectedApplication.id] : null}
        technicalScorecard={selectedApplication ? scorecardMap[selectedApplication.id] : null}
        panelistName={
          selectedApplication && technicalInterviewMap[selectedApplication.id]?.panelist_user_id
            ? panelistNameMap[technicalInterviewMap[selectedApplication.id].panelist_user_id!] ?? null
            : null
        }
        currentHrRole={currentHrRole}
        hasHrSignatureOnFile={hasHrSignatureOnFile}
        isOpen={Boolean(selectedApplication)}
        onClose={() => setSelectedApplicationId(null)}
        onReject={handleRejectApplication}
        onAdvance={handleAdvanceApplication}
        onOpenFullApplication={handleOpenFullApplication}
        onSchedule={handleScheduleInterview}
        onAssignTechnical={handleOpenAssignTechnical}
        onOverrideTechnical={handleOpenOverrideTechnical}
        onViewEmployee={handleViewEmployee}
        onInterviewUpdated={() => {
          setInterviewRefreshTick((t) => t + 1);
          router.refresh();
        }}
      />

      {scheduleDrawer.application ? (
        <ScheduleInterviewDrawer
          isOpen={scheduleDrawer.isOpen}
          onClose={() => {
            setScheduleDrawer((prev) => ({ ...prev, isOpen: false }));
            setInterviewRefreshTick((t) => t + 1);
            router.refresh();
          }}
          applications={[
            {
              id: scheduleDrawer.application.id,
              candidateName: getApplicantName(resolveProfile(scheduleDrawer.application)),
              jobTitle: getRoleTitle(scheduleDrawer.application),
            },
          ]}
          interviewers={interviewers}
          defaultApplicationId={scheduleDrawer.application.id}
        />
      ) : null}

      {assignModal.application ? (
        <AssignTechnicalInterviewModal
          isOpen={assignModal.isOpen}
          mode={assignModal.mode}
          applicationId={assignModal.application.id}
          candidateName={getApplicantName(resolveProfile(assignModal.application))}
          jobTitle={getRoleTitle(assignModal.application)}
          interviewId={assignModal.interview?.id ?? null}
          initialPanelistId={assignModal.interview?.panelist_user_id ?? null}
          initialScheduledAt={assignModal.interview?.scheduled_at ?? null}
          onClose={() => setAssignModal((prev) => ({ ...prev, isOpen: false }))}
          onSuccess={() => {
            setInterviewRefreshTick((t) => t + 1);
            router.refresh();
          }}
        />
      ) : null}

      {isSavingId ? (
        <div className="pointer-events-none fixed bottom-4 right-4 z-[120] rounded-full bg-navbar px-4 py-2 text-[12px] font-semibold text-white shadow-lg">
          Saving changes...
        </div>
      ) : null}
    </div>
  );
}