"use client";

import React, { useState, useTransition } from "react";
import { PwaModal } from "@/components/ui/PwaModal";
import Link from "next/link";
import { selectInterviewSlot, requestReschedule, TimeSlot } from "@/app/actions/interviews";
import { CalendarExportButton } from "./CalendarExportButton";
import { getRoomAccess } from "@/lib/interview-room-access";
import JoinInterviewButton from "@/components/interviews/JoinInterviewButton";
import { DEFAULT_DURATION_MINUTES } from "@/lib/interview-schedule-config";
import {
  formatInterviewStatus,
  formatInterviewType,
  formatModality,
} from "@/lib/interview-labels";
import { isProposalExpired, isSlotInFuture } from "@/lib/interview-guardrails";


export interface InterviewScheduleItem {
  id: string;
  application_id: string;
  interviewer_id?: string | null;
  applicant_id?: string | null;
  interview_type?: string | null;
  proposed_slots: TimeSlot[];
  selected_slot?: TimeSlot | null;
  scheduled_at?: string | null;
  duration_minutes?: number | null;
  status: "proposed" | "scheduled" | "rescheduled" | "pending_selection" | "confirmed" | "in_progress" | "reschedule_requested" | "completed" | "cancelled" | "superseded";
  reschedule_reason?: string | null;
  meeting_link?: string | null;
  meeting_type?: "online" | "in_person" | "hybrid";
  branchName?: string | null;
  branchAddress?: string | null;
  jobTitle: string;
  interviewerName?: string | null;
}

interface SlotBookingCardProps {
  interview: InterviewScheduleItem;
}

