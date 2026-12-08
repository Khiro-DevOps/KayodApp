import {
  resolveDoleDayType,
  type DoleDayType,
  type HolidayCalendarEntry,
} from "@/lib/attendance/clock-out-engine";
import { getPhilippineHolidaysForYear } from "@/lib/ph-holidays";

export type TenantHolidayType =
  | "REGULAR_HOLIDAY"
  | "SPECIAL_NON_WORKING"
  | "SPECIAL_WORKING"
  | "DOUBLE_HOLIDAY";

export interface TenantHolidayRecord {
  id?: string;
  tenant_id?: string;
  holiday_date: string; // YYYY-MM-DD
  name: string;
  holiday_type: TenantHolidayType;
  is_recurring_annual: boolean;
  proclamation_ref?: string | null;
}

export interface MergedHolidayEntry extends HolidayCalendarEntry {
  date: string; // YYYY-MM-DD
  name: string;
  category: "regular" | "special_non_working" | "special_working" | "double_regular";
  holidayType: TenantHolidayType;
  source: "statutory" | "custom" | "stacked";
  statutoryName?: string;
  customHolidayId?: string;
  isRecurringAnnual?: boolean;
  proclamationRef?: string | null;
}

function toCategory(
  holidayType: TenantHolidayType
): MergedHolidayEntry["category"] {
  switch (holidayType) {
    case "REGULAR_HOLIDAY":
      return "regular";
    case "SPECIAL_NON_WORKING":
      return "special_non_working";
    case "SPECIAL_WORKING":
      return "special_working";
    case "DOUBLE_HOLIDAY":
      return "double_regular";
  }
}

