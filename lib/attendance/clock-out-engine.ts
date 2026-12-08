/**
 * Kayod Clock-Out & Cross-Midnight DOLE Day-Segment Engine (Phase 2)
 *
 * Pure, deterministic, Asia/Manila (UTC+8) interval engine:
 *   1. Auto-closes any open break or lunch at `clock_out`.
 *   2. Builds exact unpaid intervals from `attendance_breaks`:
 *      - Short breaks: paid up to `paid_limit_mins` (15m); excess `[start + 15m, end]` is unpaid (`overbreak_mins`).
 *      - Meal break: unpaid `[start, end]` unless `short_lunch_resolution === 'compensable_work_required'` (Art. 85).
 *        Excess past 60m is `overlunch_mins`. If `expected_lunch_mins === 60` and actual lunch < 60m, flags
 *        `SHORT_LUNCH` with `short_lunch_resolution = 'pending'`.
 *   3. Schedule-based Regular vs. OT intervals (never duration-based; never hardcodes 480):
 *      - Regular = `[max(effective_work_start, expected_start), min(clock_out, expected_end)]` minus unpaid intervals.
 *      - Pre-shift OT = `[preshift_ot_start, min(clock_out, expected_start)]` minus unpaid intervals (approved).
 *      - Post-shift = past `expected_end`: approved up to `approved_postshift_ot_end`, remainder `unapproved_ot_mins`
 *        (flagged `UNAPPROVED_OT`, timestamp preserved).
 *      - Undertime = `max(0, expected_end - clock_out)` (never offset against OT, Art. 88).
 *      - Unscheduled (`Branch 5B`, `scheduled_end === null` & `expected_end === null`): raw worked minutes with
 *        `review_status = 'pending_review'`.
 *   4. Cross-midnight split at `00:00 Asia/Manila` into per-`segment_date` rows with all 8 DOLE `day_type` values
 *      and rate-bucketed NSD (`22:00–06:00` Manila) across regular, approved OT, and unapproved OT.
 */

import {
  addDaysIso,
  DEFAULT_EXPECTED_WORK_MINS,
  DEFAULT_LUNCH_MINS,
  manilaDateStr,
  manilaMidnightMs,
} from "@/lib/attendance/clock-in-engine";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const SHORT_BREAK_PAID_LIMIT_MINS = 15;
const STANDARD_LUNCH_LIMIT_MINS = 60;
export const SHORT_LUNCH_THRESHOLD_MINS = 50;
export const SHORT_LUNCH_THRESHOLD_SECONDS = SHORT_LUNCH_THRESHOLD_MINS * 60;
export const ART84_SHORT_DURATION_MINS = 20;
export const ART84_SHORT_DURATION_SECONDS = ART84_SHORT_DURATION_MINS * 60;

export const DOLE_DAY_TYPES = [
  "REGULAR",
  "REST_DAY",
  "SPECIAL_NON_WORKING",
  "SPECIAL_NON_WORKING_REST_DAY",
  "REGULAR_HOLIDAY",
  "REGULAR_HOLIDAY_REST_DAY",
  "DOUBLE_HOLIDAY",
  "DOUBLE_HOLIDAY_REST_DAY",
] as const;

export type DoleDayType = (typeof DOLE_DAY_TYPES)[number];

export type ShortLunchResolution =
  | "pending"
  | "compensable_work_required"
  | "unpaid_voluntary"
  | null;

export interface HolidayCalendarEntry {
  date: string; // YYYY-MM-DD
  category: "regular" | "special_non_working" | "special_working" | "double_regular";
  name?: string;
}

export interface AttendanceBreakInput {
  id?: string;
  break_type: "short_break" | "lunch";
  started_at: string | number;
  ended_at?: string | number | null;
  paid_limit_mins?: number | null;
  short_lunch_resolution?: ShortLunchResolution;
}

export interface ResolvedBreakRow {
  id?: string;
  break_type: "short_break" | "lunch";
  startedAtMs: number;
  endedAtMs: number;
  started_at: string;
  ended_at: string;
  durationMins: number;
  paid_limit_mins: 0 | 15;
  excess_unpaid_mins: number;
  short_lunch_resolution: ShortLunchResolution;
  wasAutoClosed: boolean;
}

