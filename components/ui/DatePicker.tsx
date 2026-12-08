"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";

export interface DatePickerProps {
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  id?: string;
  min?: string;
  max?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  triggerClassName?: string;
  ariaLabel?: string;
  align?: "left" | "right";
  popoverMode?: "portal" | "inline";
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const POPOVER_WIDTH = 296;
const POPOVER_ESTIMATED_HEIGHT = 352;

function parseIsoDate(raw?: string): { year: number; month: number; day: number } | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 10);
  if (!ISO_DATE_RE.test(trimmed)) return null;
  const [y, m, d] = trimmed.split("-").map((n) => Number.parseInt(n, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { year: y, month: m - 1, day: d };
}

function toIsoDate(year: number, monthIndex: number, day: number): string {
  const y = String(year).padStart(4, "0");
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getTodayIso(): string {
  const now = new Date();
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

function formatDisplayDate(iso?: string): string | null {
  const parsed = parseIsoDate(iso);
  if (!parsed) return null;
  return `${MONTHS_SHORT[parsed.month]} ${parsed.day}, ${parsed.year}`;
}

interface CalendarCell {
  iso: string;
  day: number;
  inCurrentMonth: boolean;
}

function buildMonthGrid(year: number, monthIndex: number): CalendarCell[] {
  const firstDayOfWeek = new Date(year, monthIndex, 1).getDay();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const daysInPrevMonth = new Date(year, monthIndex, 0).getDate();

  const cells: CalendarCell[] = [];

  // Leading days from previous month
  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    const day = daysInPrevMonth - i;
    const prevDate = new Date(year, monthIndex - 1, day);
    cells.push({
      iso: toIsoDate(prevDate.getFullYear(), prevDate.getMonth(), prevDate.getDate()),
      day,
      inCurrentMonth: false,
    });
  }

  // Current month days
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      iso: toIsoDate(year, monthIndex, day),
      day,
      inCurrentMonth: true,
    });
  }

  // Trailing days from next month to complete 6 rows (42 cells) or 5 rows (35 cells)
  const targetLength = cells.length <= 35 ? 35 : 42;
  let nextDay = 1;
  while (cells.length < targetLength) {
    const nextDate = new Date(year, monthIndex + 1, nextDay);
    cells.push({
      iso: toIsoDate(nextDate.getFullYear(), nextDate.getMonth(), nextDate.getDate()),
      day: nextDay,
      inCurrentMonth: false,
    });
    nextDay += 1;
  }

  return cells;
}