function isValidIsoDate(year: number, month: number, day: number): boolean {
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Projects a tenant holiday onto `year` (matching `MM-DD` when `is_recurring_annual` is true).
 */
function projectTenantHolidayDate(
  record: TenantHolidayRecord,
  year: number
): string | null {
  const raw = record.holiday_date.slice(0, 10);
  const parts = raw.split("-");
  if (parts.length !== 3) return null;

  const origYear = Number.parseInt(parts[0], 10);
  const month = Number.parseInt(parts[1], 10);
  const day = Number.parseInt(parts[2], 10);
  if (!Number.isFinite(origYear) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }

  if (!record.is_recurring_annual) {
    return origYear === year ? raw : null;
  }

  if (!isValidIsoDate(year, month, day)) {
    return null;
  }

  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Merges PH statutory holidays with company-wide custom `tenant_holidays` for a given year.
 *
 * Auto-stacking rule:
 * - Statutory `REGULAR_HOLIDAY` + Custom `REGULAR_HOLIDAY` => `DOUBLE_HOLIDAY` (`3.00×` / `3.90×` RD)
 * - Explicit `DOUBLE_HOLIDAY` => `DOUBLE_HOLIDAY`
 * - Statutory `REGULAR_HOLIDAY` outranks custom `SPECIAL_NON_WORKING` / `SPECIAL_WORKING`
 * - Custom `REGULAR_HOLIDAY` outranks statutory `SPECIAL_NON_WORKING`
 */
export function mergeHolidaysForYear(
  year: number,
  tenantHolidays: readonly TenantHolidayRecord[] = []
): MergedHolidayEntry[] {
  const byDate = new Map<string, MergedHolidayEntry>();

  for (const sh of getPhilippineHolidaysForYear(year)) {
    const holidayType: TenantHolidayType =
      sh.category === "regular" ? "REGULAR_HOLIDAY" : "SPECIAL_NON_WORKING";
    byDate.set(sh.date, {
      date: sh.date,
      name: sh.name,
      category: sh.category,
      holidayType,
      source: "statutory",
      statutoryName: sh.name,
    });
  }

  for (const th of tenantHolidays) {
    const projectedDate = projectTenantHolidayDate(th, year);
    if (!projectedDate) continue;

    const existing = byDate.get(projectedDate);
    if (!existing) {
      byDate.set(projectedDate, {
        date: projectedDate,
        name: th.name,
        category: toCategory(th.holiday_type),
        holidayType: th.holiday_type,
        source: "custom",
        customHolidayId: th.id,
        isRecurringAnnual: th.is_recurring_annual,
        proclamationRef: th.proclamation_ref ?? null,
      });
      continue;
    }

    // Overlap with existing statutory (or previously processed) holiday
    let resolvedType: TenantHolidayType;
    if (
      existing.holidayType === "DOUBLE_HOLIDAY" ||
      th.holiday_type === "DOUBLE_HOLIDAY" ||
      (existing.holidayType === "REGULAR_HOLIDAY" && th.holiday_type === "REGULAR_HOLIDAY")
    ) {
      resolvedType = "DOUBLE_HOLIDAY";
    } else if (
      existing.holidayType === "REGULAR_HOLIDAY" ||
      th.holiday_type === "REGULAR_HOLIDAY"
    ) {
      resolvedType = "REGULAR_HOLIDAY";
    } else if (
      existing.holidayType === "SPECIAL_NON_WORKING" ||
      th.holiday_type === "SPECIAL_NON_WORKING"
    ) {
      resolvedType = "SPECIAL_NON_WORKING";
    } else {
      resolvedType = "SPECIAL_WORKING";
    }

    const combinedName =
      existing.name === th.name ? existing.name : `${existing.name} + ${th.name}`;

    byDate.set(projectedDate, {
      date: projectedDate,
      name: combinedName,
      category: toCategory(resolvedType),
      holidayType: resolvedType,
      source: "stacked",
      statutoryName: existing.statutoryName ?? existing.name,
      customHolidayId: th.id,
      isRecurringAnnual: th.is_recurring_annual,
      proclamationRef: th.proclamation_ref ?? null,
    });
  }

  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export function mergeHolidaysForYears(
  years: readonly number[],
  tenantHolidays: readonly TenantHolidayRecord[] = []
): MergedHolidayEntry[] {
  const uniqueYears = Array.from(new Set(years)).filter((y) => Number.isFinite(y));
  return uniqueYears
    .flatMap((yr) => mergeHolidaysForYear(yr, tenantHolidays))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function resolveEffectiveHolidayForDate(
  dateIso: string,
  tenantHolidays: readonly TenantHolidayRecord[] = []
): MergedHolidayEntry | null {
  const normalized = dateIso.slice(0, 10);
  const year = Number.parseInt(normalized.slice(0, 4), 10);
  if (!Number.isFinite(year)) return null;
  const merged = mergeHolidaysForYear(year, tenantHolidays);
  return merged.find((h) => h.date === normalized) ?? null;
}

export function resolveHolidayDayType(
  dateIso: string,
  tenantHolidays: readonly TenantHolidayRecord[],
  isRestDay: boolean
): DoleDayType {
  const normalized = dateIso.slice(0, 10);
  const year = Number.parseInt(normalized.slice(0, 4), 10);
  if (!Number.isFinite(year)) {
    return isRestDay ? "REST_DAY" : "REGULAR";
  }
  const merged = mergeHolidaysForYear(year, tenantHolidays);
  return resolveDoleDayType(normalized, merged, isRestDay);
}

/**
 * Returns true if the date is a non-working / regular / double holiday
 * (excludes SPECIAL_WORKING, which is treated as a regular working day).
 */
export function isHolidayDateForClockIn(
  dateIso: string,
  tenantHolidays: readonly TenantHolidayRecord[] = []
): boolean {
  const effective = resolveEffectiveHolidayForDate(dateIso, tenantHolidays);
  return Boolean(effective && effective.category !== "special_working");
}

export function getDoleMultiplierPreview(
  holidayType: TenantHolidayType,
  isRestDay = false
): { regular: number; ot: number; restDayRegular: number; label: string } {
  switch (holidayType) {
    case "REGULAR_HOLIDAY":
      return {
        regular: isRestDay ? 2.6 : 2.0,
        ot: isRestDay ? 3.38 : 2.6,
        restDayRegular: 2.6,
        label: "Regular Holiday (2.00× / 2.60× Rest Day)",
      };
    case "SPECIAL_NON_WORKING":
      return {
        regular: isRestDay ? 1.5 : 1.3,
        ot: isRestDay ? 1.95 : 1.69,
        restDayRegular: 1.5,
        label: "Special Non-Working (1.30× / 1.50× Rest Day)",
      };
    case "SPECIAL_WORKING":
      return {
        regular: isRestDay ? 1.3 : 1.0,
        ot: isRestDay ? 1.69 : 1.25,
        restDayRegular: 1.3,
        label: "Special Working (1.00× / 1.30× Rest Day)",
      };
    case "DOUBLE_HOLIDAY":
      return {
        regular: isRestDay ? 3.9 : 3.0,
        ot: isRestDay ? 5.07 : 3.9,
        restDayRegular: 3.9,
        label: "Double Holiday (3.00× / 3.90× Rest Day)",
      };
  }
}
