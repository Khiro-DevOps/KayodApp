import {
  computeUnexcusedAbsences,
  resolveEffectiveShiftWindow,
  type ApprovedLeaveLike,
  type ApprovedUndertimeLike,
} from "@/lib/attendance-absent";
import { addDaysIso } from "@/lib/attendance/clock-in-engine";
import {
  type AttendanceDaySegmentRow,
  type DoleDayType,
  type HolidayCalendarEntry,
} from "@/lib/attendance/clock-out-engine";
import {
  computeNsdMinutes,
  computeOvertimeWindowMinutes,
  parseTimeHm,
  resolveShiftWindowForClockIn,
} from "@/lib/shift-calculations";

export type { AttendanceDaySegmentRow, DoleDayType, HolidayCalendarEntry };

export type PayBasis = "monthly" | "daily";
export type MonthlyDivisor = 365 | 313 | 309 | 261 | 257;

/**
 * 1. 8-Value DOLE Day-Type Multiplier Table (`regular` = first `expected_work_mins`, `ot` = per-hour OT).
 * Note: Special Working Days map to `REGULAR` (`1.00` / `1.25`).
 */
export const DOLE_DAY_TYPE_MULTIPLIERS: Readonly<
  Record<DoleDayType, { readonly regular: number; readonly ot: number }>
> = {
  REGULAR: { regular: 1.0, ot: 1.25 },
  REST_DAY: { regular: 1.3, ot: 1.69 },
  SPECIAL_NON_WORKING: { regular: 1.3, ot: 1.69 },
  SPECIAL_NON_WORKING_REST_DAY: { regular: 1.5, ot: 1.95 },
  REGULAR_HOLIDAY: { regular: 2.0, ot: 2.6 },
  REGULAR_HOLIDAY_REST_DAY: { regular: 2.6, ot: 3.38 },
  DOUBLE_HOLIDAY: { regular: 3.0, ot: 3.9 },
  DOUBLE_HOLIDAY_REST_DAY: { regular: 3.9, ot: 5.07 },
};

/**
 * 3. Monthly-paid incremental add-ons for worked regular hours (`first expected_work_mins`),
 * paying only the premium not already covered by `monthly_divisor`:
 *   - 365:       Rest/Special +0.30, Special Rest +0.50, Reg Holiday +1.00, Reg Holiday Rest +1.60, Double +2.00, Double Rest +2.90
 *   - 313 / 261: Rest +1.30, Special workday +0.30, Special Rest +1.50, Reg Holiday +1.00, Reg Holiday Rest +1.60, Double +2.00, Double Rest +2.90
 *   - 309 / 257: Same as 313/261, except Special workday adds full +1.30
 */
export function getMonthlyIncrementalMultiplier(
  dayType: DoleDayType,
  divisor: MonthlyDivisor
): number {
  if (dayType === "REGULAR") return 0;

  if (divisor === 365) {
    switch (dayType) {
      case "REST_DAY":
      case "SPECIAL_NON_WORKING":
        return 0.3;
      case "SPECIAL_NON_WORKING_REST_DAY":
        return 0.5;
      case "REGULAR_HOLIDAY":
        return 1.0;
      case "REGULAR_HOLIDAY_REST_DAY":
        return 1.6;
      case "DOUBLE_HOLIDAY":
        return 2.0;
      case "DOUBLE_HOLIDAY_REST_DAY":
        return 2.9;
    }
  }

  // 313 / 261 / 309 / 257
  switch (dayType) {
    case "REST_DAY":
      return 1.3;
    case "SPECIAL_NON_WORKING":
      return divisor === 309 || divisor === 257 ? 1.3 : 0.3;
    case "SPECIAL_NON_WORKING_REST_DAY":
      return 1.5;
    case "REGULAR_HOLIDAY":
      return 1.0;
    case "REGULAR_HOLIDAY_REST_DAY":
      return 1.6;
    case "DOUBLE_HOLIDAY":
      return 2.0;
    case "DOUBLE_HOLIDAY_REST_DAY":
      return 2.9;
  }
}

/**
 * 2. Per-minute rate & daily/hourly derivation (Art. 113).
 *   - Daily-paid:   perMinuteRate = daily_rate / expected_work_mins
 *   - Monthly-paid: daily_rate = (monthly_rate * 12) / monthly_divisor;
 *                   perMinuteRate = daily_rate / expected_work_mins
 */
export function computePerMinuteRate(params: {
  payBasis: PayBasis;
  dailyRate?: number;
  monthlyRate?: number;
  monthlyDivisor?: MonthlyDivisor;
  expectedWorkMins?: number;
}): {
  dailyRate: number;
  hourlyRate: number;
  perMinuteRate: number;
  expectedWorkMins: number;
} {
  const expectedWorkMins =
    typeof params.expectedWorkMins === "number" && params.expectedWorkMins > 0
      ? params.expectedWorkMins
      : 480;
  const divisor: MonthlyDivisor = params.monthlyDivisor ?? 261;
  const dailyRate =
    params.payBasis === "daily"
      ? Math.max(0, Number(params.dailyRate ?? 0))
      : (Math.max(0, Number(params.monthlyRate ?? 0)) * 12) / divisor;
  const perMinuteRate = dailyRate / expectedWorkMins;
  const hourlyRate = perMinuteRate * 60;
  return { dailyRate, hourlyRate, perMinuteRate, expectedWorkMins };
}

// ─── 5. Unworked Regular & Double Holiday Eligibility Engine ──────────────

export type PrecedingDayAttendanceState = "WORKED" | "PAID_LEAVE" | "ABSENT_UNPAID";

export interface UnworkedHolidayDecision {
  date: string;
  isDoubleRegularHoliday: boolean;
  isRestDay: boolean;
  worked: boolean;
  eligible: boolean;
  governingDate: string | null;
  governingState: PrecedingDayAttendanceState | "FIRST_DAY_HIRE" | "WORKED_PRECEDING_HOLIDAY" | null;
  /** Pay added above base salary (Daily: 1.0x single / 2.0x double; Monthly: +1.0x for eligible unworked Double Holiday). */
  incrementalHolidayPay: number;
  /** Deduction for forfeited unworked regular holiday already embedded in monthly base salary. */
  forfeitureDeduction: number;
}

export interface EvaluateUnworkedHolidaysInput {
  periodStart: string;
  periodEnd: string;
  startDate?: string | null;
  payBasis: PayBasis;
  monthlyDivisor?: MonthlyDivisor;
  dailyRate: number;
  holidays: readonly HolidayCalendarEntry[];
  workDays?: readonly string[] | null;
  isRestDay?: (dateIso: string) => boolean;
  workedDates: ReadonlySet<string>;
  paidLeaveDates: ReadonlySet<string>;
  /** Optional explicit per-date status overrides (e.g. 'ABSENT_UNPAID' | 'PAID_LEAVE' | 'WORKED'). */
  dayStatuses?: Readonly<Record<string, PrecedingDayAttendanceState>>;
}

const DAY_NUM_TO_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function buildIsRestDayFromWorkDays(
  workDays: readonly string[] | null | undefined
): (dateIso: string) => boolean {
  const allowed = new Set(
    (Array.isArray(workDays) && workDays.length > 0
      ? workDays
      : ["Mon", "Tue", "Wed", "Thu", "Fri"]
    ).map((d) => d.trim().slice(0, 3).toLowerCase())
  );
  return (dateIso: string) => {
    const dt = new Date(`${dateIso.slice(0, 10)}T00:00:00Z`);
    const short = DAY_NUM_TO_SHORT[dt.getUTCDay()].toLowerCase();
    return !allowed.has(short);
  };
}

