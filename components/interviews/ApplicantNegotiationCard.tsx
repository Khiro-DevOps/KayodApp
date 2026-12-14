"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertCircle, Calendar, CheckCircle2, Clock, Loader2, Plus, Trash2, Video, MapPin } from "lucide-react";
import {
  acceptProposalSlotAction,
  requestScheduleChangeAction,
} from "@/app/actions/interview-negotiation";
import JoinInterviewButton from "@/components/interviews/JoinInterviewButton";
import { getRoomAccess } from "@/lib/interview-room-access";
import { formatPhtDate, formatPhtTime } from "@/lib/interview-date";
import {
  type InterviewModality,
  type InterviewProposalRound,
  type NegotiationStatus,
} from "@/lib/interview-negotiation";
import {
  formatInterviewStatus,
  formatInterviewType,
  formatModality,
} from "@/lib/interview-labels";
import { isProposalExpired, isSlotInFuture } from "@/lib/interview-guardrails";

export interface ApplicantNegotiationSchedule {
  id: string;
  interviewType: string;
  modality: InterviewModality;
  negotiationStatus: NegotiationStatus;
  rescheduleCount: number;
  requiresRecruiterIntervention: boolean;
  confirmedSlot: string | null;
  scheduledAt: string | null;
  meetingLink: string | null;
  durationMinutes: number;
  isStrictOnsite: boolean;
  proposals: InterviewProposalRound[];
}

export default function ApplicantNegotiationCard({
  schedules,
}: {
  schedules: ApplicantNegotiationSchedule[];
}) {
  const router = useRouter();
  if (!schedules.length) return null;

  return (
    <div className="mb-6 space-y-4">
      {schedules.map((sched) => (
        <SingleNegotiationCard
          key={sched.id}
          schedule={sched}
          onUpdated={() => router.refresh()}
        />
      ))}
    </div>
  );
}

