import { describe, expect, it } from "vitest";
import {
  addDaysIso,
  buildAttendanceSnapshot,
  computeStaleCutoffMs,
  evaluateClockIn,
  evaluateClockInLocation,
  evaluatePreStartState,
  resolveTargetShiftDate,
  type ClockInEngineInput,
  type DayPlanInput,
} from "@/lib/attendance/clock-in-engine";

/** Manila wall-clock → UTC ms */
const ph = (iso: string) => Date.parse(`${iso}+08:00`);

const TODAY = "2026-12-09"; // Wednesday, not a holiday

function day(date: string, overrides: Partial<DayPlanInput> = {}): DayPlanInput {
  return {
    date,
    schedule: { start: "09:00", end: "18:00" },
    isHoliday: false,
    approvedOt: [],
    hasFullDayLeave: false,
    approvedUndertime: null,
    workModeOverride: null,
    defaultWorkMode: "onsite",
    restDayFallbackMode: "onsite",
    ...overrides,
  };
}

function input(nowIso: string, overrides: Partial<ClockInEngineInput> = {}, dayOverrides: Record<string, Partial<DayPlanInput>> = {}): ClockInEngineInput {
  const nowMs = ph(nowIso);
  const today = nowIso.slice(0, 10);
  const days: Record<string, DayPlanInput> = {};
  for (const d of [addDaysIso(today, -1), today, addDaysIso(today, 1)]) {
    days[d] = day(d, dayOverrides[d]);
  }
  return {
    nowMs,
    employee: { employmentStatus: "active", startDate: "2026-01-01" },
    policy: {
      graceMins: 5,
      graceDeductsFromStart: true,
      blockUnscheduledRestDay: false,
      halfDayBreakCount: 1,
      defaultMonthlyDivisor: 261,
    },
    days,
    openShift: null,
    ...overrides,
  };
}

describe("Gate 1 — employment status", () => {
  it.each([null, "terminated", "resigned", "suspended", "inactive", "onboarding", "pre_hire", "separated"])(
    "blocks status %s",
    (status) => {
      const r = evaluateClockIn(input(`${TODAY}T09:00:00`, { employee: { employmentStatus: status, startDate: "2026-01-01" } }));
      expect(r).toMatchObject({ kind: "block", code: "INACTIVE_EMPLOYEE" });
    }
  );

  it("blocks missing start date", () => {
    const r = evaluateClockIn(input(`${TODAY}T09:00:00`, { employee: { employmentStatus: "active", startDate: null } }));
    expect(r).toMatchObject({ kind: "block", code: "MISSING_START_DATE" });
  });
});

describe("Gate 2 — start date", () => {
  it("blocks before start date with countdown", () => {
    const r = evaluateClockIn(input(`${TODAY}T09:00:00`, { employee: { employmentStatus: "active", startDate: "2026-12-11" } }));
    expect(r).toMatchObject({ kind: "block", code: "PRE_START_DATE" });
    if (r.kind === "block") expect(r.countdownSeconds).toBe((ph("2026-12-11T00:00:00") - ph(`${TODAY}T09:00:00`)) / 1000);
  });

  it("allows eve-of-start punch at 23:40 for a 00:00 Day-1 shift and binds to Day 1", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T23:40:00`, { employee: { employmentStatus: "active", startDate: "2026-12-10" } }, {
        "2026-12-10": { schedule: { start: "00:00", end: "09:00" } },
      })
    );
    expect(r.kind).toBe("proceed");
    if (r.kind === "proceed") {
      expect(r.plan.targetShiftDate).toBe("2026-12-10");
      expect(r.plan.lateMinutes).toBe(0);
      expect(r.plan.effectiveWorkStartMs).toBe(ph("2026-12-10T00:00:00"));
    }
  });

  it("still blocks eve-of-start at 23:40 when Day-1 shift starts 00:30 or later", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T23:40:00`, { employee: { employmentStatus: "active", startDate: "2026-12-10" } }, {
        "2026-12-10": { schedule: { start: "08:00", end: "17:00" } },
      })
    );
    expect(r).toMatchObject({ kind: "block", code: "PRE_START_DATE" });
  });

  it("evaluatePreStartState disables clock-in on SSR when today_ph < start_date (Dec 7 vs Dec 15) with exact countdown", () => {
    const nowMs = ph("2026-12-07T23:54:24");
    const state = evaluatePreStartState({
      nowMs,
      startDate: "2026-12-15",
      day1ShiftStart: "08:00",
      day1IsScheduled: true,
    });
    expect(state).toEqual({
      isPreStart: true,
      startDate: "2026-12-15",
      countdownSeconds: (ph("2026-12-15T00:00:00") - nowMs) / 1000,
      message: "Clock-in opens on your start date (2026-12-15).",
    });

    // Respects Day-1 23:30 midnight exception when tomorrow === start_date and shift starts 00:00-00:29
    expect(
      evaluatePreStartState({
        nowMs: ph("2026-12-14T23:40:00"),
        startDate: "2026-12-15",
        day1ShiftStart: "00:15",
        day1IsScheduled: true,
      }).isPreStart
    ).toBe(false);
  });
});