export function SlotBookingCard({ interview }: SlotBookingCardProps) {
  const [selectedSlotId, setSelectedSlotId] = useState<string>(
    interview.selected_slot?.slot_id ||
      interview.proposed_slots.find((s) => isSlotInFuture(s.start_time))?.slot_id ||
      ""
  );
  const [chosenMode, setChosenMode] = useState<"online" | "in_person">("online");
  const [isRescheduleOpen, setIsRescheduleOpen] = useState(false);
  const [rescheduleReason, setRescheduleReason] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const expired = isProposalExpired({
    status: interview.status,
    proposed_slots: interview.proposed_slots,
    scheduled_at: interview.scheduled_at,
  });
  const isConfirmed =
    interview.status === "confirmed" ||
    interview.status === "scheduled" ||
    interview.status === "in_progress";
  const isInProgress = interview.status === "in_progress";
  const isRescheduleRequested = interview.status === "reschedule_requested" || interview.status === "rescheduled";
  const isCompleted = interview.status === "completed";
  const isCancelled = interview.status === "cancelled";

  // Dynamic meeting link check: active 10 mins prior to scheduled start time
  const isMeetingLinkActive = () => {
    if (!interview.selected_slot?.start_time) return false;
    const startTimeMs = new Date(interview.selected_slot.start_time).getTime();
    const nowMs = Date.now();
    // 10 mins before start time up until 4 hours after
    return nowMs >= startTimeMs - 10 * 60 * 1000 && nowMs <= startTimeMs + 4 * 360 * 1000;
  };

  const activeLink = (interview.meeting_type === "online" || interview.meeting_type === "hybrid") && getRoomAccess({
    scheduled_at: interview.scheduled_at ?? interview.selected_slot?.start_time,
    duration_minutes: interview.duration_minutes,
    status: interview.status,
    meeting_type: interview.meeting_type,
  }).state === "open";

  const handleConfirmSlot = () => {
    if (!selectedSlotId) return;
    setErrorMessage(null);
    startTransition(async () => {
      const res = await selectInterviewSlot(
        interview.id,
        selectedSlotId,
        interview.meeting_type === "hybrid" ? chosenMode : undefined
      );
      if (!res.success) {
        setErrorMessage(res.error || "Failed to confirm time slot.");
      }
    });
  };

  const handleRequestReschedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleReason.trim()) return;
    setErrorMessage(null);
    startTransition(async () => {
      const res = await requestReschedule(interview.id, rescheduleReason);
      if (!res.success) {
        setErrorMessage(res.error || "Failed to submit reschedule request.");
      } else {
        setIsRescheduleOpen(false);
        setRescheduleReason("");
      }
    });
  };

  const formatSlotTime = (isoStr: string) => {
    const d = new Date(isoStr);
    return d.toLocaleString("en-PH", {
      timeZone: "Asia/Manila",
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  };

  const formatSlotEndTime = (isoStr: string) => {
    const d = new Date(isoStr);
    return d.toLocaleTimeString("en-PH", {
      timeZone: "Asia/Manila",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  };

  const getSlotDuration = (startTime?: string | null, endTime?: string | null) => {
    if (typeof interview.duration_minutes === "number" && interview.duration_minutes > 0) {
      return interview.duration_minutes;
    }
    if (startTime && endTime) {
      return Math.round((new Date(endTime).getTime() - new Date(startTime).getTime()) / 60_000);
    }
    return DEFAULT_DURATION_MINUTES;
  };

  return (
    <div className="w-full min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#1C1A4E]">
              {formatInterviewType(interview.interview_type)}
            </span>
          </div>
          <h3 className="text-base sm:text-lg font-bold text-[#1C1A4E] truncate">{interview.jobTitle}</h3>
          {interview.interviewerName && (
            <p className="text-xs text-slate-600">Interviewer: {interview.interviewerName}</p>
          )}
          <p className="mt-1 text-xs font-medium text-indigo-700">
            {formatModality(interview.meeting_type)}
            {interview.branchName ? ` · ${interview.branchName}` : ""}
          </p>
        </div>
        <div>
          {(interview.status === "pending_selection" || interview.status === "proposed") && (
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                expired
                  ? "border-rose-200 bg-rose-50 text-rose-700"
                  : "border-amber-200 bg-amber-50 text-amber-700"
              }`}
            >
              {formatInterviewStatus(interview.status, expired)}
            </span>
          )}
          {(interview.status === "confirmed" || interview.status === "scheduled") && (
            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
              {formatInterviewStatus(interview.status)}
            </span>
          )}
          {interview.status === "reschedule_requested" && (
            <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-[#1C1A4E]">
              {formatInterviewStatus(interview.status)}
            </span>
          )}
          {interview.status === "completed" && (
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
              {formatInterviewStatus(interview.status)}
            </span>
          )}
          {interview.status === "cancelled" && (
            <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">
              {formatInterviewStatus(interview.status)}
            </span>
          )}
          {interview.status === "superseded" && (
            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
              {formatInterviewStatus(interview.status, expired)}
            </span>
          )}
        </div>
      </div>

      {errorMessage && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {errorMessage}
        </div>
      )}

      {/* Pending Selection Options */}
      {(interview.status === "pending_selection" || interview.status === "proposed") && (
        <div className="space-y-4 pt-2">
          {interview.meeting_type === "hybrid" && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700">
                Choose interview mode:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label
                  onClick={() => setChosenMode("online")}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-all ${
                    chosenMode === "online"
                      ? "border-purple-600 bg-purple-50/70 text-slate-900 ring-1 ring-purple-600/20"
                      : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-purple-300 hover:bg-purple-50/30"
                  }`}
                >
                  <input
                    type="radio"
                    name={`mode_${interview.id}`}
                    checked={chosenMode === "online"}
                    onChange={() => setChosenMode("online")}
                    className="mt-0.5 h-4 w-4 text-purple-600 focus:ring-purple-500"
                  />
                  <div>
                    <span className="font-semibold text-slate-900">Online Video Call</span>
                    <p className="mt-0.5 text-[11px] text-slate-500">Join via web browser</p>
                  </div>
                </label>

                <label
                  onClick={() => setChosenMode("in_person")}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-all ${
                    chosenMode === "in_person"
                      ? "border-purple-600 bg-purple-50/70 text-slate-900 ring-1 ring-purple-600/20"
                      : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-purple-300 hover:bg-purple-50/30"
                  }`}
                >
                  <input
                    type="radio"
                    name={`mode_${interview.id}`}
                    checked={chosenMode === "in_person"}
                    onChange={() => setChosenMode("in_person")}
                    className="mt-0.5 h-4 w-4 text-purple-600 focus:ring-purple-500"
                  />
                  <div>
                    <span className="font-semibold text-slate-900">In-Person Office Visit</span>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {interview.branchName ?? "Office"}{interview.branchAddress ? `, ${interview.branchAddress}` : ""}
                    </p>
                  </div>
                </label>
              </div>
            </div>
          )}

          <div className="space-y-2.5">
            {expired ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                <p className="font-bold">Proposal Expired — Reschedule Needed</p>
                <p className="mt-0.5 text-[11px] text-amber-800">
                  This proposed schedule has already passed. Tap below to request a new time.
                </p>
              </div>
            ) : (
              <p className="text-xs font-semibold text-slate-700">
                Step 1: Choose your preferred time slot (PHT), then tap <strong>Confirm &amp; Accept Schedule</strong>:
              </p>
            )}
            <div className="space-y-2">
              {interview.proposed_slots.map((slot) => {
                const slotFuture = isSlotInFuture(slot.start_time);
                const isSelected = selectedSlotId === slot.slot_id && slotFuture;
                return (
                  <label
                    key={slot.slot_id}
                    onClick={() => {
                      if (slotFuture) setSelectedSlotId(slot.slot_id);
                    }}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3.5 text-xs transition-all ${
                      !slotFuture
                        ? "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400 opacity-70"
                        : isSelected
                        ? "cursor-pointer border-[#1C1A4E] bg-indigo-50/80 text-slate-900 ring-2 ring-[#1C1A4E]/15"
                        : "cursor-pointer border-slate-200 bg-white text-slate-800 hover:border-[#1C1A4E]/50"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="radio"
                        name={`slot_${interview.id}`}
                        checked={isSelected}
                        disabled={!slotFuture}
                        onChange={() => {
                          if (slotFuture) setSelectedSlotId(slot.slot_id);
                        }}
                        className="h-4 w-4 text-[#1C1A4E] focus:ring-[#1C1A4E]"
                      />
                      <span className="font-semibold">
                        {formatSlotTime(slot.start_time)} – {formatSlotEndTime(slot.end_time)} PHT ({getSlotDuration(slot.start_time, slot.end_time)} mins)
                      </span>
                    </div>
                    {!slotFuture && (
                      <span className="shrink-0 text-[11px] font-bold text-rose-600">Expired</span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-4 border-t border-slate-100">
            {!expired && (
              <button
                type="button"
                onClick={handleConfirmSlot}
                disabled={isPending || !selectedSlotId}
                className="rounded-xl bg-[#1C1A4E] hover:bg-[#15133D] text-white px-5 py-3 text-sm font-semibold w-full sm:w-auto shadow-xs disabled:opacity-50 transition-colors"
              >
                {isPending ? "Confirming..." : "Confirm & Accept Schedule"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsRescheduleOpen(true)}
              className={
                expired
                  ? "rounded-xl bg-[#1C1A4E] hover:bg-[#15133D] text-white px-5 py-3 text-sm font-semibold w-full sm:w-auto shadow-xs transition-colors"
                  : "rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-5 py-3 text-sm font-semibold w-full sm:w-auto transition-colors"
              }
            >
              {expired ? "Request New Schedule" : "Request Different Time"}
            </button>
          </div>
        </div>
      )}

      {/* Confirmed Slot Details & Video Join */}
      {isConfirmed && interview.selected_slot && (
        <div className="space-y-3 pt-2">
          {isInProgress && (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
              <span>Awaiting HR Confirmation</span>
            </div>
          )}
          <div className="rounded-xl border border-purple-200 bg-purple-50 p-3 text-xs text-purple-900">
            <span className="font-bold">Scheduled Time: </span>
            {formatSlotTime(interview.selected_slot.start_time)} – {formatSlotEndTime(interview.selected_slot.end_time)} ({getSlotDuration(interview.selected_slot.start_time, interview.selected_slot.end_time)} mins)
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {interview.meeting_type === "in_person" ? (
              <p className="text-xs text-amber-700">In-Person at {interview.branchName ?? "office"}{interview.branchAddress ? `, ${interview.branchAddress}` : ""}</p>
            ) : (
              <JoinInterviewButton
                interviewId={interview.id}
                meetingLink={interview.meeting_link}
                scheduledAt={interview.scheduled_at ?? interview.selected_slot?.start_time}
                durationMinutes={interview.duration_minutes}
                status={interview.status}
                meetingType={interview.meeting_type}
                selectedSlot={interview.selected_slot}
              />
            )}

            <CalendarExportButton
              title={`Interview: ${interview.jobTitle}`}
              startTime={interview.selected_slot.start_time}
              endTime={interview.selected_slot.end_time}
              meetingLink={interview.meeting_type === "online" || interview.meeting_type === "hybrid" ? `/applicant/interviews/${interview.id}/room` : undefined}
            />

            <button
              type="button"
              onClick={() => setIsRescheduleOpen(true)}
              className="ml-auto text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors"
            >
              Reschedule
            </button>
          </div>
        </div>
      )}

      {/* Reschedule Requested Info */}
      {isRescheduleRequested && (
        <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-3.5 text-xs text-purple-900">
          <p className="font-semibold">Reschedule request pending with HR.</p>
          {interview.reschedule_reason && (
            <p className="mt-1 text-slate-600">Reason: {interview.reschedule_reason}</p>
          )}
        </div>
      )}

      {/* Reschedule Modal */}
      <PwaModal
        open={isRescheduleOpen}
        onClose={() => setIsRescheduleOpen(false)}
        closeDisabled={isPending}
        maxWidthClass="sm:max-w-md"
        title="Request Reschedule"
        subtitle="Please provide a reason or your preferred availability for HR to review."
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setIsRescheduleOpen(false)}
              disabled={isPending}
              className="w-full sm:w-auto rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="reschedule-interview-form"
              disabled={isPending || !rescheduleReason.trim()}
              className="w-full sm:w-auto rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-[#2d2b68] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {isPending ? "Submitting..." : "Submit Request"}
            </button>
          </div>
        }
      >
        <form id="reschedule-interview-form" onSubmit={handleRequestReschedule}>
          <textarea
            value={rescheduleReason}
            onChange={(e) => setRescheduleReason(e.target.value)}
            placeholder="Explain why you need to reschedule and suggest alternative dates..."
            rows={4}
            required
            className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 focus:border-[#1E1B4B] focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#1E1B4B]/15"
          />
        </form>
      </PwaModal>
    </div>
  );
}
