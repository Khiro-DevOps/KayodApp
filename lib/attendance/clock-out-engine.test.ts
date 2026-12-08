import { describe, expect, it } from "vitest";
import {
  evaluateClockOut,
  resolveDoleDayType,
  type AttendanceLogSnapshotForClockOut,
  type HolidayCalendarEntry,
} from "@/lib/attendance/clock-out-engine";

const ph = (iso: string) => new Date(`${iso}+08:00`).toISOString();

function stdLog(
  date: string,
  overrides: Partial<AttendanceLogSnapshotForClockOut> = {}
): AttendanceLogSnapshotForClockOut {
  return {
    clock_in: ph(`${date}T09:00:00`),
    effective_work_start: ph(`${date}T09:00:00`),
    scheduled_start: ph(`${date}T09:00:00`),
    scheduled_end: ph(`${date}T18:00:00`),
    expected_start: ph(`${date}T09:00:00`),
    expected_end: ph(`${date}T18:00:00`),
    expected_work_mins: 480,
    expected_lunch_mins: 60,
    shift_kind: "scheduled",
    ...overrides,
  };
}

describe("resolveDoleDayType — all 8 DOLE day types", () => {
  const holidays: HolidayCalendarEntry[] = [
    { date: "2026-04-09", category: "regular", name: "Araw ng Kagitingan" },
    { date: "2026-04-09", category: "regular", name: "Maundy Thursday" },
    { date: "2026-05-01", category: "regular", name: "Labor Day" },
    { date: "2026-08-21", category: "special_non_working", name: "Ninoy Aquino Day" },
    { date: "2026-02-25", category: "special_working", name: "Special Working Day" },
  ];

  it("maps every holiday + rest-day combination to the exact 8 DOLE values", () => {
    expect(resolveDoleDayType("2026-12-09", holidays, false)).toBe("REGULAR");
    expect(resolveDoleDayType("2026-02-25", holidays, false)).toBe("REGULAR"); // Special Working = REGULAR
    expect(resolveDoleDayType("2026-12-13", holidays, true)).toBe("REST_DAY");
    expect(resolveDoleDayType("2026-08-21", holidays, false)).toBe("SPECIAL_NON_WORKING");
    expect(resolveDoleDayType("2026-08-21", holidays, true)).toBe("SPECIAL_NON_WORKING_REST_DAY");
    expect(resolveDoleDayType("2026-05-01", holidays, false)).toBe("REGULAR_HOLIDAY");
    expect(resolveDoleDayType("2026-05-01", holidays, true)).toBe("REGULAR_HOLIDAY_REST_DAY");
    expect(resolveDoleDayType("2026-04-09", holidays, false)).toBe("DOUBLE_HOLIDAY");
    expect(resolveDoleDayType("2026-04-09", holidays, true)).toBe("DOUBLE_HOLIDAY_REST_DAY");
  });
});

