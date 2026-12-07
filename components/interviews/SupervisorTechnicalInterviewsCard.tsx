"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Archive,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  FileText,
  Loader2,
  Lock,
  Star,
  Video,
  X,
} from "lucide-react";
import { MatchScorePill } from "@/components/ui/match-score-pill";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import ResumeViewer from "@/app/(dashboard)/hr/applicants/[id]/resume-viewer";
import {
  confirmSupervisorInterviewSlotAction,
  getScopedCandidateResumeUrlAction,
  submitTechnicalScorecardAction,
} from "@/app/actions/technical-interviews";
import {
  acceptProposalSlotAction,
  submitPanelProposalAction,
} from "@/app/actions/interview-negotiation";
import { formatPhtDate, formatPhtTime, utcToPhtInputString } from "@/lib/interview-date";
import {
  type InterviewModality,
  type InterviewProposalRound,
  type NegotiationStatus,
} from "@/lib/interview-negotiation";
import {
  formatInterviewStatus,
  formatModality,
} from "@/lib/interview-labels";
import {
  getDefaultThreeWorkingDaysSlot,
  isPastConfirmedInterview,
  isProposalExpired,
  isSlotInFuture,
} from "@/lib/interview-guardrails";
import { phtInputToUtcIso } from "@/lib/interview-date";
import {
  computeOverallScore,
  getTechnicalRecommendationMeta,
  isScorecardLocked,
  isTerminalApplicationStatus,
  SCORECARD_DIMENSIONS,
  SCORECARD_RECOMMENDATIONS,
  type TechnicalRecommendation,
  type TechnicalScorecardRecord,
} from "@/lib/technical-interviews";

export interface SupervisorTechnicalInterviewItem {
  id: string;
  applicationId: string;
  applicationStatus: string;
  candidateName: string;
  jobTitle: string;
  matchScore: number | null;
  status: string;
  scheduledAt: string | null;
  durationMinutes: number;
  meetingLink: string | null;
  hrNotes: string | null;
  modality?: InterviewModality;
  negotiationStatus?: NegotiationStatus;
  rescheduleCount?: number;
  requiresRecruiterIntervention?: boolean;
  isStrictOnsite?: boolean;
  proposals?: InterviewProposalRound[];
  scorecard: TechnicalScorecardRecord | null;
}

interface SupervisorTechnicalInterviewsCardProps {
  items: SupervisorTechnicalInterviewItem[];
  compactSummary?: boolean;
  onOpenInterviewsTab?: () => void;
}

