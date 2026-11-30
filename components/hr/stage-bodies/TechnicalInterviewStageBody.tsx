"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ApplicationHubCard } from "@/app/(dashboard)/hr/applicants/applications-kanban-board";
import type { InterviewScheduleItem } from "@/components/hr/HRInterviewCardSection";
import AiMinutesCard from "@/components/hr/AiMinutesCard";
import { formatPhtDate, formatPhtTime } from "@/lib/interview-date";
import {
  getTechnicalRecommendationMeta,
  SCORECARD_DIMENSIONS,
  type TechnicalScorecardRecord,
} from "@/lib/technical-interviews";
import {
  getNegotiationStatusMeta,
  type InterviewModality,
  type InterviewProposalRound,
  type NegotiationStatus,
} from "@/lib/interview-negotiation";
import { isPastConfirmedInterview, isProposalExpired, isSlotInFuture } from "@/lib/interview-guardrails";
import { formatInterviewStatus, formatModality } from "@/lib/interview-labels";
import {
  acceptProposalSlotAction,
  getNegotiationHistoryAction,
  submitPanelProposalAction,
} from "@/app/actions/interview-negotiation";
import { AlertTriangle, Calendar, CheckCircle2, Clock, Loader2, Plus, RefreshCw, Star, Video, X } from "lucide-react";
import {
  CandidateHeaderSection,
  CoverLetterSection,
  MatchBreakdownSection,
  MetadataGridSection,
  ResumePreviewSection,
} from "./shared";

export interface TechnicalInterviewStageBodyProps {
  application: ApplicationHubCard;
  interview?: (InterviewScheduleItem & {
    modality?: InterviewModality | null;
    negotiation_status?: NegotiationStatus | null;
    reschedule_count?: number | null;
    requires_recruiter_intervention?: boolean | null;
    confirmed_slot?: string | null;
    job_postings?: { is_strict_onsite?: boolean | null } | Array<{ is_strict_onsite?: boolean | null }> | null;
  }) | null;
  technicalScorecard?: TechnicalScorecardRecord | null;
  panelistName?: string | null;
  scoreDisplay?: string | null;
  onReject: (applicationId: string) => void;
  onAdvance: (applicationId: string) => void;
  onOpenFullApplication: (applicationId: string) => void;
  onOverrideTechnical: (application: ApplicationHubCard, interview?: InterviewScheduleItem | null) => void;
}

