import { getAdminClient } from "@/lib/supabase/admin";
import { addDaysIso, manilaDateStr } from "@/lib/attendance/clock-in-engine";
import {
  evaluateClockOut,
  type AttendanceBreakInput,
  type ShortLunchResolution,
} from "@/lib/attendance/clock-out-engine";
import { fetchMergedHolidaysForTenantYears } from "@/lib/attendance/tenant-holidays-server";
import {
  DAYS_FULL,
  normalizeDaysToFull,
  parseHybridScheduleNotes,
} from "@/lib/hybrid-schedule";
import {
  resolveContractWorkSetup,
  resolveDailyWorkModel,
} from "@/lib/work-arrangement";

type DailyWorkModeMap = Record<string, string | null | undefined>;

const FINALIZED_PAYROLL_STATUSES = ["approved", "paid", "published", "finalized"];

export interface RecomputeSegmentsResult {
  recomputedCount: number;
  skippedFinalized: boolean;
  warning: string | null;
}

export interface RecomputeLogSegmentsResult {
  recomputed: boolean;
  skippedFinalized: boolean;
  segmentCount: number;
  warning: string | null;
}

interface ScheduleRow {
  employee_id: string;
  week_start?: string | null;
  mon?: string | null;
  tue?: string | null;
  wed?: string | null;
  thu?: string | null;
  fri?: string | null;
  sat?: string | null;
  sun?: string | null;
  notes?: string | null;
  daily_work_modes?: DailyWorkModeMap | null;
  work_days?: string[] | null;
}

interface EmployeeRow {
  id: string;
  work_mode?: string | null;
  work_days?: string[] | null;
  hybrid_onsite_days?: string[] | null;
  daily_work_modes?: DailyWorkModeMap | null;
}

function pickScheduleForDate(
  schedules: ScheduleRow[],
  dateIso: string
): ScheduleRow | null {
  if (schedules.length === 0) return null;
  const covering = schedules.find(
    (s) => !s.week_start || s.week_start.slice(0, 10) <= dateIso
  );
  return covering ?? schedules[0];
}

function buildRestDayChecker(
  emp: EmployeeRow | undefined,
  schedules: ScheduleRow[]
): (dateIso: string) => boolean {
  const resolvedSetup = resolveContractWorkSetup({
    employeeWorkSetup: emp?.work_mode ?? null,
  });
  const empDailyModes =
    emp?.daily_work_modes && Object.keys(emp.daily_work_modes).length > 0
      ? emp.daily_work_modes
      : null;
  const fallbackOnsiteDays: string[] = Array.isArray(emp?.hybrid_onsite_days)
    ? normalizeDaysToFull(emp.hybrid_onsite_days)
    : Array.isArray(emp?.work_days)
      ? normalizeDaysToFull(emp.work_days)
      : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

  return (dateIso: string): boolean => {
    const sched = pickScheduleForDate(schedules, dateIso);
    const parsedHybrid = parseHybridScheduleNotes(sched?.notes);
    const hybridOnsiteDays = parsedHybrid ? parsedHybrid.onsiteDays : fallbackOnsiteDays;
    const hybridWfhDays = parsedHybrid
      ? parsedHybrid.wfhDays
      : resolvedSetup === "hybrid"
        ? DAYS_FULL.slice(0, 5).filter((d) => !hybridOnsiteDays.includes(d))
        : [];
    const schedDailyModes =
      sched?.daily_work_modes && Object.keys(sched.daily_work_modes).length > 0
        ? sched.daily_work_modes
        : empDailyModes;

    const model = resolveDailyWorkModel({
      contractWorkSetup: resolvedSetup,
      schedule: {
        mon: sched?.mon ?? null,
        tue: sched?.tue ?? null,
        wed: sched?.wed ?? null,
        thu: sched?.thu ?? null,
        fri: sched?.fri ?? null,
        sat: sched?.sat ?? null,
        sun: sched?.sun ?? null,
        notes: sched?.notes ?? null,
        onsite_days: hybridOnsiteDays,
        wfh_days: hybridWfhDays,
        daily_work_modes: schedDailyModes,
        work_days:
          Array.isArray(sched?.work_days) && sched.work_days.length > 0
            ? sched.work_days
            : Array.isArray(emp?.work_days)
              ? emp.work_days
              : null,
      },
      date: new Date(`${dateIso}T12:00:00+08:00`),
    });
    return model === "off";
  };
}

