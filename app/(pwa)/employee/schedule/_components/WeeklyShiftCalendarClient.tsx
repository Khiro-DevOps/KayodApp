"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Calendar, ChevronDown, ChevronUp } from "lucide-react";
import { toast } from "sonner";
import ApplyUndertimeModal from "@/components/undertime/ApplyUndertimeModal";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { cancelUndertimeRequestAction } from "@/app/actions/undertime";
import {
  computeLeaveOffsetDays,
  formatTime12h,
  formatUndertimeTypeLabel,
  type UndertimeRequestSummary,
} from "@/lib/undertime";

export interface WeeklyShiftRow {
  dateStr: string;
  dayShort: string;
  dayNumber: number;
  isToday: boolean;
  isPast: boolean;
  isOff: boolean;
  isOnsite: boolean;
  leaveType: string | null;
  shiftTitle: string;
  statusLabel: string;
  statusStyle: string;
  formattedShiftRange: string;
  scheduledOut: string;
}

interface WeeklyShiftCalendarClientProps {
  weekRangeLabel: string;
  isSchedulePublished: boolean;
  todayDateStr: string;
  shiftStart: string;
  shiftEnd: string;
  hasSupervisor: boolean;
  availableVlCredits?: number;
  weekDays: WeeklyShiftRow[];
  initialUndertimeRequests: UndertimeRequestSummary[];
}

function getEffectiveWindowLabel(
  req: UndertimeRequestSummary,
  fallbackIn: string
): string {
  const effIn = req.requested_in ?? req.scheduled_in ?? fallbackIn;
  const effOut = req.requested_out ?? req.scheduled_out;
  return `${formatTime12h(effIn)} – ${formatTime12h(effOut)}`;
}

