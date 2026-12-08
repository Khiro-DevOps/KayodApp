import { describe, expect, it, vi } from "vitest";
import { evaluateClockOut } from "@/lib/attendance/clock-out-engine";
import {
  mergeHolidaysForYear,
  resolveEffectiveHolidayForDate,
  resolveHolidayDayType,
  type TenantHolidayRecord,
} from "@/lib/attendance/holiday-resolver";
import { recomputeAttendanceSegmentsForDate } from "@/lib/attendance/recompute-segments";

describe("holiday-resolver & DOLE stacking", () => {
  it("merges statutory Regular Holiday + custom Regular Holiday into DOUBLE_HOLIDAY (3.00x / 3.90x RD)", () => {
    const custom: TenantHolidayRecord[] = [
      {
        id: "h-1",
        holiday_date: "2026-06-12",
        name: "Company Founding Day",
        holiday_type: "REGULAR_HOLIDAY",
        is_recurring_annual: false,
      },
    ];

    const resolved = resolveEffectiveHolidayForDate("2026-06-12", custom);
    expect(resolved).not.toBeNull();
    expect(resolved?.holidayType).toBe("DOUBLE_HOLIDAY");
    expect(resolved?.category).toBe("double_regular");
    expect(resolved?.source).toBe("stacked");

    expect(resolveHolidayDayType("2026-06-12", custom, false)).toBe("DOUBLE_HOLIDAY");
    expect(resolveHolidayDayType("2026-06-12", custom, true)).toBe(
      "DOUBLE_HOLIDAY_REST_DAY"
    );
  });

  it("stacks custom holidays with employee rest day into exact 8-value DOLE day_type", () => {
    const custom: TenantHolidayRecord[] = [
      {
        id: "h-reg",
        holiday_date: "2026-07-15",
        name: "Local Charter Day",
        holiday_type: "REGULAR_HOLIDAY",
        is_recurring_annual: true,
      },
      {
        id: "h-snw",
        holiday_date: "2026-07-18",
        name: "Special Non-Working Fiesta",
        holiday_type: "SPECIAL_NON_WORKING",
        is_recurring_annual: false,
      },
      {
        id: "h-sw",
        holiday_date: "2026-07-20",
        name: "Special Working Day",
        holiday_type: "SPECIAL_WORKING",
        is_recurring_annual: false,
      },
    ];

    // Regular + Rest Day
    expect(resolveHolidayDayType("2026-07-15", custom, false)).toBe("REGULAR_HOLIDAY");
    expect(resolveHolidayDayType("2026-07-15", custom, true)).toBe(
      "REGULAR_HOLIDAY_REST_DAY"
    );

    // Special Non-Working + Rest Day
    expect(resolveHolidayDayType("2026-07-18", custom, false)).toBe(
      "SPECIAL_NON_WORKING"
    );
    expect(resolveHolidayDayType("2026-07-18", custom, true)).toBe(
      "SPECIAL_NON_WORKING_REST_DAY"
    );

    // Special Working -> treated as REGULAR / REST_DAY
    expect(resolveHolidayDayType("2026-07-20", custom, false)).toBe("REGULAR");
    expect(resolveHolidayDayType("2026-07-20", custom, true)).toBe("REST_DAY");

    // Recurring annual MM-DD projection into 2027
    const merged2027 = mergeHolidaysForYear(2027, custom);
    const projected = merged2027.find((h) => h.date === "2027-07-15");
    expect(projected?.name).toBe("Local Charter Day");
    expect(projected?.holidayType).toBe("REGULAR_HOLIDAY");
  });

  it("splits overnight shift at 00:00 Asia/Manila into normal day and custom holiday segment", () => {
    const custom: TenantHolidayRecord[] = [
      {
        id: "h-custom",
        holiday_date: "2026-09-10",
        name: "Company Anniversary",
        holiday_type: "REGULAR_HOLIDAY",
        is_recurring_annual: false,
      },
    ];
    const holidays = mergeHolidaysForYear(2026, custom);

    // Shift: 2026-09-09 22:00 PHT -> 2026-09-10 06:00 PHT (8h continuous, no breaks)
    const evalRes = evaluateClockOut({
      log: {
        clock_in: "2026-09-09T22:00:00+08:00",
        effective_work_start: "2026-09-09T22:00:00+08:00",
        scheduled_start: "2026-09-09T22:00:00+08:00",
        scheduled_end: "2026-09-10T06:00:00+08:00",
        expected_start: "2026-09-09T22:00:00+08:00",
        expected_end: "2026-09-10T06:00:00+08:00",
        expected_work_mins: 480,
        expected_lunch_mins: 0,
        shift_kind: "scheduled",
      },
      breaks: [],
      clockOut: "2026-09-10T06:00:00+08:00",
      holidays,
      isRestDay: (dateIso) => dateIso === "2026-09-10",
    });

    expect(evalRes.segments).toHaveLength(2);
    expect(evalRes.segments[0]).toMatchObject({
      segment_date: "2026-09-09",
      day_type: "REGULAR",
      regular_mins: 120,
      nsd_regular_mins: 120,
    });
    expect(evalRes.segments[1]).toMatchObject({
      segment_date: "2026-09-10",
      day_type: "REGULAR_HOLIDAY_REST_DAY",
      regular_mins: 360,
      nsd_regular_mins: 360,
    });
  });
});

