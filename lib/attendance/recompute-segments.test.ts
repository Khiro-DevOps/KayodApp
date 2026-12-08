import { describe, expect, it, vi } from "vitest";
import { recomputeAttendanceSegmentsForLog } from "@/lib/attendance/recompute-segments";

function createMockAdmin(options: {
  finalizedPeriods?: Array<{
    id: string;
    period_start: string;
    period_end: string;
    status: string;
  }>;
  log: Record<string, unknown> | null;
  breaks?: Array<Record<string, unknown>>;
  employees?: Array<Record<string, unknown>>;
}) {
  const upserts: Array<{ table: string; rows: Array<Record<string, unknown>> }> = [];

  const makeBuilder = (table: string) => {
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      in: () => builder,
      lte: () => builder,
      gte: () => builder,
      not: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => {
        if (table === "attendance_logs") {
          return { data: options.log, error: null };
        }
        return { data: null, error: null };
      },
      upsert: vi.fn(async (rows: Array<Record<string, unknown>>) => {
        upserts.push({ table, rows });
        return { data: rows, error: null };
      }),
      then: (resolve: (value: { data: unknown[]; error: null }) => void) => {
        if (table === "payroll_periods") {
          resolve({ data: options.finalizedPeriods ?? [], error: null });
        } else if (table === "attendance_breaks") {
          resolve({ data: options.breaks ?? [], error: null });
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
    } as unknown as Parameters<typeof recomputeAttendanceSegmentsForLog>[1],
    upserts,
  };
}

describe("recomputeAttendanceSegmentsForLog", () => {
  it("restores paid regular minutes when SHORT_LUNCH is approved as compensable_work_required", async () => {
    const { client, upserts } = createMockAdmin({
      log: {
        id: "log-short-lunch",
        tenant_id: "tenant-1",
        employee_id: "emp-1",
        date: "2026-12-09",
        target_shift_date: "2026-12-09",
        clock_in: "2026-12-09T08:00:00+08:00",
        clock_out: "2026-12-09T17:00:00+08:00",
        effective_work_start: "2026-12-09T08:00:00+08:00",
        scheduled_start: "2026-12-09T08:00:00+08:00",
        scheduled_end: "2026-12-09T17:00:00+08:00",
        expected_start: "2026-12-09T08:00:00+08:00",
        expected_end: "2026-12-09T17:00:00+08:00",
        expected_work_mins: 480,
        expected_lunch_mins: 60,
        shift_kind: "scheduled",
        is_preapproved_ot: false,
        is_rest_day_work: false,
        late_minutes: 0,
        attendance_flags: ["SHORT_LUNCH"],
        review_status: "none",
      },
      breaks: [
        {
          id: "brk-1",
          attendance_log_id: "log-short-lunch",
          break_type: "lunch",
          started_at: "2026-12-09T12:00:00+08:00",
          ended_at: "2026-12-09T12:40:00+08:00",
          paid_limit_mins: 0,
          short_lunch_resolution: "compensable_work_required",
        },
      ],
      employees: [{ id: "emp-1", work_mode: "onsite", work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"] }],
    });

    const result = await recomputeAttendanceSegmentsForLog("log-short-lunch", client);
    expect(result.recomputed).toBe(true);
    expect(result.skippedFinalized).toBe(false);
    expect(result.segmentCount).toBe(1);
    expect(upserts[0]?.rows[0]?.regular_mins).toBe(540);
  });

  it("converts unapproved_ot_mins to approved_ot_mins upon OT approval", async () => {
    const { client, upserts } = createMockAdmin({
      log: {
        id: "log-ot",
        tenant_id: "tenant-1",
        employee_id: "emp-1",
        date: "2026-12-09",
        target_shift_date: "2026-12-09",
        clock_in: "2026-12-09T08:00:00+08:00",
        clock_out: "2026-12-09T19:00:00+08:00",
        effective_work_start: "2026-12-09T08:00:00+08:00",
        scheduled_start: "2026-12-09T08:00:00+08:00",
        scheduled_end: "2026-12-09T17:00:00+08:00",
        expected_start: "2026-12-09T08:00:00+08:00",
        expected_end: "2026-12-09T17:00:00+08:00",
        approved_postshift_ot_end: "2026-12-09T19:00:00+08:00",
        expected_work_mins: 480,
        expected_lunch_mins: 60,
        shift_kind: "scheduled",
        is_preapproved_ot: true,
        is_rest_day_work: false,
        late_minutes: 0,
        attendance_flags: [],
        review_status: "approved",
      },
      breaks: [
        {
          id: "brk-lunch",
          attendance_log_id: "log-ot",
          break_type: "lunch",
          started_at: "2026-12-09T12:00:00+08:00",
          ended_at: "2026-12-09T13:00:00+08:00",
          paid_limit_mins: 0,
          short_lunch_resolution: null,
        },
      ],
      employees: [{ id: "emp-1", work_mode: "onsite", work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"] }],
    });

    const result = await recomputeAttendanceSegmentsForLog("log-ot", client);
    expect(result.recomputed).toBe(true);
    expect(upserts[0]?.rows[0]?.regular_mins).toBe(480);
    expect(upserts[0]?.rows[0]?.approved_ot_mins).toBe(120);
    expect(upserts[0]?.rows[0]?.unapproved_ot_mins).toBe(0);
  });

  it("skips finalized payroll periods without modifying segments", async () => {
    const { client, upserts } = createMockAdmin({
      finalizedPeriods: [
        {
          id: "pp-1",
          period_start: "2026-12-01",
          period_end: "2026-12-15",
          status: "finalized",
        },
      ],
      log: {
        id: "log-locked",
        tenant_id: "tenant-1",
        employee_id: "emp-1",
        date: "2026-12-09",
        target_shift_date: "2026-12-09",
        clock_in: "2026-12-09T08:00:00+08:00",
        clock_out: "2026-12-09T17:00:00+08:00",
      },
    });

    const result = await recomputeAttendanceSegmentsForLog("log-locked", client);
    expect(result.recomputed).toBe(false);
    expect(result.skippedFinalized).toBe(true);
    expect(upserts).toHaveLength(0);
  });
});