function SingleNegotiationCard({
  schedule,
  onUpdated,
}: {
  schedule: ApplicantNegotiationSchedule;
  onUpdated: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [showChangeForm, setShowChangeForm] = useState(false);
  const [slots, setSlots] = useState<string[]>([""]);
  const [modality, setModality] = useState<InterviewModality>(
    schedule.isStrictOnsite ? "ONSITE" : schedule.modality
  );
  const [note, setNote] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeProposal =
    schedule.proposals.find((p) => p.is_active) ??
    schedule.proposals[schedule.proposals.length - 1] ??
    null;

  const [selectedSlotIso, setSelectedSlotIso] = useState<string>(
    activeProposal?.proposed_slots.find((s) => isSlotInFuture(s)) ?? ""
  );

  const expired = isProposalExpired({
    negotiationStatus: schedule.negotiationStatus,
    proposedSlots: activeProposal?.proposed_slots ?? [],
    scheduledAt: schedule.scheduledAt,
  });

  const statusLabel = formatInterviewStatus(
    schedule.negotiationStatus,
    expired,
    schedule.interviewType
  );
  const statusBadgeClass = expired
    ? "border-rose-200 bg-rose-50 text-rose-700"
    : schedule.negotiationStatus === "CONFIRMED"
    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
    : schedule.negotiationStatus === "CHANGE_REQUESTED"
    ? "border-amber-200 bg-amber-50 text-amber-800"
    : "border-indigo-200 bg-indigo-50 text-[#1C1A4E]";

  const canRespond =
    schedule.negotiationStatus === "PROPOSED_TO_APPLICANT" &&
    activeProposal?.proposed_by === "PANEL";

  const handleAccept = (slotIso: string) => {
    setErrorMsg(null);
    startTransition(async () => {
      const res = await acceptProposalSlotAction({
        interviewScheduleId: schedule.id,
        selectedSlot: slotIso,
      });
      if (!res.success) {
        setErrorMsg(res.error ?? "Failed to accept interview slot.");
        return;
      }
      toast.success("Interview schedule confirmed!");
      onUpdated();
    });
  };

  const handleRequestChange = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const nonEmptySlots = slots.map((s) => s.trim()).filter(Boolean);
    if (nonEmptySlots.length === 0) {
      setErrorMsg("Please provide 1 to 3 preferred time windows.");
      return;
    }
    if (!note.trim()) {
      setErrorMsg("Please provide a brief reason for requesting a change.");
      return;
    }

    startTransition(async () => {
      const res = await requestScheduleChangeAction({
        interviewScheduleId: schedule.id,
        slots: nonEmptySlots,
        modality: schedule.isStrictOnsite ? "ONSITE" : modality,
        note: note.trim(),
      });
      if (!res.success) {
        setErrorMsg(res.error ?? "Failed to submit schedule change request.");
        return;
      }
      toast.success("Schedule change request sent to the interview panel.");
      setShowChangeForm(false);
      setNote("");
      onUpdated();
    });
  };

  return (
    <section className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Calendar className="h-4 w-4 text-[#1C1A4E]" />
          <h3 className="text-sm font-bold text-[#1C1A4E]">
            {formatInterviewType(schedule.interviewType)} Schedule
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
            {schedule.modality === "ONSITE" ? (
              <MapPin className="h-3 w-3" />
            ) : (
              <Video className="h-3 w-3" />
            )}
            <span>{formatModality(schedule.modality)}</span>
          </span>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusBadgeClass}`}
          >
            {statusLabel}
          </span>
        </div>
      </div>

      {errorMsg ? (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {schedule.negotiationStatus === "CONFIRMED" && (schedule.confirmedSlot || schedule.scheduledAt) ? (() => {
        const confirmedAt = schedule.confirmedSlot ?? schedule.scheduledAt;
        const isOnline = schedule.modality === "ONLINE";
        const roomAccess = isOnline
          ? getRoomAccess({
              scheduled_at: confirmedAt,
              duration_minutes: schedule.durationMinutes,
              status: "confirmed",
              meeting_type: "online",
            })
          : null;
        const isRoomOpen = roomAccess?.state === "open";

        return (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-900 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 font-bold">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>
                  Confirmed: {formatPhtDate(confirmedAt)} ·{" "}
                  {formatPhtTime(confirmedAt)} PHT ({schedule.durationMinutes} mins)
                </span>
              </p>
              {isRoomOpen ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                  Room Live
                </span>
              ) : null}
            </div>
            {isOnline ? (
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <p className="text-emerald-800">
                  {isRoomOpen
                    ? "Your interview room is active. You can join or rejoin anytime until the interviewer completes the session."
                    : "Online video room will open 10 minutes before your scheduled time."}
                </p>
                <JoinInterviewButton
                  interviewId={schedule.id}
                  scheduledAt={confirmedAt}
                  durationMinutes={schedule.durationMinutes}
                  status="confirmed"
                  meetingType="online"
                  className="shrink-0"
                />
              </div>
            ) : (
              <p className="text-emerald-800">Onsite interview at the company office.</p>
            )}
          </div>
        );
      })() : null}

      {canRespond && activeProposal ? (
        <div className="space-y-4">
          {expired ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900">
              <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
              <div>
                <p className="font-bold">Proposal Expired — Reschedule Needed</p>
                <p className="mt-0.5 text-[11px] text-amber-800">
                  This proposed schedule has already passed. Tap below to request a new time.
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs font-medium text-slate-700">
              Step 1: Choose your preferred {formatModality(activeProposal.proposed_modality)} date and time below, then tap <strong>Confirm &amp; Accept Schedule</strong>.
            </p>
          )}
          {activeProposal.note ? (
            <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <strong className="text-slate-800">Panel note:</strong> {activeProposal.note}
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {activeProposal.proposed_slots.map((slotIso) => {
              const slotFuture = isSlotInFuture(slotIso);
              const isSelected = slotFuture && selectedSlotIso === slotIso;
              return (
                <button
                  key={slotIso}
                  type="button"
                  disabled={isPending || !slotFuture}
                  onClick={() => setSelectedSlotIso(slotIso)}
                  className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-all ${
                    !slotFuture
                      ? "border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed"
                      : isSelected
                      ? "border-[#1C1A4E] bg-indigo-50/80 ring-2 ring-[#1C1A4E]/15"
                      : "border-slate-200 bg-white hover:border-[#1C1A4E]/50 hover:bg-slate-50"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#1C1A4E]">
                      {formatPhtDate(slotIso)} • {formatPhtTime(slotIso)} PHT
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-slate-600">
                      <Clock className="h-3 w-3 shrink-0" />
                      <span>
                        {slotFuture ? `${schedule.durationMinutes} mins (PHT)` : "This time slot has passed"}
                      </span>
                    </p>
                  </div>
                  <div
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      !slotFuture
                        ? "border-slate-300 bg-slate-100 text-rose-600"
                        : isSelected
                        ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                        : "border-slate-300 bg-white"
                    }`}
                  >
                    {isSelected ? <CheckCircle2 className="h-3.5 w-3.5" /> : null}
                  </div>
                </button>
              );
            })}
          </div>

          {!showChangeForm ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-1">
              {!expired ? (
                <button
                  type="button"
                  disabled={isPending || !selectedSlotIso}
                  onClick={() => handleAccept(selectedSlotIso)}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1C1A4E] px-5 py-3 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#15133D] disabled:opacity-50"
                >
                  {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  <span>Confirm &amp; Accept Schedule</span>
                </button>
              ) : null}

              {schedule.rescheduleCount >= 3 || schedule.requiresRecruiterIntervention ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
                  HR is assisting with scheduling after 3 reschedule rounds. Please contact your recruiter if none of these times work.
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowChangeForm(true)}
                  className={
                    expired
                      ? "inline-flex items-center justify-center rounded-xl bg-[#1C1A4E] px-5 py-3 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#15133D]"
                      : "inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50"
                  }
                >
                  {expired ? "Request New Schedule" : "Request Different Time"}
                </button>
              )}
            </div>
          ) : (
            <form
              onSubmit={handleRequestChange}
              className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-800">
                  Propose 1–3 Preferred Windows (PHT)
                </p>
                {slots.length < 3 ? (
                  <button
                    type="button"
                    onClick={() => setSlots((prev) => [...prev, ""])}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1C1A4E] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Slot
                  </button>
                ) : null}
              </div>

              <div className="space-y-2">
                {slots.map((val, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="datetime-local"
                      value={val}
                      onChange={(e) =>
                        setSlots((prev) => prev.map((s, i) => (i === idx ? e.target.value : s)))
                      }
                      required
                      className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                    />
                    {slots.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => setSlots((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
                        aria-label="Remove slot"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-700">
                  Preferred Modality
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(["ONLINE", "ONSITE"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={schedule.isStrictOnsite && m === "ONLINE"}
                      onClick={() => setModality(m)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        modality === m
                          ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                          : "border-slate-200 bg-white text-slate-700"
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {formatModality(m)}
                    </button>
                  ))}
                </div>
                {schedule.isStrictOnsite ? (
                  <p className="text-[11px] text-amber-700">
                    This position requires an Onsite Office interview; online modality is disabled.
                  </p>
                ) : null}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-700">
                  Reason for Change *
                </label>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  required
                  placeholder="Share why you need a different time..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowChangeForm(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1C1A4E] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2a276e] disabled:opacity-50"
                >
                  {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  <span>Submit Change Request</span>
                </button>
              </div>
            </form>
          )}
        </div>
      ) : schedule.negotiationStatus === "CHANGE_REQUESTED" ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
          Your schedule change request has been sent. Waiting for the interview panel to confirm or propose new slots.
        </p>
      ) : null}
    </section>
  );
}