describe("Schedule-based Regular vs. OT & Art. 88 (no offset / no double deduction)", () => {
  it("30m late arrival + 30m unapproved post-shift stay -> 450m regular + 30m UNAPPROVED_OT (no double deduction)", () => {
    const res = evaluateClockOut({
      log: stdLog("2026-12-09", {
        clock_in: ph("2026-12-09T09:30:00"),
        effective_work_start: ph("2026-12-09T09:30:00"),
        late_minutes: 30,
      }),
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T13:00:00"),
        },
      ],
      clockOut: ph("2026-12-09T18:30:00"),
    });

    expect(res.regularMins).toBe(450);
    expect(res.approvedOtMins).toBe(0);
    expect(res.unapprovedOtMins).toBe(30);
    expect(res.undertimeMins).toBe(0);
    expect(res.flags).toContain("UNAPPROVED_OT");
    expect(res.segments).toHaveLength(1);
    expect(res.segments[0]).toMatchObject({
      segment_date: "2026-12-09",
      day_type: "REGULAR",
      regular_mins: 450,
      approved_ot_mins: 0,
      unapproved_ot_mins: 30,
    });
  });

  it("never offsets undertime against approved pre-shift OT (Art. 88)", () => {
    const res = evaluateClockOut({
      log: stdLog("2026-12-09", {
        clock_in: ph("2026-12-09T08:00:00"),
        preshift_ot_start: ph("2026-12-09T08:00:00"),
        approved_preshift_ot_start: ph("2026-12-09T08:00:00"),
        effective_work_start: ph("2026-12-09T09:00:00"),
      }),
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T13:00:00"),
        },
      ],
      clockOut: ph("2026-12-09T17:00:00"), // 60m early before 18:00 expected_end
    });

    expect(res.approvedOtMins).toBe(60); // 08:00–09:00 pre-shift OT intact
    expect(res.regularMins).toBe(420); // 7h regular worked
    expect(res.undertimeMins).toBe(60); // 60m undertime logged separately
  });

  it("splits post-shift time into approved_ot_mins up to approved_postshift_ot_end and unapproved_ot_mins past it", () => {
    const res = evaluateClockOut({
      log: stdLog("2026-12-09", {
        approved_postshift_ot_end: ph("2026-12-09T20:00:00"),
      }),
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T13:00:00"),
        },
      ],
      clockOut: ph("2026-12-09T20:45:00"),
    });

    expect(res.regularMins).toBe(480);
    expect(res.approvedOtMins).toBe(120); // 18:00–20:00
    expect(res.unapprovedOtMins).toBe(45); // 20:00–20:45
    expect(res.flags).toContain("UNAPPROVED_OT");
  });

  it("4x10 compressed workweek (600m schedule: 08:00–19:00 w/ 1h lunch) yields 600m regular and 0m OT", () => {
    const res = evaluateClockOut({
      log: stdLog("2026-12-09", {
        clock_in: ph("2026-12-09T08:00:00"),
        effective_work_start: ph("2026-12-09T08:00:00"),
        scheduled_start: ph("2026-12-09T08:00:00"),
        scheduled_end: ph("2026-12-09T19:00:00"),
        expected_start: ph("2026-12-09T08:00:00"),
        expected_end: ph("2026-12-09T19:00:00"),
        expected_work_mins: 600,
        expected_lunch_mins: 60,
      }),
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T13:00:00"),
        },
      ],
      clockOut: ph("2026-12-09T19:00:00"),
    });

    expect(res.regularMins).toBe(600);
    expect(res.approvedOtMins).toBe(0);
    expect(res.unapprovedOtMins).toBe(0);
    expect(res.undertimeMins).toBe(0);
    expect(res.totalHours).toBe(10);
  });
});

