"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Loader2, Plus, X } from "lucide-react";
import { formatPhtDate, formatPhtTime } from "@/lib/interview-date";
import JoinInterviewButton from "@/components/interviews/JoinInterviewButton";
import { cancelInterviewSchedule } from "@/app/actions/interviews";
import {
  acceptProposalSlotAction,
  getNegotiationHistoryAction,
  submitPanelProposalAction,
} from "@/app/actions/interview-negotiation";
import { isPastConfirmedInterview, isProposalExpired, isSlotInFuture } from "@/lib/interview-guardrails";
import type { InterviewModality, InterviewProposalRound, NegotiationStatus } from "@/lib/interview-negotiation";
import { formatModality } from "@/lib/interview-labels";
import type { AiInterviewMinutes } from "@/lib/interview-minutes";

export interface InterviewScheduleItem {
  id: string;
  application_id: string;
  status: string;
  scheduled_at?: string | null;
  duration_minutes?: number | null;
  meeting_type?: string | null;
  meeting_link?: string | null;
  proposed_slots?: any;
  selected_slot?: any;
  negotiation_status?: NegotiationStatus | null;
  reschedule_count?: number | null;
  interview_notes?: string | null;
  ai_minutes?: AiInterviewMinutes | null;
  ai_transcript?: string | null;
  scorecard?: {
    rating?: number;
    strengths?: string;
    weaknesses?: string;
    private_notes?: string;
    submitted_at?: string;
  } | null;
  office_branches?: {
    name?: string | null;
    address?: string | null;
  } | null;
}

interface HRInterviewCardSectionProps {
  interview?: InterviewScheduleItem | null;
  applicationId: string;
  compact?: boolean; // compact mode for Kanban card
  onReschedule?: () => void;
  onCancelSuccess?: () => void;
}