export function evaluateUnworkedRegularHolidays(
  input: EvaluateUnworkedHolidaysInput
): {
  decisions: UnworkedHolidayDecision[];
  totalIncrementalHolidayPay: number;
  totalForfeitureDeduction: number;
} {
  const startIso = input.periodStart.slice(0, 10);
  const endIso = input.periodEnd.slice(0, 10);
  const hireStartIso = input.startDate ? input.startDate.slice(0, 10) : null;
  const divisor: MonthlyDivisor = input.monthlyDivisor ?? 261;
  const checkRestDay = input.isRestDay ?? buildIsRestDayFromWorkDays(input.workDays);

  // Index holidays by date across the lookup horizon
  const regCountByDate = new Map<string, number>();
  const specialNwByDate = new Set<string>();
  for (const h of input.holidays) {
    const d = h.date.slice(0, 10);
    if (h.category === "double_regular") {
      regCountByDate.set(d, (regCountByDate.get(d) ?? 0) + 2);
    } else if (h.category === "regular") {
      regCountByDate.set(d, (regCountByDate.get(d) ?? 0) + 1);
    } else if (h.category === "special_non_working") {
      specialNwByDate.add(d);
    }
  }

  const isDateWorked = (d: string): boolean =>
    input.dayStatuses?.[d] === "WORKED" || input.workedDates.has(d);

  const resolveWorkdayState = (d: string): PrecedingDayAttendanceState => {
    const explicit = input.dayStatuses?.[d];
    if (explicit) return explicit;
    if (input.workedDates.has(d)) return "WORKED";
    if (input.paidLeaveDates.has(d)) return "PAID_LEAVE";
    return "ABSENT_UNPAID";
  };

  const decisions: UnworkedHolidayDecision[] = [];
  let totalIncrementalHolidayPay = 0;
  let totalForfeitureDeduction = 0;

  // Iterate all dates in [periodStart, periodEnd]
  let cursor = startIso;
  while (cursor <= endIso) {
    const regCount = regCountByDate.get(cursor) ?? 0;
    if (regCount >= 1) {
      const isDouble = regCount >= 2;
      const restDay = checkRestDay(cursor);
      const worked = isDateWorked(cursor);

      if (worked) {
        decisions.push({
          date: cursor,
          isDoubleRegularHoliday: isDouble,
          isRestDay: restDay,
          worked: true,
          eligible: true,
          governingDate: cursor,
          governingState: "WORKED",
          incrementalHolidayPay: 0, // Worked segments carry the 2.00x / 3.00x / 2.60x / 3.90x rate
          forfeitureDeduction: 0,
        });
      } else if (hireStartIso && cursor < hireStartIso) {
        decisions.push({
          date: cursor,
          isDoubleRegularHoliday: isDouble,
          isRestDay: restDay,
          worked: false,
          eligible: false,
          governingDate: null,
          governingState: null,
          incrementalHolidayPay: 0,
          forfeitureDeduction: 0,
        });
      } else {
        // Step backward to find the immediately preceding scheduled workday
        // (or an immediately preceding successive regular holiday that WAS worked).
        let eligible = true;
        let governingDate: string | null = null;
        let governingState: UnworkedHolidayDecision["governingState"] = "FIRST_DAY_HIRE";

        let back = addDaysIso(cursor, -1);
        for (let step = 0; step < 31; step++) {
          if (hireStartIso && back < hireStartIso) {
            eligible = true;
            governingDate = null;
            governingState = "FIRST_DAY_HIRE";
            break;
          }

          const backRegCount = regCountByDate.get(back) ?? 0;
          if (backRegCount >= 1) {
            // Two (or more) successive regular holidays:
            // Working the preceding regular holiday restores eligibility for the next one!
            if (isDateWorked(back)) {
              eligible = true;
              governingDate = back;
              governingState = "WORKED_PRECEDING_HOLIDAY";
              break;
            }
            // Unworked preceding regular holiday -> keep stepping back to the prior workday
            back = addDaysIso(back, -1);
            continue;
          }

          if (specialNwByDate.has(back)) {
            if (isDateWorked(back)) {
              eligible = true;
              governingDate = back;
              governingState = "WORKED";
              break;
            }
            back = addDaysIso(back, -1);
            continue;
          }

          if (checkRestDay(back)) {
            back = addDaysIso(back, -1);
            continue;
          }

          // Found the immediately preceding scheduled workday!
          const state = resolveWorkdayState(back);
          governingDate = back;
          governingState = state;
          eligible = state === "WORKED" || state === "PAID_LEAVE";
          break;
        }

        let incrementalHolidayPay = 0;
        let forfeitureDeduction = 0;

        if (input.payBasis === "daily") {
          if (eligible) {
            // Daily-paid: 100% on unworked single regular holiday; 200% on unworked double regular holiday
            incrementalHolidayPay = round2(input.dailyRate * (isDouble ? 2.0 : 1.0));
          }
        } else {
          // Monthly-paid: fixed monthly salary already covers 1.00x for covered days
          if (eligible) {
            // Unworked Double Regular Holiday: monthly salary only pays 1.00x while DOLE requires 2.00x -> add +1.00x
            if (isDouble) {
              incrementalHolidayPay = round2(input.dailyRate * 1.0);
            }
          } else {
            // Forfeited due to ABSENT_UNPAID on preceding workday: deduct the 1.00x embedded in monthly salary
            // (for 365 every day is embedded; for 313/261/309/257 workdays & regular holidays on workdays are embedded)
            if (divisor === 365 || !restDay) {
              forfeitureDeduction = round2(input.dailyRate * 1.0);
            }
          }
        }

        totalIncrementalHolidayPay = round2(totalIncrementalHolidayPay + incrementalHolidayPay);
        totalForfeitureDeduction = round2(totalForfeitureDeduction + forfeitureDeduction);

        decisions.push({
          date: cursor,
          isDoubleRegularHoliday: isDouble,
          isRestDay: restDay,
          worked: false,
          eligible,
          governingDate,
          governingState,
          incrementalHolidayPay,
          forfeitureDeduction,
        });
      }
    }
    cursor = addDaysIso(cursor, 1);
  }

  return {
    decisions,
    totalIncrementalHolidayPay,
    totalForfeitureDeduction,
  };
}

// ─── Pure DOLE Segment & Art. 113 Deduction Calculator ─────────────────────

export interface DolePayrollInput {
  payBasis: PayBasis;
  monthlyRate?: number;
  dailyRate?: number;
  monthlyDivisor?: MonthlyDivisor;
  expectedWorkMins?: number;
  periodStart: string;
  periodEnd: string;
  startDate?: string | null;
  segments: readonly AttendanceDaySegmentRow[];
  unworkedMinutes?: {
    lateMins?: number;
    undertimeMins?: number;
    overlunchMins?: number;
    overbreakMins?: number;
  };
  holidays?: readonly HolidayCalendarEntry[];
  workDays?: readonly string[] | null;
  isRestDay?: (dateIso: string) => boolean;
  workedDates?: ReadonlySet<string>;
  paidLeaveDates?: ReadonlySet<string>;
  dayStatuses?: Readonly<Record<string, PrecedingDayAttendanceState>>;
}

export interface DolePayrollResult {
  dailyRate: number;
  hourlyRate: number;
  perMinuteRate: number;
  regularWorkedPay: number; // Full daily regular pay (daily-paid) or incremental holiday/rest-day premium add-on (monthly-paid)
  approvedOtPay: number;
  nsdRegularPay: number;
  nsdApprovedOtPay: number;
  totalNsdPay: number;
  unworkedHolidayPay: number;
  holidayForfeitureDeduction: number;
  holidayDecisions: UnworkedHolidayDecision[];
  lateDeduction: number;
  undertimeDeduction: number;
  overlunchDeduction: number;
  overbreakDeduction: number;
  totalUnworkedMinuteDeduction: number;
  totalUnworkedMins: number;
  regularMins: number;
  approvedOtMins: number;
  unapprovedOtMins: number;
  nsdRegularMins: number;
  nsdApprovedOtMins: number;
  nsdUnapprovedOtMins: number;
}