export interface AttendanceDaySegmentRow {
  segment_date: string; // YYYY-MM-DD (Asia/Manila)
  day_type: DoleDayType;
  regular_mins: number;
  approved_ot_mins: number;
  unapproved_ot_mins: number;
  nsd_regular_mins: number;
  nsd_approved_ot_mins: number;
  nsd_unapproved_ot_mins: number;
}

export interface AttendanceLogSnapshotForClockOut {
  clock_in: string | number;
  effective_work_start?: string | number | null;
  scheduled_start?: string | number | null;
  scheduled_end?: string | number | null;
  expected_start?: string | number | null;
  expected_end?: string | number | null;
  preshift_ot_start?: string | number | null;
  approved_preshift_ot_start?: string | number | null;
  approved_postshift_ot_end?: string | number | null;
  expected_work_mins?: number | null;
  expected_lunch_mins?: number | null;
  shift_kind?: "scheduled" | "unscheduled" | "post_shift_ot" | string | null;
  is_preapproved_ot?: boolean | null;
  is_rest_day_work?: boolean | null;
  late_minutes?: number | null;
  attendance_flags?: string[] | null;
  review_status?: string | null;
}

export interface ClockOutEngineInput {
  log: AttendanceLogSnapshotForClockOut;
  breaks: AttendanceBreakInput[];
  clockOut: string | number;
  holidays?: HolidayCalendarEntry[];
  /** Function or set of YYYY-MM-DD dates indicating employee rest days. */
  isRestDay?: ((dateIso: string) => boolean) | ReadonlySet<string>;
}

export interface ClockOutEvaluation {
  clockOutIso: string;
  clockOutMs: number;
  breaks: ResolvedBreakRow[];
  segments: AttendanceDaySegmentRow[];
  regularMins: number;
  approvedOtMins: number;
  unapprovedOtMins: number;
  rawWorkedMins: number;
  totalPaidMins: number;
  totalHours: number;
  nsdRegularMins: number;
  nsdApprovedOtMins: number;
  nsdUnapprovedOtMins: number;
  totalNsdMins: number;
  totalLunchMins: number;
  totalShortBreakMins: number;
  shortBreaksUsed: number;
  overbreakMins: number;
  overlunchMins: number;
  undertimeMins: number;
  flags: string[];
  reviewStatus: string;
  shortLunchFlagged: boolean;
}

export type TimeInterval = readonly [startMs: number, endMs: number];

// ─── Timestamp & Interval Primitives ────────────────────────────────────────

function toMinuteMs(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const raw = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(raw)) return null;
  return Math.floor(raw / MINUTE_MS) * MINUTE_MS;
}

export function mergeIntervals(intervals: readonly TimeInterval[]): TimeInterval[] {
  const valid = intervals
    .filter(([s, e]) => e > s)
    .slice()
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (valid.length === 0) return [];
  const merged: Array<[number, number]> = [[valid[0][0], valid[0][1]]];
  for (let i = 1; i < valid.length; i++) {
    const [s, e] = valid[i];
    const last = merged[merged.length - 1];
    if (s <= last[1]) {
      last[1] = Math.max(last[1], e);
    } else {
      merged.push([s, e]);
    }
  }
  return merged;
}

export function subtractIntervals(
  sources: readonly TimeInterval[],
  removals: readonly TimeInterval[]
): TimeInterval[] {
  let current = mergeIntervals(sources);
  const cuts = mergeIntervals(removals);
  if (current.length === 0 || cuts.length === 0) return current;

  for (const [cutStart, cutEnd] of cuts) {
    const next: TimeInterval[] = [];
    for (const [s, e] of current) {
      if (cutEnd <= s || cutStart >= e) {
        next.push([s, e]);
        continue;
      }
      if (cutStart > s) {
        next.push([s, cutStart]);
      }
      if (cutEnd < e) {
        next.push([cutEnd, e]);
      }
    }
    current = next;
    if (current.length === 0) break;
  }
  return current;
}

export function sumIntervalMinutes(intervals: readonly TimeInterval[]): number {
  let mins = 0;
  for (const [s, e] of intervals) {
    if (e > s) mins += Math.round((e - s) / MINUTE_MS);
  }
  return mins;
}