export default function HRInterviewCardSection({
  interview,
  applicationId,
  compact = false,
  onReschedule,
  onCancelSuccess,
}: HRInterviewCardSectionProps) {
  const router = useRouter();
  const [isCancelling, setIsCancelling] = useState(false);
  const [showConfirmCancel, setShowConfirmCancel] = useState(false);
  const [proposals, setProposals] = useState<InterviewProposalRound[]>([]);
  const [isAcceptingSlot, startAcceptTransition] = useTransition();
  const [showCounterForm, setShowCounterForm] = useState(false);
  const [counterSlots, setCounterSlots] = useState<string[]>([""]);
  const [counterModality, setCounterModality] = useState<InterviewModality>(
    interview?.meeting_type === "in_person" ? "ONSITE" : "ONLINE"
  );
  const [counterNote, setCounterNote] = useState("");
  const [counterError, setCounterError] = useState<string | null>(null);

  const status = interview?.status;
  const negStatus = interview?.negotiation_status;
  const isNone = !interview || !status;
  const isChangeRequested =
    status === "counter_proposed_by_applicant" || negStatus === "CHANGE_REQUESTED";
  const isProposed =
    !isChangeRequested &&
    (status === "proposed" || status === "pending_selection" || status === "pending_applicant");
  const isScheduled = status === "scheduled" || status === "rescheduled" || status === "confirmed";
  const isCompleted = status === "completed";
  const isCancelled = status === "cancelled";
  const isExpiredProposal = !isNone && isProposalExpired(interview);
  const isSessionElapsed = !isNone && isPastConfirmedInterview(interview);

  useEffect(() => {
    if (compact || !interview?.id || (!isChangeRequested && !isProposed)) {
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
  }, [compact, interview?.id, interview?.negotiation_status, interview?.reschedule_count, isChangeRequested, isProposed]);

  const activeProposal =
    proposals.find((p) => p.is_active) ?? proposals[proposals.length - 1] ?? null;

  const fallbackSlots: string[] = Array.isArray(interview?.proposed_slots)
    ? (interview.proposed_slots as Array<string | { start_time?: string | null }>)
        .map((item) => (typeof item === "string" ? item : item?.start_time ?? ""))
        .filter((s): s is string => Boolean(s))
    : [];

  const displayChangeSlots =
    activeProposal?.proposed_slots && activeProposal.proposed_slots.length > 0
      ? activeProposal.proposed_slots
      : fallbackSlots;

  const handleAcceptCounterSlot = (slotIso: string) => {
    if (!interview?.id) return;
    startAcceptTransition(async () => {
      const res = await acceptProposalSlotAction({
        interviewScheduleId: interview.id,
        selectedSlot: slotIso,
      });
      if (!res.success) {
        toast.error(res.error ?? "Failed to accept candidate's proposed slot.");
        return;
      }
      toast.success("Interview slot confirmed!");
      if (onCancelSuccess) onCancelSuccess();
      router.refresh();
    });
  };

  const handleSubmitCounterProposal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!interview?.id) return;
    setCounterError(null);
    const nonEmpty = counterSlots.map((s) => s.trim()).filter(Boolean);
    if (nonEmpty.length === 0) {
      setCounterError("Please provide 1 to 3 proposed time slots (PHT).");
      return;
    }
    startAcceptTransition(async () => {
      const res = await submitPanelProposalAction({
        interviewScheduleId: interview.id,
        slots: nonEmpty,
        modality: counterModality,
        note: counterNote.trim() || "Declined candidate's requested slot due to schedule conflict.",
      });
      if (!res.success) {
        setCounterError(res.error ?? "Failed to send counter-proposal.");
        return;
      }
      toast.success("New HR Interview proposal sent to applicant!");
      setShowCounterForm(false);
      setCounterNote("");
      setCounterSlots([""]);
      if (onCancelSuccess) onCancelSuccess();
      router.refresh();
    });
  };

  const modeLabel = formatModality(interview?.meeting_type);

  const handleReschedule = () => {
    if (onReschedule) {
      onReschedule();
    } else {
      router.push(`/hr/interviews/schedule?applicationId=${encodeURIComponent(applicationId)}`);
    }
  };

  const handleConfirmCancel = async () => {
    if (!interview?.id) return;
    setIsCancelling(true);
    try {
      const res = await cancelInterviewSchedule(interview.id);
      if (res.success) {
        toast.success("Interview cancelled successfully.");
        setShowConfirmCancel(false);
        if (onCancelSuccess) onCancelSuccess();
        router.refresh();
      } else {
        toast.error(res.error || "Failed to cancel interview.");
      }
    } catch (err: any) {
      toast.error(err?.message || "An unexpected error occurred.");
    } finally {
      setIsCancelling(false);
    }
  };

  if (isNone) {
    return (
      <div className="space-y-2">
        {!compact && (
          <p className="text-xs text-text-muted">No interview scheduled yet.</p>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleReschedule();
          }}
          className="w-full rounded-lg bg-primary hover:bg-primary-hover px-3 py-2 text-xs font-semibold text-white transition-colors shadow-xs"
        >
          Schedule HR Interview
        </button>
      </div>
    );
  }

  if (isCompleted) {
    return (
      <div className="space-y-2">
        <span className="inline-flex rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-0.5 text-xs font-semibold">
          Completed
        </span>
        {!compact && (
          <p className="text-xs text-text-muted mt-1">This interview has been completed.</p>
        )}
      </div>
    );
  }

  return (
    <div className={compact ? "space-y-2" : "space-y-2"}>
      {/* Badge Display */}
      {isChangeRequested && (
        <div className="space-y-2">
          <span
            className={`inline-flex max-w-full truncate rounded-full border border-indigo-200 bg-indigo-50 font-semibold text-[#1C1A4E] ${
              compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-xs"
            }`}
          >
            Applicant Proposed New Time
          </span>

          {!compact && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2.5">
              <p className="text-[11px] font-bold text-[#1C1A4E]">
                Candidate Schedule Change Request
                {activeProposal?.round_number ? ` (Round #${activeProposal.round_number})` : ""}
              </p>
              {activeProposal?.note ? (
                <p className="text-xs text-slate-700">
                  <span className="font-semibold">Note:</span> {activeProposal.note}
                </p>
              ) : null}
              {displayChangeSlots.length > 0 ? (
                <div className="space-y-1.5">
                  {displayChangeSlots.map((slotIso) => {
                    const future = isSlotInFuture(slotIso);
                    return (
                      <button
                        key={slotIso}
                        type="button"
                        disabled={isAcceptingSlot || !future}
                        onClick={() => handleAcceptCounterSlot(slotIso)}
                        className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                          future
                            ? "border-indigo-200 bg-white text-[#1C1A4E] hover:bg-indigo-50 disabled:opacity-50"
                            : "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
                        }`}
                      >
                        <span>
                          {formatPhtDate(slotIso)} · {formatPhtTime(slotIso)} PHT
                        </span>
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          {isAcceptingSlot ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          )}
                          <span>{future ? "Accept Slot" : "Expired"}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500">No proposed slots found.</p>
              )}

              {!showCounterForm ? (
                <button
                  type="button"
                  onClick={() => setShowCounterForm(true)}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#1C1A4E]/30 bg-white px-3 py-2 text-xs font-semibold text-[#1C1A4E] transition-colors hover:bg-indigo-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Decline &amp; Propose New Time</span>
                </button>
              ) : (
                <form
                  onSubmit={handleSubmitCounterProposal}
                  className="space-y-2.5 rounded-xl border border-indigo-200 bg-white p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#1C1A4E]">
                      Counter-Propose New Schedule (Declining Candidate&apos;s Slot)
                    </span>
                    {counterSlots.length < 3 ? (
                      <button
                        type="button"
                        onClick={() => setCounterSlots((prev) => [...prev, ""])}
                        className="shrink-0 text-[11px] font-semibold text-[#1C1A4E] hover:underline"
                      >
                        + Add Slot
                      </button>
                    ) : null}
                  </div>
                  {counterError ? (
                    <p className="text-[11px] font-semibold text-rose-600">{counterError}</p>
                  ) : null}
                  {counterSlots.map((val, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        type="datetime-local"
                        value={val}
                        onChange={(e) =>
                          setCounterSlots((prev) =>
                            prev.map((s, i) => (i === idx ? e.target.value : s))
                          )
                        }
                        required
                        className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                      />
                      {counterSlots.length > 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setCounterSlots((prev) => prev.filter((_, i) => i !== idx))
                          }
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
                        onClick={() => setCounterModality(m)}
                        className={`flex-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                          counterModality === m
                            ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                            : "border-slate-200 bg-white text-slate-700"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={counterNote}
                    onChange={(e) => setCounterNote(e.target.value)}
                    placeholder="Conflict reason / note for applicant..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCounterForm(false)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isAcceptingSlot}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#1C1A4E] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {isAcceptingSlot ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                      <span>Send New Proposal</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {isProposed && (
        <span
          className={`inline-flex max-w-full truncate rounded-full border font-semibold ${
            isExpiredProposal
              ? "border-rose-200 bg-rose-50 text-rose-700"
              : "border-amber-200 bg-amber-100 text-amber-800"
          } ${compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-xs"}`}
        >
          {isExpiredProposal ? "Proposal Expired" : "Awaiting Applicant Confirmation"}
        </span>
      )}

      {isScheduled && (
        <div className="space-y-1">
          <span
            className={`inline-flex max-w-full truncate rounded-full border font-semibold ${
              isSessionElapsed
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : "border-purple-200 bg-purple-100 text-purple-800"
            } ${compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-xs"}`}
          >
            {isSessionElapsed
              ? "Session Elapsed · Needs Wrap-Up"
              : `Confirmed · ${formatPhtDate(interview.scheduled_at)}, ${formatPhtTime(interview.scheduled_at)}`}
          </span>

          {!compact && (
            <div className="mt-2 space-y-1 text-xs text-text-muted rounded-lg border border-border bg-surface-bg p-3">
              <p><strong className="text-text-main">Duration:</strong> {interview.duration_minutes || 60} mins</p>
              <p><strong className="text-text-main">Mode:</strong> {modeLabel}</p>
              {interview.office_branches && (
                <p>
                  <strong className="text-text-main">Location:</strong> {interview.office_branches.name}
                  {interview.office_branches.address ? `, ${interview.office_branches.address}` : ""}
                </p>
              )}
              {interview.meeting_link && (
                <p className="truncate">
                  <strong className="text-text-main">Link:</strong>{" "}
                  <a href={interview.meeting_link} target="_blank" rel="noreferrer" className="text-primary underline">
                    {interview.meeting_link}
                  </a>
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {isCancelled && (
        <span
          className={`inline-flex rounded-full bg-red-100 text-red-800 border border-red-200 font-semibold ${
            compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-xs"
          }`}
        >
          Cancelled
        </span>
      )}

      {/* Action Buttons */}
      <div className={compact ? "flex items-center gap-1.5" : "flex flex-wrap items-center gap-2 pt-1"}>
        {(isChangeRequested || isProposed || isScheduled || isCancelled) && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleReschedule();
            }}
            className={`rounded-lg border border-border bg-card-bg hover:bg-surface-bg font-semibold text-text-main transition-colors ${
              compact ? "flex-1 min-w-0 truncate px-2.5 py-1.5 text-[11px]" : "px-3 py-1.5 text-xs"
            }`}
          >
            {isCancelled
              ? "Schedule HR Interview"
              : isExpiredProposal
              ? "Propose New Time"
              : isSessionElapsed
              ? compact
                ? "Wrap Up"
                : "Mark Completed / Reschedule"
              : compact
              ? "Manage"
              : "View / Reschedule HR Interview"}
          </button>
        )}

        {(isChangeRequested || isProposed || isScheduled) && (
          <>
            {!showConfirmCancel ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowConfirmCancel(true);
                }}
                className={`rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 font-semibold text-red-700 transition-colors ${
                  compact ? "shrink-0 px-2.5 py-1 text-[11px]" : "px-3 py-1.5 text-xs"
                }`}
              >
                Cancel
              </button>
            ) : (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={isCancelling}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleConfirmCancel();
                  }}
                  className="rounded-lg bg-red-600 hover:bg-red-700 px-2.5 py-1 text-xs font-semibold text-white transition-colors disabled:opacity-50"
                >
                  {isCancelling ? "Cancelling..." : "Confirm Cancel"}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowConfirmCancel(false);
                  }}
                  className="rounded-lg border border-border px-2 py-1 text-xs font-medium text-text-muted hover:text-text-main"
                >
                  Back
                </button>
              </div>
            )}
          </>
        )}

        {isScheduled && !isSessionElapsed && (
          <div onClick={(e) => e.stopPropagation()}>
            <JoinInterviewButton
              interviewId={interview.id}
              meetingLink={interview.meeting_link}
              scheduledAt={interview.scheduled_at}
              durationMinutes={interview.duration_minutes}
              status={interview.status}
              meetingType={interview.meeting_type}
              selectedSlot={interview.selected_slot}
            />
          </div>
        )}
      </div>
    </div>
  );
}