function InterviewCardItem({ item }: { item: SupervisorTechnicalInterviewItem }) {
  const router = useRouter();
  const defaultThreeDaySlot = getDefaultThreeWorkingDaysSlot();
  const [slotInput, setSlotInput] = useState<string>(
    item.scheduledAt ? utcToPhtInputString(item.scheduledAt) : defaultThreeDaySlot
  );
  const [proposalSlots, setProposalSlots] = useState<string[]>([
    item.scheduledAt ? utcToPhtInputString(item.scheduledAt) : defaultThreeDaySlot,
  ]);
  const [proposalModality, setProposalModality] = useState<InterviewModality>(
    item.isStrictOnsite ? "ONSITE" : item.modality ?? "ONLINE"
  );
  const [proposalNote, setProposalNote] = useState<string>("");
  const [showAuditTrail, setShowAuditTrail] = useState(false);
  const [duration, setDuration] = useState<number>(item.durationMinutes || 60);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [isScheduling, startScheduling] = useTransition();

  const [resumeModal, setResumeModal] = useState<{
    isOpen: boolean;
    loading: boolean;
    signedUrl: string | null;
    contentText: string | null;
    title: string;
  }>({
    isOpen: false,
    loading: false,
    signedUrl: null,
    contentText: null,
    title: "Candidate Resume",
  });

  const [showScorecardForm, setShowScorecardForm] = useState<boolean>(
    Boolean(item.scorecard) || item.status === "scheduled"
  );
  const [scores, setScores] = useState({
    technical_depth: item.scorecard?.technical_depth ?? 4,
    problem_solving: item.scorecard?.problem_solving ?? 4,
    communication: item.scorecard?.communication ?? 4,
    role_fit: item.scorecard?.role_fit ?? 4,
  });
  const [recommendation, setRecommendation] = useState<TechnicalRecommendation>(
    item.scorecard?.recommendation ?? "hire"
  );
  const [evaluationNotes, setEvaluationNotes] = useState<string>(
    item.scorecard?.evaluation_notes ?? ""
  );
  const [scorecardError, setScorecardError] = useState<string | null>(null);
  const [isSubmittingScorecard, startSubmittingScorecard] = useTransition();

  const locked = isScorecardLocked(item.applicationStatus);
  const negStatus: NegotiationStatus =
    item.negotiationStatus ??
    (item.status === "awaiting_panelist_schedule" ? "PENDING_PROPOSAL" : "CONFIRMED");
  const activeProposal =
    item.proposals?.find((p) => p.is_active) ??
    item.proposals?.[item.proposals.length - 1] ??
    null;
  const expired = isProposalExpired({
    status: item.status,
    negotiationStatus: negStatus,
    proposedSlots: activeProposal?.proposed_slots ?? [],
    scheduledAt: item.scheduledAt,
  });
  const pastConfirmed = isPastConfirmedInterview({
    status: item.status,
    negotiationStatus: negStatus,
    scheduledAt: item.scheduledAt,
  });
  const isAwaitingSchedule =
    item.status === "awaiting_panelist_schedule" ||
    negStatus === "PENDING_PROPOSAL" ||
    negStatus === "CHANGE_REQUESTED" ||
    expired;
  const isScheduled =
    ["scheduled", "confirmed", "rescheduled"].includes(item.status) &&
    negStatus === "CONFIRMED";
  const statusLabel = pastConfirmed && !item.scorecard
    ? "Past / Needs Scorecard"
    : formatInterviewStatus(negStatus, expired);
  const statusBadgeClass = expired
    ? "border-rose-200 bg-rose-50 text-rose-700"
    : pastConfirmed && !item.scorecard
    ? "border-amber-200 bg-amber-50 text-amber-800"
    : negStatus === "CONFIRMED"
    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
    : negStatus === "CHANGE_REQUESTED"
    ? "border-amber-200 bg-amber-50 text-amber-800"
    : "border-indigo-200 bg-indigo-50 text-[#1C1A4E]";
  const liveOverall = computeOverallScore(scores);

  const handleProposeSlots = (e: React.FormEvent) => {
    e.preventDefault();
    setSlotError(null);
    const nonEmpty = proposalSlots.map((s) => s.trim()).filter(Boolean);
    if (nonEmpty.length === 0) {
      setSlotError("Please add 1 to 3 time slots (PHT).");
      return;
    }

    startScheduling(async () => {
      const res = await submitPanelProposalAction({
        interviewScheduleId: item.id,
        slots: nonEmpty,
        modality: item.isStrictOnsite ? "ONSITE" : proposalModality,
        note: proposalNote.trim() || null,
      });
      if (!res.success) {
        setSlotError(res.error ?? "Unable to propose interview slots.");
        return;
      }
      toast.success("Proposed time slots sent to the candidate!");
      setProposalNote("");
      router.refresh();
    });
  };

  const handleAcceptCounterSlot = (slotIso: string) => {
    setSlotError(null);
    startScheduling(async () => {
      const res = await acceptProposalSlotAction({
        interviewScheduleId: item.id,
        selectedSlot: slotIso,
      });
      if (!res.success) {
        setSlotError(res.error ?? "Unable to confirm candidate slot.");
        return;
      }
      toast.success("Candidate's proposed slot confirmed!");
      router.refresh();
    });
  };

  const handleConfirmSlot = (e: React.FormEvent) => {
    e.preventDefault();
    setSlotError(null);
    if (!slotInput.trim()) {
      setSlotError("Please select a date and time (PHT).");
      return;
    }

    startScheduling(async () => {
      const res = await confirmSupervisorInterviewSlotAction({
        interviewId: item.id,
        scheduledAt: slotInput,
        durationMinutes: duration,
      });
      if (!res.success) {
        setSlotError(res.error ?? "Unable to confirm interview slot.");
        return;
      }
      toast.success("Technical interview slot confirmed! Candidate & HR notified.");
      router.refresh();
    });
  };

  const handleOpenResume = async () => {
    setResumeModal({
      isOpen: true,
      loading: true,
      signedUrl: null,
      contentText: null,
      title: "Candidate Resume",
    });

    const res = await getScopedCandidateResumeUrlAction(item.applicationId);
    if (!res.success || !res.data) {
      toast.error(res.error ?? "Failed to load candidate resume.");
      setResumeModal((prev) => ({ ...prev, isOpen: false, loading: false }));
      return;
    }

    setResumeModal({
      isOpen: true,
      loading: false,
      signedUrl: res.data.signedUrl,
      contentText: res.data.contentText,
      title: res.data.title,
    });
  };

  const handleSubmitScorecard = (e: React.FormEvent) => {
    e.preventDefault();
    setScorecardError(null);
    if (!evaluationNotes.trim()) {
      setScorecardError("Please provide evaluation notes for the hiring team.");
      return;
    }

    startSubmittingScorecard(async () => {
      const res = await submitTechnicalScorecardAction({
        interviewScheduleId: item.id,
        ...scores,
        recommendation,
        evaluation_notes: evaluationNotes,
      });

      if (!res.success) {
        setScorecardError(res.error ?? "Failed to submit scorecard.");
        return;
      }

      toast.success("Technical Scorecard submitted to HR.");
      router.refresh();
    });
  };

  return (
    <article className="rounded-3xl border border-indigo-100/90 bg-white p-4 sm:p-5 shadow-[0_8px_28px_rgb(28,26,78,0.05)] space-y-4">
      {/* Header Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-base font-bold text-[#1C1A4E]">
              {item.candidateName}
            </h3>
            <MatchScorePill
              score={item.matchScore !== null ? Math.round(item.matchScore) : null}
              suffix="match"
              emptyLabel="—"
              size="xs"
            />
          </div>
          <p className="text-xs font-medium text-slate-600">{item.jobTitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {item.scorecard ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                getTechnicalRecommendationMeta(item.scorecard.recommendation).badgeClassName
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                {getTechnicalRecommendationMeta(item.scorecard.recommendation).label} (
                {Number(item.scorecard.overall_score).toFixed(1)}/5)
              </span>
            </span>
          ) : (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${statusBadgeClass}`}
            >
              {negStatus === "CONFIRMED" && item.scheduledAt && !pastConfirmed ? (
                <>
                  <Calendar className="h-3.5 w-3.5" />
                  <span>
                    {formatPhtDate(item.scheduledAt)} · {formatPhtTime(item.scheduledAt)} PHT
                  </span>
                </>
              ) : (
                <>
                  <Clock className="h-3.5 w-3.5" />
                  <span>{statusLabel}</span>
                </>
              )}
            </span>
          )}

          <button
            type="button"
            onClick={handleOpenResume}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#1C1A4E] transition-colors hover:bg-slate-100"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Preview Resume</span>
          </button>
        </div>
      </div>

      {item.hrNotes ? (
        <div className="rounded-2xl border border-slate-100 bg-slate-50/80 px-3.5 py-2.5 text-xs text-slate-600">
          <span className="font-bold text-slate-700">HR Handoff Note:</span> {item.hrNotes}
        </div>
      ) : null}

      {/* Candidate Change Request (Accept or Counter) */}
      {negStatus === "CHANGE_REQUESTED" && activeProposal?.proposed_by === "APPLICANT" && !locked ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-amber-900">
              Candidate Requested a Schedule Change ({formatModality(activeProposal.proposed_modality)})
            </p>
            {item.requiresRecruiterIntervention ? (
              <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                HR Escalation Required ({item.rescheduleCount ?? 3}/3 Reschedules)
              </span>
            ) : null}
          </div>
          {activeProposal.note ? (
            <p className="text-xs text-amber-900">
              <span className="font-semibold">Reason:</span> {activeProposal.note}
            </p>
          ) : null}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {activeProposal.proposed_slots.map((slotIso) => {
              const slotFuture = isSlotInFuture(slotIso);
              return (
                <button
                  key={slotIso}
                  type="button"
                  disabled={isScheduling || !slotFuture}
                  onClick={() => handleAcceptCounterSlot(slotIso)}
                  className={`rounded-xl border p-2.5 text-left text-xs transition-colors ${
                    slotFuture
                      ? "border-amber-300 bg-white hover:border-[#1C1A4E] hover:bg-indigo-50 disabled:opacity-50"
                      : "border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed"
                  }`}
                >
                  <p className="font-bold text-[#1C1A4E]">{formatPhtDate(slotIso)}</p>
                  <p className="text-[11px] text-slate-600">{formatPhtTime(slotIso)} PHT</p>
                  <p className={`mt-1 text-[11px] font-bold ${slotFuture ? "text-emerald-700" : "text-rose-600"}`}>
                    {slotFuture ? "Accept Window →" : "Expired"}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Propose 1-3 PHT Slots (Negotiation Loop) */}
      {isAwaitingSchedule && !locked ? (
        <form
          onSubmit={handleProposeSlots}
          className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-3"
        >
          <div className="rounded-xl border border-indigo-200/70 bg-white/90 px-3 py-2.5 text-xs text-slate-700 space-y-1">
            <p className="font-bold text-[#1C1A4E]">
              TL Scheduling Guide · Target Window:{" "}
              {formatPhtDate(phtInputToUtcIso(defaultThreeDaySlot))} (3 working days)
            </p>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              All times are in <strong>Asia/Manila (PHT)</strong>. Modality is inherited as{" "}
              <strong>{formatModality(item.isStrictOnsite ? "ONSITE" : proposalModality)}</strong>
              {item.isStrictOnsite ? " (required by this role)" : ""}. The candidate can accept a slot or propose up to 3 alternative times.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#1C1A4E]">
              {negStatus === "CHANGE_REQUESTED"
                ? "Counter-Propose New Schedule (Declining Candidate's Slot)"
                : "Propose 1–3 Time Slots (PHT)"}
            </p>
            {proposalSlots.length < 3 ? (
              <button
                type="button"
                onClick={() => setProposalSlots((prev) => [...prev, ""])}
                className="text-xs font-semibold text-[#1C1A4E] hover:underline"
              >
                + Add Slot
              </button>
            ) : null}
          </div>

          <div className="space-y-2">
            {proposalSlots.map((val, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="datetime-local"
                  value={val}
                  onChange={(e) =>
                    setProposalSlots((prev) => prev.map((s, i) => (i === idx ? e.target.value : s)))
                  }
                  className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
                  required
                />
                {proposalSlots.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => setProposalSlots((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                    aria-label="Remove slot"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex items-center gap-1.5">
              {(["ONLINE", "ONSITE"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={item.isStrictOnsite && m === "ONLINE"}
                  onClick={() => setProposalModality(m)}
                  className={`flex-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    proposalModality === m
                      ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                      : "border-slate-200 bg-white text-slate-700"
                  } disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  {formatModality(m)}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={proposalNote}
              onChange={(e) => setProposalNote(e.target.value)}
              placeholder="Optional note for candidate..."
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
            />
          </div>

          {slotError ? (
            <p className="text-xs font-semibold text-rose-600">{slotError}</p>
          ) : null}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isScheduling}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2a276e] disabled:opacity-50"
            >
              {isScheduling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>Send Proposal to Candidate</span>
            </button>
          </div>
        </form>
      ) : null}

      {item.proposals && item.proposals.length > 0 ? (
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setShowAuditTrail((v) => !v)}
            className="text-[11px] font-semibold text-slate-500 hover:text-[#1C1A4E]"
          >
            {showAuditTrail ? "Hide" : "View"} Negotiation History ({item.proposals.length} round
            {item.proposals.length > 1 ? "s" : ""})
          </button>
          {showAuditTrail ? (
            <div className="space-y-2 rounded-2xl border border-slate-100 bg-slate-50 p-3 text-xs">
              {item.proposals.map((p) => (
                <div key={p.id} className="border-b border-slate-200/70 pb-2 last:border-b-0 last:pb-0">
                  <div className="flex items-center justify-between font-semibold text-slate-700">
                    <span>
                      Round {p.round_number} · {p.proposed_by} ({p.proposed_modality})
                    </span>
                    {p.accepted_slot ? (
                      <span className="text-emerald-700">
                        Accepted: {formatPhtDate(p.accepted_slot)} {formatPhtTime(p.accepted_slot)}
                      </span>
                    ) : null}
                  </div>
                  {p.note ? <p className="mt-0.5 text-slate-600">Note: {p.note}</p> : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Room & Scorecard Actions */}
      {!isAwaitingSchedule || item.scorecard ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {isScheduled && !pastConfirmed ? (
              <Link
                href={`/employee/team/interviews/${encodeURIComponent(item.id)}`}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#2a276e]"
              >
                <Video className="h-3.5 w-3.5" />
                <span>Join Technical Interview</span>
              </Link>
            ) : null}

            <button
              type="button"
              onClick={() => setShowScorecardForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-[#EDE9F9]/60 px-3.5 py-2 text-xs font-semibold text-[#1C1A4E] hover:bg-[#EDE9F9]"
            >
              <Star className="h-3.5 w-3.5" />
              <span>
                {locked
                  ? "View Locked Scorecard"
                  : item.scorecard
                    ? "Edit 1–5 Scorecard"
                    : "Submit 1–5 Scorecard"}
              </span>
            </button>
          </div>

          {locked ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
              <Lock className="h-3.5 w-3.5" />
              <span>Locked (Stage: {item.applicationStatus.replace(/_/g, " ")})</span>
            </span>
          ) : null}
        </div>
      ) : null}

      {/* 1-5 Technical Scorecard Form */}
      {showScorecardForm && (!isAwaitingSchedule || item.scorecard) ? (
        <form
          onSubmit={handleSubmitScorecard}
          className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#1C1A4E]">
                1–5 Technical Scorecard
              </h4>
              <p className="text-[11px] text-slate-500">
                Submitted evaluations notify HR to make the final Offer/Reject decision.
              </p>
            </div>
            <span className="rounded-full bg-[#1C1A4E] px-3 py-1 text-xs font-bold text-white">
              Overall: {liveOverall.toFixed(1)} / 5.0
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {SCORECARD_DIMENSIONS.map((dim) => (
              <div
                key={dim.key}
                className="rounded-xl border border-slate-200/80 bg-white p-3 space-y-2"
              >
                <div>
                  <p className="text-xs font-bold text-slate-800">{dim.label}</p>
                  <p className="text-[10px] text-slate-500">{dim.description}</p>
                </div>
                <div className="flex gap-1.5">
                  {[1, 2, 3, 4, 5].map((num) => {
                    const active = scores[dim.key] === num;
                    return (
                      <button
                        key={num}
                        type="button"
                        disabled={locked}
                        onClick={() =>
                          setScores((prev) => ({ ...prev, [dim.key]: num }))
                        }
                        className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition-colors ${
                          active
                            ? "bg-[#1C1A4E] text-white"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        } disabled:opacity-60`}
                      >
                        {num}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Hiring Recommendation
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {SCORECARD_RECOMMENDATIONS.map((rec) => {
                const active = recommendation === rec.value;
                return (
                  <button
                    key={rec.value}
                    type="button"
                    disabled={locked}
                    onClick={() => setRecommendation(rec.value)}
                    className={`rounded-xl border px-3 py-2 text-xs font-bold transition-all ${
                      active
                        ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                    } disabled:opacity-60`}
                  >
                    {rec.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Evaluation Notes
            </label>
            <textarea
              value={evaluationNotes}
              disabled={locked}
              onChange={(e) => setEvaluationNotes(e.target.value)}
              rows={3}
              placeholder="Summarize technical strengths, gaps, and system/coding assessment..."
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-900 focus:border-[#1C1A4E] focus:outline-none disabled:bg-slate-100"
              required
            />
          </div>

          {scorecardError ? (
            <p className="text-xs font-semibold text-rose-600">{scorecardError}</p>
          ) : null}

          {!locked ? (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSubmittingScorecard}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#2a276e] disabled:opacity-50"
              >
                {isSubmittingScorecard ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ClipboardCheck className="h-3.5 w-3.5" />
                )}
                <span>{item.scorecard ? "Update Scorecard" : "Submit Scorecard"}</span>
              </button>
            </div>
          ) : null}
        </form>
      ) : null}

      {/* Scoped Resume Modal */}
      {resumeModal.isOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/60 p-3 sm:p-6 backdrop-blur-xs"
          onClick={() => setResumeModal((prev) => ({ ...prev, isOpen: false }))}
        >
          <div
            className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <h3 className="text-sm font-bold text-[#1C1A4E]">
                Scoped Candidate Resume — {item.candidateName}
              </h3>
              <button
                type="button"
                onClick={() => setResumeModal((prev) => ({ ...prev, isOpen: false }))}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              {resumeModal.loading ? (
                <div className="flex items-center justify-center py-12 text-xs text-slate-500 gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Generating signed resume access...</span>
                </div>
              ) : (
                <ResumeViewer
                  resume={{
                    id: item.applicationId,
                    title: resumeModal.title,
                    pdf_url: resumeModal.signedUrl,
                    content_text: resumeModal.contentText,
                  }}
                  candidateName={item.candidateName}
                  signedResumeUrl={resumeModal.signedUrl}
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function isArchivedTechnicalInterview(item: SupervisorTechnicalInterviewItem): boolean {
  if (isTerminalApplicationStatus(item.applicationStatus)) return true;
  if (item.applicationStatus.trim().toLowerCase() !== "technical_interview") return true;
  if (item.status === "completed" && Boolean(item.scorecard)) return true;
  return false;
}

export default function SupervisorTechnicalInterviewsCard({
  items,
  compactSummary = false,
  onOpenInterviewsTab,
}: SupervisorTechnicalInterviewsCardProps) {
  const [showArchived, setShowArchived] = useState(false);
  const nonTerminalItems = items.filter(
    (item) => !isTerminalApplicationStatus(item.applicationStatus)
  );
  const activeItems = items.filter((item) => !isArchivedTechnicalInterview(item));
  const archivedItems = items.filter((item) => isArchivedTechnicalInterview(item));

  if (compactSummary) {
    if (nonTerminalItems.length === 0) return null;
    const pendingCount = nonTerminalItems.filter((i) =>
      ["awaiting_panelist_schedule", "pending_applicant", "counter_proposed_by_applicant", "escalation_required", "proposed"].includes(i.status)
    ).length;

    return (
      <WorkspaceCard variant="glass" className="p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <WorkspaceIconBadge tone="indigo" className="mt-0.5">
              <Video className="h-5 w-5" />
            </WorkspaceIconBadge>
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#5B5896]">
                Technical Interviews
              </p>
              <h2 className="text-base font-bold text-[#1E1B4B]">
                {pendingCount > 0
                  ? `${pendingCount} interview${pendingCount === 1 ? "" : "s"} awaiting slot confirmation`
                  : `${nonTerminalItems.length} active technical interview${nonTerminalItems.length === 1 ? "" : "s"}`}
              </h2>
              <p className="text-xs text-[#5B5896]">
                Preview candidate resumes, pick conflict-free slots, and submit 1–5 scorecards.
              </p>
            </div>
          </div>
          {onOpenInterviewsTab ? (
            <button
              type="button"
              onClick={onOpenInterviewsTab}
              className="shrink-0 rounded-2xl bg-[#1E1B4B] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#2a2666] cursor-pointer"
            >
              Open Technical Interviews ({nonTerminalItems.length})
            </button>
          ) : null}
        </div>
      </WorkspaceCard>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-3xl border border-indigo-100/80 bg-white/85 px-6 py-12 text-center shadow-[0_8px_30px_rgb(30,27,75,0.04)] backdrop-blur-md">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EDE9F9] text-[#1C1A4E]">
          <ClipboardCheck className="h-7 w-7" />
        </div>
        <h2 className="mt-4 text-lg font-bold text-[#171542]">
          Technical Interview Schedule
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm text-[#5d5a75]">
          Technical interviews where you are assigned as a panelist will appear here
          with candidate details, conflict-free slot selection, and 1–5 scorecard submission.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Active / Needs Action */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#5B5896]">
            Active / Needs Action ({activeItems.length})
          </h3>
        </div>
        {activeItems.length === 0 ? (
          <div className="rounded-2xl border border-indigo-100/80 bg-white/80 px-5 py-8 text-center">
            <p className="text-sm font-semibold text-[#1E1B4B]">
              No active technical interviews needing action
            </p>
            <p className="mt-1 text-xs text-[#5B5896]">
              Completed or withdrawn interviews are organized in Past / Archived below.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {activeItems.map((item) => (
              <InterviewCardItem key={item.id} item={item} />
            ))}
          </div>
        )}
      </div>

      {/* Collapsible Past / Archived (Completed or Withdrawn) */}
      {archivedItems.length > 0 ? (
        <div className="space-y-3 border-t border-indigo-100/80 pt-4">
          <button
            type="button"
            onClick={() => setShowArchived((prev) => !prev)}
            className="flex w-full items-center justify-between rounded-2xl border border-slate-200/90 bg-slate-50/80 px-4 py-3 text-left transition-colors hover:bg-slate-100/80 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600">
              <Archive className="h-4 w-4 text-slate-500" />
              <span>Past / Archived (Completed or Withdrawn)</span>
              <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                {archivedItems.length}
              </span>
            </span>
            {showArchived ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
          </button>

          {showArchived ? (
            <div className="space-y-4">
              {archivedItems.map((item) => (
                <InterviewCardItem key={item.id} item={item} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