export function computeDoleAttendancePayroll(input: DolePayrollInput): DolePayrollResult {
  const divisor: MonthlyDivisor = input.monthlyDivisor ?? 261;
  const { dailyRate, hourlyRate, perMinuteRate } = computePerMinuteRate({
    payBasis: input.payBasis,
    dailyRate: input.dailyRate,
    monthlyRate: input.monthlyRate,
    monthlyDivisor: divisor,
    expectedWorkMins: input.expectedWorkMins,
  });

  let regularWorkedPayRaw = 0;
  let approvedOtPayRaw = 0;
  let nsdRegularPayRaw = 0;
  let nsdApprovedOtPayRaw = 0;

  let regularMins = 0;
  let approvedOtMins = 0;
  let unapprovedOtMins = 0;
  let nsdRegularMins = 0;
  let nsdApprovedOtMins = 0;
  let nsdUnapprovedOtMins = 0;

  const workedDates = new Set<string>(input.workedDates ?? []);

  for (const seg of input.segments) {
    const d = seg.segment_date.slice(0, 10);
    if (d < input.periodStart.slice(0, 10) || d > input.periodEnd.slice(0, 10)) {
      if (seg.regular_mins + seg.approved_ot_mins > 0) {
        workedDates.add(d);
      }
      continue;
    }

    const mult = DOLE_DAY_TYPE_MULTIPLIERS[seg.day_type];
    regularMins += seg.regular_mins;
    approvedOtMins += seg.approved_ot_mins;
    unapprovedOtMins += seg.unapproved_ot_mins;
    nsdRegularMins += seg.nsd_regular_mins;
    nsdApprovedOtMins += seg.nsd_approved_ot_mins;
    nsdUnapprovedOtMins += seg.nsd_unapproved_ot_mins;

    if (seg.regular_mins + seg.approved_ot_mins > 0) {
      workedDates.add(d);
    }

    if (input.payBasis === "daily") {
      regularWorkedPayRaw += seg.regular_mins * perMinuteRate * mult.regular;
    } else {
      const incMult = getMonthlyIncrementalMultiplier(seg.day_type, divisor);
      regularWorkedPayRaw += seg.regular_mins * perMinuteRate * incMult;
    }

    approvedOtPayRaw += seg.approved_ot_mins * perMinuteRate * mult.ot;

    // 4. Rate-aware NSD (+10% of the applicable hourly/per-minute rate for that exact hour)
    nsdRegularPayRaw += seg.nsd_regular_mins * perMinuteRate * mult.regular * 0.1;
    nsdApprovedOtPayRaw += seg.nsd_approved_ot_mins * perMinuteRate * mult.ot * 0.1;
  }

  // Art. 113: Deduct exact unworked minutes only (late + undertime + overlunch + overbreak)
  const lateMins = Math.max(0, Math.floor(input.unworkedMinutes?.lateMins ?? 0));
  const undertimeMins = Math.max(0, Math.floor(input.unworkedMinutes?.undertimeMins ?? 0));
  const overlunchMins = Math.max(0, Math.floor(input.unworkedMinutes?.overlunchMins ?? 0));
  const overbreakMins = Math.max(0, Math.floor(input.unworkedMinutes?.overbreakMins ?? 0));
  const totalUnworkedMins = lateMins + undertimeMins + overlunchMins + overbreakMins;

  const lateDeduction = round2(lateMins * perMinuteRate);
  const undertimeDeduction = round2(undertimeMins * perMinuteRate);
  const overlunchDeduction = round2(overlunchMins * perMinuteRate);
  const overbreakDeduction = round2(overbreakMins * perMinuteRate);
  const totalUnworkedMinuteDeduction = round2(
    lateDeduction + undertimeDeduction + overlunchDeduction + overbreakDeduction
  );

  // 5. Unworked Regular & Double Holiday evaluation
  const holidayEval = evaluateUnworkedRegularHolidays({
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    startDate: input.startDate,
    payBasis: input.payBasis,
    monthlyDivisor: divisor,
    dailyRate,
    holidays: input.holidays ?? [],
    workDays: input.workDays,
    isRestDay: input.isRestDay,
    workedDates,
    paidLeaveDates: input.paidLeaveDates ?? new Set<string>(),
    dayStatuses: input.dayStatuses,
  });

  const regularWorkedPay = round2(regularWorkedPayRaw);
  const approvedOtPay = round2(approvedOtPayRaw);
  const nsdRegularPay = round2(nsdRegularPayRaw);
  const nsdApprovedOtPay = round2(nsdApprovedOtPayRaw);
  const totalNsdPay = round2(nsdRegularPay + nsdApprovedOtPay);

  return {
    dailyRate: round2(dailyRate),
    hourlyRate: round2(hourlyRate),
    perMinuteRate,
    regularWorkedPay,
    approvedOtPay,
    nsdRegularPay,
    nsdApprovedOtPay,
    totalNsdPay,
    unworkedHolidayPay: holidayEval.totalIncrementalHolidayPay,
    holidayForfeitureDeduction: holidayEval.totalForfeitureDeduction,
    holidayDecisions: holidayEval.decisions,
    lateDeduction,
    undertimeDeduction,
    overlunchDeduction,
    overbreakDeduction,
    totalUnworkedMinuteDeduction,
    totalUnworkedMins,
    regularMins,
    approvedOtMins,
    unapprovedOtMins,
    nsdRegularMins,
    nsdApprovedOtMins,
    nsdUnapprovedOtMins,
  };
}

// ─── Full Payslip Engine (Preserves BIR TRAIN, SSS, PhilHealth, Pag-IBIG) ──

export interface PayrollAttendanceLog {
  id?: string | null;
  date?: string | null;
  target_shift_date?: string | null;
  clock_in?: string | null;
  clock_out?: string | null;
  late_minutes?: number | null;
  undertime_minutes?: number | null;
  night_diff_minutes?: number | null;
  is_rest_day_work?: boolean | null;
  overbreak_minutes?: number | null;
  overlunch_minutes?: number | null;
  total_lunch_minutes?: number | null;
  total_break_minutes?: number | null;
  expected_work_mins?: number | null;
  segments?: AttendanceDaySegmentRow[] | null;
}

export interface PayrollApprovedOvertime {
  work_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  overtime_type?: string | null;
}

export interface PayrollApprovedUndertime {
  work_date?: string | null;
  undertime_type?: string | null;
  scheduled_out?: string | null;
  requested_in?: string | null;
  requested_out?: string | null;
  undertime_minutes?: number | null;
  deduction_mode?: string | null;
  status?: string | null;
}

export interface ContractCompItem {
  label: string;
  amount: number;
  type?: "attendance" | "performance" | "custom";
}

export interface ComputeEmployeeDemoPayslipInput {
  monthlyBaseSalary: number;
  payBasis?: PayBasis | null;
  dailyRate?: number | null;
  monthlyDivisor?: MonthlyDivisor | null;
  expectedWorkMins?: number | null;
  payFrequency?: string | null;
  periodStart: string;
  periodEnd: string;
  startDate?: string | null;
  hireDate?: string | null;
  shiftStart?: string | null;
  shiftEnd?: string | null;
  workDays?: string[] | null;
  attendanceLogs: PayrollAttendanceLog[];
  daySegments?: AttendanceDaySegmentRow[];
  holidays?: HolidayCalendarEntry[];
  dayStatuses?: Record<string, PrecedingDayAttendanceState>;
  approvedLeaves: ApprovedLeaveLike[];
  approvedOvertimes?: PayrollApprovedOvertime[];
  approvedUndertimes?: PayrollApprovedUndertime[];
  contractMonthlyAllowance?: number;
  contractAttendanceIncentive?: number;
  contractAllowances?: Array<{ label: string; amount: number }>;
  contractIncentives?: ContractCompItem[];
  allowances?: number;
  hrBonuses?: number;
  hrOtherDeductions?: number;
  customRemarks?: string;
  simulateFullMonth?: boolean;
}

