"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Calendar, Clock, Loader2, UserCheck, X } from "lucide-react";
import {
  assignTechnicalInterviewAction,
  getTenantSupervisorsAction,
  reassignOrOverrideTechnicalInterviewAction,
  type SupervisorOption,
} from "@/app/actions/technical-interviews";
import { getOfficeBranches } from "@/app/actions/interviews";
import { utcToPhtInputString } from "@/lib/interview-date";

interface AssignTechnicalInterviewModalProps {
  isOpen: boolean;
  mode?: "assign" | "override";
  applicationId: string;
  candidateName: string;
  jobTitle: string;
  interviewId?: string | null;
  initialPanelistId?: string | null;
  initialScheduledAt?: string | null;
  onClose: () => void;
  onSuccess?: () => void;
}

export default function AssignTechnicalInterviewModal({
  isOpen,
  mode = "assign",
  applicationId,
  candidateName,
  jobTitle,
  interviewId,
  initialPanelistId,
  initialScheduledAt,
  onClose,
  onSuccess,
}: AssignTechnicalInterviewModalProps) {
  const [supervisors, setSupervisors] = useState<SupervisorOption[]>([]);
  const [loadingSupervisors, setLoadingSupervisors] = useState(false);
  const [panelistUserId, setPanelistUserId] = useState<string>(initialPanelistId ?? "");
  const [scheduleMode, setScheduleMode] = useState<"supervisor_self_schedule" | "hr_scheduled">(
    mode === "override" && initialScheduledAt ? "hr_scheduled" : "supervisor_self_schedule"
  );
  const [scheduledAt, setScheduledAt] = useState<string>(
    initialScheduledAt ? utcToPhtInputString(initialScheduledAt) : ""
  );
  const [durationMinutes, setDurationMinutes] = useState<number>(60);
  const [meetingType, setMeetingType] = useState<"online" | "in_person" | "hybrid">("online");
  const [branches, setBranches] = useState<Array<{ id: string; name: string; address: string | null }>>([]);
  const [officeBranchId, setOfficeBranchId] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setPanelistUserId(initialPanelistId ?? "");
    setScheduleMode(
      mode === "override" && initialScheduledAt ? "hr_scheduled" : "supervisor_self_schedule"
    );
    setScheduledAt(initialScheduledAt ? utcToPhtInputString(initialScheduledAt) : "");

    let mounted = true;
    setLoadingSupervisors(true);
    void getTenantSupervisorsAction().then((res) => {
      if (!mounted) return;
      setLoadingSupervisors(false);
      if (res.success && res.data) {
        setSupervisors(res.data);
        if (!initialPanelistId && res.data.length > 0) {
          setPanelistUserId(res.data[0].userId);
        }
      } else {
        setErrorMsg(res.error ?? "Failed to load supervisors.");
      }
    });

    void getOfficeBranches().then((res) => {
      if (!mounted) return;
      const list = res.success ? (res.data ?? []) : [];
      setBranches(list);
      if (list.length === 1) {
        setOfficeBranchId(list[0].id);
      }
    });

    return () => {
      mounted = false;
    };
  }, [isOpen, initialPanelistId, initialScheduledAt, mode]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!panelistUserId) {
      setErrorMsg("Please select a Supervisor / Team Lead.");
      return;
    }

    if (scheduleMode === "hr_scheduled" && !scheduledAt.trim()) {
      setErrorMsg("Please pick a PHT date and time, or let the Supervisor pick a slot.");
      return;
    }

    if (
      scheduleMode === "hr_scheduled" &&
      (meetingType === "in_person" || meetingType === "hybrid") &&
      !officeBranchId
    ) {
      setErrorMsg("Please select an office branch for in-person or hybrid interviews.");
      return;
    }

    startTransition(async () => {
      if (mode === "override" && interviewId) {
        const res = await reassignOrOverrideTechnicalInterviewAction({
          interviewId,
          panelistUserId,
          scheduledAt: scheduleMode === "hr_scheduled" ? scheduledAt : null,
          durationMinutes,
          meetingType,
          officeBranchId: ["in_person", "hybrid"].includes(meetingType) ? officeBranchId : null,
        });
        if (!res.success) {
          setErrorMsg(res.error ?? "Failed to update technical interview.");
          return;
        }
        toast.success("Technical interview updated.");
        onSuccess?.();
        onClose();
        return;
      }

      const res = await assignTechnicalInterviewAction({
        applicationId,
        panelistUserId,
        scheduleMode,
        scheduledAt: scheduleMode === "hr_scheduled" ? scheduledAt : null,
        durationMinutes,
        meetingType,
        officeBranchId: ["in_person", "hybrid"].includes(meetingType) ? officeBranchId : null,
        notes,
      });

      if (!res.success) {
        setErrorMsg(res.error ?? "Failed to assign technical interview.");
        return;
      }

      toast.success(
        scheduleMode === "hr_scheduled"
          ? "Technical interview scheduled & notifications sent."
          : "Assigned to Supervisor for conflict-free self-scheduling."
      );
      onSuccess?.();
      onClose();
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-x-0 bottom-0 top-[56px] z-[120] flex justify-end bg-slate-950/45 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex h-[calc(100dvh-56px)] w-full max-w-[440px] flex-col border-l border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
          <h2 className="truncate text-base font-bold text-slate-900">
            {mode === "override"
              ? "Manage Technical Interview"
              : "Schedule Technical Interview"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-5 overflow-y-auto p-5 modern-scrollbar">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Candidate
            </p>
            <p className="mt-0.5 text-sm font-semibold text-slate-900">{candidateName}</p>
            <p className="text-xs text-slate-500">{jobTitle}</p>
          </div>

          {errorMsg ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
              {errorMsg}
            </div>
          ) : null}

          <div className="space-y-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <UserCheck className="h-3.5 w-3.5 text-[#1C1A4E]" />
              <span>Interviewer (Supervisor / Team Lead)</span>
            </label>
            {loadingSupervisors ? (
              <div className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading supervisors...</span>
              </div>
            ) : (
              <select
                value={panelistUserId}
                onChange={(e) => setPanelistUserId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs font-medium text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
                required
              >
                <option value="">Select a Supervisor or Team Lead...</option>
                {supervisors.map((sup) => (
                  <option key={sup.userId} value={sup.userId}>
                    {sup.fullName} — {sup.jobTitle}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              Scheduling Option
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setScheduleMode("supervisor_self_schedule")}
                className={`rounded-xl border p-3.5 text-left transition-all ${
                  scheduleMode === "supervisor_self_schedule"
                    ? "border-[#1C1A4E] bg-[#EDE9F9]/50 ring-1 ring-[#1C1A4E]"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <p className="text-xs font-bold text-[#1C1A4E]">
                  Let Supervisor Pick Time
                </p>
                <p className="mt-1 text-[11px] leading-snug text-slate-500">
                  The supervisor will choose an available time slot.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setScheduleMode("hr_scheduled")}
                className={`rounded-xl border p-3.5 text-left transition-all ${
                  scheduleMode === "hr_scheduled"
                    ? "border-[#1C1A4E] bg-[#EDE9F9]/50 ring-1 ring-[#1C1A4E]"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <p className="text-xs font-bold text-[#1C1A4E]">
                  Pick Date &amp; Time Now
                </p>
                <p className="mt-1 text-[11px] leading-snug text-slate-500">
                  Set the schedule now and notify both parties.
                </p>
              </button>
            </div>
          </div>

          {scheduleMode === "hr_scheduled" ? (
            <div className="space-y-4 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4">
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Interview Mode
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(["online", "in_person", "hybrid"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={m !== "online" && branches.length === 0}
                      onClick={() => setMeetingType(m)}
                      className={`rounded-xl border px-2 py-2 text-xs font-semibold transition-colors ${
                        meetingType === m
                          ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {m === "online" ? "Online" : m === "in_person" ? "In-Person" : "Hybrid"}
                    </button>
                  ))}
                </div>
              </div>

              {(meetingType === "in_person" || meetingType === "hybrid") && branches.length > 0 ? (
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Office Branch
                  </label>
                  <select
                    value={officeBranchId}
                    onChange={(e) => setOfficeBranchId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
                  >
                    <option value="">Select office branch</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2 space-y-1.5">
                  <label className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    <Calendar className="h-3.5 w-3.5 text-[#1C1A4E]" />
                    <span>Date &amp; Time (PHT)</span>
                  </label>
                  <input
                    type="datetime-local"
                    value={scheduledAt}
                    onChange={(e) => setScheduledAt(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    <Clock className="h-3.5 w-3.5 text-[#1C1A4E]" />
                    <span>Duration</span>
                  </label>
                  <select
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
                  >
                    <option value={45}>45 mins</option>
                    <option value={60}>60 mins</option>
                    <option value={90}>90 mins</option>
                  </select>
                </div>
              </div>
            </div>
          ) : null}

          {mode === "assign" ? (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Notes for Interviewer (Optional)
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                placeholder="Topics or areas to cover during the interview..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
              />
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isPending || loadingSupervisors}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1C1A4E] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#2a276e] disabled:opacity-50"
            >
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>
                {mode === "override"
                  ? "Save Schedule"
                  : scheduleMode === "hr_scheduled"
                    ? "Schedule Interview"
                    : "Send to Supervisor"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