describe("Target shift date resolution (every day)", () => {
  it("binds a 23:45 punch to tomorrow's 00:00 shift", () => {
    const i = input(`${TODAY}T23:45:00`, {}, { "2026-12-10": { schedule: { start: "00:00", end: "09:00" } } });
    expect(resolveTargetShiftDate(i.nowMs, i.days)).toBe("2026-12-10");
  });

  it("binds a late 00:15 punch to yesterday's 22:00–07:00 overnight shift", () => {
    const i = input(`${TODAY}T00:15:00`, {}, {
      "2026-12-08": { schedule: { start: "22:00", end: "07:00" } },
      [TODAY]: { schedule: { start: "22:00", end: "07:00" } },
    });
    expect(resolveTargetShiftDate(i.nowMs, i.days)).toBe("2026-12-08");
    const r = evaluateClockIn(i);
    expect(r.kind).toBe("proceed");
    if (r.kind === "proceed") expect(r.plan.lateMinutes).toBe(135);
  });
});

describe("Gate 3 — open shift", () => {
  it("returns active shift before stale cutoff", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T20:00:00`, {
        openShift: { id: "log1", clock_in: new Date(ph(`${TODAY}T09:00:00`)).toISOString(), scheduled_end: new Date(ph(`${TODAY}T18:00:00`)).toISOString() },
      })
    );
    expect(r).toEqual({ kind: "active_shift", logId: "log1" });
  });

  it("auto-closes stale scheduled shift (end + 4h) and continues", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T09:00:00`, {
        openShift: { id: "old", clock_in: new Date(ph("2026-12-08T09:00:00")).toISOString(), scheduled_end: new Date(ph("2026-12-08T18:00:00")).toISOString() },
      })
    );
    expect(r.kind).toBe("proceed");
    if (r.kind === "proceed") expect(r.autoCloseLogId).toBe("old");
  });

  it("still surfaces autoCloseLogId when a later gate blocks (e.g. ON_APPROVED_LEAVE)", () => {
    const r = evaluateClockIn(
      input(
        `${TODAY}T09:00:00`,
        {
          openShift: {
            id: "old_stale",
            clock_in: new Date(ph("2026-12-08T09:00:00")).toISOString(),
            scheduled_end: new Date(ph("2026-12-08T18:00:00")).toISOString(),
          },
        },
        { [TODAY]: { hasFullDayLeave: true } }
      )
    );
    expect(r).toMatchObject({
      kind: "block",
      code: "ON_APPROVED_LEAVE",
      autoCloseLogId: "old_stale",
    });
  });

  it("uses clock_in + 16h for unscheduled rows and max(sched_end, ot_end)+4h otherwise", () => {
    const clockIn = new Date(ph(`${TODAY}T09:00:00`)).toISOString();
    expect(computeStaleCutoffMs({ id: "a", clock_in: clockIn })).toBe(ph(`${TODAY}T09:00:00`) + 16 * 3600_000);
    expect(
      computeStaleCutoffMs({
        id: "b",
        clock_in: clockIn,
        scheduled_end: new Date(ph(`${TODAY}T18:00:00`)).toISOString(),
        approved_postshift_ot_end: new Date(ph(`${TODAY}T21:00:00`)).toISOString(),
      })
    ).toBe(ph(`${TODAY}T21:00:00`) + 4 * 3600_000);
  });
});