function getUndertimeBadge(req: UndertimeRequestSummary) {
  if (req.status === "pending_supervisor") {
    return {
      label: `Pending Supervisor (${req.undertime_minutes}m)`,
      cls: "border-amber-200 bg-amber-50 text-amber-800",
    };
  }
  if (req.status === "pending_hr") {
    return {
      label: `Pending HR (${req.undertime_minutes}m)`,
      cls: "border-indigo-200 bg-indigo-50 text-indigo-700",
    };
  }
  if (req.status === "approved") {
    if (req.undertime_type === "late_in" && req.requested_in) {
      return {
        label: `Approved In: ${formatTime12h(req.requested_in)}`,
        cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
      };
    }
    if (
      req.undertime_type === "half_day_first" ||
      req.undertime_type === "half_day_second"
    ) {
      return {
        label: `Approved ${formatUndertimeTypeLabel(req.undertime_type)}`,
        cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
      };
    }
    return {
      label: `Approved Out: ${formatTime12h(req.requested_out)}`,
      cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  }
  if (req.status === "rejected") {
    return {
      label: "Undertime Rejected",
      cls: "border-rose-200 bg-rose-50 text-rose-700",
    };
  }
  return {
    label: "Cancelled",
    cls: "border-slate-200 bg-slate-100 text-slate-600",
  };
}

export function ApplyUndertimeHeaderButton({
  todayDateStr,
  shiftStart,
  shiftEnd,
  hasSupervisor,
  availableVlCredits = 0,
}: {
  todayDateStr: string;
  shiftStart: string;
  shiftEnd: string;
  hasSupervisor: boolean;
  availableVlCredits?: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/15 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-md hover:bg-white/25 transition-colors"
      >
        <span className="material-symbols-outlined text-[16px]">schedule_send</span>
        Apply for Undertime
      </button>

      <ApplyUndertimeModal
        isOpen={open}
        onClose={() => setOpen(false)}
        initialWorkDate={todayDateStr}
        scheduledOut={shiftEnd}
        shiftStart={shiftStart}
        hasSupervisor={hasSupervisor}
        availableVlCredits={availableVlCredits}
        onSubmitted={() => router.refresh()}
      />
    </>
  );
}

export default function WeeklyShiftCalendarClient({
  weekRangeLabel,
  isSchedulePublished,
  todayDateStr,
  shiftStart,
  shiftEnd,
  hasSupervisor,
  availableVlCredits = 0,
  weekDays,
  initialUndertimeRequests,
}: WeeklyShiftCalendarClientProps) {
  const router = useRouter();
  const [undertimeRequests, setUndertimeRequests] = useState<
    UndertimeRequestSummary[]
  >(initialUndertimeRequests);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalDate, setModalDate] = useState(todayDateStr);
  const [modalScheduledOut, setModalScheduledOut] = useState(shiftEnd);
  const [lockModalDate, setLockModalDate] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(
    () => weekDays.find((d) => d.isToday)?.dateStr ?? weekDays[0]?.dateStr ?? todayDateStr
  );
  const [showFullWeek, setShowFullWeek] = useState(false);

  const openModalForDate = (
    dateStr: string,
    scheduledOut: string,
    lock: boolean
  ) => {
    setModalDate(dateStr);
    setModalScheduledOut(scheduledOut);
    setLockModalDate(lock);
    setModalOpen(true);
  };

  const getActiveOrLatestUndertimeForDate = (dateStr: string) => {
    const matches = undertimeRequests.filter((r) => r.work_date === dateStr);
    return (
      matches.find((r) =>
        ["pending_supervisor", "pending_hr", "approved"].includes(r.status)
      ) ??
      matches[0] ??
      null
    );
  };

  const handleCancel = async (requestId: string) => {
    setCancellingId(requestId);
    try {
      const res = await cancelUndertimeRequestAction(requestId);
      if (!res.success) {
        toast.error(res.error ?? "Failed to cancel undertime request.");
        return;
      }
      setUndertimeRequests((prev) =>
        prev.map((r) => (r.id === requestId ? { ...r, status: "cancelled" } : r))
      );
      toast.success(res.message ?? "Undertime request cancelled.");
      router.refresh();
    } finally {
      setCancellingId(null);
    }
  };

  const displayedDays = showFullWeek
    ? weekDays
    : weekDays.filter((d) => d.dateStr === selectedDate);

  return (
    <div className="space-y-5">
      {/* Personal Weekly Shift Selector */}
      <WorkspaceCard variant="glass" className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <WorkspaceIconBadge tone="indigo">
              <Calendar className="h-4 w-4" />
            </WorkspaceIconBadge>
            <div>
              <div className="flex items-center gap-2">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                  Weekly Shift Selector
                </p>
                {isSchedulePublished && (
                  <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                    Published
                  </span>
                )}
              </div>
              <p className="text-xs text-[#5B5896] font-medium">{weekRangeLabel}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowFullWeek((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#1E1B4B]/10 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] hover:bg-[#ECEAF9]/60 transition-colors cursor-pointer"
          >
            {showFullWeek ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" />
                Selected Day Only
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                Show Full Week
              </>
            )}
          </button>
        </div>

        {/* 7-Day interactive selector pills (Mon - Sun) */}
        <div className="grid grid-cols-7 gap-1.5">
          {weekDays.map((day) => {
            const isSelected = !showFullWeek && day.dateStr === selectedDate;
            return (
              <button
                key={day.dateStr}
                type="button"
                onClick={() => {
                  setSelectedDate(day.dateStr);
                  if (showFullWeek) setShowFullWeek(false);
                }}
                className={`flex flex-col items-center rounded-xl py-2.5 text-center text-xs transition-all cursor-pointer ${
                  isSelected
                    ? "bg-[#1E1B4B] text-white shadow-sm ring-2 ring-[#1E1B4B]/20"
                    : day.isToday
                      ? "bg-[#ECEAF9] border border-[#1E1B4B]/25 text-[#1E1B4B]"
                      : day.leaveType
                        ? "bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100/70"
                        : day.isOff
                          ? "bg-[#F8F9FC] border border-[#1E1B4B]/[0.08] text-[#5B5896] hover:bg-white"
                          : day.isOnsite
                            ? "bg-indigo-50/70 border border-indigo-200 text-indigo-800 hover:bg-indigo-100/70"
                            : "bg-emerald-50/70 border border-emerald-200 text-emerald-800 hover:bg-emerald-100/70"
                }`}
              >
                <span className="font-semibold">{day.dayShort}</span>
                <span
                  className={`mt-0.5 text-[11px] ${
                    isSelected ? "text-white/80" : "opacity-75"
                  }`}
                >
                  {day.dayNumber}
                </span>
                <span
                  className={`mt-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    isSelected
                      ? "bg-white/15 text-white"
                      : ""
                  }`}
                >
                  {day.leaveType
                    ? "Leave"
                    : day.isOff
                      ? "Off"
                      : day.isOnsite
                        ? "Onsite"
                        : "WFH"}
                </span>
              </button>
            );
          })}
        </div>

        {/* Selected Day (or Full Week) Detailed Shift Card(s) */}
        <div className="space-y-2 pt-1">
          {displayedDays.map((day) => {
            const utReq = getActiveOrLatestUndertimeForDate(day.dateStr);
            const hasActiveUt =
              utReq !== null &&
              ["pending_supervisor", "pending_hr", "approved"].includes(
                utReq.status
              );
            const utBadge = utReq ? getUndertimeBadge(utReq) : null;
            const canRequestUndertime = !day.isOff && !day.leaveType && !hasActiveUt;

            return (
              <div
                key={day.dateStr}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 transition-all ${
                  day.isToday
                    ? "border-[#1E1B4B]/20 bg-[#ECEAF9]/40"
                    : "border-[#1E1B4B]/[0.08] bg-[#F8F9FC]"
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex flex-col items-center justify-center rounded-xl bg-white border border-[#1E1B4B]/[0.08] w-12 h-12 shrink-0">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#5B5896]">
                      {day.dayShort}
                    </span>
                    <span className="text-base font-extrabold text-[#1E1B4B] leading-tight">
                      {day.dayNumber}
                    </span>
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-[#1E1B4B]">
                        {day.shiftTitle}
                      </p>
                      {day.isToday && (
                        <span className="rounded-full bg-[#1E1B4B] px-2 py-0.5 text-[10px] font-bold text-white">
                          Today
                        </span>
                      )}
                      {!day.isOff && !day.leaveType && (
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                            day.isOnsite
                              ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                              : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}
                        >
                          {day.isOnsite ? "Onsite" : "WFH"}
                        </span>
                      )}
                      {utBadge && utReq?.status !== "cancelled" && (
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${utBadge.cls}`}
                        >
                          {utBadge.label}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-[#5B5896] font-medium">
                      {day.leaveType
                        ? "Approved Leave"
                        : day.isOff
                          ? "Scheduled Rest Day"
                          : day.formattedShiftRange}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {canRequestUndertime && (
                    <button
                      type="button"
                      onClick={() =>
                        openModalForDate(day.dateStr, day.scheduledOut, true)
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-[11px] font-semibold text-[#1E1B4B] hover:bg-indigo-100 transition-colors cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[14px]">
                        schedule_send
                      </span>
                      Request Undertime
                    </button>
                  )}
                  <span
                    className={`rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wider ${day.statusStyle}`}
                  >
                    {day.statusLabel}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </WorkspaceCard>

      {/* My Undertime Requests List */}
      <WorkspaceCard variant="glass" className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-secondary">
              My Undertime Requests
            </p>
            <p className="text-[11px] text-slate-500">
              Track supervisor sign-off and HR verification. Available VL:{" "}
              <span className="font-semibold text-slate-700">
                {availableVlCredits.toFixed(2)} days
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => openModalForDate(todayDateStr, shiftEnd, false)}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-indigo-50 hover:text-[#1E1B4B] transition-colors"
          >
            <span className="material-symbols-outlined text-[14px]">add</span>
            New Request
          </button>
        </div>

        {undertimeRequests.length === 0 ? (
          <p className="py-3 text-center text-xs text-slate-500">
            No undertime requests filed yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {undertimeRequests.map((req) => {
              const badge = getUndertimeBadge(req);
              const offsetDays =
                req.leave_credits_deducted > 0
                  ? req.leave_credits_deducted
                  : computeLeaveOffsetDays(req.undertime_minutes);
              return (
                <div
                  key={req.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-slate-900">
                        {req.work_date}
                      </span>
                      <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-[#1E1B4B]">
                        {formatUndertimeTypeLabel(req.undertime_type)}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                        {req.deduction_mode === "leave_offset"
                          ? `VL Offset (-${offsetDays.toFixed(2)}d)`
                          : "Payroll Deduction"}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Work Window: {getEffectiveWindowLabel(req, shiftStart)} ·{" "}
                      {req.undertime_minutes} mins
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Reason: {req.reason}
                    </p>
                    {req.coverage_notes && (
                      <p className="text-[11px] text-slate-500">
                        Coverage: {req.coverage_notes}
                      </p>
                    )}
                    {req.rejection_reason && (
                      <p className="text-[11px] font-medium text-rose-600">
                        Rejection note: {req.rejection_reason}
                      </p>
                    )}
                  </div>

                  {(req.status === "pending_supervisor" || req.status === "pending_hr") && (
                    <button
                      type="button"
                      disabled={cancellingId === req.id}
                      onClick={() => handleCancel(req.id)}
                      className="self-start sm:self-center rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition-colors"
                    >
                      {cancellingId === req.id ? "Cancelling..." : "Cancel"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </WorkspaceCard>

      <ApplyUndertimeModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        initialWorkDate={modalDate}
        scheduledOut={modalScheduledOut}
        shiftStart={shiftStart}
        hasSupervisor={hasSupervisor}
        availableVlCredits={availableVlCredits}
        lockWorkDate={lockModalDate}
        onSubmitted={(created) => {
          setUndertimeRequests((prev) => [created, ...prev]);
          router.refresh();
        }}
      />
    </div>
  );
}
