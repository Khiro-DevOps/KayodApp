"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Info,
  Plus,
  Wallet,
} from "lucide-react";
import { Pagination, paginateItems, DEFAULT_PAGE_SIZE } from "@/components/ui/Pagination";
import type { LeaveRequest } from "@/lib/types";
import { LEAVE_STATUS_COLORS } from "@/lib/types";
import { formatLeaveTypeDisplayLabel } from "@/lib/leave-policy";
import {
  mergeHolidaysForYear,
  type TenantHolidayRecord,
} from "@/lib/attendance/holiday-resolver";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { cancelLeaveRequest } from "../actions";

type LeaveStatusFilter = "all" | "pending" | "approved" | "declined";

interface LeaveCreditsSummary {
  vlRemaining: number;
  slRemaining: number;
  silRemaining: number;
  hasVl: boolean;
  hasSl: boolean;
  hasSil: boolean;
}

interface EmployeeLeavesViewProps {
  leaveRequests: LeaveRequest[];
  credits: LeaveCreditsSummary;
  hasSupervisor: boolean;
  todayPhtIso: string;
  customHolidays?: TenantHolidayRecord[];
}

function isPendingLeave(status: string): boolean {
  return ["pending", "pending_supervisor", "pending_hr"].includes(status);
}

function isDeclinedLeave(status: string): boolean {
  return ["rejected", "cancelled"].includes(status);
}

