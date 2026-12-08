"use client";

import { useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  X,
} from "lucide-react";
import {
  getDoleMultiplierPreview,
  mergeHolidaysForYear,
  type TenantHolidayRecord,
  type TenantHolidayType,
} from "@/lib/attendance/holiday-resolver";
import { getPhilippineHolidaysForYear } from "@/lib/ph-holidays";
import {
  deleteTenantHolidayAction,
  upsertTenantHolidayAction,
} from "../holiday-actions";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";

interface HolidayCalendarDrawerProps {
  open: boolean;
  onClose: () => void;
  initialHolidays: TenantHolidayRecord[];
  todayPhtIso: string;
  canManageHolidays?: boolean;
}

const WEEKDAY_HEADERS = ["SU", "M", "T", "W", "TH", "F", "SA"];

const HOLIDAY_TYPE_OPTIONS: Array<{
  value: TenantHolidayType;
  label: string;
  description: string;
}> = [
  {
    value: "REGULAR_HOLIDAY",
    label: "Regular Holiday",
    description: "2.00× regular · 2.60× rest day",
  },
  {
    value: "SPECIAL_NON_WORKING",
    label: "Special Non-Working Holiday",
    description: "1.30× regular · 1.50× rest day",
  },
  {
    value: "SPECIAL_WORKING",
    label: "Special Working Day",
    description: "1.00× regular · 1.30× rest day",
  },
  {
    value: "DOUBLE_HOLIDAY",
    label: "Double Holiday",
    description: "3.00× regular · 3.90× rest day",
  },
];