function splitAtLimitMinutes(
  intervals: readonly TimeInterval[],
  limitMins: number
): { head: TimeInterval[]; tail: TimeInterval[] } {
  const limitMs = Math.max(0, limitMins) * MINUTE_MS;
  let remainingMs = limitMs;
  const head: TimeInterval[] = [];
  const tail: TimeInterval[] = [];

  for (const [s, e] of intervals) {
    if (e <= s) continue;
    const len = e - s;
    if (remainingMs <= 0) {
      tail.push([s, e]);
    } else if (len <= remainingMs) {
      head.push([s, e]);
      remainingMs -= len;
    } else {
      const mid = s + remainingMs;
      head.push([s, mid]);
      tail.push([mid, e]);
      remainingMs = 0;
    }
  }
  return { head, tail };
}

// ─── DOLE Day-Type & NSD Helpers ────────────────────────────────────────────

export function resolveDoleDayType(
  dateIso: string,
  holidays: readonly HolidayCalendarEntry[],
  isRestDay: boolean
): DoleDayType {
  let regularCount = 0;
  let specialNonWorkingCount = 0;

  for (const h of holidays) {
    if (h.date.slice(0, 10) !== dateIso) continue;
    if (h.category === "double_regular") {
      regularCount += 2;
    } else if (h.category === "regular") {
      regularCount += 1;
    } else if (h.category === "special_non_working") {
      specialNonWorkingCount += 1;
    }
    // Note: "special_working" counts as REGULAR per DOLE rules.
  }

  if (regularCount >= 2) {
    return isRestDay ? "DOUBLE_HOLIDAY_REST_DAY" : "DOUBLE_HOLIDAY";
  }
  if (regularCount === 1) {
    return isRestDay ? "REGULAR_HOLIDAY_REST_DAY" : "REGULAR_HOLIDAY";
  }
  if (specialNonWorkingCount >= 1) {
    return isRestDay ? "SPECIAL_NON_WORKING_REST_DAY" : "SPECIAL_NON_WORKING";
  }
  return isRestDay ? "REST_DAY" : "REGULAR";
}

/**
 * Splits intervals at every `00:00 Asia/Manila` boundary into per-date sub-intervals.
 */
export function splitIntervalsByManilaDate(
  intervals: readonly TimeInterval[]
): Map<string, TimeInterval[]> {
  const byDate = new Map<string, TimeInterval[]>();

  for (const [rawStart, rawEnd] of mergeIntervals(intervals)) {
    let cursor = rawStart;
    while (cursor < rawEnd) {
      const dateStr = manilaDateStr(cursor);
      const nextMidnightMs = manilaMidnightMs(addDaysIso(dateStr, 1));
      const sliceEnd = Math.min(rawEnd, nextMidnightMs);
      if (sliceEnd > cursor) {
        const list = byDate.get(dateStr) ?? [];
        list.push([cursor, sliceEnd]);
        byDate.set(dateStr, list);
      }
      cursor = sliceEnd;
    }
  }
  return byDate;
}

/**
 * Computes NSD (`22:00–06:00 Asia/Manila`) minutes for intervals already lying
 * inside `dateIso` (`[00:00, 24:00)` PHT).
 */
export function computeManilaDayNsdMinutes(
  dateIso: string,
  dayIntervals: readonly TimeInterval[]
): number {
  const midnight = manilaMidnightMs(dateIso);
  const earlyMorningWindow: TimeInterval = [midnight, midnight + 6 * 60 * MINUTE_MS]; // 00:00–06:00
  const lateNightWindow: TimeInterval = [midnight + 22 * 60 * MINUTE_MS, midnight + DAY_MS]; // 22:00–24:00

  let nsdMins = 0;
  for (const [s, e] of dayIntervals) {
    const o1Start = Math.max(s, earlyMorningWindow[0]);
    const o1End = Math.min(e, earlyMorningWindow[1]);
    if (o1End > o1Start) nsdMins += Math.round((o1End - o1Start) / MINUTE_MS);

    const o2Start = Math.max(s, lateNightWindow[0]);
    const o2End = Math.min(e, lateNightWindow[1]);
    if (o2End > o2Start) nsdMins += Math.round((o2End - o2Start) / MINUTE_MS);
  }
  return nsdMins;
}