/**
 * Recomputes `attendance_day_segments` for all completed `attendance_logs`
 * of `tenantId` in unfinalized payroll periods where `target_shift_date` is
 * `holidayDate` or `holidayDate - 1` (covering cross-midnight shifts crossing
 * `00:00 Asia/Manila` into `holidayDate`).
 */
export async function recomputeAttendanceSegmentsForDate(
  tenantId: string,
  holidayDate: string,
  adminClient = getAdminClient()
): Promise<RecomputeSegmentsResult> {
  const targetDate = holidayDate.slice(0, 10);
  const prevDate = addDaysIso(targetDate, -1);
  const nextDate = addDaysIso(targetDate, 1);

  // 1. Protect finalized payroll periods from retroactive segment mutation
  const { data: finalizedPeriods } = await adminClient
    .from("payroll_periods")
    .select("id, period_start, period_end, status")
    .eq("tenant_id", tenantId)
    .lte("period_start", targetDate)
    .gte("period_end", targetDate)
    .in("status", FINALIZED_PAYROLL_STATUSES)
    .limit(1);

  if (finalizedPeriods && finalizedPeriods.length > 0) {
    const fp = finalizedPeriods[0] as { period_start: string; period_end: string };
    return {
      recomputedCount: 0,
      skippedFinalized: true,
      warning: `Holiday date ${targetDate} falls inside finalized payroll period (${fp.period_start} to ${fp.period_end}). Locked payslips were not modified.`,
    };
  }

  // 2. Find completed attendance_logs touching targetDate or prevDate (for cross-midnight)
  const { data: logs, error: logsErr } = await adminClient
    .from("attendance_logs")
    .select(
      "id, tenant_id, employee_id, clock_in, clock_out, effective_work_start, scheduled_start, scheduled_end, expected_start, expected_end, preshift_ot_start, approved_preshift_ot_start, approved_postshift_ot_end, expected_work_mins, expected_lunch_mins, shift_kind, is_preapproved_ot, is_rest_day_work, late_minutes, attendance_flags, review_status, target_shift_date"
    )
    .eq("tenant_id", tenantId)
    .in("target_shift_date", [targetDate, prevDate])
    .not("clock_out", "is", null);

  if (logsErr || !logs || logs.length === 0) {
    return {
      recomputedCount: 0,
      skippedFinalized: false,
      warning: null,
    };
  }

  const years = Array.from(
    new Set([
      Number.parseInt(prevDate.slice(0, 4), 10),
      Number.parseInt(targetDate.slice(0, 4), 10),
      Number.parseInt(nextDate.slice(0, 4), 10),
    ])
  ).filter((y) => Number.isFinite(y));

  const { recomputedCount } = await recomputeLogRowsSegments(
    tenantId,
    logs as Array<Record<string, unknown> & { id: string; employee_id: string; clock_out: string }>,
    years,
    adminClient
  );

  return {
    recomputedCount,
    skippedFinalized: false,
    warning: null,
  };
}