describe("Breaks: auto-close, overbreak (>15m), overlunch (>60m), and Art. 85 SHORT_LUNCH", () => {
  it("auto-closes an open break at clock_out and subtracts exact overbreak (>15m) & overlunch (>60m) intervals", () => {
    const res = evaluateClockOut({
      log: stdLog("2026-12-09"),
      breaks: [
        // Short break 1: 25m (10:00–10:25) -> 15m paid, [10:15, 10:25] (10m) unpaid overbreak
        {
          id: "b1",
          break_type: "short_break",
          started_at: ph("2026-12-09T10:00:00"),
          ended_at: ph("2026-12-09T10:25:00"),
        },
        // Lunch: 75m (12:00–13:15) -> whole 75m unpaid, 15m overlunch
        {
          id: "l1",
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T13:15:00"),
        },
        // Short break 2: started at 17:40, still open when clocking out at 18:00 -> auto-closed at 18:00 (20m -> 5m overbreak)
        {
          id: "b2",
          break_type: "short_break",
          started_at: ph("2026-12-09T17:40:00"),
          ended_at: null,
        },
      ],
      clockOut: ph("2026-12-09T18:00:00"),
    });

    expect(res.breaks[2].wasAutoClosed).toBe(true);
    expect(res.breaks[2].ended_at).toBe(ph("2026-12-09T18:00:00"));
    expect(res.overbreakMins).toBe(15); // 10m + 5m
    expect(res.overlunchMins).toBe(15); // 75m - 60m
    // 540m span - 75m lunch - 15m overbreak = 450m regular paid
    expect(res.regularMins).toBe(450);
  });

  it("flags SHORT_LUNCH as pending (unpaid) by default, and keeps it paid when resolved as compensable_work_required", () => {
    const baseInput = {
      log: stdLog("2026-12-09"),
      clockOut: ph("2026-12-09T17:30:00"), // 8.5h span (510m) with a 30m shortened lunch
    };

    const pendingRes = evaluateClockOut({
      ...baseInput,
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T12:30:00"),
        },
      ],
    });
    expect(pendingRes.shortLunchFlagged).toBe(true);
    expect(pendingRes.flags).toContain("SHORT_LUNCH");
    expect(pendingRes.breaks[0].short_lunch_resolution).toBe("pending");
    expect(pendingRes.regularMins).toBe(480); // 510m - 30m unpaid lunch = 480m

    const compensableRes = evaluateClockOut({
      ...baseInput,
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T12:30:00"),
          short_lunch_resolution: "compensable_work_required",
        },
      ],
    });
    expect(compensableRes.breaks[0].short_lunch_resolution).toBe("compensable_work_required");
    expect(compensableRes.regularMins).toBe(510); // Art. 85: 30m required short lunch stays compensable
  });

  it("applies 50-minute short-lunch threshold: 45m flagged, 52m normal, 54m with TL callback flagged, 15m Art. 84 paid + flagged", () => {
    const log = stdLog("2026-12-09");
    const clockOut = ph("2026-12-09T17:00:00"); // 08:00-17:00 (540m span, expected 08:00-16:00 = 480m)

    // 45m (< 50m): auto-flagged SHORT_LUNCH, pending, unpaid
    const res45 = evaluateClockOut({
      log,
      clockOut,
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T12:45:00"),
        },
      ],
    });
    expect(res45.shortLunchFlagged).toBe(true);
    expect(res45.flags).toContain("SHORT_LUNCH");
    expect(res45.breaks[0].short_lunch_resolution).toBe("pending");
    expect(res45.regularMins).toBe(435); // 480m - 45m unpaid lunch

    // 52m (>= 50m and <= 60m): closes cleanly as normal unpaid meal break, no flag
    const res52 = evaluateClockOut({
      log,
      clockOut,
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T12:52:00"),
        },
      ],
    });
    expect(res52.shortLunchFlagged).toBe(false);
    expect(res52.flags).not.toContain("SHORT_LUNCH");
    expect(res52.overlunchMins).toBe(0);
    expect(res52.breaks[0].short_lunch_resolution).toBeNull();
    expect(res52.regularMins).toBe(428); // 480m - 52m unpaid lunch

    // 54m with TL callback toggle (explicitly marked pending): flagged SHORT_LUNCH
    const res54Tl = evaluateClockOut({
      log,
      clockOut,
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T12:54:00"),
          short_lunch_resolution: "pending",
        },
      ],
    });
    expect(res54Tl.shortLunchFlagged).toBe(true);
    expect(res54Tl.flags).toContain("SHORT_LUNCH");
    expect(res54Tl.breaks[0].short_lunch_resolution).toBe("pending");

    // 15m (< 20m): auto-flagged SHORT_LUNCH AND kept paid under Art. 84
    const res15 = evaluateClockOut({
      log,
      clockOut,
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T12:00:00"),
          ended_at: ph("2026-12-09T12:15:00"),
        },
      ],
    });
    expect(res15.shortLunchFlagged).toBe(true);
    expect(res15.flags).toContain("SHORT_LUNCH");
    expect(res15.breaks[0].short_lunch_resolution).toBe("pending");
    expect(res15.regularMins).toBe(480); // Art. 84: <20m rest period stays paid
  });
});