describe("Gate 4 — leave & day type", () => {
  it("blocks full-day approved leave", () => {
    const r = evaluateClockIn(input(`${TODAY}T09:00:00`, {}, { [TODAY]: { hasFullDayLeave: true } }));
    expect(r).toMatchObject({ kind: "block", code: "ON_APPROVED_LEAVE" });
  });

  it("half-day (first half off) shifts expected start and zeroes lunch", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T14:00:00`, {}, { [TODAY]: { approvedUndertime: { undertime_type: "half_day_first" } } })
    );
    expect(r.kind).toBe("proceed");
    if (r.kind === "proceed") {
      expect(r.plan.expectedStartMs).toBe(ph(`${TODAY}T14:00:00`));
      expect(r.plan.expectedLunchMins).toBe(0);
      expect(r.plan.expectedBreakCount).toBe(1);
      expect(r.plan.expectedWorkMins).toBe(240);
      expect(r.plan.halfDayPortion).toBe("first_half_off");
      expect(r.plan.lateMinutes).toBe(0);
    }
  });

  it("rest day without request → soft flag + note (5B)", () => {
    const r = evaluateClockIn(input(`${TODAY}T10:00:00`, {}, { [TODAY]: { schedule: null, defaultWorkMode: "off" } }));
    expect(r.kind).toBe("proceed");
    if (r.kind === "proceed") {
      expect(r.plan.shiftKind).toBe("unscheduled");
      expect(r.plan.scheduledStartMs).toBeNull();
      expect(r.plan.lateMinutes).toBe(0);
      expect(r.plan.attendanceStatus).toBe("pending_review");
      expect(r.plan.notesRequiredFor).toContain("UNSCHEDULED_WORK_DAY");
    }
  });

  it("rostered WFH employee (08:00-17:00) clocks in cleanly through Branch 5A on a holiday without UNSCHEDULED_WORK_DAY", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T08:00:00`, {}, {
        [TODAY]: {
          schedule: { start: "08:00", end: "17:00" },
          defaultWorkMode: "wfh",
          isHoliday: true,
        },
      })
    );
    expect(r.kind).toBe("proceed");
    if (r.kind === "proceed") {
      expect(r.plan.shiftKind).toBe("scheduled");
      expect(r.plan.effectiveWorkMode).toBe("wfh");
      expect(r.plan.isRestDayWork).toBe(false);
      expect(r.plan.flags).not.toContain("UNSCHEDULED_WORK_DAY");
      expect(r.plan.notesRequiredFor).not.toContain("UNSCHEDULED_WORK_DAY");
    }
  });

  it("holiday on a rostered day without request is treated as unscheduled when requireHolidayWorkApproval is enabled", () => {
    const i = input(`${TODAY}T09:00:00`, {}, { [TODAY]: { isHoliday: true } });
    i.policy.requireHolidayWorkApproval = true;
    const r = evaluateClockIn(i);
    expect(r.kind === "proceed" && r.plan.shiftKind).toBe("unscheduled");
  });

  it("hard blocks unscheduled day when tenant enables block_unscheduled_rest_day", () => {
    const i = input(`${TODAY}T10:00:00`, {}, { [TODAY]: { schedule: null, defaultWorkMode: "off" } });
    i.policy.blockUnscheduledRestDay = true;
    expect(evaluateClockIn(i)).toMatchObject({ kind: "block", code: "UNSCHEDULED_WORK_DAY" });
  });

  it("approved RDOT request becomes the schedule (5A, preapproved OT)", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T10:00:00`, {}, {
        [TODAY]: { schedule: null, defaultWorkMode: "off", approvedOt: [{ id: "ot1", start_time: "10:00", end_time: "15:00" }] },
      })
    );
    expect(r.kind).toBe("proceed");
    if (r.kind === "proceed") {
      expect(r.plan.shiftKind).toBe("scheduled");
      expect(r.plan.isPreapprovedOt).toBe(true);
      expect(r.plan.isRestDayWork).toBe(true);
      expect(r.plan.overtimeRequestId).toBe("ot1");
    }
  });

  it("merges multiple approved rest-day OT requests (06:00-08:00 + 08:00-17:00) so punching at 05:40 succeeds without TOO_EARLY", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T05:40:00`, {}, {
        [TODAY]: {
          schedule: null,
          defaultWorkMode: "off",
          approvedOt: [
            { id: "ot-morning", start_time: "06:00", end_time: "08:00" },
            { id: "ot-day", start_time: "08:00", end_time: "17:00" },
          ],
        },
      })
    );
    expect(r.kind).toBe("proceed");
    if (r.kind === "proceed") {
      expect(r.plan.shiftKind).toBe("scheduled");
      expect(r.plan.isPreapprovedOt).toBe(true);
      expect(r.plan.isRestDayWork).toBe(true);
      expect(r.plan.scheduledStartMs).toBe(ph(`${TODAY}T06:00:00`));
      expect(r.plan.scheduledEndMs).toBe(ph(`${TODAY}T17:00:00`));
      expect(r.plan.overtimeRequestId).toBe("ot-morning");
    }
  });
});