async function recomputeLogRowsSegments(
  tenantId: string,
  logRows: Array<Record<string, unknown> & { id: string; employee_id: string; clock_out: string }>,
  years: number[],
  adminClient = getAdminClient()
): Promise<{ recomputedCount: number; segmentCount: number }> {
  const logIds = logRows.map((l) => l.id);
  const employeeIds = Array.from(new Set(logRows.map((l) => l.employee_id)));

  const [holidays, breaksRes, employeesRes, schedulesRes] = await Promise.all([
    fetchMergedHolidaysForTenantYears(tenantId, years, adminClient),
    adminClient
      .from("attendance_breaks")
      .select("id, attendance_log_id, break_type, started_at, ended_at, paid_limit_mins, short_lunch_resolution")
      .in("attendance_log_id", logIds)
      .order("started_at", { ascending: true }),
    adminClient
      .from("employees")
      .select("id, work_mode, work_days, hybrid_onsite_days, daily_work_modes")
      .in("id", employeeIds),
    adminClient
      .from("schedules")
      .select("employee_id, week_start, mon, tue, wed, thu, fri, sat, sun, notes, daily_work_modes, work_days")
      .in("employee_id", employeeIds)
      .eq("is_published", true)
      .order("week_start", { ascending: false })
      .order("updated_at", { ascending: false }),
  ]);

  const breaksByLog = new Map<string, AttendanceBreakInput[]>();
  for (const row of (breaksRes.data ?? []) as Array<{
    id?: string;
    attendance_log_id: string;
    break_type: "short_break" | "lunch";
    started_at: string;
    ended_at?: string | null;
    paid_limit_mins?: number | null;
    short_lunch_resolution?: ShortLunchResolution;
  }>) {
    const list = breaksByLog.get(row.attendance_log_id) ?? [];
    list.push({
      id: row.id,
      break_type: row.break_type,
      started_at: row.started_at,
      ended_at: row.ended_at ?? null,
      paid_limit_mins: row.paid_limit_mins ?? null,
      short_lunch_resolution: row.short_lunch_resolution ?? null,
    });
    breaksByLog.set(row.attendance_log_id, list);
  }

  const employeeById = new Map<string, EmployeeRow>();
  for (const emp of (employeesRes.data ?? []) as EmployeeRow[]) {
    employeeById.set(emp.id, emp);
  }

  const schedulesByEmp = new Map<string, ScheduleRow[]>();
  for (const sched of (schedulesRes.data ?? []) as ScheduleRow[]) {
    const list = schedulesByEmp.get(sched.employee_id) ?? [];
    list.push(sched);
    schedulesByEmp.set(sched.employee_id, list);
  }

  let recomputedCount = 0;
  let totalSegmentCount = 0;

  for (const log of logRows) {
    const emp = employeeById.get(log.employee_id);
    const empSchedules = schedulesByEmp.get(log.employee_id) ?? [];
    const isRestDay = buildRestDayChecker(emp, empSchedules);
    const logBreaks = breaksByLog.get(log.id) ?? [];

    const evalResult = evaluateClockOut({
      log: {
        clock_in: log.clock_in as string,
        effective_work_start:
          typeof log.effective_work_start === "string"
            ? log.effective_work_start
            : (log.clock_in as string),
        scheduled_start:
          typeof log.scheduled_start === "string" ? log.scheduled_start : null,
        scheduled_end:
          typeof log.scheduled_end === "string" ? log.scheduled_end : null,
        expected_start:
          typeof log.expected_start === "string" ? log.expected_start : null,
        expected_end:
          typeof log.expected_end === "string" ? log.expected_end : null,
        preshift_ot_start:
          typeof log.preshift_ot_start === "string" ? log.preshift_ot_start : null,
        approved_preshift_ot_start:
          typeof log.approved_preshift_ot_start === "string"
            ? log.approved_preshift_ot_start
            : null,
        approved_postshift_ot_end:
          typeof log.approved_postshift_ot_end === "string"
            ? log.approved_postshift_ot_end
            : null,
        expected_work_mins:
          typeof log.expected_work_mins === "number" ? log.expected_work_mins : null,
        expected_lunch_mins:
          typeof log.expected_lunch_mins === "number" ? log.expected_lunch_mins : 60,
        shift_kind:
          typeof log.shift_kind === "string" ? log.shift_kind : "scheduled",
        is_preapproved_ot: Boolean(log.is_preapproved_ot),
        is_rest_day_work: Boolean(log.is_rest_day_work),
        late_minutes: typeof log.late_minutes === "number" ? log.late_minutes : 0,
        attendance_flags: Array.isArray(log.attendance_flags)
          ? (log.attendance_flags as string[])
          : [],
        review_status:
          typeof log.review_status === "string" ? log.review_status : "none",
      },
      breaks: logBreaks,
      clockOut: log.clock_out,
      holidays,
      isRestDay,
    });

    if (evalResult.segments.length > 0) {
      await adminClient
        .from("attendance_day_segments")
        .upsert(
          evalResult.segments.map((seg) => ({
            tenant_id: tenantId,
            attendance_log_id: log.id,
            employee_id: log.employee_id,
            segment_date: seg.segment_date,
            day_type: seg.day_type,
            regular_mins: seg.regular_mins,
            approved_ot_mins: seg.approved_ot_mins,
            unapproved_ot_mins: seg.unapproved_ot_mins,
            nsd_regular_mins: seg.nsd_regular_mins,
            nsd_approved_ot_mins: seg.nsd_approved_ot_mins,
            nsd_unapproved_ot_mins: seg.nsd_unapproved_ot_mins,
          })),
          { onConflict: "attendance_log_id,segment_date" }
        );
      recomputedCount += 1;
      totalSegmentCount += evalResult.segments.length;
    }
  }

  return { recomputedCount, segmentCount: totalSegmentCount };
}