export function DatePicker({
  value,
  defaultValue,
  onChange,
  name,
  id,
  min,
  max,
  placeholder = "Select date",
  disabled = false,
  required = false,
  className = "",
  triggerClassName = "",
  ariaLabel,
  align = "left",
  popoverMode = "portal",
}: DatePickerProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState<string>(defaultValue ?? "");
  const currentValue = isControlled ? value : internalValue;

  const todayIso = useMemo(() => getTodayIso(), []);
  const minIso = useMemo(() => (parseIsoDate(min) ? min!.trim().slice(0, 10) : null), [min]);
  const maxIso = useMemo(() => (parseIsoDate(max) ? max!.trim().slice(0, 10) : null), [max]);

  const initialAnchor = useMemo(() => {
    const parsed = parseIsoDate(currentValue) ?? parseIsoDate(todayIso);
    if (parsed) return { year: parsed.year, month: parsed.month };
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  }, [currentValue, todayIso]);

  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"days" | "months" | "years">("days");
  const [viewYear, setViewYear] = useState<number>(initialAnchor.year);
  const [viewMonth, setViewMonth] = useState<number>(initialAnchor.month);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number } | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const updatePosition = useCallback(() => {
    if (popoverMode === "inline") return;
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward =
      spaceBelow < POPOVER_ESTIMATED_HEIGHT && rect.top > POPOVER_ESTIMATED_HEIGHT;

    const top = openUpward
      ? Math.max(8, rect.top - POPOVER_ESTIMATED_HEIGHT - 8)
      : Math.min(window.innerHeight - POPOVER_ESTIMATED_HEIGHT - 8, rect.bottom + 8);

    const rawLeft = align === "right" ? rect.right - POPOVER_WIDTH : rect.left;
    const maxLeft = Math.max(8, window.innerWidth - POPOVER_WIDTH - 8);
    const left = Math.min(Math.max(8, rawLeft), maxLeft);

    setPopoverPos({ top, left });
  }, [align, popoverMode]);

  useEffect(() => {
    if (!open) return;

    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleScrollOrResize = () => updatePosition();

    document.addEventListener("mousedown", handleOutsideClick);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);

    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
    };
  }, [open, updatePosition]);

  const isDateDisabled = useCallback(
    (iso: string) => {
      if (minIso && iso < minIso) return true;
      if (maxIso && iso > maxIso) return true;
      return false;
    },
    [minIso, maxIso]
  );

  const commitValue = (next: string) => {
    if (!isControlled) {
      setInternalValue(next);
    }
    onChange?.(next);
  };

  const handleOpenToggle = () => {
    if (disabled) return;
    if (!open) {
      const anchor = parseIsoDate(currentValue) ?? parseIsoDate(minIso ?? undefined) ?? parseIsoDate(todayIso);
      if (anchor) {
        setViewYear(anchor.year);
        setViewMonth(anchor.month);
      }
      setViewMode("days");
      updatePosition();
    }
    setOpen((prev) => !prev);
  };

  const handleSelectDate = (iso: string) => {
    if (isDateDisabled(iso)) return;
    commitValue(iso);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handlePrev = () => {
    if (viewMode === "days") {
      if (viewMonth === 0) {
        setViewMonth(11);
        setViewYear((y) => y - 1);
      } else {
        setViewMonth((m) => m - 1);
      }
    } else if (viewMode === "months") {
      setViewYear((y) => y - 1);
    } else {
      setViewYear((y) => y - 12);
    }
  };

  const handleNext = () => {
    if (viewMode === "days") {
      if (viewMonth === 11) {
        setViewMonth(0);
        setViewYear((y) => y + 1);
      } else {
        setViewMonth((m) => m + 1);
      }
    } else if (viewMode === "months") {
      setViewYear((y) => y + 1);
    } else {
      setViewYear((y) => y + 12);
    }
  };

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const displayLabel = formatDisplayDate(currentValue);
  const yearGridStart = Math.floor(viewYear / 12) * 12;
  const yearGrid = useMemo(
    () => Array.from({ length: 12 }, (_, idx) => yearGridStart + idx),
    [yearGridStart]
  );

  const todayDisabled = isDateDisabled(todayIso);

  const calendarPanel = (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Choose date"
      onClick={(e) => e.stopPropagation()}
      style={
        popoverMode === "portal" && popoverPos
          ? {
              position: "fixed",
              top: popoverPos.top,
              left: popoverPos.left,
              width: POPOVER_WIDTH,
            }
          : undefined
      }
      className={
        popoverMode === "inline"
          ? "mt-2 w-full rounded-[20px] border border-[#1E1B4B]/10 bg-white p-3.5 shadow-[0_12px_32px_-10px_rgba(30,27,75,0.14)] select-none"
          : "z-[120] rounded-[20px] border border-[#1E1B4B]/10 bg-white p-3.5 shadow-[0_20px_48px_-12px_rgba(30,27,75,0.22)] select-none"
      }
    >
      {/* Header */}
      <div className="mb-3 flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() =>
            setViewMode((mode) =>
              mode === "days" ? "months" : mode === "months" ? "years" : "days"
            )
          }
          className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-sm font-bold text-[#1E1B4B] hover:bg-[#F5F6FB] transition-colors cursor-pointer"
        >
          <span>
            {viewMode === "days"
              ? `${MONTHS[viewMonth]} ${viewYear}`
              : viewMode === "months"
                ? String(viewYear)
                : `${yearGridStart} – ${yearGridStart + 11}`}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 text-[#5B5896] transition-transform ${
              viewMode !== "days" ? "rotate-180 text-[#1E1B4B]" : ""
            }`}
          />
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handlePrev}
            aria-label="Previous"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-[#5B5896] hover:bg-[#ECEAF9] hover:text-[#1E1B4B] transition-colors cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleNext}
            aria-label="Next"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-[#5B5896] hover:bg-[#ECEAF9] hover:text-[#1E1B4B] transition-colors cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {viewMode === "days" && (
        <>
          {/* Weekday headers */}
          <div className="mb-1.5 grid grid-cols-7 text-center">
            {WEEKDAYS.map((day) => (
              <span
                key={day}
                className="py-1 text-[11px] font-bold uppercase tracking-wider text-[#5B5896]"
              >
                {day}
              </span>
            ))}
          </div>

          {/* Day grid */}
          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell) => {
              const isSelected = cell.iso === currentValue;
              const isToday = cell.iso === todayIso;
              const cellDisabled = isDateDisabled(cell.iso);

              return (
                <button
                  key={cell.iso}
                  type="button"
                  disabled={cellDisabled}
                  onClick={() => handleSelectDate(cell.iso)}
                  className={`flex h-9 w-9 mx-auto items-center justify-center rounded-xl text-xs tabular-nums transition-all cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                    isSelected
                      ? "bg-[#1E1B4B] text-white font-bold shadow-xs"
                      : isToday
                        ? "bg-[#ECEAF9] text-[#1E1B4B] font-bold ring-1 ring-[#1E1B4B]/25 hover:bg-[#E0DCF7]"
                        : cell.inCurrentMonth
                          ? "text-[#1E1B4B] font-medium hover:bg-[#F5F6FB]"
                          : "text-[#5B5896]/45 font-normal hover:bg-[#F5F6FB] hover:text-[#5B5896]"
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
        </>
      )}

      {viewMode === "months" && (
        <div className="grid grid-cols-3 gap-1.5 py-1">
          {MONTHS_SHORT.map((label, idx) => {
            const isCurrent = idx === viewMonth;
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setViewMonth(idx);
                  setViewMode("days");
                }}
                className={`rounded-xl py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                  isCurrent
                    ? "bg-[#1E1B4B] text-white shadow-xs"
                    : "bg-[#F8F9FC] text-[#1E1B4B] hover:bg-[#ECEAF9]"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      {viewMode === "years" && (
        <div className="grid grid-cols-3 gap-1.5 py-1">
          {yearGrid.map((yr) => {
            const isCurrent = yr === viewYear;
            return (
              <button
                key={yr}
                type="button"
                onClick={() => {
                  setViewYear(yr);
                  setViewMode("months");
                }}
                className={`rounded-xl py-2.5 text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                  isCurrent
                    ? "bg-[#1E1B4B] text-white shadow-xs"
                    : "bg-[#F8F9FC] text-[#1E1B4B] hover:bg-[#ECEAF9]"
                }`}
              >
                {yr}
              </button>
            );
          })}
        </div>
      )}

      {/* Footer */}
      <div className="mt-3 flex items-center justify-between border-t border-[#1E1B4B]/[0.08] pt-2.5">
        <button
          type="button"
          disabled={!currentValue}
          onClick={() => {
            commitValue("");
            setOpen(false);
          }}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#5B5896] hover:bg-[#F5F6FB] hover:text-[#1E1B4B] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <X className="h-3 w-3" />
          Clear
        </button>
        <button
          type="button"
          disabled={todayDisabled}
          onClick={() => handleSelectDate(todayIso)}
          className="rounded-lg bg-[#ECEAF9] px-2.5 py-1 text-xs font-bold text-[#1E1B4B] hover:bg-[#DFDBF7] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          Today
        </button>
      </div>
    </div>
  );

  return (
    <div className={`relative ${className}`}>
      {name ? (
        <input
          type="text"
          name={name}
          value={currentValue}
          required={required}
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          onChange={() => {}}
          className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
        />
      ) : null}

      <button
        ref={triggerRef}
        id={controlId}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={handleOpenToggle}
        className={`w-full flex items-center justify-between gap-2 rounded-xl border border-[#1E1B4B]/15 bg-[#F8F9FC] hover:bg-white hover:border-[#1E1B4B]/30 px-3.5 py-2.5 text-sm font-medium text-[#1E1B4B] transition-all focus:outline-none focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/15 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${triggerClassName}`}
      >
        <span
          className={`truncate tabular-nums ${
            displayLabel ? "text-[#1E1B4B]" : "text-[#5B5896]/75 font-normal"
          }`}
        >
          {displayLabel ?? placeholder}
        </span>
        <Calendar
          className={`h-4 w-4 shrink-0 transition-colors ${
            open ? "text-[#1E1B4B]" : "text-[#5B5896]"
          }`}
        />
      </button>

      {open && popoverMode === "inline" && calendarPanel}

      {open &&
        popoverMode === "portal" &&
        popoverPos &&
        typeof document !== "undefined" &&
        createPortal(calendarPanel, document.body)}
    </div>
  );
}
