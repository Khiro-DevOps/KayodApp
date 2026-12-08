/**
 * Kayod Clock-In Engine (Phase 1) — pure, dependency-free decision logic.
 *
 * All time math uses Asia/Manila server time (UTC+8, no DST); the browser clock
 * is never trusted. Gates run in order and stop at the first hard block:
 *
 *   1. Employment status & start-date integrity
 *   2. Start-date gate (target-shift-date aware)
 *   3. Open-shift check (stale auto-close vs. active)
 *   4. Leave & day type on target_shift_date
 *   5. Time window (5A scheduled / 5B unscheduled)
 *   6. Work mode & location   -> evaluateClockInLocation()
 *   7. Snapshot on insert     -> buildAttendanceSnapshot()
 *
 * Target-shift-date resolution (applies EVERY day, not only Day 1):
 *   Look at yesterday / today / tomorrow and pick the latest-starting shift whose
 *   [earliest_allowed_punch, max(expected_end, approved_postshift_ot_end)) window
 *   contains `now`. If none contains `now`, default to today (5A then yields
 *   TOO_EARLY / MISSED_CLOCK_IN, or 5B when today is unscheduled).
 *
 * Regular vs OT is SCHEDULE-BASED: regular hours live inside
 * [expected_start, expected_end]; OT is approved time outside that window.
 */

export const PHT_OFFSET_MS = 8 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;
export const EARLY_PUNCH_WINDOW_MINS = 30;
export const STALE_SCHEDULED_BUFFER_MS = 4 * 60 * MINUTE_MS;
export const STALE_UNSCHEDULED_MS = 16 * 60 * MINUTE_MS;
export const DEFAULT_EXPECTED_WORK_MINS = 480;
export const DEFAULT_LUNCH_MINS = 60;
export const DEFAULT_BREAK_COUNT = 2;

/** Statuses allowed to clock in (fail-closed allow-list; superset of the deny-list rule). */
export const CLOCK_IN_ALLOWED_STATUSES = [
  "active",
  "probationary",
  "regular",
  "on_leave",
  "offboarding",
] as const;

export type HardBlockCode =
  | "INACTIVE_EMPLOYEE"
  | "MISSING_START_DATE"
  | "PRE_START_DATE"
  | "ON_APPROVED_LEAVE"
  | "UNSCHEDULED_WORK_DAY"
  | "TOO_EARLY"
  | "MISSED_CLOCK_IN";

export type AttendanceFlag =
  | "UNSCHEDULED_WORK_DAY"
  | "OUT_OF_ZONE_IN"
  | "GPS_UNAVAILABLE"
  | "LATE"
  | "POST_SHIFT_OT"
  | "PRESHIFT_OT"
  | "HALF_DAY_LEAVE";

export type EffectiveWorkMode = "onsite" | "wfh" | "field";
export type DailyDefaultMode = "onsite" | "wfh" | "off";
export type UndertimeKind = "early_out" | "late_in" | "half_day_first" | "half_day_second";

export interface ApprovedOtInput {
  id: string;
  start_time: string; // HH:MM[:SS] Manila wall clock
  end_time: string;
}

export interface ApprovedUndertimeInput {
  undertime_type?: string | null;
  requested_in?: string | null;
  requested_out?: string | null;
}

/** Everything the engine needs to know about ONE calendar date (Manila). */
export interface DayPlanInput {
  date: string; // YYYY-MM-DD
  /** Rostered shift for this date; null when the roster marks the day off / no schedule. */
  schedule: { start: string; end: string } | null;
  /** Regular or special non-working holiday on this date. */
  isHoliday: boolean;
  approvedOt: ApprovedOtInput[];
  hasFullDayLeave: boolean;
  approvedUndertime: ApprovedUndertimeInput | null;
  workModeOverride: EffectiveWorkMode | null;
  /** Per-day default from roster/contract (`off` = rest day). */
  defaultWorkMode: DailyDefaultMode;
  /** Mode to use when the default is `off` (rest-day / unscheduled work). */
  restDayFallbackMode: EffectiveWorkMode;
}