/**
 * Recomputes `attendance_day_segments` for a single completed `attendance_logs` row
 * (e.g., after HR resolves `SHORT_LUNCH`, `MISSED_CLOCK_OUT`, `UNAPPROVED_OT`, or
 * `UNSCHEDULED_WORK_DAY`), skipping locked/finalized payroll periods.
 */
export async function recomputeAttendanceSegmentsForLog(
  attendanceLogId: string,
  adminClient = getAdminClient()
): Promise<RecomputeLogSegmentsResult> {
  if (!attendanceLogId) {
    return {
      recomputed: false,
      skippedFinalized: false,
      segmentCount: 0,
      warning: null,
    };
  }

  const { data: log, error: logErr } = await adminClient
    .from("attendance_logs")
    .select(
      "id, tenant_id, employee_id, date, clock_in, clock_out, effective_work_start, scheduled_start, scheduled_end, expected_start, expected_end, preshift_ot_start, approved_preshift_ot_start, approved_postshift_ot_end, expected_work_mins, expected_lunch_mins, shift_kind, is_preapproved_ot, is_rest_day_work, late_minutes, attendance_flags, review_status, target_shift_date"
    )
    .eq("id", attendanceLogId)
    .maybeSingle<
      Record<string, unknown> & {
        id: string;
        tenant_id?: string | null;
        employee_id: string;
        date?: string | null;
        clock_in: string;
        clock_out: string | null;
        target_shift_date?: string | null;
      }
    >();

  if (logErr || !log || !log.clock_out || !log.tenant_id) {
    return {
      recomputed: false,
      skippedFinalized: false,
      segmentCount: 0,
      warning: null,
    };
  }

  const shiftDate = (
    log.target_shift_date ??
    log.date ??
    manilaDateStr(Date.parse(log.clock_in))
  ).slice(0, 10);

  const { data: finalizedPeriods } = await adminClient
    .from("payroll_periods")
    .select("id, period_start, period_end, status")
    .eq("tenant_id", log.tenant_id)
    .lte("period_start", shiftDate)
    .gte("period_end", shiftDate)
    .in("status", FINALIZED_PAYROLL_STATUSES)
    .limit(1);

  if (finalizedPeriods && finalizedPeriods.length > 0) {
    const fp = finalizedPeriods[0] as { period_start: string; period_end: string };
    return {
      recomputed: false,
      skippedFinalized: true,
      segmentCount: 0,
      warning: `Shift date ${shiftDate} falls inside finalized payroll period (${fp.period_start} to ${fp.period_end}). Locked payslips were not modified.`,
    };
  }

  const prevDate = addDaysIso(shiftDate, -1);
  const nextDate = addDaysIso(shiftDate, 1);
  const years = Array.from(
    new Set([
      Number.parseInt(prevDate.slice(0, 4), 10),
      Number.parseInt(shiftDate.slice(0, 4), 10),
      Number.parseInt(nextDate.slice(0, 4), 10),
    ])
  ).filter((y) => Number.isFinite(y));

  const { recomputedCount, segmentCount } = await recomputeLogRowsSegments(
    log.tenant_id,
    [log as Record<string, unknown> & { id: string; employee_id: string; clock_out: string }],
    years,
    adminClient
  );

  return {
    recomputed: recomputedCount > 0,
    skippedFinalized: false,
    segmentCount,
    warning: null,
  };
}