export interface ComputedDemoPayslip {
  basic_pay: number;
  overtime_pay: number;
  allowances: number;
  bonuses: number;
  gross_pay: number;
  sss_contribution: number;
  philhealth_contrib: number;
  pagibig_contrib: number;
  withholding_tax: number;
  other_deductions: number;
  total_deductions: number;
  net_pay: number;
  remarks: string;
  breakdown: {
    dailyRate: number;
    hourlyRate: number;
    perMinuteRate?: number;
    eligibleOtMinutes: number;
    eligibleOtHours: number;
    regularOtMinutes: number;
    regularOtPay: number;
    rdotRegularMinutes: number;
    rdotExcessMinutes: number;
    rdotPay: number;
    holidayAndRestPremiumPay?: number;
    unworkedHolidayPay?: number;
    holidayForfeitureDeduction?: number;
    unapprovedOtMinutes?: number;
    nightDiffMinutes: number;
    nightDiffHours: number;
    nightDiffPay: number;
    deMinimisExemptAmount: number;
    taxableIncome: number;
    totalLateMinutes: number;
    lateDeduction: number;
    totalApprovedUndertimeMinutes: number;
    undertimeDeduction: number;
    totalOverbreakMinutes: number;
    overbreakDeduction: number;
    totalOverlunchMinutes?: number;
    overlunchDeduction?: number;
    unexcusedAbsentDays: number;
    absenceDeduction: number;
    periodContractAllowance: number;
    attendanceIncentiveAwarded: number;
    attendanceIncentiveForfeited: boolean;
    performanceIncentivesAwarded: number;
    isProrated: boolean;
    prorateFactor: number;
    hrBonuses: number;
    hrOtherDeductions: number;
  };
}