// ─── Main Clock-Out Evaluator ───────────────────────────────────────────────

export function evaluateClockOut(input: ClockOutEngineInput): ClockOutEvaluation {
  const { log } = input;
  const holidays = input.holidays ?? [];
  const checkRestDay = (dateIso: string): boolean => {
    if (!input.isRestDay) return false;
    return typeof input.isRestDay === "function"
      ? input.isRestDay(dateIso)
      : input.isRestDay.has(dateIso);
  };

  const clockInMs = toMinuteMs(log.clock_in);
  const rawClockOutMs = toMinuteMs(input.clockOut);
  if (clockInMs === null || rawClockOutMs === null) {
    throw new Error("clock-out-engine: valid clock_in and clockOut timestamps are required.");
  }
  const clockOutMs = Math.max(clockInMs, rawClockOutMs);
  const clockOutIso =
    typeof input.clockOut === "string"
      ? new Date(Date.parse(input.clockOut)).toISOString()
      : new Date(input.clockOut).toISOString();

  const expectedStartMs = toMinuteMs(log.expected_start) ?? toMinuteMs(log.scheduled_start);
  const expectedEndMs = toMinuteMs(log.expected_end) ?? toMinuteMs(log.scheduled_end);
  const effectiveWorkStartMs = toMinuteMs(log.effective_work_start) ?? clockInMs;
  const preshiftOtStartMs = toMinuteMs(log.preshift_ot_start);
  const approvedPostshiftOtEndMs = toMinuteMs(log.approved_postshift_ot_end);
  const expectedLunchMins =
    typeof log.expected_lunch_mins === "number" ? log.expected_lunch_mins : DEFAULT_LUNCH_MINS;
  const expectedWorkMins =
    typeof log.expected_work_mins === "number" && log.expected_work_mins > 0
      ? log.expected_work_mins
      : expectedStartMs !== null && expectedEndMs !== null && expectedEndMs > expectedStartMs
        ? Math.max(0, Math.round((expectedEndMs - expectedStartMs) / MINUTE_MS) - expectedLunchMins)
        : DEFAULT_EXPECTED_WORK_MINS;

  // 1 & 2. Auto-close open breaks at clock_out and construct unpaid intervals
  let totalLunchMins = 0;
  let totalLunchSeconds = 0;
  let totalShortBreakMins = 0;
  let shortBreaksUsed = 0;
  let overbreakMins = 0;
  let overlunchMins = 0;

  const rawClockOutMsForSecs =
    typeof input.clockOut === "number" ? input.clockOut : Date.parse(input.clockOut);

  const prelimBreaks = input.breaks.map((b) => {
    const rawStartExact = typeof b.started_at === "number" ? b.started_at : Date.parse(b.started_at);
    const rawStart = toMinuteMs(b.started_at) ?? clockOutMs;
    const startedAtMs = Math.min(Math.max(rawStart, clockInMs), clockOutMs);
    const wasAutoClosed = b.ended_at === null || b.ended_at === undefined;
    const rawEndExact = wasAutoClosed
      ? rawClockOutMsForSecs
      : typeof b.ended_at === "number"
        ? b.ended_at
        : Date.parse(b.ended_at ?? "");
    const rawEnd = wasAutoClosed ? clockOutMs : toMinuteMs(b.ended_at) ?? clockOutMs;
    const endedAtMs = Math.min(Math.max(rawEnd, startedAtMs), clockOutMs);
    const durationMins = Math.max(0, Math.round((endedAtMs - startedAtMs) / MINUTE_MS));
    const durationSeconds =
      Number.isFinite(rawStartExact) && Number.isFinite(rawEndExact)
        ? Math.max(0, Math.floor((rawEndExact - rawStartExact) / 1000))
        : durationMins * 60;
    const paidLimit: 0 | 15 = b.break_type === "short_break" ? SHORT_BREAK_PAID_LIMIT_MINS : 0;

    if (b.break_type === "lunch") {
      totalLunchMins += durationMins;
      totalLunchSeconds += durationSeconds;
    } else {
      totalShortBreakMins += durationMins;
      shortBreaksUsed += 1;
    }

    return {
      input: b,
      startedAtMs,
      endedAtMs,
      durationMins,
      durationSeconds,
      paidLimit,
      wasAutoClosed,
      endedIso:
        wasAutoClosed
          ? clockOutIso
          : typeof b.ended_at === "string"
            ? new Date(Date.parse(b.ended_at)).toISOString()
            : new Date(endedAtMs).toISOString(),
      startedIso:
        typeof b.started_at === "string"
          ? new Date(Date.parse(b.started_at)).toISOString()
          : new Date(startedAtMs).toISOString(),
    };
  });

  const isUnscheduled =
    log.shift_kind === "unscheduled" || (expectedStartMs === null && expectedEndMs === null);
  const isPostShiftOtOnly = log.shift_kind === "post_shift_ot";
  const hasExplicitShortLunch = prelimBreaks.some(
    (pb) =>
      pb.input.break_type === "lunch" &&
      (pb.input.short_lunch_resolution === "pending" ||
        pb.input.short_lunch_resolution === "compensable_work_required")
  );
  const shortLunchDetected =
    !isUnscheduled &&
    !isPostShiftOtOnly &&
    expectedLunchMins === 60 &&
    totalLunchSeconds < SHORT_LUNCH_THRESHOLD_SECONDS;
  const isArt84ShortLunch =
    shortLunchDetected && totalLunchSeconds < ART84_SHORT_DURATION_SECONDS;

  const unpaidIntervals: TimeInterval[] = [];
  const resolvedBreaks: ResolvedBreakRow[] = [];

  // Track cumulative lunch minutes in case lunch was split across multiple entries
  let cumulativeLunchBefore = 0;
  for (const pb of prelimBreaks) {
    if (pb.input.break_type === "short_break") {
      const excessMins = Math.max(0, pb.durationMins - pb.paidLimit);
      overbreakMins += excessMins;
      if (excessMins > 0) {
        const unpaidStart = pb.startedAtMs + pb.paidLimit * MINUTE_MS;
        if (pb.endedAtMs > unpaidStart) {
          unpaidIntervals.push([unpaidStart, pb.endedAtMs]);
        }
      }
      resolvedBreaks.push({
        id: pb.input.id,
        break_type: "short_break",
        startedAtMs: pb.startedAtMs,
        endedAtMs: pb.endedAtMs,
        started_at: pb.startedIso,
        ended_at: pb.endedIso,
        durationMins: pb.durationMins,
        paid_limit_mins: 15,
        excess_unpaid_mins: excessMins,
        short_lunch_resolution: null,
        wasAutoClosed: pb.wasAutoClosed,
      });
    } else {
      const cumulativeAfter = cumulativeLunchBefore + pb.durationMins;
      const excessLunch =
        Math.max(0, cumulativeAfter - STANDARD_LUNCH_LIMIT_MINS) -
        Math.max(0, cumulativeLunchBefore - STANDARD_LUNCH_LIMIT_MINS);
      cumulativeLunchBefore = cumulativeAfter;
      overlunchMins += Math.max(0, excessLunch);

      let resolution: ShortLunchResolution = pb.input.short_lunch_resolution ?? null;
      if (shortLunchDetected && resolution === null) {
        resolution = "pending";
      }

      // Art. 84: Rest periods < 20m are compensable hours worked unless explicitly marked unpaid_voluntary.
      // Art. 85: Meal break >= 20m is unpaid UNLESS explicitly resolved as 'compensable_work_required'.
      const isPaidShortLunch = isArt84ShortLunch
        ? resolution !== "unpaid_voluntary"
        : resolution === "compensable_work_required";
      if (!isPaidShortLunch && pb.endedAtMs > pb.startedAtMs) {
        unpaidIntervals.push([pb.startedAtMs, pb.endedAtMs]);
      }

      resolvedBreaks.push({
        id: pb.input.id,
        break_type: "lunch",
        startedAtMs: pb.startedAtMs,
        endedAtMs: pb.endedAtMs,
        started_at: pb.startedIso,
        ended_at: pb.endedIso,
        durationMins: pb.durationMins,
        paid_limit_mins: 0,
        excess_unpaid_mins: Math.max(0, excessLunch),
        short_lunch_resolution: resolution,
        wasAutoClosed: pb.wasAutoClosed,
      });
    }
  }

  const mergedUnpaid = mergeIntervals(unpaidIntervals);
  const flagSet = new Set<string>(log.attendance_flags ?? []);
  if (shortLunchDetected || hasExplicitShortLunch) {
    flagSet.add("SHORT_LUNCH");
  }

  // 3. Schedule-based Regular vs. Approved OT vs. Unapproved OT intervals
  let regularIntervals: TimeInterval[] = [];
  let approvedOtIntervals: TimeInterval[] = [];
  let unapprovedOtIntervals: TimeInterval[] = [];
  let undertimeMins = 0;
  let reviewStatus = log.review_status ?? "none";

  if (isUnscheduled || expectedStartMs === null || expectedEndMs === null) {
    // Branch 5B — Unscheduled shift: raw worked minutes held in PENDING_REVIEW for manager allocation
    const rawStart = Math.min(effectiveWorkStartMs, clockOutMs);
    const rawPaid =
      clockOutMs > rawStart ? subtractIntervals([[rawStart, clockOutMs]], mergedUnpaid) : [];
    unapprovedOtIntervals = rawPaid;
    reviewStatus = "pending_review";
  } else {
    // 3a. Pre-shift OT: [preshift_ot_start, min(clock_out, expected_start)]
    if (preshiftOtStartMs !== null && preshiftOtStartMs < expectedStartMs) {
      const preEnd = Math.min(clockOutMs, expectedStartMs);
      if (preEnd > preshiftOtStartMs) {
        approvedOtIntervals.push(
          ...subtractIntervals([[preshiftOtStartMs, preEnd]], mergedUnpaid)
        );
      }
    }

    // 3b. Regular window: [max(effective_work_start, expected_start), min(clock_out, expected_end)]
    if (!isPostShiftOtOnly) {
      const regStart = Math.max(effectiveWorkStartMs, expectedStartMs);
      const regEnd = Math.min(clockOutMs, expectedEndMs);
      if (regEnd > regStart) {
        const paidInWindow = subtractIntervals([[regStart, regEnd]], mergedUnpaid);
        // On a pre-approved Rest Day / Holiday OT request spanning more than `expected_work_mins`,
        // only the first `expected_work_mins` earns the base day-type multiplier; any remainder
        // inside the approved window earns the day-type OT multiplier (e.g. 1.30x -> 1.69x).
        if (log.is_rest_day_work && log.is_preapproved_ot) {
          const { head, tail } = splitAtLimitMinutes(paidInWindow, expectedWorkMins);
          regularIntervals = head;
          approvedOtIntervals.push(...tail);
        } else {
          regularIntervals = paidInWindow;
        }
      }

      // Undertime = max(0, expected_end - clock_out) (never offset against OT, Art. 88)
      if (!log.is_rest_day_work && clockOutMs < expectedEndMs) {
        undertimeMins = Math.min(
          expectedWorkMins,
          Math.max(0, Math.round((expectedEndMs - clockOutMs) / MINUTE_MS))
        );
      }
    }

    // 3c. Post-shift time past expected_end
    if (clockOutMs > expectedEndMs) {
      const postStart = Math.max(expectedEndMs, effectiveWorkStartMs);
      if (clockOutMs > postStart) {
        if (approvedPostshiftOtEndMs !== null && approvedPostshiftOtEndMs > postStart) {
          const appEnd = Math.min(clockOutMs, approvedPostshiftOtEndMs);
          if (appEnd > postStart) {
            approvedOtIntervals.push(
              ...subtractIntervals([[postStart, appEnd]], mergedUnpaid)
            );
          }
          if (clockOutMs > approvedPostshiftOtEndMs) {
            const unappStart = Math.max(postStart, approvedPostshiftOtEndMs);
            unapprovedOtIntervals.push(
              ...subtractIntervals([[unappStart, clockOutMs]], mergedUnpaid)
            );
          }
        } else {
          unapprovedOtIntervals.push(
            ...subtractIntervals([[postStart, clockOutMs]], mergedUnpaid)
          );
        }
      }
    }
  }

  regularIntervals = mergeIntervals(regularIntervals);
  approvedOtIntervals = mergeIntervals(approvedOtIntervals);
  unapprovedOtIntervals = mergeIntervals(unapprovedOtIntervals);

  const regularMins = sumIntervalMinutes(regularIntervals);
  const approvedOtMins = sumIntervalMinutes(approvedOtIntervals);
  const unapprovedOtMins = sumIntervalMinutes(unapprovedOtIntervals);

  if (!isUnscheduled && unapprovedOtMins > 0) {
    flagSet.add("UNAPPROVED_OT");
    if (reviewStatus === "none") {
      reviewStatus = "pending_supervisor";
    }
  }
  if (shortLunchDetected && reviewStatus === "none") {
    reviewStatus = "pending_supervisor";
  }

  // 4. Cross-midnight split at 00:00 Asia/Manila + DOLE day_type + rate-bucketed NSD
  const regByDate = splitIntervalsByManilaDate(regularIntervals);
  const appOtByDate = splitIntervalsByManilaDate(approvedOtIntervals);
  const unappOtByDate = splitIntervalsByManilaDate(unapprovedOtIntervals);

  const allDates = Array.from(
    new Set([...regByDate.keys(), ...appOtByDate.keys(), ...unappOtByDate.keys()])
  ).sort();

  // Ensure at least one segment row for 0-minute instant clock-outs so payroll/audit has a date anchor
  if (allDates.length === 0) {
    allDates.push(manilaDateStr(clockInMs));
  }

  const segments: AttendanceDaySegmentRow[] = [];
  let nsdRegularMins = 0;
  let nsdApprovedOtMins = 0;
  let nsdUnapprovedOtMins = 0;

  for (const segDate of allDates) {
    const rList = regByDate.get(segDate) ?? [];
    const aoList = appOtByDate.get(segDate) ?? [];
    const uoList = unappOtByDate.get(segDate) ?? [];

    const segReg = sumIntervalMinutes(rList);
    const segAppOt = sumIntervalMinutes(aoList);
    const segUnappOt = sumIntervalMinutes(uoList);

    const segNsdReg = computeManilaDayNsdMinutes(segDate, rList);
    const segNsdAppOt = computeManilaDayNsdMinutes(segDate, aoList);
    const segNsdUnappOt = computeManilaDayNsdMinutes(segDate, uoList);

    nsdRegularMins += segNsdReg;
    nsdApprovedOtMins += segNsdAppOt;
    nsdUnapprovedOtMins += segNsdUnappOt;

    const dayType = resolveDoleDayType(segDate, holidays, checkRestDay(segDate));

    segments.push({
      segment_date: segDate,
      day_type: dayType,
      regular_mins: segReg,
      approved_ot_mins: segAppOt,
      unapproved_ot_mins: segUnappOt,
      nsd_regular_mins: segNsdReg,
      nsd_approved_ot_mins: segNsdAppOt,
      nsd_unapproved_ot_mins: segNsdUnappOt,
    });
  }

  const rawWorkedMins = regularMins + approvedOtMins + unapprovedOtMins;
  const totalPaidMins = isUnscheduled ? rawWorkedMins : regularMins + approvedOtMins;
  const totalHours = Math.round((totalPaidMins / 60) * 100) / 100;
  const totalNsdMins = nsdRegularMins + nsdApprovedOtMins;

  return {
    clockOutIso,
    clockOutMs,
    breaks: resolvedBreaks,
    segments,
    regularMins,
    approvedOtMins,
    unapprovedOtMins,
    rawWorkedMins,
    totalPaidMins,
    totalHours,
    nsdRegularMins,
    nsdApprovedOtMins,
    nsdUnapprovedOtMins,
    totalNsdMins,
    totalLunchMins,
    totalShortBreakMins,
    shortBreaksUsed,
    overbreakMins,
    overlunchMins,
    undertimeMins,
    flags: Array.from(flagSet),
    reviewStatus,
    shortLunchFlagged: shortLunchDetected || hasExplicitShortLunch,
  };
}