function formatDateShort(d: string): string {
  return new Date(`${d}T00:00:00`).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function getApproverRoutingLabel(status: string, hasSupervisor: boolean): string {
  if (status === "pending_supervisor") return "TL → HR (Awaiting TL)";
  if (status === "pending_hr") return hasSupervisor ? "TL → HR (With HR)" : "HR";
  if (status === "pending") return hasSupervisor ? "TL → HR" : "HR";
  if (status === "approved") return hasSupervisor ? "TL → HR (Approved)" : "HR (Approved)";
  return hasSupervisor ? "TL → HR" : "HR";
}

const WEEKDAY_HEADERS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

export default function EmployeeLeavesView({
  leaveRequests,
  credits,
  hasSupervisor,
  todayPhtIso,
  customHolidays = [],
}: EmployeeLeavesViewProps) {
  const [statusFilter, setStatusFilter] = useState<LeaveStatusFilter>("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [mobileHolidaysOpen, setMobileHolidaysOpen] = useState(false);

  const handleStatusFilterChange = (nextFilter: LeaveStatusFilter) => {
    setStatusFilter(nextFilter);
    setCurrentPage(1);
  };

  const todayDate = useMemo(() => new Date(`${todayPhtIso}T00:00:00`), [todayPhtIso]);
  const [calYear, setCalYear] = useState<number>(() => todayDate.getFullYear());
  const [calMonth, setCalMonth] = useState<number>(() => todayDate.getMonth()); // 0-11

  const filteredRequests = useMemo(() => {
    return leaveRequests.filter((leave) => {
      const s = String(leave.status);
      if (statusFilter === "pending") return isPendingLeave(s);
      if (statusFilter === "approved") return s === "approved";
      if (statusFilter === "declined") return isDeclinedLeave(s);
      return true;
    });
  }, [leaveRequests, statusFilter]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let declined = 0;
    for (const l of leaveRequests) {
      const s = String(l.status);
      if (isPendingLeave(s)) pending += 1;
      else if (s === "approved") approved += 1;
      else if (isDeclinedLeave(s)) declined += 1;
    }
    return { all: leaveRequests.length, pending, approved, declined };
  }, [leaveRequests]);

  const yearHolidays = useMemo(
    () => mergeHolidaysForYear(calYear, customHolidays),
    [calYear, customHolidays]
  );
  const monthPrefix = `${calYear}-${String(calMonth + 1).padStart(2, "0")}`;

  const monthHolidays = useMemo(
    () => yearHolidays.filter((h) => h.date.startsWith(monthPrefix)),
    [yearHolidays, monthPrefix]
  );

  const upcomingHolidays = useMemo(() => {
    const all = [
      ...mergeHolidaysForYear(todayDate.getFullYear(), customHolidays),
      ...mergeHolidaysForYear(todayDate.getFullYear() + 1, customHolidays),
    ];
    return all.filter((h) => h.date >= todayPhtIso).slice(0, 4);
  }, [todayDate, todayPhtIso, customHolidays]);

  const holidayMap = useMemo(() => {
    const m = new Map<string, (typeof yearHolidays)[number]>();
    for (const h of yearHolidays) m.set(h.date, h);
    return m;
  }, [yearHolidays]);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(Date.UTC(calYear, calMonth, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(calYear, calMonth + 1, 0)).getUTCDate();
    const cells: Array<{ day: number | null; iso: string | null }> = [];
    for (let i = 0; i < firstDay; i += 1) {
      cells.push({ day: null, iso: null });
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      const iso = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      cells.push({ day: d, iso });
    }
    return cells;
  }, [calYear, calMonth]);

  const monthLabel = new Date(Date.UTC(calYear, calMonth, 1)).toLocaleDateString("en-PH", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  const handlePrevMonth = () => {
    if (calMonth === 0) {
      setCalYear((y) => y - 1);
      setCalMonth(11);
    } else {
      setCalMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (calMonth === 11) {
      setCalYear((y) => y + 1);
      setCalMonth(0);
    } else {
      setCalMonth((m) => m + 1);
    }
  };

  const creditsPanel = (
    <WorkspaceCard variant="glass" className="p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <WorkspaceIconBadge tone="indigo">
            <Wallet className="h-4 w-4" />
          </WorkspaceIconBadge>
          <div>
            <h2 className="text-sm font-bold text-[#1E1B4B]">Leave Credits</h2>
            <p className="text-[11px] text-[#5B5896]">Available balance this year</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-2xl border border-[#1E1B4B]/[0.08] bg-[#F8F9FC] p-3 text-center">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#5B5896]">
            Vacation
          </p>
          <p className="mt-1 text-xl font-extrabold text-[#1E1B4B]">
            {credits.vlRemaining}
            <span className="text-xs font-semibold text-[#5B5896]">d</span>
          </p>
        </div>
        <div className="rounded-2xl border border-[#1E1B4B]/[0.08] bg-[#F8F9FC] p-3 text-center">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#5B5896]">
            Sick
          </p>
          <p className="mt-1 text-xl font-extrabold text-[#1E1B4B]">
            {credits.slRemaining}
            <span className="text-xs font-semibold text-[#5B5896]">d</span>
          </p>
        </div>
        <div className="rounded-2xl border border-[#1E1B4B]/[0.08] bg-[#F8F9FC] p-3 text-center">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#5B5896]">
            SIL
          </p>
          <p className="mt-1 text-xl font-extrabold text-[#1E1B4B]">
            {credits.silRemaining}
            <span className="text-xs font-semibold text-[#5B5896]">d</span>
          </p>
        </div>
      </div>

      <Link
        href="/employee/leaves/new"
        className="flex lg:hidden w-full items-center justify-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2a2666]"
      >
        <Plus className="h-4 w-4" />
        Request Leave
      </Link>
    </WorkspaceCard>
  );

  const phHolidaysContent = (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={handlePrevMonth}
          className="rounded-lg p-1 text-[#5B5896] hover:bg-[#ECEAF9] hover:text-[#1E1B4B] transition-colors cursor-pointer"
          aria-label="Previous month"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-xs font-bold text-[#1E1B4B]">{monthLabel}</span>
        <button
          type="button"
          onClick={handleNextMonth}
          className="rounded-lg p-1 text-[#5B5896] hover:bg-[#ECEAF9] hover:text-[#1E1B4B] transition-colors cursor-pointer"
          aria-label="Next month"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAY_HEADERS.map((wd) => (
          <span key={wd} className="text-[10px] font-bold text-[#5B5896] py-1">
            {wd}
          </span>
        ))}
        {calendarCells.map((cell, idx) => {
          if (!cell.day || !cell.iso) {
            return <div key={`empty-${idx}`} className="h-7" />;
          }
          const holiday = holidayMap.get(cell.iso);
          const isToday = cell.iso === todayPhtIso;
          const isCutoff = cell.day === 15 || cell.day === 30;
          return (
            <div
              key={cell.iso}
              title={
                holiday
                  ? `${holiday.name} (${
                      holiday.category === "double_regular"
                        ? "Double Holiday"
                        : holiday.category === "regular"
                          ? "Regular Holiday"
                          : holiday.category === "special_working"
                            ? "Special Working"
                            : "Special Non-Working"
                    })`
                  : isCutoff
                    ? "Semi-Monthly Payroll Cutoff"
                    : undefined
              }
              className={`flex h-7 items-center justify-center rounded-lg text-[11px] font-semibold transition-colors ${
                isToday
                  ? "bg-[#1E1B4B] text-white"
                  : holiday?.category === "double_regular"
                    ? "bg-purple-100 text-purple-900 border border-purple-300"
                    : holiday?.category === "regular"
                      ? "bg-rose-100 text-rose-800 border border-rose-200"
                      : holiday?.category === "special_non_working"
                        ? "bg-amber-100 text-amber-800 border border-amber-200"
                        : holiday?.category === "special_working"
                          ? "bg-sky-100 text-sky-800 border border-sky-200"
                          : isCutoff
                            ? "bg-[#ECEAF9] text-[#1E1B4B]"
                            : "text-[#1E1B4B]/80"
              }`}
            >
              {cell.day}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[10px] font-medium text-[#5B5896] border-t border-[#1E1B4B]/[0.06] pt-2.5">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-rose-200 border border-rose-300" />
          Regular
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-amber-200 border border-amber-300" />
          Special
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-[#ECEAF9]" />
          Cutoff (15/30)
        </span>
      </div>

      <div className="space-y-1.5">
        <p className="text-[10px] font-bold uppercase tracking-wider text-[#5B5896]">
          {monthHolidays.length > 0 ? "Holidays This Month" : "Upcoming PH Holidays"}
        </p>
        {(monthHolidays.length > 0 ? monthHolidays : upcomingHolidays).map((h) => (
          <div
            key={`${h.date}-${h.name}`}
            className="flex items-center justify-between gap-2 rounded-xl border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] px-3 py-2 text-xs"
          >
            <div className="min-w-0">
              <p className="font-semibold text-[#1E1B4B] truncate">{h.name}</p>
              <p className="text-[10px] text-[#5B5896]">{formatDateShort(h.date)}</p>
            </div>
            <span
              className={`whitespace-nowrap shrink-0 inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${
                h.category === "double_regular"
                  ? "bg-purple-50 text-purple-800 border border-purple-200"
                  : h.category === "regular"
                    ? "bg-rose-50 text-rose-700 border border-rose-200"
                    : h.category === "special_working"
                      ? "bg-sky-50 text-sky-700 border border-sky-200"
                      : "bg-amber-50 text-amber-800 border border-amber-200"
              }`}
            >
              {h.category === "double_regular"
                ? "Double"
                : h.category === "regular"
                  ? "Regular"
                  : h.category === "special_working"
                    ? "Special Working"
                    : "Special"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );

  const paginatedRequests = useMemo(
    () => paginateItems(filteredRequests, currentPage, DEFAULT_PAGE_SIZE),
    [filteredRequests, currentPage]
  );

  return (
    <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-12 min-w-0 items-start">
      {/* Left (Desktop lg:col-span-8): Leave Credits + Leave Request History + Policy Summary */}
      <div className="lg:col-span-8 space-y-6 min-w-0">
        {creditsPanel}

        <WorkspaceCard variant="glass" className="p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <WorkspaceIconBadge tone="indigo">
                <ClipboardList className="h-4 w-4" />
              </WorkspaceIconBadge>
              <div>
                <h2 className="text-sm font-bold text-[#1E1B4B]">Leave Request History</h2>
                <p className="text-[11px] text-[#5B5896]">
                  Track approval routing, durations, and pending requests
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: "all", label: `All (${counts.all})` },
                  { key: "pending", label: `Pending (${counts.pending})` },
                  { key: "approved", label: `Approved (${counts.approved})` },
                  { key: "declined", label: `Declined (${counts.declined})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => handleStatusFilterChange(tab.key)}
                  className={`whitespace-nowrap shrink-0 inline-flex items-center rounded-xl px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                    statusFilter === tab.key
                      ? "bg-[#1E1B4B] text-white"
                      : "border border-[#1E1B4B]/10 bg-white text-[#5B5896] hover:text-[#1E1B4B]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredRequests.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#1E1B4B]/15 bg-[#F8F9FC] p-8 text-center">
              <p className="text-sm font-semibold text-[#1E1B4B]">
                {statusFilter === "all"
                  ? "No leave requests yet"
                  : `No ${statusFilter} leave requests`}
              </p>
              <p className="mt-1 text-xs text-[#5B5896]">
                {statusFilter === "all"
                  ? "File a leave request to see your history and approval progress here."
                  : "Try switching status filters above."}
              </p>
              {statusFilter === "all" && (
                <Link
                  href="/employee/leaves/new"
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  File your first leave
                </Link>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-3">
                {paginatedRequests.map((leave) => {
                  const statusStr = String(leave.status);
                  const pending = isPendingLeave(statusStr);
                  const durationDays = Number(leave.total_days ?? 0);
                  const durationLabel =
                    durationDays === 0.5
                      ? "0.5 day (Half-day)"
                      : `${durationDays} day${durationDays !== 1 ? "s" : ""}`;

                  return (
                    <div
                      key={leave.id}
                      className="rounded-2xl border border-[#1E1B4B]/[0.08] bg-[#F8F9FC] p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-sm font-bold text-[#1E1B4B]">
                            {formatLeaveTypeDisplayLabel(leave.leave_type)}
                          </p>
                          <p className="text-xs text-[#5B5896] font-medium">
                            {formatDateShort(leave.start_date)} – {formatDateShort(leave.end_date)} ·{" "}
                            {durationLabel}
                          </p>
                          <p className="text-[11px] text-[#5B5896]">
                            Routing: {getApproverRoutingLabel(statusStr, hasSupervisor)}
                          </p>
                        </div>

                        <span
                          className={`whitespace-nowrap shrink-0 inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wider ${
                            LEAVE_STATUS_COLORS[leave.status] ?? "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {statusStr.replace(/_/g, " ")}
                        </span>
                      </div>

                      {leave.reason && (
                        <p className="rounded-xl bg-white border border-[#1E1B4B]/[0.06] px-3 py-2 text-xs text-[#5B5896]">
                          {leave.reason}
                        </p>
                      )}

                      {leave.hr_remarks && (
                        <p className="border-l-2 border-[#1E1B4B]/25 pl-3 text-xs italic text-[#5B5896]">
                          Remarks: {leave.hr_remarks}
                        </p>
                      )}

                      {pending && (
                        <div className="flex justify-end pt-1">
                          <form action={cancelLeaveRequest}>
                            <input type="hidden" name="leave_id" value={leave.id} />
                            <button
                              type="submit"
                              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer"
                            >
                              Cancel Request
                            </button>
                          </form>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <Pagination
                currentPage={currentPage}
                totalItems={filteredRequests.length}
                pageSize={DEFAULT_PAGE_SIZE}
                onPageChange={setCurrentPage}
                itemLabel="leave requests"
              />
            </>
          )}
        </WorkspaceCard>

        {/* Compact Leave Filing Guidelines & Policy Summary */}
        <WorkspaceCard variant="glass" className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2.5">
            <WorkspaceIconBadge tone="indigo">
              <Info className="h-4 w-4" />
            </WorkspaceIconBadge>
            <div>
              <h2 className="text-sm font-bold text-[#1E1B4B]">Leave Filing Guidelines</h2>
              <p className="text-[11px] text-[#5B5896]">Standard approval &amp; cutoff rules</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 text-xs">
            <div className="rounded-xl border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] p-3">
              <p className="font-bold text-[#1E1B4B]">Vacation Leave (VL)</p>
              <p className="mt-0.5 text-[11px] text-[#5B5896]">File at least 3 working days ahead for planned time off.</p>
            </div>
            <div className="rounded-xl border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] p-3">
              <p className="font-bold text-[#1E1B4B]">Sick Leave (SL)</p>
              <p className="mt-0.5 text-[11px] text-[#5B5896]">Notify your Team Lead before shift start; med cert for 2+ days.</p>
            </div>
            <div className="rounded-xl border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] p-3">
              <p className="font-bold text-[#1E1B4B]">Approval Routing</p>
              <p className="mt-0.5 text-[11px] text-[#5B5896]">
                {hasSupervisor ? "Reviewed by your Team Lead first, then finalized by HR." : "Reviewed and finalized directly by HR."}
              </p>
            </div>
          </div>
        </WorkspaceCard>
      </div>

      {/* Right (Desktop lg:col-span-4): PH Holidays Mini-Calendar */}
      <div className="lg:col-span-4 space-y-6 min-w-0">

        {/* Desktop PH Holidays & Cutoff Mini-Calendar */}
        <WorkspaceCard variant="glass" className="hidden lg:block p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <WorkspaceIconBadge tone="indigo">
              <CalendarDays className="h-4 w-4" />
            </WorkspaceIconBadge>
            <div>
              <h2 className="text-sm font-bold text-[#1E1B4B]">PH Holidays &amp; Cutoffs</h2>
              <p className="text-[11px] text-[#5B5896]">DOLE Regular &amp; Special days</p>
            </div>
          </div>
          {phHolidaysContent}
        </WorkspaceCard>

        {/* Mobile Collapsible PH Holidays Strip */}
        <WorkspaceCard variant="glass" className="lg:hidden p-4 space-y-3">
          <button
            type="button"
            onClick={() => setMobileHolidaysOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <WorkspaceIconBadge tone="indigo">
                <CalendarDays className="h-4 w-4" />
              </WorkspaceIconBadge>
              <div>
                <h2 className="text-sm font-bold text-[#1E1B4B]">PH Holidays &amp; Cutoffs</h2>
                <p className="text-[11px] text-[#5B5896]">
                  {upcomingHolidays[0]
                    ? `Next: ${upcomingHolidays[0].name} (${formatDateShort(upcomingHolidays[0].date)})`
                    : "View DOLE holidays"}
                </p>
              </div>
            </div>
            {mobileHolidaysOpen ? (
              <ChevronUp className="h-4 w-4 text-[#5B5896]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[#5B5896]" />
            )}
          </button>
          {mobileHolidaysOpen && phHolidaysContent}
        </WorkspaceCard>
      </div>
    </div>
  );
}