describe("Cross-midnight 00:00 Asia/Manila split & NSD bucket allocation", () => {
  it("splits 22:00–07:00 shift across Regular -> Regular Holiday with 02:00–03:00 lunch inside Date 2 and exact NSD", () => {
    // 2026-04-30 22:00 -> 2026-05-01 07:00 (May 1 = Labor Day REGULAR_HOLIDAY) + 1h approved OT 07:00–08:00
    const res = evaluateClockOut({
      log: {
        clock_in: ph("2026-04-30T22:00:00"),
        effective_work_start: ph("2026-04-30T22:00:00"),
        scheduled_start: ph("2026-04-30T22:00:00"),
        scheduled_end: ph("2026-05-01T07:00:00"),
        expected_start: ph("2026-04-30T22:00:00"),
        expected_end: ph("2026-05-01T07:00:00"),
        approved_postshift_ot_end: ph("2026-05-01T08:00:00"),
        expected_work_mins: 480,
        expected_lunch_mins: 60,
        shift_kind: "scheduled",
      },
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-05-01T02:00:00"),
          ended_at: ph("2026-05-01T03:00:00"),
        },
      ],
      clockOut: ph("2026-05-01T08:00:00"),
      holidays: [{ date: "2026-05-01", category: "regular", name: "Labor Day" }],
    });

    expect(res.segments).toEqual([
      {
        segment_date: "2026-04-30",
        day_type: "REGULAR",
        regular_mins: 120, // 22:00–00:00
        approved_ot_mins: 0,
        unapproved_ot_mins: 0,
        nsd_regular_mins: 120, // 22:00–00:00
        nsd_approved_ot_mins: 0,
        nsd_unapproved_ot_mins: 0,
      },
      {
        segment_date: "2026-05-01",
        day_type: "REGULAR_HOLIDAY",
        regular_mins: 360, // 00:00–02:00 (120m) + 03:00–07:00 (240m)
        approved_ot_mins: 60, // 07:00–08:00
        unapproved_ot_mins: 0,
        nsd_regular_mins: 300, // 00:00–02:00 (120m) + 03:00–06:00 (180m); 06:00–07:00 excluded
        nsd_approved_ot_mins: 0, // 07:00–08:00 is outside 22:00–06:00
        nsd_unapproved_ot_mins: 0,
      },
    ]);
    expect(res.regularMins).toBe(480);
    expect(res.approvedOtMins).toBe(60);
    expect(res.totalNsdMins).toBe(420);
  });

  it("records night OT NSD inside nsd_approved_ot_mins (e.g. 22:00–24:00 post-shift OT)", () => {
    const res = evaluateClockOut({
      log: stdLog("2026-12-09", {
        clock_in: ph("2026-12-09T13:00:00"),
        effective_work_start: ph("2026-12-09T13:00:00"),
        expected_start: ph("2026-12-09T13:00:00"),
        expected_end: ph("2026-12-09T22:00:00"),
        approved_postshift_ot_end: ph("2026-12-10T00:00:00"),
      }),
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-09T17:00:00"),
          ended_at: ph("2026-12-09T18:00:00"),
        },
      ],
      clockOut: ph("2026-12-10T00:00:00"),
    });

    expect(res.segments[0]).toMatchObject({
      segment_date: "2026-12-09",
      regular_mins: 480,
      approved_ot_mins: 120,
      nsd_regular_mins: 0,
      nsd_approved_ot_mins: 120, // 22:00–24:00 Night OT
    });
  });

  it("handles Branch 5B unscheduled shift by holding raw worked minutes in pending_review", () => {
    const res = evaluateClockOut({
      log: {
        clock_in: ph("2026-12-13T10:00:00"),
        effective_work_start: ph("2026-12-13T10:00:00"),
        scheduled_start: null,
        scheduled_end: null,
        expected_start: null,
        expected_end: null,
        shift_kind: "unscheduled",
      },
      breaks: [
        {
          break_type: "lunch",
          started_at: ph("2026-12-13T12:00:00"),
          ended_at: ph("2026-12-13T13:00:00"),
        },
      ],
      clockOut: ph("2026-12-13T15:00:00"),
      isRestDay: new Set(["2026-12-13"]),
    });

    expect(res.reviewStatus).toBe("pending_review");
    expect(res.rawWorkedMins).toBe(240);
    expect(res.segments[0].day_type).toBe("REST_DAY");
  });
});
