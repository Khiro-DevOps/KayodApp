export const SEPARATION_TYPES = [
  "voluntary_resignation",
  "just_cause_termination",
  "authorized_cause",
  "end_of_contract",
] as const;

export type SeparationType = (typeof SEPARATION_TYPES)[number];

export const OFFBOARDING_STATUSES = [
  "pending_review",
  "clearance_in_progress",
  "final_pay_ready",
  "completed",
  "cancelled",
] as const;

export type OffboardingStatus = (typeof OFFBOARDING_STATUSES)[number];

export const CLEARANCE_DEPARTMENTS = [
  "Supervisor / Operations",
  "IT & Company Assets",
  "Finance & Payroll",
  "HR Admin",
] as const;

export type ClearanceDepartment = (typeof CLEARANCE_DEPARTMENTS)[number];

export type ClearanceItemStatus = "pending" | "cleared" | "flagged";

export const DEFAULT_CLEARANCE_ITEMS: ReadonlyArray<{
  department: ClearanceDepartment;
  item_title: string;
}> = [
  {
    department: "Supervisor / Operations",
    item_title: "Knowledge transfer, project handover & pending tasks",
  },
  {
    department: "IT & Company Assets",
    item_title: "Company laptop, ID badge, keys & account access revocation",
  },
  {
    department: "Finance & Payroll",
    item_title: "Cash advances, company loans & expense liquidations settled",
  },
  {
    department: "HR Admin",
    item_title: "Exit interview, NDA reminder & final employee records check",
  },
];

export const SEPARATION_TYPE_LABELS: Record<SeparationType, string> = {
  voluntary_resignation: "Voluntary Resignation",
  just_cause_termination: "Just-Cause Termination",
  authorized_cause: "Authorized Cause",
  end_of_contract: "End of Contract",
};

export const OFFBOARDING_STATUS_META: Record<
  OffboardingStatus,
  { label: string; badgeClass: string }
> = {
  pending_review: {
    label: "Pending HR Review",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
  },
  clearance_in_progress: {
    label: "Clearance in Progress",
    badgeClass: "border-indigo-200 bg-indigo-50 text-[#1C1A4E]",
  },
  final_pay_ready: {
    label: "Final Pay & COE Ready",
    badgeClass: "border-sky-200 bg-sky-50 text-sky-800",
  },
  completed: {
    label: "Completed / Separated",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  cancelled: {
    label: "Cancelled",
    badgeClass: "border-slate-200 bg-slate-100 text-slate-600",
  },
};

export interface FinalPayInput {
  monthlyBasicSalary: number;
  unpaidDaysWorked: number;
  ytdBasicSalaryEarned: number;
  unusedSilDays: number;
  deductionsAmount?: number;
  deductionNotes?: string | null;
  workingDaysDivisor?: number;
}

export interface FinalPayBreakdown {
  unpaid_salary: number;
  unpaid_days_worked: number;
  prorated_13th_month: number;
  ytd_basic_earned: number;
  sil_conversion_days: number;
  sil_conversion_amount: number;
  deductions_amount: number;
  deduction_notes: string | null;
  net_final_pay: number;
  daily_rate: number;
  computed_at: string;
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function getTodayPhtDate(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
}

export function addCalendarDays(dateYmd: string, days: number): string {
  const [year, month, day] = dateYmd.split("-").map(Number);
  if (!year || !month || !day) {
    throw new Error(`Invalid YYYY-MM-DD date: ${dateYmd}`);
  }
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return utc.toISOString().slice(0, 10);
}

export function diffCalendarDays(startYmd: string, endYmd: string): number {
  const start = new Date(`${startYmd}T00:00:00Z`);
  const end = new Date(`${endYmd}T00:00:00Z`);
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

/**
 * DOLE Labor Advisory No. 06-20:
 * Final pay must be released within 30 calendar days from separation / last working day.
 */
export function calculateDoleFinalPayDueDate(lastWorkingDay: string): string {
  return addCalendarDays(lastWorkingDay, 30);
}

/**
 * Art. 300 [285] of the Labor Code of the Philippines:
 * Voluntary resignation requires a 30-calendar-day prior written notice.
 */
export function getDefaultResignationLastDay(submittedDate: Date = new Date()): string {
  return addCalendarDays(getTodayPhtDate(submittedDate), 30);
}

export function computePhilippineFinalPay(params: FinalPayInput): FinalPayBreakdown {
  const divisor =
    params.workingDaysDivisor && params.workingDaysDivisor > 0
      ? params.workingDaysDivisor
      : 26;

  const monthlyBasic = Math.max(0, Number(params.monthlyBasicSalary) || 0);
  const dailyRate = round2(monthlyBasic / divisor);

  const unpaidDays = round2(Math.max(0, Number(params.unpaidDaysWorked) || 0));
  const unpaidSalary = round2(unpaidDays * dailyRate);

  const ytdBasic = round2(Math.max(0, Number(params.ytdBasicSalaryEarned) || 0));
  const prorated13thMonth = round2(ytdBasic / 12);

  const silDays = round2(Math.min(Math.max(0, Number(params.unusedSilDays) || 0), 5));
  const silConversionAmount = round2(silDays * dailyRate);

  const deductionsAmount = round2(Math.max(0, Number(params.deductionsAmount ?? 0) || 0));
  const deductionNotes = params.deductionNotes?.trim() ? params.deductionNotes.trim() : null;

  const netFinalPay = round2(
    Math.max(0, unpaidSalary + prorated13thMonth + silConversionAmount - deductionsAmount)
  );

  return {
    unpaid_salary: unpaidSalary,
    unpaid_days_worked: unpaidDays,
    prorated_13th_month: prorated13thMonth,
    ytd_basic_earned: ytdBasic,
    sil_conversion_days: silDays,
    sil_conversion_amount: silConversionAmount,
    deductions_amount: deductionsAmount,
    deduction_notes: deductionNotes,
    net_final_pay: netFinalPay,
    daily_rate: dailyRate,
    computed_at: new Date().toISOString(),
  };
}

export function formatPhp(amount: number): string {
  return `PHP ${Number(amount || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatManilaDateDisplay(dateStr: string | null | undefined): string {
  if (!dateStr) return "N/A";
  const parsed = dateStr.length === 10 ? new Date(`${dateStr}T00:00:00+08:00`) : new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * 48-hour SLA Safeguard:
 * Returns true if a resignation notice has been pending > 48 hours without TL acknowledgment.
 */
export function isTlAcknowledgmentEscalated(
  noticeSubmittedAt: string | null | undefined,
  tlAcknowledgedAt: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!noticeSubmittedAt || tlAcknowledgedAt) return false;
  const submittedMs = new Date(noticeSubmittedAt).getTime();
  if (Number.isNaN(submittedMs)) return false;
  return now.getTime() - submittedMs > 48 * 60 * 60 * 1000;
}

/**
 * Last-Working-Day Separation Guardrail:
 * Returns true only when today's Asia/Manila date is on or after lastWorkingDay.
 */
export function canFinalizeSeparationToday(
  lastWorkingDay: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!lastWorkingDay) return false;
  const todayPht = getTodayPhtDate(now);
  return todayPht >= lastWorkingDay.slice(0, 10);
}