function formatDateReadable(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00+08:00`).toLocaleDateString(
    "en-PH",
    {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "Asia/Manila",
    }
  );
}

export default function HolidayCalendarDrawer({
  open,
  onClose,
  initialHolidays,
  todayPhtIso,
  canManageHolidays = false,
}: HolidayCalendarDrawerProps) {
  const [customHolidays, setCustomHolidays] =
    useState<TenantHolidayRecord[]>(initialHolidays);

  const todayDate = useMemo(
    () => new Date(`${todayPhtIso}T12:00:00+08:00`),
    [todayPhtIso]
  );
  const [calYear, setCalYear] = useState<number>(() => todayDate.getFullYear());
  const [calMonth, setCalMonth] = useState<number>(() => todayDate.getMonth());

  // Form modal state
  const [isFormModalOpen, setIsFormModalOpen] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [holidayDate, setHolidayDate] = useState<string>(todayPhtIso);
  const [name, setName] = useState<string>("");
  const [holidayType, setHolidayType] =
    useState<TenantHolidayType>("REGULAR_HOLIDAY");
  const [isRecurringAnnual, setIsRecurringAnnual] = useState<boolean>(false);
  const [proclamationRef, setProclamationRef] = useState<string>("");

  const [feedback, setFeedback] = useState<{
    kind: "success" | "warning" | "error";
    message: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const mergedYearHolidays = useMemo(
    () => mergeHolidaysForYear(calYear, customHolidays),
    [calYear, customHolidays]
  );

  const monthPrefix = `${calYear}-${String(calMonth + 1).padStart(2, "0")}`;
  const monthHolidays = useMemo(
    () => mergedYearHolidays.filter((h) => h.date.startsWith(monthPrefix)),
    [mergedYearHolidays, monthPrefix]
  );

  const holidayMap = useMemo(() => {
    const map = new Map<string, (typeof mergedYearHolidays)[number]>();
    for (const h of mergedYearHolidays) {
      map.set(h.date, h);
    }
    return map;
  }, [mergedYearHolidays]);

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

  const monthLabel = new Date(Date.UTC(calYear, calMonth, 1)).toLocaleDateString(
    "en-PH",
    {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }
  );

  // Check if selected holidayDate overlaps with a statutory PH holiday
  const statutoryOverlap = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(holidayDate)) return null;
    const yr = Number.parseInt(holidayDate.slice(0, 4), 10);
    if (!Number.isFinite(yr)) return null;
    return (
      getPhilippineHolidaysForYear(yr).find((h) => h.date === holidayDate) ??
      null
    );
  }, [holidayDate]);

  const multiplierPreview = useMemo(
    () => getDoleMultiplierPreview(holidayType),
    [holidayType]
  );

  const resetForm = (nextDate = todayPhtIso) => {
    setEditingId(null);
    setHolidayDate(nextDate);
    setName("");
    setHolidayType("REGULAR_HOLIDAY");
    setIsRecurringAnnual(false);
    setProclamationRef("");
  };

  const handleOpenAddModal = () => {
    resetForm(holidayDate || todayPhtIso);
    setIsFormModalOpen(true);
  };

  const handleStartEdit = (record: TenantHolidayRecord) => {
    setEditingId(record.id ?? null);
    setHolidayDate(record.holiday_date.slice(0, 10));
    setName(record.name);
    setHolidayType(record.holiday_type);
    setIsRecurringAnnual(record.is_recurring_annual);
    setProclamationRef(record.proclamation_ref ?? "");
    setFeedback(null);
    setIsFormModalOpen(true);
  };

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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    startTransition(async () => {
      const res = await upsertTenantHolidayAction({
        id: editingId ?? undefined,
        holidayDate,
        name,
        holidayType,
        isRecurringAnnual,
        proclamationRef: proclamationRef || null,
      });

      if (!res.success) {
        setFeedback({ kind: "error", message: res.error });
        return;
      }

      setCustomHolidays((prev) => {
        const filtered = prev.filter((item) => item.id !== res.holiday.id);
        return [...filtered, res.holiday].sort((a, b) =>
          a.holiday_date.localeCompare(b.holiday_date)
        );
      });

      const savedYear = Number.parseInt(res.holiday.holiday_date.slice(0, 4), 10);
      const savedMonth = Number.parseInt(res.holiday.holiday_date.slice(5, 7), 10) - 1;
      if (Number.isFinite(savedYear) && Number.isFinite(savedMonth)) {
        setCalYear(savedYear);
        setCalMonth(savedMonth);
      }

      if (res.recomputeResult.skippedFinalized && res.recomputeResult.warning) {
        setFeedback({
          kind: "warning",
          message: `Holiday saved. ${res.recomputeResult.warning}`,
        });
      } else if (res.recomputeResult.recomputedCount > 0) {
        setFeedback({
          kind: "success",
          message: `Holiday saved and retroactively recomputed ${res.recomputeResult.recomputedCount} completed attendance shift(s).`,
        });
      } else {
        setFeedback({
          kind: "success",
          message: editingId
            ? "Custom holiday updated."
            : "Custom holiday added to company calendar.",
        });
      }

      resetForm(res.holiday.holiday_date.slice(0, 10));
      setIsFormModalOpen(false);
    });
  };

  const handleDelete = (id: string) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await deleteTenantHolidayAction(id);
      if (!res.success) {
        setFeedback({ kind: "error", message: res.error });
        return;
      }

      setCustomHolidays((prev) => prev.filter((item) => item.id !== id));
      if (editingId === id) {
        resetForm();
      }

      if (res.recomputeResult.skippedFinalized && res.recomputeResult.warning) {
        setFeedback({
          kind: "warning",
          message: `Holiday removed. ${res.recomputeResult.warning}`,
        });
      } else if (res.recomputeResult.recomputedCount > 0) {
        setFeedback({
          kind: "success",
          message: `Holiday removed and retroactively recomputed ${res.recomputeResult.recomputedCount} completed attendance shift(s).`,
        });
      } else {
        setFeedback({
          kind: "success",
          message: "Custom holiday removed.",
        });
      }
    });
  };

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[80] flex justify-end bg-[#1E1B4B]/30 backdrop-blur-[2px]">
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-label="Company Holiday Calendar"
        className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-[#E6E4F0] bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E6E4F0] bg-white px-6 py-4 text-[#1E1B4B]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#ECEAF9] text-[#1E1B4B]">
              <CalendarDays className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold tracking-tight truncate">
                Holiday Calendar
              </h2>
              <p className="text-xs text-[#5B5896] truncate">
                PH statutory &amp; custom holidays
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {canManageHolidays ? (
              <button
                type="button"
                onClick={handleOpenAddModal}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1E1B4B] px-3.5 py-1.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#2a2666] cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Holiday</span>
              </button>
            ) : (
              <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold text-[#1E1B4B] whitespace-nowrap">
                Read-Only View · Managed by HR Admin &amp; Generalist
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Holiday Calendar"
              className="rounded-lg p-1.5 text-[#5B5896] transition-colors hover:bg-[#ECEAF9] hover:text-[#1E1B4B] cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {feedback && (
            <div
              className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs font-medium ${
                feedback.kind === "warning"
                  ? "border-amber-300 bg-amber-50 text-amber-900"
                  : feedback.kind === "error"
                    ? "border-rose-300 bg-rose-50 text-rose-800"
                    : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              {feedback.kind === "warning" || feedback.kind === "error" ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{feedback.message}</span>
            </div>
          )}

          {/* Monthly Interactive Calendar */}
          <div className="rounded-2xl border border-[#E6E4F0] bg-[#F7F6FC] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="rounded-lg p-1.5 text-[#5B5896] transition-colors hover:bg-[#ECEAF9] hover:text-[#1E1B4B] cursor-pointer"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-sm font-bold text-[#1E1B4B]">
                {monthLabel}
              </span>
              <button
                type="button"
                onClick={handleNextMonth}
                className="rounded-lg p-1.5 text-[#5B5896] transition-colors hover:bg-[#ECEAF9] hover:text-[#1E1B4B] cursor-pointer"
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center">
              {WEEKDAY_HEADERS.map((wd) => (
                <span
                  key={wd}
                  className="py-1 text-[10px] font-bold uppercase tracking-wider text-[#1E1B4B]"
                >
                  {wd}
                </span>
              ))}
              {calendarCells.map((cell, idx) => {
                if (!cell.day || !cell.iso) {
                  return <div key={`empty-${idx}`} className="h-8" />;
                }
                const hol = holidayMap.get(cell.iso);
                const isSelected = cell.iso === holidayDate;
                const isToday = cell.iso === todayPhtIso;
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onClick={() => {
                      setHolidayDate(cell.iso!);
                      setFeedback(null);
                    }}
                    title={
                      hol
                        ? `${hol.name} (${hol.holidayType.replace(/_/g, " ")})`
                        : cell.iso
                    }
                    className={`relative flex h-8 items-center justify-center rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      isSelected
                        ? "ring-2 ring-[#1E1B4B] ring-offset-1 bg-[#1E1B4B] text-white"
                        : hol?.category === "double_regular"
                          ? "bg-purple-100 text-purple-900 border border-purple-300 hover:bg-purple-200"
                          : hol?.category === "regular"
                            ? "bg-rose-100 text-rose-800 border border-rose-200 hover:bg-rose-200"
                            : hol?.category === "special_non_working"
                              ? "bg-amber-100 text-amber-800 border border-amber-200 hover:bg-amber-200"
                              : hol?.category === "special_working"
                                ? "bg-sky-100 text-sky-800 border border-sky-200 hover:bg-sky-200"
                                : isToday
                                  ? "bg-[#ECEAF9] text-[#1E1B4B] font-bold"
                                  : "bg-white text-[#1E1B4B]/80 border border-transparent hover:border-[#E6E4F0]"
                    }`}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>

            {/* Legend */}
            <div className="flex flex-wrap items-center gap-3 border-t border-[#E6E4F0] pt-2.5 text-[10px] font-semibold text-[#5B5896]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm border border-rose-300 bg-rose-200" />
                Regular (2.00×)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm border border-amber-300 bg-amber-200" />
                Special NW (1.30×)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm border border-sky-300 bg-sky-200" />
                Special Working (1.00×)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm border border-purple-300 bg-purple-200" />
                Double (3.00×)
              </span>
            </div>

            {/* Holidays in active month */}
            <div className="space-y-1.5 pt-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#5B5896]">
                Holidays in {monthLabel}
              </p>
              {monthHolidays.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#E6E4F0] bg-white px-3 py-2.5 text-xs text-[#5B5896]">
                  No statutory or custom holidays this month.
                </p>
              ) : (
                monthHolidays.map((h) => {
                  const customRecord = h.customHolidayId
                    ? customHolidays.find((c) => c.id === h.customHolidayId)
                    : undefined;
                  return (
                    <div
                      key={`${h.date}-${h.name}`}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#E6E4F0] bg-white px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate font-semibold text-[#1E1B4B]">
                            {h.name}
                          </p>
                          {h.isRecurringAnnual && (
                            <span
                              title="Repeats annually"
                              className="inline-flex items-center gap-0.5 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700"
                            >
                              <Repeat className="h-2.5 w-2.5" />
                              Annual
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#5B5896]">
                          {formatDateReadable(h.date)}
                          {h.proclamationRef ? ` · ${h.proclamationRef}` : ""}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            h.source === "statutory"
                              ? "bg-slate-100 text-slate-700 border border-slate-200"
                              : h.source === "stacked"
                                ? "bg-purple-50 text-purple-800 border border-purple-200"
                                : "bg-indigo-50 text-indigo-700 border border-indigo-200"
                          }`}
                        >
                          {h.source === "statutory"
                            ? "PH Statutory"
                            : h.source === "stacked"
                              ? "Double Stacked"
                              : "Company"}
                        </span>

                        {canManageHolidays && customRecord && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleStartEdit(customRecord)}
                              aria-label={`Edit ${customRecord.name}`}
                              className="rounded-lg p-1 text-[#5B5896] hover:bg-[#ECEAF9] hover:text-[#1E1B4B] cursor-pointer"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() =>
                                customRecord.id && handleDelete(customRecord.id)
                              }
                              aria-label={`Delete ${customRecord.name}`}
                              className="rounded-lg p-1 text-rose-500 hover:bg-rose-50 hover:text-rose-700 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </aside>

      {/* Add / Edit Custom Holiday Pop-up Modal */}
      {canManageHolidays && isFormModalOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[#1E1B4B]/40 p-4 backdrop-blur-[2px]">
          <div
            className="fixed inset-0"
            onClick={() => setIsFormModalOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label={editingId ? "Edit Custom Holiday" : "Add Custom Holiday"}
            className="relative z-10 w-full max-w-md rounded-2xl border border-[#E6E4F0] bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E6E4F0] px-5 py-4">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#ECEAF9] text-[#1E1B4B]">
                  <CalendarDays className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#1E1B4B]">
                    {editingId ? "Edit Custom Holiday" : "Add Custom Holiday"}
                  </h3>
                  <p className="text-[11px] text-[#5B5896]">
                    Applies across company attendance &amp; payroll
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsFormModalOpen(false)}
                aria-label="Close holiday modal"
                className="rounded-lg p-1.5 text-[#5B5896] transition-colors hover:bg-[#ECEAF9] hover:text-[#1E1B4B] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1E1B4B]">
                    Holiday Date
                  </label>
                  <input
                    type="date"
                    required
                    value={holidayDate}
                    onChange={(e) => setHolidayDate(e.target.value)}
                    className="w-full rounded-xl border border-[#E6E4F0] bg-[#F7F6FC] px-3 py-2 text-xs font-medium text-[#1E1B4B] outline-none focus:border-[#1E1B4B] focus:bg-white"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1E1B4B]">
                    Holiday Type
                  </label>
                  <WorkspaceSelect
                    options={HOLIDAY_TYPE_OPTIONS}
                    value={holidayType}
                    onChange={(val) => setHolidayType(val as TenantHolidayType)}
                    ariaLabel="Holiday Type"
                    triggerClassName="!rounded-xl !border-[#E6E4F0] !bg-[#F7F6FC] !px-3 !py-2 !text-xs !font-medium"
                  />
                </div>
              </div>

              {/* Live DOLE multiplier preview */}
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 px-3 py-2 text-[11px] font-medium text-[#1E1B4B]">
                DOLE Rate Preview:{" "}
                <span className="font-bold">{multiplierPreview.label}</span> · OT{" "}
                <span className="font-bold">
                  {multiplierPreview.ot.toFixed(2)}×
                </span>
              </div>

              {/* Overlap hint when statutory holiday already falls on holidayDate */}
              {statutoryOverlap && (
                <div className="flex items-start gap-2 rounded-xl border border-purple-200 bg-purple-50 px-3 py-2.5 text-[11px] text-purple-900">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-purple-700" />
                  <div>
                    <span className="font-bold">
                      Overlap with PH Statutory Holiday ({statutoryOverlap.name}):
                    </span>{" "}
                    {statutoryOverlap.category === "regular" &&
                    holidayType === "REGULAR_HOLIDAY"
                      ? "Adding a Regular Holiday here will auto-stack into a Double Holiday (3.00× regular / 3.90× rest day)."
                      : holidayType === "DOUBLE_HOLIDAY"
                        ? "This date will be treated as a Double Holiday (3.00× regular / 3.90× rest day)."
                        : statutoryOverlap.category === "regular"
                          ? "Statutory Regular Holiday (2.00×) remains the governing DOLE rate."
                          : "The higher DOLE holiday rate will apply automatically."}
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#1E1B4B]">
                  Holiday Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Company Founding Day or Local Fiesta"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-[#E6E4F0] bg-[#F7F6FC] px-3 py-2 text-xs font-medium text-[#1E1B4B] placeholder:text-[#5B5896]/60 outline-none focus:border-[#1E1B4B] focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-center">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1E1B4B]">
                    Proclamation / Ref (optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g., Proc. No. 1234"
                    value={proclamationRef}
                    onChange={(e) => setProclamationRef(e.target.value)}
                    className="w-full rounded-xl border border-[#E6E4F0] bg-[#F7F6FC] px-3 py-2 text-xs font-medium text-[#1E1B4B] placeholder:text-[#5B5896]/60 outline-none focus:border-[#1E1B4B] focus:bg-white"
                  />
                </div>

                <label className="mt-4 flex items-center gap-2 text-xs font-semibold text-[#1E1B4B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isRecurringAnnual}
                    onChange={(e) => setIsRecurringAnnual(e.target.checked)}
                    className="h-4 w-4 rounded border-[#E6E4F0] text-[#1E1B4B] focus:ring-[#1E1B4B]"
                  />
                  <span>Repeat Annually (MM-DD)</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#E6E4F0] pt-4">
                <button
                  type="button"
                  onClick={() => setIsFormModalOpen(false)}
                  className="rounded-xl border border-[#E6E4F0] bg-white px-4 py-2 text-xs font-semibold text-[#5B5896] transition-colors hover:bg-[#F7F6FC] hover:text-[#1E1B4B] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#2a2666] disabled:opacity-50 cursor-pointer"
                >
                  {isPending
                    ? "Saving & recomputing..."
                    : editingId
                      ? "Update Holiday"
                      : "Save Holiday"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
}