describe("Gate 5A — time window", () => {
  it("TOO_EARLY with countdown before start − 30m", () => {
    const r = evaluateClockIn(input(`${TODAY}T08:00:00`));
    expect(r).toMatchObject({ kind: "block", code: "TOO_EARLY", countdownSeconds: 30 * 60 });
  });

  it("present within grace", () => {
    const r = evaluateClockIn(input(`${TODAY}T09:05:00`));
    expect(r.kind === "proceed" && r.plan.attendanceStatus).toBe("present");
  });

  it("late deducts from start when grace_deducts_from_start", () => {
    const r = evaluateClockIn(input(`${TODAY}T09:20:00`));
    expect(r.kind === "proceed" && r.plan.lateMinutes).toBe(20);
  });

  it("late deducts only past grace when configured", () => {
    const i = input(`${TODAY}T09:20:00`);
    i.policy.graceDeductsFromStart = false;
    const r = evaluateClockIn(i);
    expect(r.kind === "proceed" && r.plan.lateMinutes).toBe(15);
  });

  it("pre-shift OT: earliest punch is 30m before OT start, OT mins tracked separately", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T07:45:00`, {}, { [TODAY]: { approvedOt: [{ id: "pre", start_time: "07:00", end_time: "09:00" }] } })
    );
    expect(r.kind).toBe("proceed");
    if (r.kind === "proceed") {
      expect(r.plan.preshiftOtMins).toBe(75);
      expect(r.plan.effectiveWorkStartMs).toBe(ph(`${TODAY}T09:00:00`));
      expect(r.plan.lateMinutes).toBe(0);
    }
  });

  it("late still computed when pre-shift OT approved but employee arrives late", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T09:30:00`, {}, { [TODAY]: { approvedOt: [{ id: "pre", start_time: "07:00", end_time: "09:00" }] } })
    );
    expect(r.kind === "proceed" && r.plan.lateMinutes).toBe(30);
  });

  it("after expected_end → MISSED_CLOCK_IN correction prompt", () => {
    const r = evaluateClockIn(input(`${TODAY}T18:30:00`));
    expect(r).toMatchObject({ kind: "block", code: "MISSED_CLOCK_IN", promptCorrectionRequest: true });
  });

  it("after expected_end inside approved post-shift OT → POST_SHIFT_OT live punch", () => {
    const r = evaluateClockIn(
      input(`${TODAY}T18:30:00`, {}, { [TODAY]: { approvedOt: [{ id: "post", start_time: "18:00", end_time: "21:00" }] } })
    );
    expect(r.kind).toBe("proceed");
    if (r.kind === "proceed") {
      expect(r.plan.shiftKind).toBe("post_shift_ot");
      expect(r.plan.flags).toContain("POST_SHIFT_OT");
    }
  });
});

describe("Gate 6 — location", () => {
  const dist = (a: number, b: number, c: number, d: number) => Math.hypot(a - c, b - d) * 100_000;
  const fence = { latitude: 14.5, longitude: 121, radiusMeters: 200 };

  it("WFH and FIELD skip geofence", () => {
    expect(evaluateClockInLocation("wfh", null, null, dist).flags).toEqual([]);
    expect(evaluateClockInLocation("field", { latitude: 0, longitude: 0, accuracyMeters: 5 }, null, dist).zoneStatus).toBe("not_required");
  });

  it("onsite in zone verifies", () => {
    expect(evaluateClockInLocation("onsite", { latitude: 14.5, longitude: 121, accuracyMeters: 10 }, fence, dist).zoneStatus).toBe("onsite_verified");
  });

  it("onsite outside zone → OUT_OF_ZONE_IN soft flag", () => {
    const r = evaluateClockInLocation("onsite", { latitude: 14.6, longitude: 121, accuracyMeters: 10 }, fence, dist);
    expect(r.notesRequiredFor).toEqual(["OUT_OF_ZONE_IN"]);
  });

  it("GPS denied or accuracy worse than radius → GPS_UNAVAILABLE soft flag", () => {
    expect(evaluateClockInLocation("onsite", null, fence, dist).flags).toEqual(["GPS_UNAVAILABLE"]);
    expect(evaluateClockInLocation("onsite", { latitude: 14.5, longitude: 121, accuracyMeters: 500 }, fence, dist).flags).toEqual(["GPS_UNAVAILABLE"]);
  });
});

describe("Gate 7 — snapshot", () => {
  it("captures schedule/policy snapshot and routes flagged punches to supervisor", () => {
    const r = evaluateClockIn(input(`${TODAY}T09:20:00`));
    if (r.kind !== "proceed") throw new Error("expected proceed");
    const snap = buildAttendanceSnapshot({
      plan: r.plan,
      location: {
        zoneStatus: "outside_zone",
        geofenceStatus: "outside_zone_justified",
        distanceMeters: 900,
        flags: ["OUT_OF_ZONE_IN"],
        notesRequiredFor: ["OUT_OF_ZONE_IN"],
      },
      nowMs: ph(`${TODAY}T09:20:00`),
      payBasis: "monthly",
      monthlyDivisor: 261,
    });
    expect(snap).toMatchObject({
      target_shift_date: TODAY,
      expected_work_mins: 480,
      expected_lunch_mins: 60,
      expected_break_count: 2,
      grace_mins: 5,
      late_minutes: 20,
      attendance_status: "late",
      review_status: "pending_supervisor",
      monthly_divisor: 261,
      source: "employee_pwa",
    });
    expect(snap.attendance_flags).toEqual(expect.arrayContaining(["LATE", "OUT_OF_ZONE_IN"]));
  });
});