describe("recomputeAttendanceSegmentsForDate", () => {
  function createMockAdmin(options: {
    finalizedPeriods?: Array<{
      id: string;
      period_start: string;
      period_end: string;
      status: string;
    }>;
    tenantHolidays?: TenantHolidayRecord[];
    logs?: Array<Record<string, unknown>>;
    employees?: Array<Record<string, unknown>>;
  }) {
    const upserts: Array<{ table: string; rows: unknown[] }> = [];

    const makeBuilder = (table: string) => {
      const filters: Record<string, unknown> = {};
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return builder;
        },
        in: (col: string, val: unknown) => {
          filters[col] = val;
          return builder;
        },
        lte: () => builder,
        gte: () => builder,
        not: () => builder,
        order: () => builder,
        limit: () => builder,
        upsert: vi.fn(async (rows: unknown[]) => {
          upserts.push({ table, rows });
          return { data: rows, error: null };
        }),
        then: (resolve: (value: { data: unknown[]; error: null }) => void) => {
          if (table === "payroll_periods") {
            resolve({ data: options.finalizedPeriods ?? [], error: null });
          } else if (table === "tenant_holidays") {
            resolve({ data: options.tenantHolidays ?? [], error: null });
          } else if (table === "attendance_logs") {
            resolve({ data: options.logs ?? [], error: null });
          } else if (table === "employees") {
            resolve({ data: options.employees ?? [], error: null });
          } else {
            resolve({ data: [], error: null });
          }
        },
      };
      return builder;
    };

    return {
      client: {
        from: (table: string) => makeBuilder(table),
      } as unknown as Parameters<typeof recomputeAttendanceSegmentsForDate>[2],
      upserts,
    };
  }

  it("backfills attendance_day_segments for a shift that already clocked out earlier in the day", async () => {
    const { client, upserts } = createMockAdmin({
      tenantHolidays: [
        {
          id: "th-1",
          tenant_id: "tenant-1",
          holiday_date: "2026-10-15",
          name: "Surprise Special Holiday",
          holiday_type: "REGULAR_HOLIDAY",
          is_recurring_annual: false,
        },
      ],
      logs: [
        {
          id: "log-1",
          tenant_id: "tenant-1",
          employee_id: "emp-1",
          clock_in: "2026-10-15T08:00:00+08:00",
          clock_out: "2026-10-15T16:00:00+08:00",
          effective_work_start: "2026-10-15T08:00:00+08:00",
          scheduled_start: "2026-10-15T08:00:00+08:00",
          scheduled_end: "2026-10-15T16:00:00+08:00",
          expected_start: "2026-10-15T08:00:00+08:00",
          expected_end: "2026-10-15T16:00:00+08:00",
          expected_work_mins: 480,
          expected_lunch_mins: 0,
          shift_kind: "scheduled",
          target_shift_date: "2026-10-15",
        },
      ],
      employees: [
        {
          id: "emp-1",
          work_mode: "onsite",
          work_days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
        },
      ],
    });

    const result = await recomputeAttendanceSegmentsForDate(
      "tenant-1",
      "2026-10-15",
      client
    );

    expect(result).toEqual({
      recomputedCount: 1,
      skippedFinalized: false,
      warning: null,
    });
    expect(upserts).toHaveLength(1);
    expect(upserts[0].table).toBe("attendance_day_segments");
    expect(upserts[0].rows[0]).toMatchObject({
      attendance_log_id: "log-1",
      segment_date: "2026-10-15",
      day_type: "REGULAR_HOLIDAY",
      regular_mins: 480,
    });
  });

  it("skips mutating locked payslips and returns a warning when holidayDate is in a finalized payroll period", async () => {
    const { client, upserts } = createMockAdmin({
      finalizedPeriods: [
        {
          id: "pp-1",
          period_start: "2026-10-01",
          period_end: "2026-10-15",
          status: "approved",
        },
      ],
    });

    const result = await recomputeAttendanceSegmentsForDate(
      "tenant-1",
      "2026-10-15",
      client
    );

    expect(result.recomputedCount).toBe(0);
    expect(result.skippedFinalized).toBe(true);
    expect(result.warning).toContain("finalized payroll period");
    expect(upserts).toHaveLength(0);
  });
});
