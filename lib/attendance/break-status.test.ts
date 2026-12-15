import { describe, expect, it } from "vitest";
import {
  computeLiveBreakStatus,
  getActiveBreakQuotaSeconds,
  LUNCH_ALLOWANCE_MINS,
  resolveAttendanceBreakState,
  SHORT_BREAK_ALLOWANCE_MINS,
} from "./break-status";

describe("attendance break & overbreak status calculation", () => {
  const baseStartIso = "2026-12-15T04:00:00.000Z";
  const baseStartMs = Date.parse(baseStartIso);

  it("1. Active Lunch at 40 mins elapsed (60-min allowance) -> On Lunch, NOT Overbreak", () => {
    const state = resolveAttendanceBreakState({
      clock_in: "2026-12-15T00:00:00.000Z",
      clock_out: null,
      active_break_type: "lunch",
      break_status: "on_lunch",
      lunch_start: baseStartIso,
      break_start: null,
      short_breaks_used: 0,
    });

    expect(state.breakStatusLabel).toBe("On Lunch");
    expect(state.activeBreakQuotaSeconds).toBe(LUNCH_ALLOWANCE_MINS * 60);

    const live = computeLiveBreakStatus({
      ...state,
      nowMs: baseStartMs + 40 * 60 * 1000,
    });

    expect(live.isLiveOverbreak).toBe(false);
    expect(live.effectiveStatusLabel).toBe("On Lunch");
    expect(live.liveOverbreakSec).toBe(0);
    expect(live.formattedOverbreak).toBeNull();
  });

  it("2. Active Lunch at 65 mins elapsed (60-min allowance) -> Overbreak +05:00 (excess only)", () => {
    const state = resolveAttendanceBreakState({
      clock_in: "2026-12-15T00:00:00.000Z",
      clock_out: null,
      active_break_type: "lunch",
      break_status: "on_lunch",
      lunch_start: baseStartIso,
      break_start: null,
      short_breaks_used: 0,
    });

    const live = computeLiveBreakStatus({
      ...state,
      nowMs: baseStartMs + 65 * 60 * 1000,
    });

    expect(live.isLiveOverbreak).toBe(true);
    expect(live.effectiveStatusLabel).toBe("Overbreak");
    expect(live.liveOverbreakSec).toBe(5 * 60);
    expect(live.formattedOverbreak).toBe("+05:00");
  });

  it("3. Active Short Break at 10 mins elapsed (15-min allowance) -> On Break, NOT Overbreak", () => {
    const state = resolveAttendanceBreakState({
      clock_in: "2026-12-15T00:00:00.000Z",
      clock_out: null,
      active_break_type: "short_break",
      break_status: "on_break",
      lunch_start: null,
      break_start: baseStartIso,
      short_breaks_used: 1,
    });

    expect(state.breakStatusLabel).toBe("On Break (1/2)");
    expect(state.activeBreakQuotaSeconds).toBe(SHORT_BREAK_ALLOWANCE_MINS * 60);

    const live = computeLiveBreakStatus({
      ...state,
      nowMs: baseStartMs + 10 * 60 * 1000,
    });

    expect(live.isLiveOverbreak).toBe(false);
    expect(live.effectiveStatusLabel).toBe("On Break (1/2)");
    expect(live.liveOverbreakSec).toBe(0);
    expect(live.formattedOverbreak).toBeNull();
  });

  it("4. Active Short Break at 18 mins elapsed (15-min allowance) -> Overbreak +03:00", () => {
    const state = resolveAttendanceBreakState({
      clock_in: "2026-12-15T00:00:00.000Z",
      clock_out: null,
      active_break_type: "short_break",
      break_status: "on_break",
      lunch_start: null,
      break_start: baseStartIso,
      short_breaks_used: 2,
    });

    const live = computeLiveBreakStatus({
      ...state,
      nowMs: baseStartMs + 18 * 60 * 1000,
    });

    expect(live.isLiveOverbreak).toBe(true);
    expect(live.effectiveStatusLabel).toBe("Overbreak");
    expect(live.liveOverbreakSec).toBe(3 * 60);
    expect(live.formattedOverbreak).toBe("+03:00");
  });

  it("5. Prior 15-min break does NOT reduce 60-min lunch allowance (and vice versa)", () => {
    // Employee already used a 15-min short break earlier in the shift, now on Lunch for 45 mins
    const lunchState = resolveAttendanceBreakState({
      clock_in: "2026-12-15T00:00:00.000Z",
      clock_out: null,
      active_break_type: "lunch",
      break_status: "on_lunch",
      lunch_start: baseStartIso,
      break_start: "2026-12-15T02:00:00.000Z",
      short_breaks_used: 1,
    });

    expect(lunchState.activeBreakQuotaSeconds).toBe(getActiveBreakQuotaSeconds("lunch"));
    expect(lunchState.activeBreakQuotaSeconds).toBe(3600);

    const lunchLive = computeLiveBreakStatus({
      ...lunchState,
      nowMs: baseStartMs + 45 * 60 * 1000,
    });
    expect(lunchLive.isLiveOverbreak).toBe(false);
    expect(lunchLive.effectiveStatusLabel).toBe("On Lunch");

    // Employee already took 60-min lunch earlier, now on 2nd 15-min short break for 12 mins
    const breakState = resolveAttendanceBreakState({
      clock_in: "2026-12-15T00:00:00.000Z",
      clock_out: null,
      active_break_type: "short_break",
      break_status: "on_break",
      lunch_start: "2026-12-15T04:00:00.000Z",
      break_start: baseStartIso,
      short_breaks_used: 2,
    });

    expect(breakState.activeBreakQuotaSeconds).toBe(getActiveBreakQuotaSeconds("short_break"));
    expect(breakState.activeBreakQuotaSeconds).toBe(900);

    const breakLive = computeLiveBreakStatus({
      ...breakState,
      nowMs: baseStartMs + 12 * 60 * 1000,
    });
    expect(breakLive.isLiveOverbreak).toBe(false);
    expect(breakLive.effectiveStatusLabel).toBe("On Break (2/2)");
  });
});