export interface OpenShiftInput {
  id: string;
  clock_in: string;
  scheduled_end?: string | null;
  approved_postshift_ot_end?: string | null;
}

export interface AttendancePolicyInput {
  graceMins: number;
  graceDeductsFromStart: boolean;
  blockUnscheduledRestDay: boolean;
  halfDayBreakCount: 0 | 1;
  defaultMonthlyDivisor: number;
  /** When true, rostered shifts on holidays require an approved RDOT/holiday request. Defaults to false. */
  requireHolidayWorkApproval?: boolean;
}

export interface ClockInEngineInput {
  nowMs: number;
  employee: {
    employmentStatus: string | null | undefined;
    startDate: string | null | undefined;
  };
  policy: AttendancePolicyInput;
  /** Must contain yesterday, today and tomorrow (Manila dates). */
  days: Record<string, DayPlanInput>;
  openShift: OpenShiftInput | null;
}

export interface ResolvedShiftPlan {
  targetShiftDate: string;
  shiftKind: "scheduled" | "unscheduled" | "post_shift_ot";
  attendanceStatus: "present" | "late" | "post_shift_ot" | "pending_review";
  reviewStatus: "none" | "pending_review";
  scheduledStartMs: number | null;
  scheduledEndMs: number | null;
  expectedStartMs: number | null;
  expectedEndMs: number | null;
  approvedPreshiftOtStartMs: number | null;
  approvedPostshiftOtEndMs: number | null;
  effectiveWorkStartMs: number;
  preshiftOtStartMs: number | null;
  preshiftOtMins: number;
  isPreapprovedOt: boolean;
  overtimeRequestId: string | null;
  lateMinutes: number;
  expectedWorkMins: number;
  expectedLunchMins: number;
  expectedBreakCount: number;
  halfDayPortion: "first_half_off" | "second_half_off" | null;
  graceMins: number;
  graceDeductsFromStart: boolean;
  effectiveWorkMode: EffectiveWorkMode;
  /** Rest-day / holiday work (approved RDOT or unscheduled). */
  isRestDayWork: boolean;
  flags: AttendanceFlag[];
  /** Soft flags that require an employee note before the punch is accepted. */
  notesRequiredFor: AttendanceFlag[];
}

export type ClockInDecision =
  | {
      kind: "block";
      code: HardBlockCode;
      message: string;
      targetShiftDate?: string;
      countdownSeconds?: number;
      /** For MISSED_CLOCK_IN: UI should open a Time Correction Request. */
      promptCorrectionRequest?: boolean;
      /** Stale open shift discovered in Gate 3 that should still be auto-closed. */
      autoCloseLogId?: string | null;
    }
  | { kind: "active_shift"; logId: string }
  | { kind: "proceed"; autoCloseLogId: string | null; plan: ResolvedShiftPlan };

// ─── Manila time helpers ───────────────────────────────────────────────────