export default function TechnicalInterviewStageBody({
  application,
  interview,
  technicalScorecard,
  panelistName,
  scoreDisplay,
  onReject,
  onAdvance,
  onOpenFullApplication,
  onOverrideTechnical,
}: TechnicalInterviewStageBodyProps) {
  const router = useRouter();
  const [confirmWithoutScorecard, setConfirmWithoutScorecard] = useState(false);
  const [proposals, setProposals] = useState<InterviewProposalRound[]>([]);
  const [showProposeForm, setShowProposeForm] = useState(false);
  const [proposalSlots, setProposalSlots] = useState<string[]>([""]);
  const [proposalModality, setProposalModality] = useState<InterviewModality>(
    interview?.modality ?? "ONLINE"
  );
  const [proposalNote, setProposalNote] = useState("");
  const [negError, setNegError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const jobMeta = Array.isArray(interview?.job_postings)
    ? interview?.job_postings[0]
    : interview?.job_postings;
  const isStrictOnsite = Boolean(jobMeta?.is_strict_onsite);

  useEffect(() => {
    if (!interview?.id) {
      setProposals([]);
      return;
    }
    let mounted = true;
    void getNegotiationHistoryAction(interview.id).then((res) => {
      if (mounted && res.success && res.data) {
        setProposals(res.data);
      }
    });
    return () => {
      mounted = false;
    };
  }, [interview?.id, interview?.negotiation_status, interview?.reschedule_count]);

  const negotiationStatus: NegotiationStatus =
    interview?.negotiation_status ??
    (interview?.status === "awaiting_panelist_schedule" ? "PENDING_PROPOSAL" : "CONFIRMED");
  const negMeta = getNegotiationStatusMeta(negotiationStatus);
  const activeProposal =
    proposals.find((p) => p.is_active) ?? proposals[proposals.length - 1] ?? null;

  const isAwaitingSupe =
    interview?.status === "awaiting_panelist_schedule" &&
    negotiationStatus === "PENDING_PROPOSAL";
  const isScheduled =
    (interview?.status === "scheduled" ||
      interview?.status === "confirmed" ||
      interview?.status === "rescheduled") &&
    negotiationStatus === "CONFIRMED";
  const isElapsed = interview
    ? isPastConfirmedInterview({
        status: interview.status,
        negotiation_status: negotiationStatus,
        scheduled_at: interview.confirmed_slot ?? interview.scheduled_at,
      })
    : false;
  const isProposalExp = interview
    ? isProposalExpired({
        status: interview.status,
        negotiation_status: negotiationStatus,
        scheduled_at: interview.scheduled_at,
        proposed_slots: activeProposal?.proposed_slots ?? interview.proposed_slots ?? [],
      })
    : false;
  const hasScorecard = Boolean(technicalScorecard);
  const recMeta = technicalScorecard
    ? getTechnicalRecommendationMeta(technicalScorecard.recommendation)
    : null;

  const handleHrAcceptSlot = (slotIso: string) => {
    if (!interview?.id) return;
    setNegError(null);
    startTransition(async () => {
      const res = await acceptProposalSlotAction({
        interviewScheduleId: interview.id,
        selectedSlot: slotIso,
      });
      if (!res.success) {
        setNegError(res.error ?? "Failed to confirm interview slot.");
        return;
      }
      toast.success("Interview slot confirmed!");
      router.refresh();
    });
  };

  const handleHrProposeSlots = (e: React.FormEvent) => {
    e.preventDefault();
    if (!interview?.id) return;
    setNegError(null);
    const nonEmpty = proposalSlots.map((s) => s.trim()).filter(Boolean);
    if (nonEmpty.length === 0) {
      setNegError("Please enter 1 to 3 time slots (PHT).");
      return;
    }
    startTransition(async () => {
      const res = await submitPanelProposalAction({
        interviewScheduleId: interview.id,
        slots: nonEmpty,
        modality: isStrictOnsite ? "ONSITE" : proposalModality,
        note: proposalNote.trim() || null,
      });
      if (!res.success) {
        setNegError(res.error ?? "Failed to send proposal.");
        return;
      }
      toast.success("Proposal sent to candidate.");
      setShowProposeForm(false);
      setProposalNote("");
      router.refresh();
    });
  };

  const handleAdvanceClick = () => {
    if (!hasScorecard && !confirmWithoutScorecard) {
      setConfirmWithoutScorecard(true);
      return;
    }
    setConfirmWithoutScorecard(false);
    onAdvance(application.id);
  };

  return (
    <div className="flex flex-1 flex-col min-h-0">
      <div className="flex-1 overflow-y-auto p-6 modern-scrollbar space-y-6">
        <CandidateHeaderSection
          application={application}
          stageKey="technical_interview"
          scoreDisplay={scoreDisplay}
        />

        {/* Technical Interview Coordination Card */}
        <section className="rounded-2xl border border-indigo-100 bg-white p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Technical Panelist &amp; Schedule
              </h3>
              <p className="mt-0.5 text-sm font-bold text-[#1C1A4E]">
                {panelistName || "Unassigned Panelist"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {interview ? (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                    isProposalExp
                      ? "border-rose-200 bg-rose-50 text-rose-700"
                      : isElapsed
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : negMeta.badgeClassName
                  }`}
                >
                  {isElapsed
                    ? "Session Elapsed · Needs Wrap-Up"
                    : formatInterviewStatus(negotiationStatus, isProposalExp)}
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => onOverrideTechnical(application, interview)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{interview ? "Manage Technical Interview" : "Schedule Technical Interview"}</span>
              </button>
            </div>
          </div>

          {interview?.requires_recruiter_intervention || (interview?.reschedule_count ?? 0) >= 3 ? (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div>
                <p className="font-bold">Recruiter Intervention Required</p>
                <p>
                  This interview has reached {interview?.reschedule_count ?? 3} reschedule rounds. Please coordinate directly or override-confirm a slot below.
                </p>
              </div>
            </div>
          ) : null}

          {negError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {negError}
            </div>
          ) : null}

          {!interview ? (
            <p className="text-xs text-slate-500">
              No technical interview record yet. Click &ldquo;Schedule Technical Interview&rdquo; to assign a Supervisor.
            </p>
          ) : isAwaitingSupe ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
              <Clock className="h-4 w-4 shrink-0" />
              <span>Pending Panel Proposal ({interview.modality ?? "ONLINE"})</span>
            </div>
          ) : negotiationStatus === "CONFIRMED" ? (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs ${
                isElapsed
                  ? "border-amber-200 bg-amber-50/70"
                  : "border-indigo-100 bg-indigo-50/50"
              }`}
            >
              <div className="flex items-center gap-2 font-semibold text-[#1C1A4E]">
                <Calendar className="h-4 w-4 shrink-0" />
                <span>
                  {interview.confirmed_slot || interview.scheduled_at
                    ? `${formatPhtDate(interview.confirmed_slot ?? interview.scheduled_at)} · ${formatPhtTime(interview.confirmed_slot ?? interview.scheduled_at)} PHT (${formatModality(interview.modality ?? "ONLINE")})`
                    : "Schedule pending"}
                </span>
              </div>
              {isElapsed ? (
                <span className="rounded-full border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-800">
                  {hasScorecard ? "Session Elapsed" : "Scorecard Needed"}
                </span>
              ) : isScheduled && interview.id && (interview.modality ?? "ONLINE") === "ONLINE" ? (
                <Link
                  href={`/hr/interviews/${encodeURIComponent(interview.id)}/room`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1C1A4E] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#2a276e]"
                >
                  <Video className="h-3.5 w-3.5" />
                  <span>Join Room</span>
                </Link>
              ) : null}
            </div>
          ) : null}

          {interview && activeProposal && negotiationStatus !== "CONFIRMED" && negotiationStatus !== "CANCELLED" ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <p className="text-[11px] font-bold text-slate-700">
                Active Round #{activeProposal.round_number} ({activeProposal.proposed_by} · {formatModality(activeProposal.proposed_modality)})
              </p>
              {activeProposal.note ? (
                <p className="text-xs text-slate-600">Note: {activeProposal.note}</p>
              ) : null}
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {activeProposal.proposed_slots.map((slotIso) => {
                  const slotFuture = isSlotInFuture(slotIso);
                  return (
                    <button
                      key={slotIso}
                      type="button"
                      disabled={isPending || !slotFuture}
                      onClick={() => handleHrAcceptSlot(slotIso)}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                        slotFuture
                          ? "border-indigo-200 bg-white text-[#1C1A4E] hover:bg-indigo-50 disabled:opacity-50"
                          : "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
                      }`}
                    >
                      <span>
                        {formatPhtDate(slotIso)} · {formatPhtTime(slotIso)}
                      </span>
                      <span className={slotFuture ? "text-emerald-700" : "text-rose-600"}>
                        {!slotFuture
                          ? "Expired"
                          : activeProposal.proposed_by === "APPLICANT"
                          ? "Accept"
                          : "Override Confirm"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {interview && (negotiationStatus === "PENDING_PROPOSAL" || negotiationStatus === "CHANGE_REQUESTED" || isProposalExp) ? (
            !showProposeForm ? (
              <button
                type="button"
                onClick={() => setShowProposeForm(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#1C1A4E]/30 bg-indigo-50/40 px-3 py-1.5 text-xs font-semibold text-[#1C1A4E] hover:bg-indigo-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>
                  {negotiationStatus === "CHANGE_REQUESTED"
                    ? "Decline & Propose New Time"
                    : "Send Proposal Slots to Applicant"}
                </span>
              </button>
            ) : (
              <form
                onSubmit={handleHrProposeSlots}
                className="space-y-2.5 rounded-xl border border-indigo-100 bg-indigo-50/30 p-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-[#1C1A4E]">
                    {negotiationStatus === "CHANGE_REQUESTED"
                      ? "Counter-Propose New Schedule (Declining Candidate's Slot)"
                      : "Propose 1–3 Slots (PHT)"}
                  </span>
                  {proposalSlots.length < 3 ? (
                    <button
                      type="button"
                      onClick={() => setProposalSlots((prev) => [...prev, ""])}
                      className="text-[11px] font-semibold text-[#1C1A4E] hover:underline"
                    >
                      + Add Slot
                    </button>
                  ) : null}
                </div>
                {proposalSlots.map((val, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <input
                      type="datetime-local"
                      value={val}
                      onChange={(e) =>
                        setProposalSlots((prev) => prev.map((s, i) => (i === idx ? e.target.value : s)))
                      }
                      required
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                    {proposalSlots.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => setProposalSlots((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-rose-500"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                ))}
                <div className="flex items-center gap-2">
                  {(["ONLINE", "ONSITE"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={isStrictOnsite && m === "ONLINE"}
                      onClick={() => setProposalModality(m)}
                      className={`flex-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                        proposalModality === m
                          ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                          : "border-slate-200 bg-white text-slate-700"
                      } disabled:opacity-50`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={proposalNote}
                  onChange={(e) => setProposalNote(e.target.value)}
                  placeholder="Optional note..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowProposeForm(false)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isPending}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1C1A4E] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                    <span>Send Proposal</span>
                  </button>
                </div>
              </form>
            )
          ) : null}
        </section>

        {/* 1-5 Technical Scorecard Summary */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Star className="h-4 w-4 text-[#1C1A4E]" />
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                1–5 Technical Scorecard
              </h3>
            </div>
            {technicalScorecard && recMeta ? (
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[#1C1A4E] px-2.5 py-0.5 text-xs font-bold text-white">
                  {Number(technicalScorecard.overall_score).toFixed(1)} / 5.0
                </span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${recMeta.badgeClassName}`}
                >
                  {recMeta.label}
                </span>
              </div>
            ) : (
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-500">
                Awaiting Evaluation
              </span>
            )}
          </div>

          {technicalScorecard ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                {SCORECARD_DIMENSIONS.map((dim) => {
                  const val = technicalScorecard[dim.key];
                  return (
                    <div
                      key={dim.key}
                      className="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700">{dim.label}</span>
                        <span className="font-bold text-[#1C1A4E]">{val}/5</span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className="h-full rounded-full bg-[#1C1A4E]"
                          style={{ width: `${(val / 5) * 100}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Evaluation Notes
                </p>
                <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
                  {technicalScorecard.evaluation_notes}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Once the Supervisor completes the technical interview and submits their 1–5 scorecard, you&apos;ll be notified here to make the Offer or Reject decision.
            </p>
          )}
        </section>

        <AiMinutesCard minutes={interview?.ai_minutes} title="Technical Interview AI Minutes" />
        <MatchBreakdownSection
          application={application}
          stageKey="technical_interview"
          scoreDisplay={scoreDisplay}
        />
        <MetadataGridSection application={application} />
        <ResumePreviewSection
          application={application}
          onOpenFullApplication={onOpenFullApplication}
        />
        <CoverLetterSection application={application} />
      </div>

      {/* Recruiter Gatekeeper Footer */}
      <div className="border-t border-card-border p-6 space-y-3">
        {confirmWithoutScorecard && !hasScorecard ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2 text-xs text-amber-900">
            <p className="font-semibold">
              Technical Scorecard has not been submitted yet. Advance to Offer anyway?
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmWithoutScorecard(false)}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmWithoutScorecard(false);
                  onAdvance(application.id);
                }}
                className="rounded-lg bg-amber-700 px-3 py-1.5 font-semibold text-white hover:bg-amber-800"
              >
                Confirm Advance
              </button>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => onReject(application.id)}
            className="rounded-xl border border-error px-4 py-3 text-[13px] font-semibold text-error transition-colors hover:bg-error/10"
          >
            Reject
          </button>

          <button
            type="button"
            onClick={handleAdvanceClick}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1C1A4E] px-4 py-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#2a276e]"
          >
            {hasScorecard ? <CheckCircle2 className="h-4 w-4" /> : null}
            <span>Advance to Offer</span>
          </button>
        </div>
      </div>
    </div>
  );
}
