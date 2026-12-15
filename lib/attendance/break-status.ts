export const LUNCH_ALLOWANCE_MINS = 60;
export const SHORT_BREAK_ALLOWANCE_MINS = 15;

export type ActiveBreakType = "lunch" | "short_break";

export type BreakStatusLabel =
  | "Working"
  | "On Lunch"
  | "On Break (1/2)"
  | "On Break (2/2)"
  | "Overbreak"
  | "Clocked Out"
  | null;

/**
 * Returns the full per-break allowance in seconds for an active break.
 * Lunch (60m) and 15-min short breaks are independent — prior breaks or prior
 * lunch minutes in the shift never reduce the active break's allowance.
 */
export function getActiveBreakQuotaSeconds(breakType: ActiveBreakType): number {
  return (breakType === "lunch" ? LUNCH_ALLOWANCE_MINS : SHORT_BREAK_ALLOWANCE_MINS) * 60;
}

/**
 * Resolves the initial break status label, active start timestamp, and quota
 * from an attendance_logs row.
 */
export function resolveAttendanceBreakState(log: {
  clock_in: string | null;
  clock_out: string | null;
  active_break_type: string | null;
  break_status: string | null;
  lunch_start: string | null;
  break_start: string | null;
  short_breaks_used: number | null;
}): {
  breakStatusLabel: BreakStatusLabel;
  activeBreakStartedAt: string | null;
  activeBreakQuotaSeconds: number | null;
} {
  if (!log.clock_in) {
    return {
      breakStatusLabel: null,
      activeBreakStartedAt: null,
      activeBreakQuotaSeconds: null,
    };
  }

  if (log.clock_out) {
    return {
      breakStatusLabel: "Clocked Out",
      activeBreakStartedAt: null,
      activeBreakQuotaSeconds: null,
    };
  }

  if (log.active_break_type === "lunch" || log.break_status === "on_lunch") {
    return {
      breakStatusLabel: "On Lunch",
      activeBreakStartedAt: log.lunch_start ?? null,
      activeBreakQuotaSeconds: getActiveBreakQuotaSeconds("lunch"),
    };
  }

  if (log.active_break_type === "short_break" || log.break_status === "on_break") {
    return {
      breakStatusLabel:
        (log.short_breaks_used ?? 0) >= 2 ? "On Break (2/2)" : "On Break (1/2)",
      activeBreakStartedAt: log.break_start ?? null,
      activeBreakQuotaSeconds: getActiveBreakQuotaSeconds("short_break"),
    };
  }

  return {
    breakStatusLabel: "Working",
    activeBreakStartedAt: null,
    activeBreakQuotaSeconds: null,
  };
}

export function formatOverbreakMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Computes live break/overbreak status for an attendance row.
 * - While elapsed <= allowance, keeps the active break label ("On Lunch" / "On Break")
 *   and does NOT flag Overbreak.
 * - When elapsed > allowance, flags "Overbreak" and returns ONLY the excess
 *   seconds (elapsed - allowance).
 */
export function computeLiveBreakStatus(input: {
  breakStatusLabel: BreakStatusLabel;
  activeBreakStartedAt?: string | null;
  activeBreakQuotaSeconds?: number | null;
  nowMs: number;
}): {
  effectiveStatusLabel: BreakStatusLabel;
  isLiveOverbreak: boolean;
  liveOverbreakSec: number;
  formattedOverbreak: string | null;
} {
  const startedMs = input.activeBreakStartedAt
    ? Date.parse(input.activeBreakStartedAt)
    : Number.NaN;
  const quotaSec = input.activeBreakQuotaSeconds ?? null;
  const elapsedSec =
    Number.isFinite(startedMs) && quotaSec !== null
      ? Math.max(0, Math.floor((input.nowMs - startedMs) / 1000))
      : 0;
  const isLiveOverbreak =
    Number.isFinite(startedMs) && quotaSec !== null && elapsedSec > quotaSec;
  const liveOverbreakSec = isLiveOverbreak && quotaSec !== null ? elapsedSec - quotaSec : 0;
  const effectiveStatusLabel = isLiveOverbreak ? "Overbreak" : input.breakStatusLabel;

  return {
    effectiveStatusLabel,
    isLiveOverbreak,
    liveOverbreakSec,
    formattedOverbreak: isLiveOverbreak ? `+${formatOverbreakMmSs(liveOverbreakSec)}` : null,
  };
}