const PHT_OFFSET_MS = 8 * 60 * 60 * 1000;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toPhtDateStr(ms: number): string {
  const d = new Date(ms + PHT_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function phtDateHmToUtcMs(dateIso: string, hour: number, minute: number): number {
  const baseUtc = Date.parse(`${dateIso}T00:00:00Z`);
  return baseUtc - PHT_OFFSET_MS + (hour * 60 + minute) * 60_000;
}

function computeMonthlyBirTrainTax(monthlyTaxable: number): number {
  if (monthlyTaxable <= 20_833.33) return 0;
  if (monthlyTaxable < 33_333) {
    return (monthlyTaxable - 20_833.33) * 0.15;
  }
  if (monthlyTaxable < 66_667) {
    return 1_875 + (monthlyTaxable - 33_333) * 0.2;
  }
  if (monthlyTaxable < 166_667) {
    return 8_541.8 + (monthlyTaxable - 66_667) * 0.25;
  }
  if (monthlyTaxable < 666_667) {
    return 33_541.8 + (monthlyTaxable - 166_667) * 0.3;
  }
  return 183_541.8 + (monthlyTaxable - 666_667) * 0.35;
}

function computeDeMinimisMonthlyExempt(label: string, monthlyAmount: number): number {
  const lower = label.toLowerCase();
  const amt = Math.max(0, monthlyAmount);
  if (lower.includes("rice")) return Math.min(amt, 2_000);
  if (lower.includes("clothing") || lower.includes("uniform")) return Math.min(amt, 500);
  if (lower.includes("laundry")) return Math.min(amt, 300);
  if (lower.includes("medical")) return Math.min(amt, 833.33);
  if (lower.includes("meal")) return Math.min(amt, 2_000);
  if (lower.includes("de minimis") || lower.includes("deminimis")) return Math.min(amt, 2_000);
  return 0;
}

function countScheduledWorkdays(
  startIso: string,
  endIso: string,
  workDays: string[] | null | undefined
): number {
  const startMs = Date.parse(`${startIso}T00:00:00Z`);
  const endMs = Date.parse(`${endIso}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return 0;

  const allowed = new Set(
    (Array.isArray(workDays) && workDays.length > 0
      ? workDays
      : ["Mon", "Tue", "Wed", "Thu", "Fri"]
    ).map((d) => d.trim().slice(0, 3).toLowerCase())
  );

  let count = 0;
  const cursor = new Date(startMs);
  while (cursor.getTime() <= endMs) {
    const short = DAY_NUM_TO_SHORT[cursor.getUTCDay()].toLowerCase();
    if (allowed.has(short)) count += 1;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

function countCalendarDays(startIso: string, endIso: string): number {
  const startMs = Date.parse(`${startIso.slice(0, 10)}T00:00:00Z`);
  const endMs = Date.parse(`${endIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return 0;
  return Math.floor((endMs - startMs) / 86_400_000) + 1;
}

function resolveLogPhtDate(log: PayrollAttendanceLog): string | null {
  if (log.target_shift_date) return String(log.target_shift_date).slice(0, 10);
  if (log.date) return String(log.date).slice(0, 10);
  if (log.clock_in) {
    const ms = Date.parse(log.clock_in);
    if (!Number.isNaN(ms)) return toPhtDateStr(ms);
  }
  return null;
}

function collectPaidLeaveDates(leaves: readonly ApprovedLeaveLike[]): Set<string> {
  const dates = new Set<string>();
  for (const lr of leaves) {
    const statusOk = !lr.status || lr.status.toLowerCase() === "approved";
    const isPaid = String(lr.leave_type ?? "").trim().toLowerCase() !== "unpaid";
    if (!statusOk || !isPaid) continue;
    let cur = lr.start_date.slice(0, 10);
    const end = lr.end_date.slice(0, 10);
    for (let guard = 0; cur <= end && guard < 370; guard++) {
      dates.add(cur);
      cur = addDaysIso(cur, 1);
    }
  }
  return dates;
}

export function computeEmployeeDemoPayslip(
  input: ComputeEmployeeDemoPayslipInput
): ComputedDemoPayslip {
  const monthlyBase = Math.max(0, Number(input.monthlyBaseSalary || 0));
  const payBasis: PayBasis = input.payBasis === "daily" ? "daily" : "monthly";
  const expectedWorkMins =
    typeof input.expectedWorkMins === "number" && input.expectedWorkMins > 0
      ? input.expectedWorkMins
      : 480;
  const freq = String(input.payFrequency ?? "monthly").toLowerCase();
  const isSemiOrBiweekly = freq === "semi_monthly" || freq === "biweekly";
  const freqDivisor = isSemiOrBiweekly ? 2 : 1;
  const simulateFullMonth = Boolean(input.simulateFullMonth);

  const startIso = input.periodStart.slice(0, 10);
  const endIso = input.periodEnd.slice(0, 10);
  const calendarDays = countCalendarDays(startIso, endIso);
  const isFullMonthCutoff = calendarDays >= 28;
  const isSemiMonthlyCutoff = calendarDays >= 12 && calendarDays <= 17;
  const isShortCutoff = calendarDays > 0 && calendarDays < 12;

  const rawEffectiveStart = input.startDate ?? input.hireDate ?? null;
  const startDateIso = rawEffectiveStart ? String(rawEffectiveStart).slice(0, 10) : null;
  const totalScheduledWorkdays = countScheduledWorkdays(
    startIso,
    endIso,
    input.workDays
  );

  let effectiveWorkingDays = totalScheduledWorkdays;
  let isMidCutoffProrated = false;
  let midCutoffProrateFactor = 1;

  if (startDateIso && startDateIso > startIso) {
    isMidCutoffProrated = true;
    if (startDateIso > endIso) {
      effectiveWorkingDays = 0;
      midCutoffProrateFactor = 0;
    } else {
      effectiveWorkingDays = countScheduledWorkdays(
        startDateIso,
        endIso,
        input.workDays
      );
      midCutoffProrateFactor =
        totalScheduledWorkdays > 0 ? effectiveWorkingDays / totalScheduledWorkdays : 1;
    }
  }

  // Exact period scaling:
  // - Full monthly cutoff (>= 28 calendar days): 1.00x (prorated only for mid-period hire)
  // - Standard semi-monthly cutoff (12-17 calendar days): exact 0.50x (prorated only for mid-period hire)
  // - Short / custom cutoff (< 12 calendar days, or 18-27 days): pro-rated by effectiveWorkingDays / 22
  const periodProRataFactor = simulateFullMonth
    ? midCutoffProrateFactor
    : isFullMonthCutoff
      ? midCutoffProrateFactor
      : isSemiMonthlyCutoff
        ? midCutoffProrateFactor * 0.5
        : Math.min(1, effectiveWorkingDays / 22);
  const compScaleFactor = simulateFullMonth
    ? midCutoffProrateFactor / freqDivisor
    : periodProRataFactor;
  const isProrated = simulateFullMonth
    ? isMidCutoffProrated
    : isFullMonthCutoff || isSemiMonthlyCutoff
      ? isMidCutoffProrated
      : isMidCutoffProrated || periodProRataFactor < 1;
  const prorateFactor = simulateFullMonth ? midCutoffProrateFactor : periodProRataFactor;

  // Use DOLE monthly_divisor / daily_rate when supplied; preserve 22-day divisor default otherwise
  const hasExplicitDoleRate =
    payBasis === "daily" ||
    (input.monthlyDivisor !== null && input.monthlyDivisor !== undefined);
  const dailyRate = hasExplicitDoleRate
    ? computePerMinuteRate({
        payBasis,
        dailyRate: input.dailyRate ?? undefined,
        monthlyRate: monthlyBase,
        monthlyDivisor: input.monthlyDivisor ?? 261,
        expectedWorkMins,
      }).dailyRate
    : monthlyBase / 22;
  const perMinuteRate = dailyRate / expectedWorkMins;
  const hourlyRate = perMinuteRate * 60;

  // Collect all Phase 2 DOLE day segments (top-level or attached to logs)
  const collectedSegments: AttendanceDaySegmentRow[] = [
    ...(input.daySegments ?? []),
    ...input.attendanceLogs.flatMap((l) => l.segments ?? []),
  ];
  const hasPeriodSegments = collectedSegments.some((seg) => {
    const d = seg.segment_date.slice(0, 10);
    return d >= startIso && d <= endIso;
  });

  // Short / custom cutoff (< 12 calendar days) prorates basic pay to scheduledWorkdaysInPeriod * dailyRate
  let basicPay =
    !simulateFullMonth && isShortCutoff && payBasis === "monthly"
      ? round2(effectiveWorkingDays * dailyRate)
      : round2(monthlyBase * compScaleFactor);
  let eligibleOtMinutes = 0;
  let rdotRegularMinutes = 0;
  let rdotExcessMinutes = 0;
  let regularOtPay = 0;
  let rdotPay = 0;
  let overtimePay = 0;
  let holidayAndRestPremiumPay = 0;
  let unworkedHolidayPay = 0;
  let holidayForfeitureDeduction = 0;
  let unapprovedOtMinutes = 0;
  let nightDiffMinutes = 0;
  let nightDiffHours = 0;
  let nightDiffPay = 0;
  let totalLateMinutes = 0;
  let totalOverbreakMinutes = 0;
  let totalOverlunchMinutes = 0;
  let totalApprovedUndertimeMinutes = 0;
  let lateDeduction = 0;
  let undertimeDeduction = 0;
  let overbreakDeduction = 0;
  let overlunchDeduction = 0;
  let hasWorkedTimeInPeriod = false;
  let holidayDecisions: UnworkedHolidayDecision[] = [];

  const paidLeaveDates = collectPaidLeaveDates(input.approvedLeaves);
  const holidayDateSet = new Set<string>(
    (input.holidays ?? [])
      .filter((h) => h.category !== "special_working")
      .map((h) => h.date.slice(0, 10))
  );

  // Collect all worked dates (including 14-day lookback logs/segments) for unworked holiday eligibility
  const allWorkedDates = new Set<string>();
  for (const seg of collectedSegments) {
    if (seg.regular_mins + seg.approved_ot_mins > 0) {
      allWorkedDates.add(seg.segment_date.slice(0, 10));
    }
  }
  for (const log of input.attendanceLogs) {
    if (log.clock_in) {
      const ms = Date.parse(log.clock_in);
      if (!Number.isNaN(ms)) allWorkedDates.add(toPhtDateStr(ms));
    }
    if (log.target_shift_date) allWorkedDates.add(log.target_shift_date.slice(0, 10));
    if (log.date) allWorkedDates.add(log.date.slice(0, 10));
  }

  // Only route worked-time/OT/NSD through computeDoleAttendancePayroll when period segments exist;
  // otherwise fall back to attendanceLogs + approvedOvertimes so unsegmented/legacy logs never zero out.
  if (hasPeriodSegments) {
    let logUndertimeMinutes = 0;

    for (const log of input.attendanceLogs) {
      const logDateIso = resolveLogPhtDate(log);
      if (logDateIso && (logDateIso < startIso || logDateIso > endIso)) {
        continue;
      }

      if (!log.is_rest_day_work) {
        totalLateMinutes += Math.max(0, Math.floor(Number(log.late_minutes ?? 0)));
        logUndertimeMinutes += Math.max(0, Math.floor(Number(log.undertime_minutes ?? 0)));
      }
      if (typeof log.overlunch_minutes === "number") {
        totalOverlunchMinutes += Math.max(0, Math.floor(log.overlunch_minutes));
        totalOverbreakMinutes += Math.max(0, Math.floor(Number(log.overbreak_minutes ?? 0)));
      } else {
        const lunchOver = Math.max(0, Math.floor(Number(log.total_lunch_minutes ?? 0) - 60));
        const rawOb = Math.max(0, Math.floor(Number(log.overbreak_minutes ?? 0)));
        totalOverlunchMinutes += lunchOver;
        totalOverbreakMinutes += Math.max(0, rawOb - lunchOver);
      }
    }

    const requestUndertimeMins = (input.approvedUndertimes ?? []).reduce((sum, ut) => {
      const statusOk = !ut.status || String(ut.status).toLowerCase() === "approved";
      const modeOk = (ut.deduction_mode ?? "payroll_deduction") === "payroll_deduction";
      const workDate = ut.work_date ? String(ut.work_date).slice(0, 10) : null;
      const inPeriod = !workDate || (workDate >= startIso && workDate <= endIso);
      const mins = Math.max(0, Math.floor(Number(ut.undertime_minutes ?? 0)));
      return statusOk && modeOk && inPeriod ? sum + mins : sum;
    }, 0);
    totalApprovedUndertimeMinutes = Math.max(logUndertimeMinutes, requestUndertimeMins);

    const dole = computeDoleAttendancePayroll({
      payBasis,
      monthlyRate: monthlyBase,
      dailyRate,
      monthlyDivisor: input.monthlyDivisor ?? 261,
      expectedWorkMins,
      periodStart: startIso,
      periodEnd: endIso,
      startDate: startDateIso,
      segments: collectedSegments,
      unworkedMinutes: {
        lateMins: totalLateMinutes,
        undertimeMins: totalApprovedUndertimeMinutes,
        overlunchMins: totalOverlunchMinutes,
        overbreakMins: totalOverbreakMinutes,
      },
      holidays: input.holidays,
      workDays: input.workDays,
      workedDates: allWorkedDates,
      paidLeaveDates,
      dayStatuses: input.dayStatuses,
    });

    hasWorkedTimeInPeriod = dole.regularMins + dole.approvedOtMins > 0;
    holidayDecisions = dole.holidayDecisions;

    if (payBasis === "daily") {
      // Daily-paid basic_pay is earned from worked regular hours + eligible unworked regular holidays
      basicPay = round2(dole.regularWorkedPay + dole.unworkedHolidayPay);
      holidayAndRestPremiumPay = 0;
      unworkedHolidayPay = dole.unworkedHolidayPay;
    } else {
      // Monthly-paid: fixed basicPay + incremental rest-day / holiday add-ons + eligible unworked double holiday (+1.0x)
      holidayAndRestPremiumPay = dole.regularWorkedPay;
      unworkedHolidayPay = dole.unworkedHolidayPay;
    }

    eligibleOtMinutes = dole.approvedOtMins;
    unapprovedOtMinutes = dole.unapprovedOtMins;
    regularOtPay = dole.approvedOtPay;
    rdotPay = round2(holidayAndRestPremiumPay + unworkedHolidayPay);
    overtimePay = round2(dole.approvedOtPay + holidayAndRestPremiumPay + unworkedHolidayPay);

    nightDiffMinutes = dole.nsdRegularMins + dole.nsdApprovedOtMins;
    nightDiffHours = round2(nightDiffMinutes / 60);
    nightDiffPay = dole.totalNsdPay;

    // Daily-paid workers already only earn actual worked minutes; monthly-paid deducts Art. 113 unworked minutes
    if (payBasis === "monthly") {
      lateDeduction = dole.lateDeduction;
      undertimeDeduction = dole.undertimeDeduction;
      overlunchDeduction = dole.overlunchDeduction;
      overbreakDeduction = dole.overbreakDeduction;
      holidayForfeitureDeduction = dole.holidayForfeitureDeduction;
    }
  } else {
    // Log-based fallback path (when no period attendance_day_segments rows exist)
    const inPeriodOvertimes = (input.approvedOvertimes ?? []).filter((ot) => {
      if (!ot.work_date) return true;
      const d = String(ot.work_date).slice(0, 10);
      return d >= startIso && d <= endIso;
    });

    const rdotDates = new Set<string>(
      inPeriodOvertimes
        .filter((ot) => ot.overtime_type === "rdot" && ot.work_date)
        .map((ot) => String(ot.work_date).slice(0, 10))
    );

    let regularOtNsdMinutes = 0;
    let rdotNsdMinutes = 0;
    const rdotMinutesByDate = new Map<string, number>();

    for (const ot of inPeriodOvertimes) {
      if (ot.start_time && ot.end_time) {
        const win = computeOvertimeWindowMinutes(ot.start_time, ot.end_time);
        if (!win.valid) continue;

        if (ot.work_date) {
          const [otSH, otSM] = parseTimeHm(ot.start_time, 0, 0);
          const [otEH, otEM] = parseTimeHm(ot.end_time, 0, 0);
          const otStartUtc = phtDateHmToUtcMs(ot.work_date.slice(0, 10), otSH, otSM);
          let otEndUtc = phtDateHmToUtcMs(ot.work_date.slice(0, 10), otEH, otEM);
          if (otEndUtc <= otStartUtc) otEndUtc += 24 * 60 * 60_000;
          const otNsd = computeNsdMinutes(otStartUtc, otEndUtc);
          if (ot.overtime_type === "rdot") {
            rdotNsdMinutes += otNsd;
          } else {
            regularOtNsdMinutes += otNsd;
          }
        }

        if (ot.overtime_type === "rdot") {
          const key = String(ot.work_date ?? "rdot").slice(0, 10);
          rdotMinutesByDate.set(key, (rdotMinutesByDate.get(key) ?? 0) + win.durationMinutes);
        }
      }
    }

    for (const mins of rdotMinutesByDate.values()) {
      const firstSpan = Math.min(expectedWorkMins, mins);
      const excess = Math.max(0, mins - expectedWorkMins);
      rdotRegularMinutes += firstSpan;
      rdotExcessMinutes += excess;
    }

    let legacyWorkedRegularMins = 0;
    let inPeriodLogCount = 0;
    let logUndertimeMinutes = 0;

    for (const log of input.attendanceLogs) {
      const logDateIsoForPeriod = resolveLogPhtDate(log);
      if (logDateIsoForPeriod && (logDateIsoForPeriod < startIso || logDateIsoForPeriod > endIso)) {
        continue;
      }

      if (!log.clock_in) continue;
      const clockInMs = Date.parse(log.clock_in);
      if (Number.isNaN(clockInMs)) continue;
      inPeriodLogCount += 1;

      const logDateIsoForWindow = logDateIsoForPeriod ?? toPhtDateStr(clockInMs);
      const effectiveWindow = resolveEffectiveShiftWindow(
        {
          workDate: logDateIsoForWindow,
          scheduledIn: input.shiftStart,
          scheduledOut: input.shiftEnd,
        },
        (input.approvedUndertimes ?? []).filter((u): u is ApprovedUndertimeLike =>
          Boolean(u.work_date)
        )
      );

      const { shiftStartUtcMs, shiftEndUtcMs } = resolveShiftWindowForClockIn(
        clockInMs,
        effectiveWindow.effectiveIn,
        effectiveWindow.effectiveOut
      );

      let rawLateMinutes = 0;
      if (!log.is_rest_day_work) {
        if (typeof log.late_minutes === "number" && log.late_minutes > 0) {
          rawLateMinutes = Math.floor(log.late_minutes);
        } else {
          const diffLate = Math.floor((clockInMs - shiftStartUtcMs) / 60_000);
          if (diffLate > 5) {
            rawLateMinutes = diffLate;
          }
        }
        logUndertimeMinutes += Math.max(0, Math.floor(Number(log.undertime_minutes ?? 0)));
      }
      const effectiveLateMinutes = Math.min(expectedWorkMins, Math.max(0, rawLateMinutes));
      totalLateMinutes += effectiveLateMinutes;

      if (typeof log.overlunch_minutes === "number") {
        totalOverlunchMinutes += Math.max(0, Math.floor(log.overlunch_minutes));
        const rawOb = Math.max(0, Math.floor(Number(log.overbreak_minutes ?? 0)));
        const effectiveOverbreakMinutes = Math.min(
          Math.max(0, expectedWorkMins - effectiveLateMinutes),
          rawOb
        );
        totalOverbreakMinutes += effectiveOverbreakMinutes;
      } else {
        let rawOverbreakMinutes = 0;
        const explicitOverbreak = Number(log.overbreak_minutes ?? 0);
        if (explicitOverbreak > 0) {
          rawOverbreakMinutes = Math.floor(explicitOverbreak);
        } else {
          const lunchOver = Math.max(0, Number(log.total_lunch_minutes ?? 0) - 60);
          const shortOver = Math.max(0, Number(log.total_break_minutes ?? 0) - 30);
          rawOverbreakMinutes = Math.floor(lunchOver + shortOver);
        }
        const effectiveOverbreakMinutes = Math.min(
          Math.max(0, expectedWorkMins - effectiveLateMinutes),
          Math.max(0, rawOverbreakMinutes)
        );
        totalOverbreakMinutes += effectiveOverbreakMinutes;
      }

      if (!log.clock_out) continue;
      const clockOutMs = Date.parse(log.clock_out);
      if (Number.isNaN(clockOutMs) || clockOutMs <= clockInMs) continue;

      const elapsedClockMinutes = Math.max(0, Math.floor((clockOutMs - clockInMs) / 60_000));
      const unpaidLunchMinutes = Math.max(60, Number(log.total_lunch_minutes ?? 60));
      const netWorkedMinutes = Math.max(0, elapsedClockMinutes - unpaidLunchMinutes);
      legacyWorkedRegularMins += Math.min(expectedWorkMins, netWorkedMinutes);

      const isRdotLog = Boolean(log.is_rest_day_work) || rdotDates.has(logDateIsoForWindow);

      const otPastShiftEndMinutes = Math.floor((clockOutMs - shiftEndUtcMs) / 60_000);
      if (!isRdotLog && otPastShiftEndMinutes >= 30 && netWorkedMinutes > expectedWorkMins) {
        eligibleOtMinutes += Math.min(
          120,
          otPastShiftEndMinutes,
          netWorkedMinutes - expectedWorkMins
        );
      }

      const logNsdMinutes =
        typeof log.night_diff_minutes === "number" && log.night_diff_minutes > 0
          ? Math.floor(log.night_diff_minutes)
          : computeNsdMinutes(clockInMs, clockOutMs);
      nightDiffMinutes += logNsdMinutes;
    }

    hasWorkedTimeInPeriod =
      inPeriodLogCount > 0 ||
      eligibleOtMinutes + rdotRegularMinutes + rdotExcessMinutes > 0 ||
      nightDiffMinutes > 0;

    // Evaluate unworked regular/double holidays even when segments are absent
    if (input.holidays && input.holidays.length > 0) {
      const holidayEval = evaluateUnworkedRegularHolidays({
        periodStart: startIso,
        periodEnd: endIso,
        startDate: startDateIso,
        payBasis,
        monthlyDivisor: input.monthlyDivisor ?? 261,
        dailyRate,
        holidays: input.holidays,
        workDays: input.workDays,
        workedDates: allWorkedDates,
        paidLeaveDates,
        dayStatuses: input.dayStatuses,
      });
      holidayDecisions = holidayEval.decisions;
      unworkedHolidayPay = holidayEval.totalIncrementalHolidayPay;
      if (payBasis === "monthly") {
        holidayForfeitureDeduction = holidayEval.totalForfeitureDeduction;
      }
    }

    if (payBasis === "daily") {
      basicPay = round2(legacyWorkedRegularMins * perMinuteRate + unworkedHolidayPay);
    }

    nightDiffHours = round2(nightDiffMinutes / 60);

    regularOtPay = round2((eligibleOtMinutes / 60) * hourlyRate * 1.25);
    const rdotRegularPay = round2((rdotRegularMinutes / 60) * hourlyRate * 1.3);
    const rdotExcessPay = round2((rdotExcessMinutes / 60) * hourlyRate * 1.69);
    rdotPay = round2(rdotRegularPay + rdotExcessPay);
    overtimePay = round2(
      regularOtPay + rdotPay + (payBasis === "monthly" ? unworkedHolidayPay : 0)
    );

    const otNsdTotal = regularOtNsdMinutes + rdotNsdMinutes;
    const baseNsdFromLogs = Math.max(0, nightDiffMinutes - otNsdTotal);
    const baseNsdPay = (baseNsdFromLogs / 60) * hourlyRate * 0.1;
    const regularOtNsdPay = (regularOtNsdMinutes / 60) * hourlyRate * 1.25 * 0.1;
    const rdotNsdPay = (rdotNsdMinutes / 60) * hourlyRate * 1.3 * 0.1;
    nightDiffPay = round2(baseNsdPay + regularOtNsdPay + rdotNsdPay);

    const requestUndertimeMins = (input.approvedUndertimes ?? []).reduce((sum, ut) => {
      const statusOk = !ut.status || String(ut.status).toLowerCase() === "approved";
      const modeOk = (ut.deduction_mode ?? "payroll_deduction") === "payroll_deduction";
      const workDate = ut.work_date ? String(ut.work_date).slice(0, 10) : null;
      const inPeriod = !workDate || (workDate >= startIso && workDate <= endIso);
      const mins = Math.max(0, Math.floor(Number(ut.undertime_minutes ?? 0)));
      return statusOk && modeOk && inPeriod ? sum + mins : sum;
    }, 0);
    totalApprovedUndertimeMinutes = Math.max(logUndertimeMinutes, requestUndertimeMins);

    if (payBasis === "monthly") {
      undertimeDeduction = round2(perMinuteRate * totalApprovedUndertimeMinutes);
      lateDeduction = round2(totalLateMinutes * perMinuteRate);
      overbreakDeduction = round2(totalOverbreakMinutes * perMinuteRate);
      overlunchDeduction = round2(totalOverlunchMinutes * perMinuteRate);
    }
  }

  const totalOtMinutes = eligibleOtMinutes + rdotRegularMinutes + rdotExcessMinutes;
  const eligibleOtHours = round2(totalOtMinutes / 60);

  const itemizedAllowances = (input.contractAllowances ?? []).filter((a) => a.amount > 0);
  const allowanceSumMonthly =
    itemizedAllowances.length > 0
      ? itemizedAllowances.reduce((sum, a) => sum + Math.max(0, a.amount), 0)
      : Math.max(0, Number(input.contractMonthlyAllowance ?? 0));

  let periodContractAllowance = round2(allowanceSumMonthly * compScaleFactor);

  const oneTimeAllowances = round2(Math.max(0, Number(input.allowances ?? 0)));
  let allowances = round2(periodContractAllowance + oneTimeAllowances);
  const hrBonuses = round2(Math.max(0, Number(input.hrBonuses ?? 0)));

  const { absentDays: unexcusedAbsentDays } = computeUnexcusedAbsences({
    periodStart: startIso,
    periodEnd: endIso,
    effectiveStartDate: startDateIso,
    workDays: input.workDays,
    shiftEnd: input.shiftEnd,
    attendanceLogs: input.attendanceLogs,
    approvedLeaves: input.approvedLeaves,
    approvedUndertimes: (input.approvedUndertimes ?? []).filter(
      (u): u is ApprovedUndertimeLike => Boolean(u.work_date && u.requested_out)
    ),
    holidayDates: holidayDateSet,
  });

  const itemizedIncentives = (input.contractIncentives ?? []).filter((i) => i.amount > 0);
  let attendanceIncentiveAwarded = 0;
  let attendanceIncentiveForfeited = false;
  let performanceIncentivesAwarded = 0;
  const awardedIncentiveLabels: string[] = [];

  if (itemizedIncentives.length > 0) {
    for (const inc of itemizedIncentives) {
      const periodAmt = round2(inc.amount * compScaleFactor);
      const isAttendanceType =
        inc.type === "attendance" || inc.label.toLowerCase().includes("attendance");
      if (isAttendanceType) {
        if (totalLateMinutes === 0 && unexcusedAbsentDays === 0 && periodAmt > 0) {
          attendanceIncentiveAwarded = round2(attendanceIncentiveAwarded + periodAmt);
          awardedIncentiveLabels.push(`${inc.label} (+₱${periodAmt.toFixed(2)})`);
        } else {
          attendanceIncentiveForfeited = true;
        }
      } else if (periodAmt > 0) {
        performanceIncentivesAwarded = round2(performanceIncentivesAwarded + periodAmt);
        awardedIncentiveLabels.push(`${inc.label} (+₱${periodAmt.toFixed(2)})`);
      }
    }
  } else {
    const contractAttendanceIncentive = Math.max(
      0,
      Number(input.contractAttendanceIncentive ?? 0)
    );
    const periodAttendanceIncentive = round2(contractAttendanceIncentive * compScaleFactor);
    if (periodAttendanceIncentive > 0) {
      if (totalLateMinutes === 0 && unexcusedAbsentDays === 0) {
        attendanceIncentiveAwarded = periodAttendanceIncentive;
        awardedIncentiveLabels.push(
          `Attendance Incentive (+₱${attendanceIncentiveAwarded.toFixed(2)})`
        );
      } else {
        attendanceIncentiveForfeited = true;
      }
    }
  }

  let bonuses = round2(
    nightDiffPay + hrBonuses + attendanceIncentiveAwarded + performanceIncentivesAwarded
  );

  // Daily-paid workers do not get an absence deduction on top of 0 earned pay for unworked days
  let absenceDeduction =
    payBasis === "daily" ? 0 : round2(unexcusedAbsentDays * dailyRate);
  const hrOtherDeductions = round2(Math.max(0, Number(input.hrOtherDeductions ?? 0)));

  let grossPay = round2(basicPay + overtimePay + allowances + bonuses);

  // 1. SSS (2025/2026): 5% Employee Share on MSC ₱5,000–₱35,000 (₱250–₱1,750/mo)
  const effectiveMonthlyRef =
    payBasis === "daily" ? dailyRate * 22 : monthlyBase;
  const monthlyMsc =
    effectiveMonthlyRef > 0
      ? Math.min(35_000, Math.max(5_000, Math.round(effectiveMonthlyRef / 500) * 500))
      : 0;
  const monthlySss = monthlyMsc > 0 ? round2(monthlyMsc * 0.05) : 0;
  const statutoryScale = simulateFullMonth ? 1 / freqDivisor : periodProRataFactor;
  let sss = round2(monthlySss * statutoryScale);

  // 2. PhilHealth: 5% total / 2.5% EE share, ₱10,000 floor (₱250/mo) and ₱100,000 ceiling (₱2,500/mo)
  const monthlyPhilhealth =
    effectiveMonthlyRef > 0
      ? round2(Math.min(2_500, Math.max(250, effectiveMonthlyRef * 0.025)))
      : 0;
  let philhealth = round2(monthlyPhilhealth * statutoryScale);

  // 3. Pag-IBIG: 1% (<= ₱1,500) / 2% (> ₱1,500) EE share on salary capped at ₱10,000 (₱200.00/mo max)
  const monthlyPagibig =
    effectiveMonthlyRef > 0
      ? round2(
          Math.min(
            200,
            Math.min(10_000, effectiveMonthlyRef) *
              (effectiveMonthlyRef <= 1_500 ? 0.01 : 0.02)
          )
        )
      : 0;
  let pagibig = round2(monthlyPagibig * statutoryScale);

  // 4. De Minimis Tax Shield (BIR statutory exemptions)
  const monthlyDeMinimisExempt = itemizedAllowances.reduce(
    (sum, item) => sum + computeDeMinimisMonthlyExempt(item.label, item.amount),
    0
  );
  let deMinimisExemptAmount = round2(monthlyDeMinimisExempt * compScaleFactor);

  // 5. BIR TRAIN Withholding Tax (subtract unworked-time deductions so late/absent employees
  // are never taxed on unearned salary)
  const unworkedTimeDeductions = round2(
    lateDeduction +
      undertimeDeduction +
      overlunchDeduction +
      overbreakDeduction +
      holidayForfeitureDeduction +
      absenceDeduction
  );
  let taxableIncome = round2(
    Math.max(
      0,
      grossPay - unworkedTimeDeductions - deMinimisExemptAmount - sss - philhealth - pagibig
    )
  );
  let withholdingTax =
    statutoryScale > 0 && taxableIncome > 0
      ? round2(computeMonthlyBirTrainTax(taxableIncome / statutoryScale) * statutoryScale)
      : 0;

  let otherDeductions = round2(unworkedTimeDeductions + hrOtherDeductions);
  let totalDeductions = round2(
    sss + philhealth + pagibig + withholdingTax + otherDeductions
  );
  let netPay = round2(Math.max(0, grossPay - totalDeductions));

  // Short-cutoff (< 12 calendar days) zero-work guardrail:
  // If 0 worked mins, 0 paid leave days in period, and 0 paid unworked holidays -> zero out pay, allowances, and deductions.
  let hasPaidLeaveInPeriod = false;
  for (const d of paidLeaveDates) {
    if (d >= startIso && d <= endIso) {
      hasPaidLeaveInPeriod = true;
      break;
    }
  }
  const hasPaidUnworkedHoliday =
    unworkedHolidayPay > 0 || holidayDecisions.some((d) => !d.worked && d.eligible);

  if (
    isShortCutoff &&
    !simulateFullMonth &&
    !hasWorkedTimeInPeriod &&
    !hasPaidLeaveInPeriod &&
    !hasPaidUnworkedHoliday
  ) {
    basicPay = 0;
    overtimePay = 0;
    periodContractAllowance = 0;
    allowances = 0;
    bonuses = 0;
    grossPay = 0;
    sss = 0;
    philhealth = 0;
    pagibig = 0;
    deMinimisExemptAmount = 0;
    taxableIncome = 0;
    withholdingTax = 0;
    lateDeduction = 0;
    undertimeDeduction = 0;
    overlunchDeduction = 0;
    overbreakDeduction = 0;
    holidayForfeitureDeduction = 0;
    absenceDeduction = 0;
    otherDeductions = 0;
    totalDeductions = 0;
    netPay = 0;
  }

  const rdotTotalHours = round2((rdotRegularMinutes + rdotExcessMinutes) / 60);
  const computationLabel = simulateFullMonth
    ? "Demo Computation (Full Month Simulation)"
    : `Pro-Rated Period Computation (${effectiveWorkingDays} working day(s))`;
  const remarksParts = [
    computationLabel,
    `OT: ${round2(eligibleOtMinutes / 60).toFixed(2)}h (₱${regularOtPay.toFixed(2)})`,
    ...(rdotTotalHours > 0
      ? [
          `RDOT: ${rdotTotalHours.toFixed(2)}h (₱${rdotPay.toFixed(2)}${
            rdotExcessMinutes > 0
              ? ` incl. ${round2(rdotExcessMinutes / 60).toFixed(2)}h @1.69x`
              : " @1.30x"
          })`,
        ]
      : []),
    ...(holidayAndRestPremiumPay > 0
      ? [`Holiday/Rest Add-on: +₱${holidayAndRestPremiumPay.toFixed(2)}`]
      : []),
    ...(unworkedHolidayPay > 0
      ? [`Unworked Holiday Pay: +₱${unworkedHolidayPay.toFixed(2)}`]
      : []),
    ...(holidayForfeitureDeduction > 0
      ? [`Holiday Forfeited (prior unpaid absence): -₱${holidayForfeitureDeduction.toFixed(2)}`]
      : []),
    `Night Diff: ${nightDiffHours.toFixed(2)}h (₱${nightDiffPay.toFixed(2)})`,
    `Late: ${totalLateMinutes}m (-₱${lateDeduction.toFixed(2)})`,
    `Absent: ${unexcusedAbsentDays}d (-₱${absenceDeduction.toFixed(2)})`,
  ];
  if (isMidCutoffProrated && startDateIso) {
    remarksParts.push(`Prorated from start date ${startDateIso}`);
  }
  if (totalApprovedUndertimeMinutes > 0) {
    remarksParts.push(
      `Undertime: ${totalApprovedUndertimeMinutes}m (-₱${undertimeDeduction.toFixed(2)})`
    );
  }
  if (totalOverlunchMinutes > 0) {
    remarksParts.push(
      `Overlunch deduction: ${totalOverlunchMinutes}m (-₱${overlunchDeduction.toFixed(2)})`
    );
  }
  if (totalOverbreakMinutes > 0) {
    remarksParts.push(
      `Overbreak deduction: ${totalOverbreakMinutes}m (-₱${overbreakDeduction.toFixed(2)})`
    );
  }
  if (itemizedAllowances.length > 0) {
    const itemizedText = itemizedAllowances
      .map((a) => `${a.label} (+₱${round2(a.amount * compScaleFactor).toFixed(2)})`)
      .join(", ");
    remarksParts.push(`Allowances: ${itemizedText}`);
  } else if (periodContractAllowance > 0) {
    remarksParts.push(`Allowance: +₱${periodContractAllowance.toFixed(2)}`);
  }
  if (awardedIncentiveLabels.length > 0) {
    remarksParts.push(`Incentives: ${awardedIncentiveLabels.join(", ")}`);
  }
  if (attendanceIncentiveForfeited) {
    remarksParts.push("Attendance Incentive forfeited (late/absent)");
  }
  if (input.customRemarks?.trim()) {
    remarksParts.push(input.customRemarks.trim());
  }

  return {
    basic_pay: basicPay,
    overtime_pay: overtimePay,
    allowances,
    bonuses,
    gross_pay: grossPay,
    sss_contribution: sss,
    philhealth_contrib: philhealth,
    pagibig_contrib: pagibig,
    withholding_tax: withholdingTax,
    other_deductions: otherDeductions,
    total_deductions: totalDeductions,
    net_pay: netPay,
    remarks: remarksParts.join(" | "),
    breakdown: {
      dailyRate: round2(dailyRate),
      hourlyRate: round2(hourlyRate),
      perMinuteRate,
      eligibleOtMinutes,
      eligibleOtHours,
      regularOtMinutes: eligibleOtMinutes,
      regularOtPay,
      rdotRegularMinutes,
      rdotExcessMinutes,
      rdotPay,
      holidayAndRestPremiumPay,
      unworkedHolidayPay,
      holidayForfeitureDeduction,
      unapprovedOtMinutes,
      nightDiffMinutes,
      nightDiffHours,
      nightDiffPay,
      deMinimisExemptAmount,
      taxableIncome,
      totalLateMinutes,
      lateDeduction,
      totalApprovedUndertimeMinutes,
      undertimeDeduction,
      totalOverbreakMinutes,
      overbreakDeduction,
      totalOverlunchMinutes,
      overlunchDeduction,
      unexcusedAbsentDays,
      absenceDeduction,
      periodContractAllowance,
      attendanceIncentiveAwarded,
      attendanceIncentiveForfeited,
      performanceIncentivesAwarded,
      isProrated,
      prorateFactor: round2(prorateFactor),
      hrBonuses,
      hrOtherDeductions,
    },
  };
}