export function manilaDateStr(ms: number): string {
  const d = new Date(ms + PHT_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate()
  ).padStart(2, "0")}`;
}

export function addDaysIso(dateIso: string, delta: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** Manila midnight (00:00 PHT) of `dateIso` as UTC ms. */
export function manilaMidnightMs(dateIso: string): number {
  return Date.parse(`${dateIso}T00:00:00Z`) - PHT_OFFSET_MS;
}

export function parseHmToMinutes(hm: string | null | undefined): number | null {
  const parts = String(hm ?? "").trim().split(":");
  const h = Number.parseInt(parts[0] ?? "", 10);
  const m = Number.parseInt(parts[1] ?? "0", 10);
  if (!Number.isFinite(h) || h < 0 || h > 23) return null;
  if (!Number.isFinite(m) || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function atManila(dateIso: string, hm: string | null | undefined): number | null {
  const mins = parseHmToMinutes(hm);
  if (mins === null) return null;
  return manilaMidnightMs(dateIso) + mins * MINUTE_MS;
}

/** Anchors a Manila HH:MM to the instant nearest `anchorMs` (±12h). */
function anchorNear(dateIso: string, hm: string | null | undefined, anchorMs: number): number | null {
  const base = atManila(dateIso, hm);
  if (base === null) return null;
  const halfDay = 12 * 60 * MINUTE_MS;
  if (base - anchorMs > halfDay) return base - 24 * 60 * MINUTE_MS;
  if (anchorMs - base > halfDay) return base + 24 * 60 * MINUTE_MS;
  return base;
}

function minutesBetween(fromMs: number, toMs: number): number {
  return Math.floor((toMs - fromMs) / MINUTE_MS);
}

// ─── Per-day window construction ──────────────────────────────────────────

interface DayWindow {
  date: string;
  /** "roster" = rostered shift; "rdot" = approved rest-day / holiday OT request is the schedule. */
  basis: "roster" | "rdot";
  scheduledStartMs: number;
  scheduledEndMs: number;
  preshiftOtStartMs: number | null;
  postshiftOtEndMs: number | null;
  isPreapprovedOt: boolean;
  overtimeRequestId: string | null;
  earliestPunchMs: number;
  latestPunchMs: number;
}

function buildWindowFromTimes(date: string, startHm: string, endHm: string): { start: number; end: number } | null {
  const start = atManila(date, startHm);
  let end = atManila(date, endHm);
  if (start === null || end === null) return null;
  if (end <= start) end += 24 * 60 * MINUTE_MS; // cross-midnight shift
  return { start, end };
}

/**
 * A rostered day counts as "scheduled" when `effectiveMode !== "off"`, even on holidays,
 * unless `requireHolidayWorkApproval` is explicitly enabled.
 */
export function buildDayWindow(
  day: DayPlanInput,
  options?: { requireHolidayWorkApproval?: boolean }
): DayWindow | null {
  const effectiveMode = day.workModeOverride ?? day.defaultWorkMode;
  const holidayRequiresApproval = Boolean(options?.requireHolidayWorkApproval && day.isHoliday);
  const rosterWindow =
    day.schedule && effectiveMode !== "off" && !holidayRequiresApproval
      ? buildWindowFromTimes(day.date, day.schedule.start, day.schedule.end)
      : null;

  if (rosterWindow) {
    let preshift: number | null = null;
    let postshift: number | null = null;
    let otId: string | null = null;
    for (const ot of day.approvedOt) {
      const otStart = anchorNear(day.date, ot.start_time, rosterWindow.start);
      if (otStart === null) continue;
      let otEnd = atManila(manilaDateStr(otStart), ot.end_time);
      if (otEnd === null) continue;
      if (otEnd <= otStart) otEnd += 24 * 60 * MINUTE_MS;

      if (otStart < rosterWindow.start) {
        preshift = preshift === null ? otStart : Math.min(preshift, otStart);
        otId ??= ot.id;
      }
      if (otEnd > rosterWindow.end) {
        postshift = postshift === null ? otEnd : Math.max(postshift, otEnd);
        otId ??= ot.id;
      }
    }
    const earliestBase = preshift ?? rosterWindow.start;
    return {
      date: day.date,
      basis: "roster",
      scheduledStartMs: rosterWindow.start,
      scheduledEndMs: rosterWindow.end,
      preshiftOtStartMs: preshift,
      postshiftOtEndMs: postshift,
      isPreapprovedOt: day.approvedOt.length > 0,
      overtimeRequestId: otId ?? day.approvedOt[0]?.id ?? null,
      earliestPunchMs: earliestBase - EARLY_PUNCH_WINDOW_MINS * MINUTE_MS,
      latestPunchMs: Math.max(rosterWindow.end, postshift ?? rosterWindow.end),
    };
  }

  // Rest day / holiday / unrostered: merge all approved RDOT/holiday requests into one window.
  const validOtWindows = day.approvedOt
    .map((ot) => {
      const w = buildWindowFromTimes(day.date, ot.start_time, ot.end_time);
      return w ? { id: ot.id, start: w.start, end: w.end } : null;
    })
    .filter((w): w is { id: string; start: number; end: number } => w !== null)
    .sort((a, b) => a.start - b.start);

  if (validOtWindows.length > 0) {
    const mergedStart = Math.min(...validOtWindows.map((w) => w.start));
    const mergedEnd = Math.max(...validOtWindows.map((w) => w.end));
    return {
      date: day.date,
      basis: "rdot",
      scheduledStartMs: mergedStart,
      scheduledEndMs: mergedEnd,
      preshiftOtStartMs: null,
      postshiftOtEndMs: null,
      isPreapprovedOt: true,
      overtimeRequestId: validOtWindows[0].id,
      earliestPunchMs: mergedStart - EARLY_PUNCH_WINDOW_MINS * MINUTE_MS,
      latestPunchMs: mergedEnd,
    };
  }
  return null;
}

/**
 * Picks the shift date a punch at `nowMs` belongs to (yesterday / today / tomorrow).
 * Latest-starting window that contains `now` wins; otherwise today.
 */
export function resolveTargetShiftDate(
  nowMs: number,
  days: Record<string, DayPlanInput>,
  options?: { requireHolidayWorkApproval?: boolean }
): string {
  const today = manilaDateStr(nowMs);
  const candidates = [addDaysIso(today, -1), today, addDaysIso(today, 1)];
  let best: DayWindow | null = null;
  for (const date of candidates) {
    const day = days[date];
    if (!day) continue;
    const w = buildDayWindow(day, options);
    if (!w) continue;
    if (nowMs >= w.earliestPunchMs && nowMs < w.latestPunchMs) {
      if (!best || w.scheduledStartMs > best.scheduledStartMs) best = w;
    }
  }
  return best?.date ?? today;
}

// ─── Gate 1 ───────────────────────────────────────────────────────────────

export function isClockInAllowedStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return (CLOCK_IN_ALLOWED_STATUSES as readonly string[]).includes(status.trim().toLowerCase());
}

// ─── Gate 2 SSR Pre-Start Helper ──────────────────────────────────────────

export interface PreStartGateState {
  isPreStart: boolean;
  startDate: string | null;
  countdownSeconds: number;
  message: string | null;
}

/**
 * Evaluates Gate 2 (Start Date Gate) for SSR / initial page load using
 * Asia/Manila server time, including the scoped Day-1 23:30 midnight exception.
 */
export function evaluatePreStartState(params: {
  nowMs: number;
  startDate: string | null | undefined;
  day1ShiftStart?: string | null;
  day1IsScheduled?: boolean;
}): PreStartGateState {
  const startDate = params.startDate?.slice(0, 10) || null;
  if (!startDate) {
    return { isPreStart: false, startDate: null, countdownSeconds: 0, message: null };
  }

  const todayPh = manilaDateStr(params.nowMs);
  if (todayPh >= startDate) {
    return { isPreStart: false, startDate, countdownSeconds: 0, message: null };
  }

  const startMidnight = manilaMidnightMs(startDate);
  const tomorrowPh = addDaysIso(todayPh, 1);
  const shiftStartMins = parseHmToMinutes(params.day1ShiftStart);
  const hasMidnightDay1Shift =
    params.day1IsScheduled !== false &&
    shiftStartMins !== null &&
    shiftStartMins >= 0 &&
    shiftStartMins <= 29;

  if (
    tomorrowPh === startDate &&
    hasMidnightDay1Shift &&
    params.nowMs >= startMidnight - EARLY_PUNCH_WINDOW_MINS * MINUTE_MS
  ) {
    return { isPreStart: false, startDate, countdownSeconds: 0, message: null };
  }

  return {
    isPreStart: true,
    startDate,
    countdownSeconds: Math.max(0, Math.ceil((startMidnight - params.nowMs) / 1000)),
    message: `Clock-in opens on your start date (${startDate}).`,
  };
}

// ─── Gate 3 ───────────────────────────────────────────────────────────────

export function computeStaleCutoffMs(row: OpenShiftInput): number {
  const schedEnd = row.scheduled_end ? Date.parse(row.scheduled_end) : NaN;
  const otEnd = row.approved_postshift_ot_end ? Date.parse(row.approved_postshift_ot_end) : NaN;
  const ends = [schedEnd, otEnd].filter((n) => Number.isFinite(n));
  if (ends.length > 0) {
    return Math.max(...ends) + STALE_SCHEDULED_BUFFER_MS;
  }
  return Date.parse(row.clock_in) + STALE_UNSCHEDULED_MS;
}

// ─── Gate 4 helpers ───────────────────────────────────────────────────────

function deriveLunchAndWork(spanMins: number): { lunch: number; work: number; breaks: number } {
  const lunch = spanMins >= 360 ? DEFAULT_LUNCH_MINS : 0;
  const work = Math.max(0, spanMins - lunch);
  const breaks = work >= 360 ? DEFAULT_BREAK_COUNT : work >= 120 ? 1 : 0;
  return { lunch, work, breaks };
}

// ─── Main evaluator (gates 1–5) ──────────────────────────────────────────

export function evaluateClockIn(input: ClockInEngineInput): ClockInDecision {
  const { nowMs, employee, policy, days, openShift } = input;
  const graceMins = Math.max(0, Math.round(policy.graceMins));

  // 1. Employment status & start-date integrity
  if (!isClockInAllowedStatus(employee.employmentStatus)) {
    return {
      kind: "block",
      code: "INACTIVE_EMPLOYEE",
      message: "Clock-in is disabled for your current employment status. Please contact HR.",
    };
  }
  const startDate = employee.startDate?.slice(0, 10) || null;
  if (!startDate) {
    return {
      kind: "block",
      code: "MISSING_START_DATE",
      message: "Your employment start date is not set. HR must complete your record before you can clock in.",
    };
  }

  // 2. Start-date gate
  const todayPh = manilaDateStr(nowMs);
  const windowOptions = { requireHolidayWorkApproval: policy.requireHolidayWorkApproval };
  const targetShiftDate = resolveTargetShiftDate(nowMs, days, windowOptions);
  const startMidnight = manilaMidnightMs(startDate);
  const preStart =
    todayPh < startDate &&
    // Scoped midnight exception: only Day-1 shifts whose early-punch window opens on the eve
    // (i.e. start 00:00–00:29) and only from 23:30 onward.
    !(targetShiftDate === startDate && nowMs >= startMidnight - EARLY_PUNCH_WINDOW_MINS * MINUTE_MS);
  if (preStart || targetShiftDate < startDate) {
    return {
      kind: "block",
      code: "PRE_START_DATE",
      message: `Clock-in opens on your start date (${startDate}).`,
      targetShiftDate,
      countdownSeconds: Math.max(0, Math.ceil((startMidnight - nowMs) / 1000)),
    };
  }

  // 3. Open shift check (uses the row's own snapshot, never the current schedule)
  let autoCloseLogId: string | null = null;
  if (openShift) {
    if (nowMs <= computeStaleCutoffMs(openShift)) {
      return { kind: "active_shift", logId: openShift.id };
    }
    autoCloseLogId = openShift.id;
  }

  // 4. Leave & day type on target_shift_date
  const day = days[targetShiftDate];
  if (!day) {
    throw new Error(`clock-in-engine: missing day plan for ${targetShiftDate}`);
  }
  if (day.hasFullDayLeave) {
    return {
      kind: "block",
      code: "ON_APPROVED_LEAVE",
      message: "Cannot clock in while on approved leave. HR must cancel or shorten your leave first.",
      targetShiftDate,
      autoCloseLogId,
    };
  }

  const effectiveWorkMode: EffectiveWorkMode =
    day.workModeOverride ??
    (day.defaultWorkMode === "off" ? day.restDayFallbackMode : day.defaultWorkMode);

  const window = buildDayWindow(day, windowOptions);

  // 4 → 5B: no schedule and no approved request
  if (!window) {
    if (policy.blockUnscheduledRestDay) {
      return {
        kind: "block",
        code: "UNSCHEDULED_WORK_DAY",
        message: "No schedule or approved rest-day/holiday work request for today. File a request first.",
        targetShiftDate,
        autoCloseLogId,
      };
    }
    return {
      kind: "proceed",
      autoCloseLogId,
      plan: {
        targetShiftDate,
        shiftKind: "unscheduled",
        attendanceStatus: "pending_review",
        reviewStatus: "pending_review",
        scheduledStartMs: null,
        scheduledEndMs: null,
        expectedStartMs: null,
        expectedEndMs: null,
        approvedPreshiftOtStartMs: null,
        approvedPostshiftOtEndMs: null,
        effectiveWorkStartMs: nowMs,
        preshiftOtStartMs: null,
        preshiftOtMins: 0,
        isPreapprovedOt: false,
        overtimeRequestId: null,
        lateMinutes: 0,
        expectedWorkMins: DEFAULT_EXPECTED_WORK_MINS,
        expectedLunchMins: DEFAULT_LUNCH_MINS,
        expectedBreakCount: DEFAULT_BREAK_COUNT,
        halfDayPortion: null,
        graceMins,
        graceDeductsFromStart: policy.graceDeductsFromStart,
        effectiveWorkMode,
        isRestDayWork: true,
        flags: ["UNSCHEDULED_WORK_DAY"],
        notesRequiredFor: ["UNSCHEDULED_WORK_DAY"],
      },
    };
  }

  // Half-day / approved undertime adjustments to the expected window
  let expectedStartMs = window.scheduledStartMs;
  let expectedEndMs = window.scheduledEndMs;
  let halfDayPortion: ResolvedShiftPlan["halfDayPortion"] = null;
  const ut = day.approvedUndertime;
  const utType = String(ut?.undertime_type ?? "").toLowerCase() as UndertimeKind | "";
  if (ut && utType) {
    const reqIn = ut.requested_in ? anchorNear(day.date, ut.requested_in, window.scheduledStartMs) : null;
    const reqOut = ut.requested_out ? anchorNear(day.date, ut.requested_out, window.scheduledEndMs) : null;
    if (utType === "half_day_first") {
      expectedStartMs = reqIn ?? window.scheduledStartMs + 300 * MINUTE_MS;
      halfDayPortion = "first_half_off";
    } else if (utType === "half_day_second") {
      expectedEndMs = reqOut ?? window.scheduledStartMs + 240 * MINUTE_MS;
      halfDayPortion = "second_half_off";
    } else if (utType === "late_in" && reqIn !== null) {
      expectedStartMs = reqIn;
    } else if (utType === "early_out" && reqOut !== null) {
      expectedEndMs = reqOut;
    }
  }

  const spanMins = minutesBetween(window.scheduledStartMs, window.scheduledEndMs);
  const base = deriveLunchAndWork(spanMins);
  let expectedWorkMins = base.work || DEFAULT_EXPECTED_WORK_MINS;
  let expectedLunchMins = base.lunch;
  let expectedBreakCount = base.breaks;
  const flags: AttendanceFlag[] = [];
  if (halfDayPortion) {
    expectedLunchMins = 0;
    expectedBreakCount = policy.halfDayBreakCount;
    expectedWorkMins = Math.max(0, minutesBetween(expectedStartMs, expectedEndMs));
    flags.push("HALF_DAY_LEAVE");
  }

  // Pre-start-date clamp: never credit pre-shift OT before Day 1 00:00
  const preshiftApproved =
    window.preshiftOtStartMs !== null ? Math.max(window.preshiftOtStartMs, startMidnight) : null;

  // 5A. Time window
  const earliestMs = (preshiftApproved ?? expectedStartMs) - EARLY_PUNCH_WINDOW_MINS * MINUTE_MS;
  if (nowMs < earliestMs) {
    return {
      kind: "block",
      code: "TOO_EARLY",
      message: "Too early to clock in. Clock-in opens 30 minutes before your shift (or approved pre-shift OT).",
      targetShiftDate,
      countdownSeconds: Math.ceil((earliestMs - nowMs) / 1000),
      autoCloseLogId,
    };
  }

  const common = {
    targetShiftDate,
    scheduledStartMs: window.scheduledStartMs,
    scheduledEndMs: window.scheduledEndMs,
    expectedStartMs,
    expectedEndMs,
    approvedPreshiftOtStartMs: preshiftApproved,
    approvedPostshiftOtEndMs: window.postshiftOtEndMs,
    isPreapprovedOt: window.isPreapprovedOt,
    overtimeRequestId: window.overtimeRequestId,
    expectedWorkMins,
    expectedLunchMins,
    expectedBreakCount,
    halfDayPortion,
    graceMins,
    graceDeductsFromStart: policy.graceDeductsFromStart,
    effectiveWorkMode,
    isRestDayWork: window.basis === "rdot",
    notesRequiredFor: [] as AttendanceFlag[],
  };

  if (nowMs > expectedEndMs) {
    if (window.postshiftOtEndMs !== null && nowMs < window.postshiftOtEndMs) {
      return {
        kind: "proceed",
        autoCloseLogId,
        plan: {
          ...common,
          shiftKind: "post_shift_ot",
          attendanceStatus: "post_shift_ot",
          reviewStatus: "none",
          effectiveWorkStartMs: nowMs,
          preshiftOtStartMs: null,
          preshiftOtMins: 0,
          lateMinutes: 0,
          flags: [...flags, "POST_SHIFT_OT"],
        },
      };
    }
    return {
      kind: "block",
      code: "MISSED_CLOCK_IN",
      message:
        "Your shift has already ended. Submit a Missed Clock-In / Time Correction Request with your actual in/out times.",
      targetShiftDate,
      promptCorrectionRequest: true,
      autoCloseLogId,
    };
  }

  let preshiftOtStartMs: number | null = null;
  let preshiftOtMins = 0;
  if (preshiftApproved !== null && nowMs < expectedStartMs) {
    preshiftOtStartMs = Math.max(nowMs, preshiftApproved);
    preshiftOtMins = Math.max(0, minutesBetween(preshiftOtStartMs, expectedStartMs));
    if (preshiftOtMins > 0) flags.push("PRESHIFT_OT");
  }

  const graceEndMs = expectedStartMs + graceMins * MINUTE_MS;
  let lateMinutes = 0;
  if (nowMs > graceEndMs) {
    lateMinutes = policy.graceDeductsFromStart
      ? minutesBetween(expectedStartMs, nowMs)
      : minutesBetween(graceEndMs, nowMs);
    flags.push("LATE");
  }

  return {
    kind: "proceed",
    autoCloseLogId,
    plan: {
      ...common,
      shiftKind: "scheduled",
      attendanceStatus: lateMinutes > 0 ? "late" : "present",
      reviewStatus: "none",
      // Regular hours always begin at expected_start; early arrival is unpaid unless pre-shift OT.
      effectiveWorkStartMs: Math.max(nowMs, expectedStartMs),
      preshiftOtStartMs,
      preshiftOtMins,
      lateMinutes,
      flags,
    },
  };
}

// ─── Gate 6: location ─────────────────────────────────────────────────────

export interface GpsFixInput {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
}

export interface GeofenceTarget {
  latitude: number;
  longitude: number;
  radiusMeters: number;
}

export interface LocationEvaluation {
  zoneStatus: "onsite_verified" | "outside_zone" | "location_unverified" | "not_required";
  geofenceStatus: "in_zone" | "outside_zone_justified" | "not_required" | "gps_unavailable";
  distanceMeters: number | null;
  flags: AttendanceFlag[];
  notesRequiredFor: AttendanceFlag[];
}

/**
 * WFH: no geofence. FIELD: GPS captured for audit only. ONSITE: geofence verified;
 * out-of-zone / GPS-unavailable (incl. accuracy worse than the zone radius) are SOFT flags
 * that require a note — the punch is still allowed and routed to the supervisor queue.
 */
export function evaluateClockInLocation(
  mode: EffectiveWorkMode,
  gps: GpsFixInput | null,
  geofence: GeofenceTarget | null,
  distanceFn: (lat1: number, lng1: number, lat2: number, lng2: number) => number
): LocationEvaluation {
  if (mode === "wfh" || mode === "field") {
    return {
      zoneStatus: "not_required",
      geofenceStatus: "not_required",
      distanceMeters: null,
      flags: [],
      notesRequiredFor: [],
    };
  }

  const accuracyTooPoor =
    gps !== null &&
    geofence !== null &&
    gps.accuracyMeters !== null &&
    Number.isFinite(gps.accuracyMeters) &&
    gps.accuracyMeters > geofence.radiusMeters;

  if (!gps || !geofence || accuracyTooPoor) {
    return {
      zoneStatus: "location_unverified",
      geofenceStatus: "gps_unavailable",
      distanceMeters:
        gps && geofence
          ? Math.round(distanceFn(gps.latitude, gps.longitude, geofence.latitude, geofence.longitude))
          : null,
      flags: ["GPS_UNAVAILABLE"],
      notesRequiredFor: ["GPS_UNAVAILABLE"],
    };
  }

  const dist = distanceFn(gps.latitude, gps.longitude, geofence.latitude, geofence.longitude);
  if (dist > geofence.radiusMeters) {
    return {
      zoneStatus: "outside_zone",
      geofenceStatus: "outside_zone_justified",
      distanceMeters: Math.round(dist),
      flags: ["OUT_OF_ZONE_IN"],
      notesRequiredFor: ["OUT_OF_ZONE_IN"],
    };
  }
  return {
    zoneStatus: "onsite_verified",
    geofenceStatus: "in_zone",
    distanceMeters: Math.round(dist),
    flags: [],
    notesRequiredFor: [],
  };
}

// ─── Gate 7: snapshot ─────────────────────────────────────────────────────

const toIso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export function buildAttendanceSnapshot(args: {
  plan: ResolvedShiftPlan;
  location: LocationEvaluation;
  nowMs: number;
  payBasis: "monthly" | "daily";
  monthlyDivisor: number;
  source?: "employee_pwa" | "hr_manual" | "correction_request";
  note?: string | null;
}) {
  const { plan, location, nowMs } = args;
  const flags = Array.from(new Set([...plan.flags, ...location.flags]));
  const needsSupervisor = location.flags.length > 0;
  return {
    date: plan.targetShiftDate,
    target_shift_date: plan.targetShiftDate,
    clock_in: new Date(nowMs).toISOString(),
    scheduled_start: toIso(plan.scheduledStartMs),
    scheduled_end: toIso(plan.scheduledEndMs),
    expected_start: toIso(plan.expectedStartMs),
    expected_end: toIso(plan.expectedEndMs),
    approved_preshift_ot_start: toIso(plan.approvedPreshiftOtStartMs),
    approved_postshift_ot_end: toIso(plan.approvedPostshiftOtEndMs),
    effective_work_start: toIso(plan.effectiveWorkStartMs),
    effective_work_mode: plan.effectiveWorkMode,
    is_preapproved_ot: plan.isPreapprovedOt,
    overtime_request_id: plan.overtimeRequestId,
    preshift_ot_start: toIso(plan.preshiftOtStartMs),
    preshift_ot_mins: plan.preshiftOtMins,
    expected_work_mins: plan.expectedWorkMins,
    expected_lunch_mins: plan.expectedLunchMins,
    expected_break_count: plan.expectedBreakCount,
    grace_mins: plan.graceMins,
    grace_deducts_from_start: plan.graceDeductsFromStart,
    pay_basis: args.payBasis,
    monthly_divisor: args.monthlyDivisor,
    half_day_portion: plan.halfDayPortion,
    shift_kind: plan.shiftKind,
    attendance_status: plan.attendanceStatus,
    review_status:
      plan.reviewStatus === "pending_review"
        ? "pending_review"
        : needsSupervisor
          ? "pending_supervisor"
          : "none",
    attendance_flags: flags,
    attendance_note: args.note?.trim() || null,
    source: args.source ?? "employee_pwa",
    is_late: plan.lateMinutes > 0,
    late_minutes: plan.lateMinutes,
    is_rest_day_work: plan.isRestDayWork,
    zone_status: location.zoneStatus,
    geofence_status: location.geofenceStatus,
    distance_meters: location.distanceMeters,
  };
}
