"use client";

import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  createInterviewInvite,
  getOfficeBranches,
  getNextAvailableInterviewSlot,
} from "@/app/actions/interviews";
import {
  checkPhtWorkHoursWarning,
  phtInputToUtcIso,
  utcToPhtInputString,
} from "@/lib/interview-date";
import { DEFAULT_DURATION_MINUTES } from "@/lib/interview-schedule-config";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";

export interface ScheduleApplicationOption {
  id: string;
  candidateName: string;
  jobTitle: string;
}

export interface ScheduleInterviewerOption {
  id: string;
  name: string;
}

interface ScheduleInterviewDrawerFormProps {
  applications: ScheduleApplicationOption[];
  interviewers: ScheduleInterviewerOption[];
  defaultApplicationId?: string;
  /** When true, hides the candidate selector/card (e.g. already shown in drawer header). */
  hideCandidateCard?: boolean;
  /** Compact layout for narrow side drawers (e.g. 440px). */
  compact?: boolean;
  onCancel: () => void;
  onSuccess: () => void;
}

export function ScheduleInterviewDrawerForm({
  applications,
  interviewers,
  defaultApplicationId = "",
  hideCandidateCard = false,
  compact = false,
  onCancel,
  onSuccess,
}: ScheduleInterviewDrawerFormProps) {
  const router = useRouter();
  const [applicationId, setApplicationId] = useState<string>(defaultApplicationId);
  const [interviewerId, setInterviewerId] = useState<string>(interviewers[0]?.id || "");
  const [durationMinutes, setDurationMinutes] = useState<number>(DEFAULT_DURATION_MINUTES);
  const [meetingType, setMeetingType] = useState<"online" | "in_person" | "hybrid">("hybrid");
  const [branches, setBranches] = useState<
    Array<{ id: string; name: string; address: string | null }>
  >([]);
  const [officeBranchId, setOfficeBranchId] = useState("");
  const [branchesLoaded, setBranchesLoaded] = useState(false);
  const [slots, setSlots] = useState<Array<{ start_time: string; end_time: string }>>([
    { start_time: "", end_time: "" },
  ]);
  const [slotHints, setSlotHints] = useState<Record<number, string | null>>({});
  const [touchedStarts, setTouchedStarts] = useState<Record<number, boolean>>({});
  const [touchedEnds, setTouchedEnds] = useState<Record<number, boolean>>({});
  const [notes, setNotes] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  React.useEffect(() => {
    setErrorMsg(null);
    setNotes("");
    if (defaultApplicationId) {
      setApplicationId(defaultApplicationId);
    }
  }, [defaultApplicationId]);

  React.useEffect(() => {
    if (!interviewerId && interviewers.length > 0) {
      setInterviewerId(interviewers[0].id);
    }
  }, [interviewerId, interviewers]);

  React.useEffect(() => {
    let isMounted = true;
    void getOfficeBranches().then((result) => {
      if (!isMounted) return;
      if (!result.success) {
        setBranches([]);
        setBranchesLoaded(true);
        setErrorMsg((prev) => prev ?? (result.error || "Failed to load office branches."));
        return;
      }
      const data = result.data ?? [];
      setBranches(data);
      setBranchesLoaded(true);
      if (data.length === 0) {
        setMeetingType("online");
        setOfficeBranchId("");
      } else if (data.length === 1) {
        setOfficeBranchId(data[0].id);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  React.useEffect(() => {
    let isMounted = true;
    void getNextAvailableInterviewSlot({
      applicationId: applicationId || undefined,
      interviewerId: interviewerId || undefined,
      durationMinutes,
    }).then((res) => {
      if (!isMounted) return;
      setSlots((prev) => {
        if (touchedStarts[0]) return prev;
        const newSlots = [...prev];
        newSlots[0] = {
          start_time: utcToPhtInputString(res.start_time),
          end_time: utcToPhtInputString(res.end_time),
        };
        return newSlots;
      });
      if (!touchedStarts[0]) {
        setSlotHints((prev) => ({
          ...prev,
          0: res.movedReason ?? null,
        }));
      }
    });
    return () => {
      isMounted = false;
    };
  }, [applicationId, interviewerId, durationMinutes, touchedStarts]);

  const handleAddSlot = () => {
    if (slots.length >= 3) return;
    setSlots([...slots, { start_time: "", end_time: "" }]);
  };

  const handleRemoveSlot = (index: number) => {
    if (slots.length <= 1) return;
    setSlots(slots.filter((_, i) => i !== index));
    setSlotHints((prev) => {
      const copy = { ...prev };
      delete copy[index];
      return copy;
    });
  };

  const handleDurationChange = (newDuration: number) => {
    setDurationMinutes(newDuration);
    setSlots((prev) =>
      prev.map((slot, idx) => {
        if (slot.start_time && !touchedEnds[idx]) {
          try {
            const startIso = phtInputToUtcIso(slot.start_time);
            const endIso = new Date(
              new Date(startIso).getTime() + newDuration * 60_000
            ).toISOString();
            return {
              ...slot,
              end_time: utcToPhtInputString(endIso),
            };
          } catch {
            return slot;
          }
        }
        return slot;
      })
    );
  };

  const handleSlotChange = (index: number, field: "start_time" | "end_time", value: string) => {
    if (field === "start_time") {
      setTouchedStarts((prev) => ({ ...prev, [index]: true }));
      setSlotHints((prev) => ({ ...prev, [index]: null }));
    } else {
      setTouchedEnds((prev) => ({ ...prev, [index]: true }));
    }

    setSlots((prev) => {
      const newSlots = [...prev];
      newSlots[index] = { ...newSlots[index], [field]: value };
      if (field === "start_time" && value && !touchedEnds[index]) {
        try {
          const startIso = phtInputToUtcIso(value);
          const endIso = new Date(
            new Date(startIso).getTime() + durationMinutes * 60_000
          ).toISOString();
          newSlots[index].end_time = utcToPhtInputString(endIso);
        } catch {
          // ignore typing error
        }
      }
      return newSlots;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!applicationId || !interviewerId) {
      setErrorMsg("Please select an application and an interviewer.");
      return;
    }

    const invalidSlot = slots.some((s) => !s.start_time || !s.end_time);
    if (invalidSlot) {
      setErrorMsg("Please fill in start and end times for all proposed slots.");
      return;
    }

    try {
      const isoSlots = slots.map((s) => ({
        start_time: phtInputToUtcIso(s.start_time),
        end_time: phtInputToUtcIso(s.end_time),
      }));

      startTransition(async () => {
        try {
          const res = await createInterviewInvite({
            application_id: applicationId,
            interviewer_id: interviewerId,
            slots: isoSlots,
            duration_minutes: durationMinutes,
            meeting_type: meetingType,
            office_branch_id:
              meetingType === "in_person" || meetingType === "hybrid" ? officeBranchId : null,
            notes: notes.trim() || undefined,
          });

          if (!res.success) {
            setErrorMsg(res.error || "Failed to schedule interview.");
          } else {
            router.refresh();
            onSuccess();
          }
        } catch (err: unknown) {
          setErrorMsg(err instanceof Error ? err.message : "An unexpected error occurred.");
        }
      });
    } catch (parseErr) {
      setErrorMsg(parseErr instanceof Error ? parseErr.message : "Invalid date/time format.");
    }
  };

  const selectedApp = applications.find((app) => app.id === applicationId) ?? applications[0];

  return (
    <form onSubmit={handleSubmit} className="flex flex-col min-h-0 flex-1">
      <div
        className={`flex-1 overflow-y-auto overflow-x-hidden modern-scrollbar ${
          compact ? "px-5 py-4 space-y-4" : "px-6 py-5 space-y-5"
        }`}
      >
        {errorMsg && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
            {errorMsg}
          </div>
        )}

        {!hideCandidateCard &&
          (defaultApplicationId ? (
            selectedApp ? (
              <div className="rounded-xl border border-slate-200 bg-[#F8F9FC] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Candidate
                </p>
                <p className="mt-0.5 text-sm font-semibold text-slate-900">
                  {selectedApp.candidateName}
                </p>
                <p className="text-xs text-slate-500">{selectedApp.jobTitle}</p>
              </div>
            ) : null
          ) : (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Select Candidate &amp; Job Application (HR Interview Stage)
              </label>
              <WorkspaceSelect
                value={applicationId}
                onChange={setApplicationId}
                required
                placeholder="-- Choose Candidate --"
                triggerClassName="py-2.5 text-xs"
                options={applications.map((app) => ({
                  value: app.id,
                  label: `${app.candidateName} – ${app.jobTitle}`,
                }))}
              />
            </div>
          ))}

        <div className={compact ? "space-y-4" : "grid grid-cols-1 sm:grid-cols-2 gap-3.5"}>
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">
              Assigned Interviewer
            </label>
            <WorkspaceSelect
              value={interviewerId}
              onChange={setInterviewerId}
              required
              placeholder="-- Choose Interviewer --"
              triggerClassName="py-2.5 text-xs"
              options={interviewers.map((inv) => ({
                value: inv.id,
                label: inv.name,
              }))}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">
              Interview Duration
            </label>
            <WorkspaceSelect
              value={String(durationMinutes)}
              onChange={(val) => handleDurationChange(Number(val))}
              triggerClassName="py-2.5 text-xs"
              options={[
                { value: "30", label: "30 minutes" },
                { value: "45", label: "45 minutes" },
                { value: "60", label: "60 minutes (1 hour)" },
                { value: "90", label: "90 minutes (1.5 hours)" },
                { value: "120", label: "120 minutes (2 hours)" },
              ]}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-slate-700">Interview Mode</label>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setMeetingType("online")}
              className={`rounded-xl border p-2.5 text-xs text-center transition-colors ${
                meetingType === "online"
                  ? "border-[#1E1B4B] bg-[#1E1B4B] text-white font-semibold"
                  : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
              }`}
            >
              Online
            </button>
            <button
              type="button"
              disabled={branchesLoaded && branches.length === 0}
              onClick={() => setMeetingType("in_person")}
              className={`rounded-xl border p-2.5 text-xs text-center transition-colors ${
                branchesLoaded && branches.length === 0
                  ? "opacity-50 cursor-not-allowed bg-slate-100 text-slate-400 border-slate-200"
                  : meetingType === "in_person"
                    ? "border-[#1E1B4B] bg-[#1E1B4B] text-white font-semibold"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
              }`}
            >
              In-Person
            </button>
            <button
              type="button"
              disabled={branchesLoaded && branches.length === 0}
              onClick={() => setMeetingType("hybrid")}
              className={`rounded-xl border p-2.5 text-xs text-center transition-colors ${
                branchesLoaded && branches.length === 0
                  ? "opacity-50 cursor-not-allowed bg-slate-100 text-slate-400 border-slate-200"
                  : meetingType === "hybrid"
                    ? "border-[#1E1B4B] bg-[#1E1B4B] text-white font-semibold"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
              }`}
            >
              Both (Hybrid)
            </button>
          </div>
          {branchesLoaded && branches.length === 0 && (
            <p className="text-[11px] text-amber-600">
              No office branches configured. Only Online mode is available.
            </p>
          )}
        </div>

        {(meetingType === "in_person" || meetingType === "hybrid") && (
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Office Branch</label>
            <WorkspaceSelect
              value={officeBranchId}
              onChange={setOfficeBranchId}
              required
              placeholder="Select office branch"
              triggerClassName="py-2.5 text-xs"
              options={branches.map((branch) => ({
                value: branch.id,
                label: branch.name,
              }))}
            />
          </div>
        )}

        {/* Time Slots (1-3) */}
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <label className="text-xs font-semibold text-slate-700 block">
                Proposed Time Slots ({slots.length}/3)
              </label>
              <span className="text-[11px] text-slate-500">
                Times in Philippine Standard Time (PHT, UTC+8)
              </span>
            </div>
            {slots.length < 3 && (
              <button
                type="button"
                onClick={handleAddSlot}
                className="shrink-0 text-xs font-semibold text-[#1E1B4B] hover:underline"
              >
                + Add Slot
              </button>
            )}
          </div>

          {slots.map((slot, index) => (
            <div
              key={index}
              className="rounded-xl border border-slate-200 bg-[#F8F9FC] p-3 space-y-2"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-600">
                <span>Slot #{index + 1}</span>
                {slots.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveSlot(index)}
                    className="text-rose-500 hover:text-rose-700"
                  >
                    Remove
                  </button>
                )}
              </div>
              <div className={compact ? "space-y-2" : "grid grid-cols-1 sm:grid-cols-2 gap-2"}>
                <div className="min-w-0">
                  <label className="block text-[10px] text-slate-500 mb-1">
                    Start Time (PHT)
                  </label>
                  <input
                    type="datetime-local"
                    value={slot.start_time}
                    onChange={(e) => handleSlotChange(index, "start_time", e.target.value)}
                    required
                    className="w-full min-w-0 rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-900"
                  />
                  {slotHints[index] && (
                    <p className="mt-1 text-[11px] text-amber-600 font-medium leading-tight">
                      {slotHints[index]}
                    </p>
                  )}
                  {checkPhtWorkHoursWarning(slot.start_time, durationMinutes) && (
                    <p className="mt-1 text-[11px] text-amber-700 bg-amber-50 rounded p-1 leading-tight border border-amber-200">
                      {checkPhtWorkHoursWarning(slot.start_time, durationMinutes)}
                    </p>
                  )}
                </div>
                <div className="min-w-0">
                  <label className="block text-[10px] text-slate-500 mb-1">
                    End Time (PHT)
                  </label>
                  <input
                    type="datetime-local"
                    value={slot.end_time}
                    onChange={(e) => handleSlotChange(index, "end_time", e.target.value)}
                    required
                    className="w-full min-w-0 rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-900"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* HR Notes */}
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-slate-700">HR Notes (Optional)</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="Culture fit focus, role expectations, or logistics notes..."
            className="w-full rounded-xl border border-slate-200 bg-[#F8F9FC] p-3 text-xs text-slate-900 focus:border-[#1E1B4B] focus:bg-white focus:outline-hidden"
          />
        </div>
      </div>

      {/* Sticky Footer */}
      <div
        className={`shrink-0 border-t border-slate-100 bg-white flex justify-end gap-2 ${
          compact ? "px-5 py-3.5" : "px-6 py-4"
        }`}
      >
        <button
          type="button"
          onClick={onCancel}
          className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isPending}
          className="rounded-xl bg-[#1E1B4B] px-5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#1E1B4B]/90 disabled:opacity-50 transition-colors"
        >
          {isPending ? "Scheduling..." : "Send Interview Invite"}
        </button>
      </div>
    </form>
  );
}
