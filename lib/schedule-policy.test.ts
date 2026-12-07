import { describe, expect, it } from "vitest";
import {
  buildWorkScheduleSummary,
  normalizeRestDaysPolicy,
  normalizeScheduleType,
  normalizeShiftRotationPattern,
  resolveDefaultWorkDaysForCount,
  resolveInitialHireSchedule,
} from "./schedule-policy";

describe("schedule-policy helpers", () => {
  it("builds a clear rotating schedule summary", () => {
    const summary = buildWorkScheduleSummary({
      scheduleType: "rotating",
      workDaysPerWeek: 5,
      restDaysPolicy: "rotating_rest_days",
      shiftRotationPattern: "weekly_rotation",
      shiftStart: "08:00",
      shiftEnd: "17:00",
    });

    expect(summary).toBe(
      "Rotating / Shifting Schedule • Weekly Rotation (Morning / Mid / Graveyard) • 5 Work Days/Week (Rotating Rest Days) • Initial Shift: 08:00 AM – 05:00 PM",
    );
  });

  it("normalizes legacy and new schedule policy values", () => {
    expect(normalizeScheduleType("flexible")).toBe("rotating");
    expect(normalizeScheduleType("fixed")).toBe("fixed");
    expect(normalizeRestDaysPolicy("flexible", "rotating")).toBe(
      "flexible_split_rest_days",
    );
    expect(normalizeShiftRotationPattern("biweekly", "rotating")).toBe(
      "biweekly_custom_rotation",
    );
    expect(resolveDefaultWorkDaysForCount(6)).toEqual([
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
    ]);
  });

  it("derives initial hire schedule from rotating offer metadata", () => {
    const schedule = resolveInitialHireSchedule({
      offer: {
        shift_start: "22:00",
        shift_end: "07:00",
        work_days: null,
        job_metadata: {
          schedule_type: "rotating",
          work_days_per_week: 5,
          rest_days_policy: "rotating_rest_days",
          shift_rotation_pattern: "weekly_rotation",
        },
      },
    });

    expect(schedule.scheduleType).toBe("rotating");
    expect(schedule.shiftStart).toBe("22:00");
    expect(schedule.shiftEnd).toBe("07:00");
    expect(schedule.workDays).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);
  });
});
