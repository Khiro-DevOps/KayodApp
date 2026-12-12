"use server";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { revalidatePath } from "next/cache";
import { calculateHaversineDistance } from "@/lib/haversine";
import { resolveEmployeeGeofence } from "@/lib/geofence-resolver";
import { getJobPostingPositionForProfile } from "@/lib/employee-position-server";
import { resolveContractWorkSetup, resolveDailyWorkModel } from "@/lib/work-arrangement";
import {
  DAYS_FULL,
  normalizeDaysToFull,
  parseHybridScheduleNotes,
} from "@/lib/hybrid-schedule";
import {
  resolveShiftWindowForClockIn,
  validateAndClassifyOvertimeRequest,
} from "@/lib/shift-calculations";
import { resolveEffectiveShiftWindow } from "@/lib/attendance-absent";
import {
  formatGeofenceCategoryLabel,
  type GeofenceJustificationCategory,
} from "@/lib/geofence-exceptions";
import {
  resolveHrNotificationRecipients,
  sendNotification,
  sendNotifications,
} from "@/lib/notifications";
import { resolveDirectSupervisorForRouting } from "@/lib/supervisor-routing";
import { mergeHolidaysForYears } from "@/lib/attendance/holiday-resolver";
import {
  fetchMergedHolidaysForTenantYears,
  fetchTenantHolidays,
} from "@/lib/attendance/tenant-holidays-server";
import {
  addDaysIso,
  buildAttendanceSnapshot,
  evaluateClockIn,
  evaluateClockInLocation,
  manilaDateStr,
  type ApprovedOtInput,
  type AttendanceFlag,
  type AttendancePolicyInput,
  type DayPlanInput,
  type EffectiveWorkMode,
  type HardBlockCode,
} from "@/lib/attendance/clock-in-engine";
import {
  evaluateClockOut,
  type AttendanceBreakInput,
  type HolidayCalendarEntry,
} from "@/lib/attendance/clock-out-engine";

export type ClockInPayload = {
  latitude?: number | null;
  longitude?: number | null;
  accuracy_meters?: number | null;
  flag_reason?: string;
  justification_category?: GeofenceJustificationCategory;
  justification_note?: string;
  attendance_note?: string;
};

export type ClockInResult =
  | {
    success: true;
    message: string;
    logId: string;
    status: string;
    zone_status: string;
    location_used: string;
    distanceMeters: number | null;
    clockIn?: string;
    resumed?: boolean;
    targetShiftDate?: string;
    attendanceStatus?: string;
    flags?: AttendanceFlag[];
    autoClosedStaleLogId?: string | null;
    missingRegularShiftHint?: string;
  }
  | {
    success: false;
    error: string;
    code?: HardBlockCode;
    targetShiftDate?: string;
    countdownSeconds?: number;
    promptCorrectionRequest?: boolean;
    requiresNote?: boolean;
    notesRequiredFor?: AttendanceFlag[];
    gpsUnavailable?: boolean;
    outsideGeofence?: boolean;
    distanceMeters?: number;
    radiusMeters?: number;
    accuracyMeters?: number;
    targetName?: string;
    canReopen?: boolean;
    shiftCompletedToday?: boolean;
    closedLogId?: string;
  };

const UNDO_CLOCK_OUT_WINDOW_MS = 5 * 60 * 1000;

function getTodayLocalDateStr(): string {
  return manilaDateStr(Date.now());
}

function getLogShiftDateStr(log: {
  target_shift_date?: string | null;
  date?: string | null;
  clock_in?: string | null;
}): string | null {
  if (log.target_shift_date) return log.target_shift_date.slice(0, 10);
  if (log.date) return log.date.slice(0, 10);
  if (log.clock_in) return manilaDateStr(Date.parse(log.clock_in));
  return null;
}

type ResolvedEmployee = {
  id: string;
  tenant_id: string | null;
  employment_status?: string | null;
  start_date?: string | null;
  pay_basis?: string | null;
  monthly_divisor?: number | null;
  reports_to?: string | null;
  work_mode?: string | null;
  work_location_id?: string | null;
  hybrid_onsite_days?: string[] | null;
  work_days?: string[] | null;
  daily_work_modes?: Record<string, string | null | undefined> | null;
  shift_start?: string | null;
  shift_end?: string | null;
};

async function resolveCurrentEmployee(userId: string): Promise<ResolvedEmployee | null> {
  const supabaseAdmin = getAdminClient();

  const { data: employee } = await supabaseAdmin
    .from("employees")
    .select("*")
    .eq("profile_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<ResolvedEmployee>();

  if (!employee) {
    return null;
  }

  let tenantId = employee.tenant_id ?? null;
  if (!tenantId) {
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("tenant_id")
      .eq("id", userId)
      .maybeSingle<{ tenant_id: string | null }>();
    tenantId = profile?.tenant_id ?? null;
  }

  return {
    ...employee,
    tenant_id: tenantId,
  };
}

type ScheduleRowForEngine = {
  week_start?: string | null;
  notes: string | null;
  shift_start?: string | null;
  shift_end?: string | null;
  work_days?: string[] | null;
  daily_work_modes?: Record<string, string | null | undefined> | null;
  mon?: string | null;
  tue?: string | null;
  wed?: string | null;
  thu?: string | null;
  fri?: string | null;
  sat?: string | null;
  sun?: string | null;
};

function pickScheduleForDate(
  schedules: ScheduleRowForEngine[],
  dateIso: string
): ScheduleRowForEngine | null {
  if (schedules.length === 0) return null;
  const covering = schedules.find(
    (s) => !s.week_start || s.week_start.slice(0, 10) <= dateIso
  );
  return covering ?? schedules[0];
}

function normalizeOverrideMode(raw: string | null | undefined): EffectiveWorkMode | null {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "onsite" || v === "wfh" || v === "field") return v;
  return null;
}

async function autoCloseStaleShift(
  supabaseAdmin: ReturnType<typeof getAdminClient>,
  staleLog: {
    id: string;
    clock_in?: string | null;
    attendance_flags?: string[] | null;
  },
  nowIso: string
) {
  const flags = Array.isArray(staleLog.attendance_flags)
    ? Array.from(new Set([...staleLog.attendance_flags, "MISSED_CLOCK_OUT"]))
    : ["MISSED_CLOCK_OUT"];
  const zeroOutIso = staleLog.clock_in ?? nowIso;

  const { error } = await supabaseAdmin
    .from("attendance_logs")
    .update({
      clock_out: zeroOutIso,
      total_hours: 0,
      attendance_status: "missed_clock_out",
      review_status: "held_for_hr",
      attendance_flags: flags,
      auto_closed_at: nowIso,
      auto_close_reason:
        "Stale open shift auto-closed by system (MISSED_CLOCK_OUT). Held for HR resolution.",
      active_break_type: null,
      break_status: "clocked_out",
      updated_at: nowIso,
    })
    .eq("id", staleLog.id)
    .is("clock_out", null);

  if (error?.code === "PGRST204") {
    await supabaseAdmin
      .from("attendance_logs")
      .update({
        clock_out: zeroOutIso,
        total_hours: 0,
        status: "missed_clock_out",
        flag_reason: "MISSED_CLOCK_OUT — held for HR resolution",
        active_break_type: null,
        break_status: "clocked_out",
        updated_at: nowIso,
      })
      .eq("id", staleLog.id)
      .is("clock_out", null);
  }
}

export async function clockInAction(payload: ClockInPayload): Promise<ClockInResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  // All checks strictly use Asia/Manila server time, never browser time.
  const serverNow = new Date();
  const nowMs = serverNow.getTime();
  const nowIso = serverNow.toISOString();
  const todayDateStr = manilaDateStr(nowMs);
  const yesterdayDateStr = addDaysIso(todayDateStr, -1);
  const tomorrowDateStr = addDaysIso(todayDateStr, 1);
  const candidateDates = [yesterdayDateStr, todayDateStr, tomorrowDateStr];

  const supabaseAdmin = getAdminClient();
  const employee = await resolveCurrentEmployee(user.id);

  if (!employee) {
    return {
      success: false,
      error: "Employee profile not found. Please contact HR to link your account.",
    };
  }

  // Auto-expire stale unreviewed overtime requests strictly older than yesterday
  await supabaseAdmin
    .from("overtime_requests")
    .update({ status: "expired" })
    .in("status", ["pending", "pending_supervisor", "pending_hr"])
    .lt("work_date", yesterdayDateStr);

  const tenantId = employee.tenant_id;
  const [
    tenantRes,
    recentLogsRes,
    linkedJob,
    schedulesRes,
    overridesRes,
    leavesRes,
    otsRes,
    undertimesRes,
    tenantHolidays,
  ] = await Promise.all([
    tenantId
      ? supabaseAdmin.from("tenants").select("*").eq("id", tenantId).maybeSingle()
      : Promise.resolve({ data: null }),
    supabaseAdmin
      .from("attendance_logs")
      .select("*")
      .eq("employee_id", employee.id)
      .order("clock_in", { ascending: false })
      .limit(12),
    getJobPostingPositionForProfile(user.id),
    supabaseAdmin
      .from("schedules")
      .select("*")
      .eq("employee_id", employee.id)
      .eq("is_published", true)
      .order("week_start", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(6),
    supabaseAdmin
      .from("employee_work_mode_overrides")
      .select("effective_date, override_mode, reason")
      .eq("employee_id", employee.id)
      .in("effective_date", candidateDates),
    supabaseAdmin
      .from("leave_requests")
      .select("id, leave_type, start_date, end_date")
      .eq("employee_id", employee.id)
      .eq("status", "approved")
      .lte("start_date", tomorrowDateStr)
      .gte("end_date", yesterdayDateStr),
    supabaseAdmin
      .from("overtime_requests")
      .select("id, work_date, start_time, end_time")
      .eq("employee_id", employee.id)
      .eq("status", "approved")
      .is("used_at", null)
      .in("work_date", candidateDates)
      .order("created_at", { ascending: false }),
    supabaseAdmin
      .from("undertime_requests")
      .select("work_date, undertime_type, requested_in, requested_out, status")
      .eq("employee_id", employee.id)
      .eq("status", "approved")
      .in("work_date", candidateDates),
    fetchTenantHolidays(tenantId, supabaseAdmin),
  ]);

  const tenantRow = (tenantRes.data ?? null) as Record<string, unknown> | null;
  const validTenantId = typeof tenantRow?.id === "string" ? tenantRow.id : null;

  const policy: AttendancePolicyInput = {
    graceMins:
      typeof tenantRow?.attendance_grace_mins === "number"
        ? tenantRow.attendance_grace_mins
        : 5,
    graceDeductsFromStart:
      typeof tenantRow?.grace_deducts_from_start === "boolean"
        ? tenantRow.grace_deducts_from_start
        : true,
    blockUnscheduledRestDay:
      typeof tenantRow?.block_unscheduled_rest_day === "boolean"
        ? tenantRow.block_unscheduled_rest_day
        : false,
    halfDayBreakCount: tenantRow?.half_day_break_count === 0 ? 0 : 1,
    defaultMonthlyDivisor:
      typeof tenantRow?.default_monthly_divisor === "number"
        ? tenantRow.default_monthly_divisor
        : 261,
  };

  const resolvedSetup = resolveContractWorkSetup({
    offerWorkSetup: linkedJob?.offerWorkSetup,
    jobWorkSetup: linkedJob?.jobWorkSetup,
    employeeWorkSetup: employee.work_mode,
  });
  const restDayFallbackMode: EffectiveWorkMode =
    resolvedSetup === "remote" || resolvedSetup === "wfh" ? "wfh" : "onsite";

  const schedules = (schedulesRes.data ?? []) as ScheduleRowForEngine[];
  const overrides = (overridesRes.data ?? []) as Array<{
    effective_date: string;
    override_mode?: string | null;
    reason?: string | null;
  }>;
  const approvedLeaves = (leavesRes.data ?? []) as Array<{
    id: string;
    leave_type: string;
    start_date: string;
    end_date: string;
  }>;
  const approvedOts = (otsRes.data ?? []) as Array<{
    id: string;
    work_date: string;
    start_time: string;
    end_time: string;
  }>;
  const approvedUndertimes = (undertimesRes.data ?? []) as Array<{
    work_date: string;
    undertime_type?: string | null;
    requested_in?: string | null;
    requested_out?: string | null;
    status?: string | null;
  }>;

  // Build merged PH + tenant holiday date lookup covering candidate dates (handles Dec 31 -> Jan 1)
  const holidayYears = Array.from(
    new Set(candidateDates.map((d) => Number.parseInt(d.slice(0, 4), 10)))
  );
  const holidayDates = new Set<string>();
  for (const h of mergeHolidaysForYears(holidayYears, tenantHolidays)) {
    if (h.category !== "special_working") {
      holidayDates.add(h.date);
    }
  }

  const empDailyModes =
    employee.daily_work_modes && Object.keys(employee.daily_work_modes).length > 0
      ? employee.daily_work_modes
      : null;

  const fallbackOnsiteDays: string[] = Array.isArray(employee.hybrid_onsite_days)
    ? normalizeDaysToFull(employee.hybrid_onsite_days)
    : Array.isArray(employee.work_days)
      ? normalizeDaysToFull(employee.work_days)
      : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

  const days: Record<string, DayPlanInput> = {};
  const hybridDaysByDate: Record<string, { onsiteDays: string[]; wfhDays: string[] }> = {};

  for (const d of candidateDates) {
    const sched = pickScheduleForDate(schedules, d);
    const parsedHybrid = parseHybridScheduleNotes(sched?.notes);
    const hybridOnsiteDays = parsedHybrid ? parsedHybrid.onsiteDays : fallbackOnsiteDays;
    const hybridWfhDays = parsedHybrid
      ? parsedHybrid.wfhDays
      : resolvedSetup === "hybrid"
        ? DAYS_FULL.slice(0, 5).filter((dayName) => !hybridOnsiteDays.includes(dayName))
        : [];
    hybridDaysByDate[d] = { onsiteDays: hybridOnsiteDays, wfhDays: hybridWfhDays };

    const schedDailyModes =
      sched?.daily_work_modes && Object.keys(sched.daily_work_modes).length > 0
        ? sched.daily_work_modes
        : empDailyModes;

    const defaultWorkMode = resolveDailyWorkModel({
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
            : Array.isArray(employee.work_days)
              ? employee.work_days
              : null,
      },
      date: new Date(`${d}T12:00:00+08:00`),
    });

    const shiftStart = (sched?.shift_start ?? employee.shift_start ?? "08:00").trim() || "08:00";
    const shiftEnd = (sched?.shift_end ?? employee.shift_end ?? "17:00").trim() || "17:00";
    const overrideRow = overrides.find((o) => o.effective_date?.slice(0, 10) === d);
    const workModeOverride = normalizeOverrideMode(overrideRow?.override_mode);
    const hasFullDayLeave = approvedLeaves.some(
      (lv) => lv.start_date.slice(0, 10) <= d && lv.end_date.slice(0, 10) >= d
    );
    const dayOts: ApprovedOtInput[] = approvedOts
      .filter((ot) => ot.work_date.slice(0, 10) === d)
      .map((ot) => ({ id: ot.id, start_time: ot.start_time, end_time: ot.end_time }));
    const dayUt = approvedUndertimes.find((ut) => ut.work_date.slice(0, 10) === d) ?? null;

    days[d] = {
      date: d,
      schedule: defaultWorkMode === "off" ? null : { start: shiftStart, end: shiftEnd },
      isHoliday: holidayDates.has(d),
      approvedOt: dayOts,
      hasFullDayLeave,
      approvedUndertime: dayUt,
      workModeOverride,
      defaultWorkMode,
      restDayFallbackMode,
    };
  }

  const recentLogs = (recentLogsRes.data ?? []) as Array<{
    id: string;
    date?: string | null;
    target_shift_date?: string | null;
    clock_in?: string | null;
    clock_out?: string | null;
    scheduled_end?: string | null;
    approved_postshift_ot_end?: string | null;
    status?: string | null;
    shift_kind?: string | null;
    regular_work_minutes?: number | null;
    total_hours?: number | null;
    attendance_status?: string | null;
    attendance_flags?: string[] | null;
    zone_status?: string | null;
    location_used?: string | null;
    distance_meters?: number | null;
  }>;

  const openLog = recentLogs.find((l) => l.clock_out === null && l.clock_in);

  // Run Gates 1–5 in strict order
  const decision = evaluateClockIn({
    nowMs,
    employee: {
      employmentStatus: employee.employment_status,
      startDate: employee.start_date,
    },
    policy,
    days,
    openShift: openLog
      ? {
        id: openLog.id,
        clock_in: openLog.clock_in!,
        scheduled_end: openLog.scheduled_end ?? null,
        approved_postshift_ot_end: openLog.approved_postshift_ot_end ?? null,
      }
      : null,
  });

  if (decision.kind === "active_shift") {
    return {
      success: true,
      message: "Active shift resumed.",
      logId: decision.logId,
      status: openLog?.status ?? "present",
      zone_status: openLog?.zone_status ?? "onsite_verified",
      location_used: openLog?.location_used ?? "office_branch",
      distanceMeters: openLog?.distance_meters ?? null,
      clockIn: openLog?.clock_in ?? undefined,
      resumed: true,
    };
  }

  // If Gate 3 flagged a stale open shift (> stale_cutoff), auto-close as MISSED_CLOCK_OUT immediately.
  if (decision.autoCloseLogId && openLog && openLog.id === decision.autoCloseLogId) {
    await autoCloseStaleShift(supabaseAdmin, openLog, nowIso);
  }

  if (decision.kind === "block") {
    return {
      success: false,
      error: decision.message,
      code: decision.code,
      targetShiftDate: decision.targetShiftDate,
      countdownSeconds: decision.countdownSeconds,
      promptCorrectionRequest: decision.promptCorrectionRequest,
    };
  }

  const { plan } = decision;

  // Check whether regular shift hours were already logged for targetShiftDate
  const logsForTargetDate = recentLogs.filter(
    (l) =>
      l.id !== decision.autoCloseLogId &&
      l.clock_out !== null &&
      l.attendance_status !== "missed_clock_out" &&
      l.status !== "missed_clock_out" &&
      getLogShiftDateStr(l) === plan.targetShiftDate
  );
  const hasRegularHoursForTargetDate = logsForTargetDate.some(
    (l) =>
      l.shift_kind !== "post_shift_ot" &&
      ((typeof l.regular_work_minutes === "number" && l.regular_work_minutes > 0) ||
        (typeof l.total_hours === "number" && l.total_hours > 0) ||
        Boolean(l.clock_in))
  );

  // Same-target-date completed shift & 5-minute accidental clock-out undo guard
  // (Allows a POST_SHIFT_OT live punch after a completed regular shift, or when regular shift was missed)
  const closedForTargetDate = logsForTargetDate.find((l) =>
    plan.shiftKind === "post_shift_ot" ? l.shift_kind === "post_shift_ot" : true
  );
  if (closedForTargetDate && closedForTargetDate.clock_out) {
    const elapsedSinceClockOut =
      nowMs - new Date(closedForTargetDate.clock_out).getTime();
    if (elapsedSinceClockOut < UNDO_CLOCK_OUT_WINDOW_MS) {
      return {
        success: false,
        error:
          "You clocked out less than 5 minutes ago. Use 'Reopen Shift (Undo Accidental Clock-Out)' to resume your shift.",
        canReopen: true,
        closedLogId: closedForTargetDate.id,
        targetShiftDate: plan.targetShiftDate,
      };
    }
    return {
      success: false,
      error:
        "Shift already completed for this schedule date. Submit an Attendance Correction Request if you clocked out by mistake.",
      shiftCompletedToday: true,
      closedLogId: closedForTargetDate.id,
      targetShiftDate: plan.targetShiftDate,
    };
  }

  // Gate 6: Work Mode & Location
  const {
    latitude,
    longitude,
    accuracy_meters,
    flag_reason,
    justification_category,
    justification_note,
    attendance_note,
  } = payload;

  const hasValidGps =
    typeof latitude === "number" &&
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    typeof longitude === "number" &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180;
  const gpsFix = hasValidGps
    ? {
      latitude,
      longitude,
      accuracyMeters:
        typeof accuracy_meters === "number" &&
        Number.isFinite(accuracy_meters) &&
        accuracy_meters >= 0 &&
        accuracy_meters <= 50_000
          ? accuracy_meters
          : null,
    }
    : null;

  let geofenceTarget: { latitude: number; longitude: number; radiusMeters: number } | null = null;
  let geofenceName = "Assigned Office Branch";

  if (plan.effectiveWorkMode === "onsite") {
    const dayHybrid = hybridDaysByDate[plan.targetShiftDate] ?? {
      onsiteDays: fallbackOnsiteDays,
      wfhDays: [],
    };
    const geofence = await resolveEmployeeGeofence(supabaseAdmin, {
      id: employee.id,
      tenant_id: tenantId,
      work_mode: "onsite",
      work_location_id: employee.work_location_id ?? linkedJob?.workLocationId,
      fallback_work_location_id: linkedJob?.workLocationId ?? null,
      hybrid_onsite_days: employee.hybrid_onsite_days,
      work_days: employee.work_days,
      onsite_days: dayHybrid.onsiteDays,
      wfh_days: dayHybrid.wfhDays,
      todayDailyModel: "onsite",
      effectiveDate: plan.targetShiftDate,
    });
    geofenceName = geofence.name || geofenceName;
    if (geofence.configured) {
      geofenceTarget = {
        latitude: geofence.latitude,
        longitude: geofence.longitude,
        radiusMeters: geofence.radiusMeters,
      };
    }
  }

  const locationEval = evaluateClockInLocation(
    plan.effectiveWorkMode,
    gpsFix,
    geofenceTarget,
    calculateHaversineDistance
  );

  const requiredNotes = Array.from(
    new Set([...plan.notesRequiredFor, ...locationEval.notesRequiredFor])
  );
  const submittedNote =
    justification_note?.trim() ||
    attendance_note?.trim() ||
    flag_reason?.trim() ||
    "";

  const isOutOfZone = locationEval.flags.includes("OUT_OF_ZONE_IN");
  const isGpsUnavailable = locationEval.flags.includes("GPS_UNAVAILABLE");
  const isUnscheduledDay = plan.notesRequiredFor.includes("UNSCHEDULED_WORK_DAY");

  if (isOutOfZone && (!justification_category || !submittedNote)) {
    const dist = locationEval.distanceMeters ?? 0;
    const rad = geofenceTarget?.radiusMeters ?? 200;
    return {
      success: false,
      outsideGeofence: true,
      requiresNote: true,
      notesRequiredFor: requiredNotes,
      targetShiftDate: plan.targetShiftDate,
      error: `Outside geofence radius (${dist}m away; max ${rad}m allowed). Provide a note to clock in.`,
      distanceMeters: dist,
      radiusMeters: rad,
      accuracyMeters:
        gpsFix?.accuracyMeters != null ? Math.round(gpsFix.accuracyMeters) : undefined,
      targetName: geofenceName,
    };
  }

  if (isGpsUnavailable && !submittedNote) {
    return {
      success: false,
      gpsUnavailable: true,
      requiresNote: true,
      notesRequiredFor: requiredNotes,
      targetShiftDate: plan.targetShiftDate,
      targetName: geofenceName,
      radiusMeters: geofenceTarget?.radiusMeters ?? 200,
      accuracyMeters:
        gpsFix?.accuracyMeters != null ? Math.round(gpsFix.accuracyMeters) : undefined,
      error:
        "GPS location is unavailable or outside accuracy threshold. Add a mandatory note to proceed with clock-in.",
    };
  }

  if (isUnscheduledDay && !submittedNote) {
    return {
      success: false,
      requiresNote: true,
      notesRequiredFor: requiredNotes,
      targetShiftDate: plan.targetShiftDate,
      error:
        "No scheduled shift or pre-approved overtime for this date. Add a mandatory note for manager review to clock in.",
    };
  }

  // Gate 7: Immutable Snapshot on Insert
  const payBasis: "monthly" | "daily" =
    employee.pay_basis === "daily" ? "daily" : "monthly";
  const monthlyDivisor =
    typeof employee.monthly_divisor === "number" && employee.monthly_divisor > 0
      ? employee.monthly_divisor
      : policy.defaultMonthlyDivisor;

  const formattedNote =
    isOutOfZone && justification_category && submittedNote
      ? `[${formatGeofenceCategoryLabel(justification_category)}] ${submittedNote}`
      : submittedNote || null;

  const snapshot = buildAttendanceSnapshot({
    plan,
    location: locationEval,
    nowMs,
    payBasis,
    monthlyDivisor,
    source: "employee_pwa",
    note: formattedNote,
  });

  const locationUsed =
    plan.effectiveWorkMode === "wfh"
      ? "remote_residence"
      : plan.effectiveWorkMode === "field"
        ? "field_audit"
        : geofenceTarget
          ? "office_branch"
          : "unconfigured";

  const dayInput = days[plan.targetShiftDate];
  const scheduledWorkMode =
    dayInput?.defaultWorkMode === "off" ? "rest" : dayInput?.defaultWorkMode ?? "onsite";

  const computedFlagReason =
    formattedNote ||
    (isUnscheduledDay
      ? "Unscheduled Work Day — pending manager verification"
      : plan.isRestDayWork
        ? "Rest Day / Holiday Work — pre-approved OT"
        : null);

  const legacyCompatibleStatus =
    locationEval.zoneStatus === "not_required"
      ? plan.effectiveWorkMode === "wfh"
        ? "remote_verified"
        : "onsite_verified"
      : locationEval.zoneStatus;

  const fullInsertPayload = {
    employee_id: employee.id,
    tenant_id: validTenantId,
    ...snapshot,
    latitude: gpsFix?.latitude ?? null,
    longitude: gpsFix?.longitude ?? null,
    accuracy_meters: gpsFix?.accuracyMeters ?? null,
    location_used: locationUsed,
    verification_type: locationUsed,
    work_mode: plan.effectiveWorkMode,
    scheduled_work_mode: scheduledWorkMode,
    flag_reason: computedFlagReason,
    notes: formattedNote,
    status: legacyCompatibleStatus,
    outside_approved_window: false,
  };

  let { data: newLog, error: insertError } = await supabaseAdmin
    .from("attendance_logs")
    .insert(fullInsertPayload)
    .select("id")
    .single();

  // Graceful fallback if migration 20261227_clock_in_engine_phase1.sql hasn't been applied yet
  if (insertError?.code === "PGRST204") {
    const fallbackZone =
      locationEval.zoneStatus === "not_required"
        ? "remote_verified"
        : locationEval.zoneStatus;
    const fallbackGeofenceStatus =
      locationEval.geofenceStatus === "in_zone" ||
        locationEval.geofenceStatus === "outside_zone_justified"
        ? locationEval.geofenceStatus
        : isOutOfZone || isGpsUnavailable
          ? "outside_zone_justified"
          : "in_zone";

    const retry = await supabaseAdmin
      .from("attendance_logs")
      .insert({
        employee_id: employee.id,
        tenant_id: validTenantId,
        date: snapshot.date,
        clock_in: snapshot.clock_in,
        latitude: gpsFix?.latitude ?? null,
        longitude: gpsFix?.longitude ?? null,
        accuracy_meters: gpsFix?.accuracyMeters ?? null,
        distance_meters: snapshot.distance_meters,
        zone_status: fallbackZone,
        geofence_status: fallbackGeofenceStatus,
        location_used: locationUsed,
        verification_type: locationUsed,
        work_mode: plan.effectiveWorkMode,
        scheduled_work_mode: scheduledWorkMode,
        is_rest_day_work: snapshot.is_rest_day_work,
        flag_reason: computedFlagReason,
        notes: formattedNote,
        status: fallbackZone,
        overtime_request_id: snapshot.overtime_request_id,
        outside_approved_window: false,
        is_late: snapshot.is_late,
        late_minutes: snapshot.late_minutes,
      })
      .select("id")
      .single();

    newLog = retry.data;
    insertError = retry.error;
  }

  // Race-condition safety: unique open-shift constraint hit -> return existing open shift
  if (insertError?.code === "23505") {
    const { data: concurrentOpen } = await supabaseAdmin
      .from("attendance_logs")
      .select("id, clock_in, status, zone_status, location_used, distance_meters")
      .eq("employee_id", employee.id)
      .is("clock_out", null)
      .maybeSingle();
    if (concurrentOpen) {
      return {
        success: true,
        message: "Active shift resumed.",
        logId: concurrentOpen.id,
        status: concurrentOpen.status ?? "present",
        zone_status: concurrentOpen.zone_status ?? "onsite_verified",
        location_used: concurrentOpen.location_used ?? locationUsed,
        distanceMeters: concurrentOpen.distance_meters ?? null,
        clockIn: concurrentOpen.clock_in ?? undefined,
        resumed: true,
      };
    }
  }

  if (insertError || !newLog) {
    return { success: false, error: insertError?.message || "Failed to log attendance." };
  }

  // Persist geofence exception record for supervisor queue (OUT_OF_ZONE_IN or GPS_UNAVAILABLE)
  if ((isOutOfZone || isGpsUnavailable) && submittedNote && validTenantId) {
    const category: GeofenceJustificationCategory = justification_category ?? "other";
    await supabaseAdmin.from("geofence_exception_requests").insert({
      attendance_log_id: newLog.id,
      employee_id: employee.id,
      tenant_id: validTenantId,
      geofence_status: "outside_zone_justified",
      distance_meters: locationEval.distanceMeters ?? 0,
      allowed_radius_meters: geofenceTarget?.radiusMeters ?? 200,
      gps_accuracy_meters:
        gpsFix?.accuracyMeters != null ? Math.round(gpsFix.accuracyMeters) : null,
      justification_category: category,
      justification_note: submittedNote,
      review_status: "pending_tl_review",
    });
  }

  // Notify direct supervisor / manager queue when soft flags require review
  if ((isOutOfZone || isGpsUnavailable || isUnscheduledDay) && employee.reports_to) {
    const [{ data: tlRow }, { data: empProfile }] = await Promise.all([
      supabaseAdmin
        .from("employees")
        .select("profile_id")
        .eq("id", employee.reports_to)
        .maybeSingle<{ profile_id: string | null }>(),
      supabaseAdmin
        .from("profiles")
        .select("first_name, last_name")
        .eq("id", user.id)
        .maybeSingle<{ first_name: string | null; last_name: string | null }>(),
    ]);

    if (tlRow?.profile_id) {
      const empName =
        `${empProfile?.first_name ?? ""} ${empProfile?.last_name ?? ""}`.trim() ||
        "A direct report";
      const flagHeadline = isOutOfZone
        ? `Out-of-Zone Clock-In Review: ${empName}`
        : isGpsUnavailable
          ? `GPS-Unavailable Clock-In Review: ${empName}`
          : `Unscheduled Day Clock-In Review: ${empName}`;
      const flagBody = isOutOfZone
        ? `${empName} clocked in ${locationEval.distanceMeters ?? 0}m outside their ${geofenceTarget?.radiusMeters ?? 200}m workzone (${formatGeofenceCategoryLabel(justification_category ?? "other")}). Review on My Team.`
        : isGpsUnavailable
          ? `${empName} clocked in without verified GPS (${submittedNote}). Review on My Team.`
          : `${empName} clocked in on an unscheduled day (${plan.targetShiftDate}: "${submittedNote}"). Review on My Team.`;

      await sendNotification({
        recipientId: tlRow.profile_id,
        senderId: user.id,
        type: "general",
        title: flagHeadline,
        body: flagBody,
        actionUrl: "/employee/team",
        actionName: "clockInAction:softFlagReview",
      });
    }
  }

  if (isOutOfZone || isGpsUnavailable || isUnscheduledDay || decision.autoCloseLogId) {
    revalidatePath("/employee/team");
    revalidatePath("/hr/attendance");
  }

  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  const hasSupervisorFlag = isOutOfZone || isGpsUnavailable || isUnscheduledDay;
  const missingRegularShiftHint =
    plan.shiftKind === "post_shift_ot" && !hasRegularHoursForTargetDate
      ? `No regular shift hours were logged for ${plan.targetShiftDate}. Your Post-Shift OT is active — please file a Time Correction Request for your missed regular shift.`
      : undefined;

  return {
    success: true,
    message: missingRegularShiftHint
      ? `Post-Shift OT clocked in! Note: file a Time Correction Request for your missed regular shift (${plan.targetShiftDate}).`
      : hasSupervisorFlag
        ? "Flagged clock-in recorded and routed for supervisor review."
        : "Clocked in successfully!",
    logId: newLog.id,
    status: legacyCompatibleStatus,
    zone_status: snapshot.zone_status,
    location_used: locationUsed,
    distanceMeters: snapshot.distance_meters,
    clockIn: snapshot.clock_in,
    targetShiftDate: plan.targetShiftDate,
    attendanceStatus: snapshot.attendance_status,
    flags: snapshot.attendance_flags,
    autoClosedStaleLogId: decision.autoCloseLogId,
    missingRegularShiftHint,
  };
}

export async function clockOutAction(logId: string): Promise<{ success: true; message: string } | { success: false; error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const employee = await resolveCurrentEmployee(user.id);
  if (!employee) {
    return { success: false, error: "Employee profile not found. Please contact HR to link your account." };
  }

  // Clock-out is NEVER hard-blocked by employment status (an employee with an open shift can always close it).
  const clockOutTime = new Date();
  const clockOutIso = clockOutTime.toISOString();
  const supabaseAdmin = getAdminClient();

  const { data: log } = await supabaseAdmin
    .from("attendance_logs")
    .select("*")
    .eq("id", logId)
    .eq("employee_id", employee.id)
    .maybeSingle<Record<string, unknown>>();

  if (!log) {
    return { success: false, error: "Attendance log not found." };
  }

  const clockInIso = typeof log.clock_in === "string" ? log.clock_in : clockOutIso;
  const clockInMs = Date.parse(clockInIso);
  const logTenantId =
    typeof log.tenant_id === "string" ? log.tenant_id : employee.tenant_id;

  // Fetch normalized attendance_breaks rows + schedule/work-setup context in parallel
  const [breaksRes, schedulesRes, linkedJob] = await Promise.all([
    supabaseAdmin
      .from("attendance_breaks")
      .select("*")
      .eq("attendance_log_id", logId)
      .order("started_at", { ascending: true }),
    supabaseAdmin
      .from("schedules")
      .select("*")
      .eq("employee_id", employee.id)
      .eq("is_published", true)
      .order("week_start", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(6),
    getJobPostingPositionForProfile(user.id),
  ]);

  const dbBreakRows = Array.isArray(breaksRes.data)
    ? (breaksRes.data as Array<{
      id: string;
      break_type: "short_break" | "lunch";
      started_at: string;
      ended_at: string | null;
      paid_limit_mins: number;
      short_lunch_resolution:
        | "pending"
        | "compensable_work_required"
        | "unpaid_voluntary"
        | null;
    }>)
    : [];

  const existingBreakLog: BreakLogEntry[] = Array.isArray(log.break_log)
    ? (log.break_log as BreakLogEntry[])
    : [];
  const activeBreakType =
    typeof log.active_break_type === "string" ? log.active_break_type : null;

  // Build break inputs: prefer attendance_breaks table; fall back to break_log JSONB + open active_break_type
  let breakInputs: AttendanceBreakInput[] = dbBreakRows.map((b) => ({
    id: b.id,
    break_type: b.break_type,
    started_at: b.started_at,
    ended_at: b.ended_at,
    paid_limit_mins: b.paid_limit_mins,
    short_lunch_resolution: b.short_lunch_resolution,
  }));

  if (breakInputs.length === 0) {
    breakInputs = existingBreakLog.map((entry) => ({
      break_type: entry.type,
      started_at: entry.started_at,
      ended_at: entry.ended_at,
    }));
    if (activeBreakType === "lunch" && typeof log.lunch_start === "string") {
      breakInputs.push({
        break_type: "lunch",
        started_at: log.lunch_start,
        ended_at: null,
      });
    } else if (activeBreakType === "short_break" && typeof log.break_start === "string") {
      breakInputs.push({
        break_type: "short_break",
        started_at: log.break_start,
        ended_at: null,
      });
    }
  } else if (
    activeBreakType &&
    !breakInputs.some((b) => b.ended_at === null || b.ended_at === undefined)
  ) {
    if (activeBreakType === "lunch" && typeof log.lunch_start === "string") {
      breakInputs.push({
        break_type: "lunch",
        started_at: log.lunch_start,
        ended_at: null,
      });
    } else if (activeBreakType === "short_break" && typeof log.break_start === "string") {
      breakInputs.push({
        break_type: "short_break",
        started_at: log.break_start,
        ended_at: null,
      });
    }
  }

  const schedules = (schedulesRes.data ?? []) as ScheduleRowForEngine[];
  const shiftKind = typeof log.shift_kind === "string" ? log.shift_kind : null;
  const isUnscheduled = shiftKind === "unscheduled";

  // Resolve expected_start / expected_end: prefer immutable row snapshot; synthesize only for legacy rows
  let expectedStartIso =
    (typeof log.expected_start === "string" ? log.expected_start : null) ??
    (typeof log.scheduled_start === "string" ? log.scheduled_start : null);
  let expectedEndIso =
    (typeof log.expected_end === "string" ? log.expected_end : null) ??
    (typeof log.scheduled_end === "string" ? log.scheduled_end : null);

  if ((!expectedStartIso || !expectedEndIso) && !isUnscheduled) {
    const latestSchedule = schedules[0] ?? null;
    const scheduledShiftStart = latestSchedule?.shift_start ?? employee.shift_start ?? "08:00";
    const scheduledShiftEnd = latestSchedule?.shift_end ?? employee.shift_end ?? "17:00";
    const clockInDatePht = manilaDateStr(clockInMs);
    const { data: approvedUndertime } = await supabaseAdmin
      .from("undertime_requests")
      .select("work_date, undertime_type, requested_in, requested_out, status")
      .eq("employee_id", employee.id)
      .eq("work_date", clockInDatePht)
      .eq("status", "approved")
      .maybeSingle();

    const resolved = resolveEffectiveShiftWindow(
      {
        workDate: clockInDatePht,
        scheduledIn: scheduledShiftStart,
        scheduledOut: scheduledShiftEnd,
      },
      approvedUndertime
    );
    const win = resolveShiftWindowForClockIn(
      clockInMs,
      resolved.effectiveIn,
      resolved.effectiveOut
    );
    expectedStartIso ??= new Date(win.shiftStartUtcMs).toISOString();
    expectedEndIso ??= new Date(win.shiftEndUtcMs).toISOString();
  }

  // Build merged holiday calendar & rest-day predicate across all dates touched by [clock_in, clock_out]
  const startDatePht = manilaDateStr(clockInMs);
  const endDatePht = manilaDateStr(clockOutTime.getTime());
  const years = Array.from(
    new Set([
      Number.parseInt(startDatePht.slice(0, 4), 10),
      Number.parseInt(endDatePht.slice(0, 4), 10),
    ])
  );
  const holidays: HolidayCalendarEntry[] = await fetchMergedHolidaysForTenantYears(
    logTenantId,
    years,
    supabaseAdmin
  );

  const resolvedSetup = resolveContractWorkSetup({
    offerWorkSetup: linkedJob?.offerWorkSetup,
    jobWorkSetup: linkedJob?.jobWorkSetup,
    employeeWorkSetup: employee.work_mode,
  });
  const empDailyModes =
    employee.daily_work_modes && Object.keys(employee.daily_work_modes).length > 0
      ? employee.daily_work_modes
      : null;
  const fallbackOnsiteDays: string[] = Array.isArray(employee.hybrid_onsite_days)
    ? normalizeDaysToFull(employee.hybrid_onsite_days)
    : Array.isArray(employee.work_days)
      ? normalizeDaysToFull(employee.work_days)
      : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

  const isRestDay = (dateIso: string): boolean => {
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
            : Array.isArray(employee.work_days)
              ? employee.work_days
              : null,
      },
      date: new Date(`${dateIso}T12:00:00+08:00`),
    });
    return model === "off";
  };

  const evalResult = evaluateClockOut({
    log: {
      clock_in: clockInIso,
      effective_work_start:
        typeof log.effective_work_start === "string" ? log.effective_work_start : clockInIso,
      scheduled_start:
        typeof log.scheduled_start === "string" ? log.scheduled_start : expectedStartIso,
      scheduled_end:
        typeof log.scheduled_end === "string" ? log.scheduled_end : expectedEndIso,
      expected_start: expectedStartIso,
      expected_end: expectedEndIso,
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
      shift_kind: shiftKind,
      is_preapproved_ot: Boolean(log.is_preapproved_ot),
      is_rest_day_work: Boolean(log.is_rest_day_work),
      late_minutes: typeof log.late_minutes === "number" ? log.late_minutes : 0,
      attendance_flags: Array.isArray(log.attendance_flags)
        ? (log.attendance_flags as string[])
        : [],
      review_status: typeof log.review_status === "string" ? log.review_status : "none",
    },
    breaks: breakInputs,
    clockOut: clockOutIso,
    holidays,
    isRestDay,
  });

  // Sync attendance_breaks rows (close open breaks, stamp excess_unpaid_mins & short_lunch_resolution)
  for (const rb of evalResult.breaks) {
    if (rb.id) {
      await supabaseAdmin
        .from("attendance_breaks")
        .update({
          ended_at: rb.ended_at,
          excess_unpaid_mins: rb.excess_unpaid_mins,
          short_lunch_resolution: rb.short_lunch_resolution,
          updated_at: clockOutIso,
        })
        .eq("id", rb.id);
    } else if (rb.wasAutoClosed || dbBreakRows.length === 0) {
      await supabaseAdmin.from("attendance_breaks").insert({
        tenant_id: logTenantId,
        attendance_log_id: logId,
        employee_id: employee.id,
        break_type: rb.break_type,
        started_at: rb.started_at,
        ended_at: rb.ended_at,
        paid_limit_mins: rb.paid_limit_mins,
        excess_unpaid_mins: rb.excess_unpaid_mins,
        short_lunch_resolution: rb.short_lunch_resolution,
      });
    }
  }

  // Persist cross-midnight DOLE attendance_day_segments
  if (evalResult.segments.length > 0) {
    await supabaseAdmin
      .from("attendance_day_segments")
      .delete()
      .eq("attendance_log_id", logId);

    await supabaseAdmin.from("attendance_day_segments").insert(
      evalResult.segments.map((seg) => ({
        tenant_id: logTenantId,
        attendance_log_id: logId,
        employee_id: employee.id,
        segment_date: seg.segment_date,
        day_type: seg.day_type,
        regular_mins: seg.regular_mins,
        approved_ot_mins: seg.approved_ot_mins,
        unapproved_ot_mins: seg.unapproved_ot_mins,
        nsd_regular_mins: seg.nsd_regular_mins,
        nsd_approved_ot_mins: seg.nsd_approved_ot_mins,
        nsd_unapproved_ot_mins: seg.nsd_unapproved_ot_mins,
      }))
    );
  }

  // Keep legacy break_log JSONB & summary columns synced
  const syncedBreakLog: BreakLogEntry[] = evalResult.breaks.map((rb) => ({
    type: rb.break_type,
    started_at: rb.started_at,
    ended_at: rb.ended_at,
    duration_minutes: rb.durationMins,
    overbreak_minutes: rb.excess_unpaid_mins,
  }));

  const lastLunch = [...evalResult.breaks].reverse().find((b) => b.break_type === "lunch");
  const lastShort = [...evalResult.breaks]
    .reverse()
    .find((b) => b.break_type === "short_break");
  const legacyLunchEnd =
    lastLunch?.ended_at ?? (typeof log.lunch_end === "string" ? log.lunch_end : null);
  const legacyBreakEnd =
    lastShort?.ended_at ?? (typeof log.break_end === "string" ? log.break_end : null);

  const baseUpdate = {
    clock_out: clockOutIso,
    lunch_end: legacyLunchEnd,
    break_end: legacyBreakEnd,
    total_lunch_minutes: evalResult.totalLunchMins,
    total_break_minutes: evalResult.totalShortBreakMins,
    short_breaks_used: evalResult.shortBreaksUsed,
    overbreak_minutes: evalResult.overbreakMins + evalResult.overlunchMins,
    break_log: syncedBreakLog,
    total_hours: evalResult.totalHours,
    undertime_minutes: evalResult.undertimeMins,
    night_diff_minutes: evalResult.totalNsdMins,
    status: "completed",
    active_break_type: null,
    break_status: "clocked_out",
    updated_at: clockOutIso,
  };

  let { error } = await supabaseAdmin
    .from("attendance_logs")
    .update({
      ...baseUpdate,
      overlunch_minutes: evalResult.overlunchMins,
      overbreak_minutes: evalResult.overbreakMins,
      regular_work_minutes: evalResult.regularMins,
      approved_ot_minutes: evalResult.approvedOtMins,
      unapproved_ot_minutes: evalResult.unapprovedOtMins,
      attendance_flags: evalResult.flags,
      review_status: evalResult.reviewStatus,
      ...(isUnscheduled ? { attendance_status: "pending_review" } : {}),
    })
    .eq("id", logId)
    .eq("employee_id", employee.id);

  // Graceful fallback if Phase 1 / Phase 2 migrations haven't run yet on dev DB
  if (error?.code === "PGRST204") {
    const retry = await supabaseAdmin
      .from("attendance_logs")
      .update(baseUpdate)
      .eq("id", logId)
      .eq("employee_id", employee.id);
    error = retry.error;
  }

  if (error) {
    return { success: false, error: error.message };
  }

  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  revalidatePath("/employee/team");
  revalidatePath("/hr/attendance");
  return { success: true, message: "Clocked out successfully!" };
}

type BreakLogEntry = {
  type: "lunch" | "short_break";
  started_at: string;
  ended_at: string;
  duration_minutes: number;
  overbreak_minutes: number;
};

type BreakLogState = {
  id: string;
  tenant_id?: string | null;
  expected_break_count?: number | null;
  expected_lunch_mins?: number | null;
  attendance_flags?: string[] | null;
  lunch_start: string | null;
  lunch_end: string | null;
  total_lunch_minutes: number | null;
  break_start: string | null;
  break_end: string | null;
  total_break_minutes: number | null;
  short_breaks_used: number | null;
  overbreak_minutes: number | null;
  active_break_type: string | null;
  break_status: string | null;
  break_log: BreakLogEntry[] | null;
};

export type BreakToggleResult =
  | {
    success: true;
    active_break_type: "lunch" | "short_break" | null;
    break_status: string;
    lunch_start: string | null;
    lunch_end: string | null;
    break_start: string | null;
    total_lunch_minutes: number;
    total_break_minutes: number;
    short_breaks_used: number;
    overbreak_minutes: number;
  }
  | { success: false; error: string };

export async function toggleLunchAction(
  logId: string,
  startLunch: boolean,
  options?: { calledBackByTl?: boolean }
): Promise<BreakToggleResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const employee = await resolveCurrentEmployee(user.id);
  if (!employee) {
    return { success: false, error: "Employee profile not found. Please contact HR to link your account." };
  }

  if (employee.employment_status === "separated") {
    return {
      success: false,
      error: "Clock-in is disabled in post-employment read-only mode.",
    };
  }

  const supabaseAdmin = getAdminClient();
  const { data: log, error: fetchErr } = await supabaseAdmin
    .from("attendance_logs")
    .select("*")
    .eq("id", logId)
    .eq("employee_id", employee.id)
    .maybeSingle<BreakLogState>();

  if (fetchErr || !log) {
    return { success: false, error: fetchErr?.message || "Attendance log not found." };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const existingLog = Array.isArray(log.break_log) ? log.break_log : [];
  const logTenantId = log.tenant_id ?? employee.tenant_id;

  if (startLunch) {
    if (log.active_break_type === "short_break") {
      return { success: false, error: "Please end your 15-minute break before starting lunch." };
    }
    if (log.active_break_type === "lunch") {
      return { success: false, error: "Lunch break is already active." };
    }

    const { error } = await supabase
      .from("attendance_logs")
      .update({
        lunch_start: nowIso,
        lunch_end: null,
        active_break_type: "lunch",
        break_status: "on_lunch",
        updated_at: nowIso,
      })
      .eq("id", logId)
      .eq("employee_id", employee.id);

    if (error) {
      return { success: false, error: error.message };
    }

    await supabaseAdmin.from("attendance_breaks").insert({
      tenant_id: logTenantId,
      attendance_log_id: logId,
      employee_id: employee.id,
      break_type: "lunch",
      started_at: nowIso,
      ended_at: null,
      paid_limit_mins: 0,
      excess_unpaid_mins: 0,
    });

    revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
    revalidatePath("/hr/schedules");
    revalidatePath("/hr/attendance");
    return {
      success: true,
      active_break_type: "lunch",
      break_status: "on_lunch",
      lunch_start: log.lunch_start ?? nowIso,
      lunch_end: null,
      break_start: log.break_start ?? null,
      total_lunch_minutes: log.total_lunch_minutes ?? 0,
      total_break_minutes: log.total_break_minutes ?? 0,
      short_breaks_used: log.short_breaks_used ?? 0,
      overbreak_minutes: log.overbreak_minutes ?? 0,
    };
  }

  // End lunch
  const parsedLunchStart = log.lunch_start ? new Date(log.lunch_start) : null;
  const startedAt =
    parsedLunchStart &&
      !Number.isNaN(parsedLunchStart.getTime()) &&
      parsedLunchStart.getTime() > 86_400_000
      ? parsedLunchStart
      : now;
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - startedAt.getTime()) / 1000));
  const elapsedMinutes = Math.max(0, Math.round(elapsedSeconds / 60));
  const nextTotalLunch = (log.total_lunch_minutes ?? 0) + elapsedMinutes;
  const addedOverbreak = Math.max(0, nextTotalLunch - 60) - Math.max(0, (log.total_lunch_minutes ?? 0) - 60);
  const nextOverbreak = (log.overbreak_minutes ?? 0) + Math.max(0, addedOverbreak);
  const expectsStandardLunch = (log.expected_lunch_mins ?? 60) === 60;
  const isShortLunch =
    Boolean(options?.calledBackByTl) || (expectsStandardLunch && elapsedSeconds < 3000);
  const shortLunchResolution = isShortLunch ? "pending" : null;
  const existingFlags = Array.isArray(log.attendance_flags) ? log.attendance_flags : [];
  const nextFlags = isShortLunch
    ? Array.from(new Set([...existingFlags, "SHORT_LUNCH"]))
    : existingFlags;
  const nextBreakLog: BreakLogEntry[] = [
    ...existingLog,
    {
      type: "lunch",
      started_at: startedAt.toISOString(),
      ended_at: nowIso,
      duration_minutes: elapsedMinutes,
      overbreak_minutes: Math.max(0, addedOverbreak),
    },
  ];

  const { error } = await supabase
    .from("attendance_logs")
    .update({
      lunch_end: nowIso,
      total_lunch_minutes: nextTotalLunch,
      overbreak_minutes: nextOverbreak,
      active_break_type: null,
      break_status: "active",
      break_log: nextBreakLog,
      attendance_flags: nextFlags,
      updated_at: nowIso,
    })
    .eq("id", logId)
    .eq("employee_id", employee.id);

  if (error) {
    return { success: false, error: error.message };
  }

  const { data: openLunchRow } = await supabaseAdmin
    .from("attendance_breaks")
    .select("id")
    .eq("attendance_log_id", logId)
    .eq("break_type", "lunch")
    .is("ended_at", null)
    .maybeSingle<{ id: string }>();

  if (openLunchRow?.id) {
    await supabaseAdmin
      .from("attendance_breaks")
      .update({
        ended_at: nowIso,
        excess_unpaid_mins: Math.max(0, addedOverbreak),
        short_lunch_resolution: shortLunchResolution,
        updated_at: nowIso,
      })
      .eq("id", openLunchRow.id);
  } else {
    await supabaseAdmin.from("attendance_breaks").insert({
      tenant_id: logTenantId,
      attendance_log_id: logId,
      employee_id: employee.id,
      break_type: "lunch",
      started_at: startedAt.toISOString(),
      ended_at: nowIso,
      paid_limit_mins: 0,
      excess_unpaid_mins: Math.max(0, addedOverbreak),
      short_lunch_resolution: shortLunchResolution,
    });
  }

  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  revalidatePath("/hr/schedules");
  revalidatePath("/hr/attendance");
  return {
    success: true,
    active_break_type: null,
    break_status: "active",
    lunch_start: log.lunch_start,
    lunch_end: nowIso,
    break_start: log.break_start ?? null,
    total_lunch_minutes: nextTotalLunch,
    total_break_minutes: log.total_break_minutes ?? 0,
    short_breaks_used: log.short_breaks_used ?? 0,
    overbreak_minutes: nextOverbreak,
  };
}

export async function toggleShortBreakAction(
  logId: string,
  startBreak: boolean
): Promise<BreakToggleResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const employee = await resolveCurrentEmployee(user.id);
  if (!employee) {
    return { success: false, error: "Employee profile not found. Please contact HR to link your account." };
  }

  if (employee.employment_status === "separated") {
    return {
      success: false,
      error: "Clock-in is disabled in post-employment read-only mode.",
    };
  }

  const supabaseAdmin = getAdminClient();
  const { data: log, error: fetchErr } = await supabaseAdmin
    .from("attendance_logs")
    .select("*")
    .eq("id", logId)
    .eq("employee_id", employee.id)
    .maybeSingle<BreakLogState>();

  if (fetchErr || !log) {
    return { success: false, error: fetchErr?.message || "Attendance log not found." };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const existingLog = Array.isArray(log.break_log) ? log.break_log : [];
  const usedCount = log.short_breaks_used ?? 0;
  const maxAllowedBreaks =
    typeof log.expected_break_count === "number" ? log.expected_break_count : 2;
  const logTenantId = log.tenant_id ?? employee.tenant_id;

  if (startBreak) {
    if (log.active_break_type === "lunch") {
      return { success: false, error: "Please end your lunch break before starting a 15-minute break." };
    }
    if (log.active_break_type === "short_break") {
      return { success: false, error: "15-minute break is already active." };
    }
    if (usedCount >= maxAllowedBreaks) {
      return {
        success: false,
        error:
          maxAllowedBreaks === 0
            ? "Short breaks are not scheduled for this shift window."
            : `You have already used all ${maxAllowedBreaks} of your 15-minute paid break(s) for this shift.`,
      };
    }

    const nextUsed = usedCount + 1;
    const { error } = await supabase
      .from("attendance_logs")
      .update({
        break_start: nowIso,
        break_end: null,
        short_breaks_used: nextUsed,
        active_break_type: "short_break",
        break_status: "on_break",
        updated_at: nowIso,
      })
      .eq("id", logId)
      .eq("employee_id", employee.id);

    if (error) {
      return { success: false, error: error.message };
    }

    await supabaseAdmin.from("attendance_breaks").insert({
      tenant_id: logTenantId,
      attendance_log_id: logId,
      employee_id: employee.id,
      break_type: "short_break",
      started_at: nowIso,
      ended_at: null,
      paid_limit_mins: 15,
      excess_unpaid_mins: 0,
    });

    revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
    revalidatePath("/hr/schedules");
    revalidatePath("/hr/attendance");
    return {
      success: true,
      active_break_type: "short_break",
      break_status: "on_break",
      lunch_start: log.lunch_start ?? null,
      lunch_end: log.lunch_end ?? null,
      break_start: nowIso,
      total_lunch_minutes: log.total_lunch_minutes ?? 0,
      total_break_minutes: log.total_break_minutes ?? 0,
      short_breaks_used: nextUsed,
      overbreak_minutes: log.overbreak_minutes ?? 0,
    };
  }

  // End short break
  const parsedBreakStart = log.break_start ? new Date(log.break_start) : null;
  const startedAt =
    parsedBreakStart &&
      !Number.isNaN(parsedBreakStart.getTime()) &&
      parsedBreakStart.getTime() > 86_400_000
      ? parsedBreakStart
      : now;
  const elapsedMinutes = Math.max(0, Math.round((now.getTime() - startedAt.getTime()) / 60000));
  const addedOverbreak = Math.max(0, elapsedMinutes - 15);
  const nextTotalBreak = (log.total_break_minutes ?? 0) + elapsedMinutes;
  const nextOverbreak = (log.overbreak_minutes ?? 0) + addedOverbreak;
  const nextBreakLog: BreakLogEntry[] = [
    ...existingLog,
    {
      type: "short_break",
      started_at: startedAt.toISOString(),
      ended_at: nowIso,
      duration_minutes: elapsedMinutes,
      overbreak_minutes: addedOverbreak,
    },
  ];

  const { error } = await supabase
    .from("attendance_logs")
    .update({
      break_end: nowIso,
      total_break_minutes: nextTotalBreak,
      overbreak_minutes: nextOverbreak,
      active_break_type: null,
      break_status: "active",
      break_log: nextBreakLog,
      updated_at: nowIso,
    })
    .eq("id", logId)
    .eq("employee_id", employee.id);

  if (error) {
    return { success: false, error: error.message };
  }

  const { data: openBreakRow } = await supabaseAdmin
    .from("attendance_breaks")
    .select("id")
    .eq("attendance_log_id", logId)
    .eq("break_type", "short_break")
    .is("ended_at", null)
    .maybeSingle<{ id: string }>();

  if (openBreakRow?.id) {
    await supabaseAdmin
      .from("attendance_breaks")
      .update({
        ended_at: nowIso,
        excess_unpaid_mins: addedOverbreak,
        updated_at: nowIso,
      })
      .eq("id", openBreakRow.id);
  } else {
    await supabaseAdmin.from("attendance_breaks").insert({
      tenant_id: logTenantId,
      attendance_log_id: logId,
      employee_id: employee.id,
      break_type: "short_break",
      started_at: startedAt.toISOString(),
      ended_at: nowIso,
      paid_limit_mins: 15,
      excess_unpaid_mins: addedOverbreak,
    });
  }

  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  revalidatePath("/hr/schedules");
  revalidatePath("/hr/attendance");
  return {
    success: true,
    active_break_type: null,
    break_status: "active",
    lunch_start: log.lunch_start ?? null,
    lunch_end: log.lunch_end ?? null,
    break_start: nowIso,
    total_lunch_minutes: log.total_lunch_minutes ?? 0,
    total_break_minutes: nextTotalBreak,
    short_breaks_used: usedCount,
    overbreak_minutes: nextOverbreak,
  };
}

export type LiveLocationUpdatePayload = {
  attendanceLogId: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
};

export type LiveLocationUpdateResult =
  | {
    success: true;
    distanceMeters: number;
    isOutside: boolean;
    allowedRadius: number;
    zoneStatus: "onsite_verified" | "remote_verified" | "outside_zone";
  }
  | { success: false; error: string };

export async function updateLiveAttendanceLocationAction(
  payload: LiveLocationUpdatePayload
): Promise<LiveLocationUpdateResult> {
  if (
    typeof payload.latitude !== "number" ||
    !Number.isFinite(payload.latitude) ||
    payload.latitude < -90 ||
    payload.latitude > 90 ||
    typeof payload.longitude !== "number" ||
    !Number.isFinite(payload.longitude) ||
    payload.longitude < -180 ||
    payload.longitude > 180
  ) {
    return { success: false, error: "Invalid GPS coordinates." };
  }
  if (
    payload.accuracyMeters !== undefined &&
    payload.accuracyMeters !== null &&
    (typeof payload.accuracyMeters !== "number" ||
      !Number.isFinite(payload.accuracyMeters) ||
      payload.accuracyMeters < 0 ||
      payload.accuracyMeters > 50_000)
  ) {
    return { success: false, error: "Invalid GPS accuracy reading." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const employee = await resolveCurrentEmployee(user.id);
  if (!employee) {
    return { success: false, error: "Employee profile not found." };
  }

  const supabaseAdmin = getAdminClient();
  const { data: openLog } = await supabaseAdmin
    .from("attendance_logs")
    .select("id, clock_out")
    .eq("id", payload.attendanceLogId)
    .eq("employee_id", employee.id)
    .is("clock_out", null)
    .maybeSingle<{ id: string; clock_out: string | null }>();

  if (!openLog) {
    return { success: false, error: "No open attendance log found." };
  }

  const linkedJob = await getJobPostingPositionForProfile(user.id);
  const resolvedSetup = resolveContractWorkSetup({
    offerWorkSetup: linkedJob?.offerWorkSetup,
    jobWorkSetup: linkedJob?.jobWorkSetup,
    employeeWorkSetup: employee.work_mode,
  });

  const todayDateStr = getTodayLocalDateStr();
  const [{ data: latestSchedule }, { data: todayOverride }] = await Promise.all([
    supabaseAdmin
      .from("schedules")
      .select("notes, work_days, mon, tue, wed, thu, fri, sat, sun")
      .eq("employee_id", employee.id)
      .eq("is_published", true)
      .order("week_start", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle<{
        notes: string | null;
        work_days?: string[] | null;
        mon?: string | null;
        tue?: string | null;
        wed?: string | null;
        thu?: string | null;
        fri?: string | null;
        sat?: string | null;
        sun?: string | null;
      }>(),
    supabaseAdmin
      .from("employee_work_mode_overrides")
      .select("override_mode")
      .eq("employee_id", employee.id)
      .eq("effective_date", todayDateStr)
      .maybeSingle<{ override_mode?: string | null }>(),
  ]);

  const validTodayOverride =
    todayOverride?.override_mode &&
      (todayOverride.override_mode.trim().toLowerCase() === "onsite" ||
        todayOverride.override_mode.trim().toLowerCase() === "wfh")
      ? (todayOverride.override_mode.trim().toLowerCase() as "onsite" | "wfh")
      : null;

  const parsedHybrid = parseHybridScheduleNotes(latestSchedule?.notes);
  const fallbackOnsiteDays: string[] = Array.isArray(employee.hybrid_onsite_days)
    ? normalizeDaysToFull(employee.hybrid_onsite_days)
    : Array.isArray(employee.work_days)
      ? normalizeDaysToFull(employee.work_days)
      : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
  const hybridOnsiteDays = parsedHybrid ? parsedHybrid.onsiteDays : fallbackOnsiteDays;
  const hybridWfhDays = parsedHybrid
    ? parsedHybrid.wfhDays
    : resolvedSetup === "hybrid"
      ? DAYS_FULL.slice(0, 5).filter((d) => !hybridOnsiteDays.includes(d))
      : [];

  const todayDailyModel =
    validTodayOverride ??
    resolveDailyWorkModel({
      contractWorkSetup: resolvedSetup,
      schedule: {
        mon: latestSchedule?.mon ?? null,
        tue: latestSchedule?.tue ?? null,
        wed: latestSchedule?.wed ?? null,
        thu: latestSchedule?.thu ?? null,
        fri: latestSchedule?.fri ?? null,
        sat: latestSchedule?.sat ?? null,
        sun: latestSchedule?.sun ?? null,
        notes: latestSchedule?.notes ?? null,
        onsite_days: hybridOnsiteDays,
        wfh_days: hybridWfhDays,
        daily_work_modes:
          employee.daily_work_modes && Object.keys(employee.daily_work_modes).length > 0
            ? employee.daily_work_modes
            : null,
        work_days:
          Array.isArray(latestSchedule?.work_days) && latestSchedule.work_days.length > 0
            ? latestSchedule.work_days
            : Array.isArray(employee.work_days)
              ? employee.work_days
              : null,
      },
      date: new Date(`${todayDateStr}T12:00:00+08:00`),
    });

  const geofence = await resolveEmployeeGeofence(supabaseAdmin, {
    id: employee.id,
    tenant_id: employee.tenant_id,
    work_mode: resolvedSetup,
    work_location_id: employee.work_location_id ?? linkedJob?.workLocationId,
    fallback_work_location_id: linkedJob?.workLocationId ?? null,
    hybrid_onsite_days: employee.hybrid_onsite_days,
    work_days: employee.work_days,
    onsite_days: hybridOnsiteDays,
    wfh_days: hybridWfhDays,
    todayDailyModel,
  });

  if (!geofence.configured) {
    return { success: false, error: geofence.error };
  }

  const allowedRadius = geofence.radiusMeters || 100;
  const distanceMeters = Math.round(
    calculateHaversineDistance(
      payload.latitude,
      payload.longitude,
      geofence.latitude,
      geofence.longitude
    )
  );
  const isOutside = distanceMeters > allowedRadius;
  const zoneStatus: "onsite_verified" | "remote_verified" | "outside_zone" = isOutside
    ? "outside_zone"
    : geofence.mode === "remote_residence"
      ? "remote_verified"
      : "onsite_verified";

  const { error: updateErr } = await supabaseAdmin
    .from("attendance_logs")
    .update({
      latitude: payload.latitude,
      longitude: payload.longitude,
      accuracy_meters: payload.accuracyMeters,
      distance_meters: distanceMeters,
      zone_status: zoneStatus,
      flag_reason: isOutside
        ? `Outside working zone (${distanceMeters}m > ${allowedRadius}m limit)`
        : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", openLog.id)
    .eq("employee_id", employee.id);

  if (updateErr) {
    return { success: false, error: updateErr.message };
  }

  revalidatePath("/hr/attendance");
  return {
    success: true,
    distanceMeters,
    isOutside,
    allowedRadius,
    zoneStatus,
  };
}

export type ReopenShiftResult =
  | {
    success: true;
    message: string;
    log: {
      id: string;
      clock_in: string;
      clock_out: string | null;
      status: string;
      verification_type: string | null;
      distance_meters: number | null;
      zone_status: string | null;
      break_status: string | null;
      active_break_type: string | null;
      lunch_start: string | null;
      lunch_end: string | null;
      total_lunch_minutes: number | null;
      break_start: string | null;
      total_break_minutes: number | null;
      short_breaks_used: number | null;
      overbreak_minutes: number | null;
      break_log: BreakLogEntry[] | null;
    };
  }
  | { success: false; error: string };

export async function reopenShiftAction(logId: string): Promise<ReopenShiftResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const employee = await resolveCurrentEmployee(user.id);
  if (!employee) {
    return { success: false, error: "Employee profile not found." };
  }

  const supabaseAdmin = getAdminClient();
  const { data: log } = await supabaseAdmin
    .from("attendance_logs")
    .select(
      "id, clock_in, clock_out, status, verification_type, distance_meters, zone_status, break_status, active_break_type, lunch_start, lunch_end, total_lunch_minutes, break_start, total_break_minutes, short_breaks_used, overbreak_minutes, break_log"
    )
    .eq("id", logId)
    .eq("employee_id", employee.id)
    .maybeSingle();

  if (!log) {
    return { success: false, error: "Attendance log not found." };
  }

  if (!log.clock_out) {
    return {
      success: true,
      message: "Shift is already active.",
      log: log as ReopenShiftResult & { success: true } extends { log: infer L } ? L : never,
    };
  }

  const elapsedSinceClockOut = Date.now() - new Date(log.clock_out).getTime();
  if (elapsedSinceClockOut >= UNDO_CLOCK_OUT_WINDOW_MS) {
    return {
      success: false,
      error: "The 5-minute undo window has expired. Please submit an Attendance Correction Request.",
    };
  }

  const restoredStatus = log.zone_status || "onsite_verified";
  const { data: updatedLog, error: updateErr } = await supabaseAdmin
    .from("attendance_logs")
    .update({
      clock_out: null,
      total_hours: null,
      status: restoredStatus,
      break_status: "active",
      updated_at: new Date().toISOString(),
    })
    .eq("id", logId)
    .eq("employee_id", employee.id)
    .select(
      "id, clock_in, clock_out, status, verification_type, distance_meters, zone_status, break_status, active_break_type, lunch_start, lunch_end, total_lunch_minutes, break_start, total_break_minutes, short_breaks_used, overbreak_minutes, break_log"
    )
    .single();

  if (updateErr || !updatedLog) {
    return { success: false, error: updateErr?.message || "Failed to reopen shift." };
  }

  // Clear closed-shift day segments so the final clock-out computes fresh segments
  await supabaseAdmin
    .from("attendance_day_segments")
    .delete()
    .eq("attendance_log_id", logId);

  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  revalidatePath("/hr/attendance");
  return {
    success: true,
    message: "Shift reopened. Your original clock-in time was preserved.",
    log: updatedLog as {
      id: string;
      clock_in: string;
      clock_out: string | null;
      status: string;
      verification_type: string | null;
      distance_meters: number | null;
      zone_status: string | null;
      break_status: string | null;
      active_break_type: string | null;
      lunch_start: string | null;
      lunch_end: string | null;
      total_lunch_minutes: number | null;
      break_start: string | null;
      total_break_minutes: number | null;
      short_breaks_used: number | null;
      overbreak_minutes: number | null;
      break_log: BreakLogEntry[] | null;
    },
  };
}

export type SubmitAttendanceCorrectionPayload = {
  attendanceLogId?: string | null;
  targetDate: string;
  correctionType: string;
  requestedClockIn: string;
  requestedClockOut?: string | null;
  reason: string;
};

export type SubmitAttendanceCorrectionResult =
  | { success: true; message: string; requestId: string }
  | { success: false; error: string };

export async function submitAttendanceCorrectionAction(
  payload: SubmitAttendanceCorrectionPayload
): Promise<SubmitAttendanceCorrectionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const employee = await resolveCurrentEmployee(user.id);
  if (!employee) {
    return { success: false, error: "Employee profile not found. Please contact HR." };
  }

  const targetDate = payload.targetDate?.trim();
  const correctionType = payload.correctionType?.trim();
  const reason = payload.reason?.trim();

  if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    return { success: false, error: "Please select a valid target date." };
  }
  if (!correctionType) {
    return { success: false, error: "Please select a correction type." };
  }
  if (!reason || reason.length < 5 || reason.length > 1000) {
    return { success: false, error: "Please provide a brief reason (5 to 1,000 characters)." };
  }

  const reqInDate = new Date(payload.requestedClockIn);
  if (Number.isNaN(reqInDate.getTime())) {
    return { success: false, error: "Invalid requested clock-in timestamp." };
  }

  let reqOutIso: string | null = null;
  if (payload.requestedClockOut) {
    const reqOutDate = new Date(payload.requestedClockOut);
    if (Number.isNaN(reqOutDate.getTime())) {
      return { success: false, error: "Invalid requested clock-out timestamp." };
    }
    if (reqOutDate.getTime() <= reqInDate.getTime()) {
      return { success: false, error: "Requested clock-out must be after requested clock-in." };
    }
    reqOutIso = reqOutDate.toISOString();
  }

  const supabaseAdmin = getAdminClient();

  // Prevent duplicate pending requests for the same date or log
  const { data: existingPending } = await supabaseAdmin
    .from("attendance_correction_requests")
    .select("id")
    .eq("employee_id", employee.id)
    .eq("status", "pending")
    .eq("target_date", targetDate)
    .limit(1)
    .maybeSingle();

  if (existingPending) {
    return {
      success: false,
      error: "You already have a pending correction request for this date.",
    };
  }

  if (payload.attendanceLogId) {
    const { data: existingByLog } = await supabaseAdmin
      .from("attendance_correction_requests")
      .select("id")
      .eq("employee_id", employee.id)
      .eq("status", "pending")
      .eq("attendance_log_id", payload.attendanceLogId)
      .limit(1)
      .maybeSingle();

    if (existingByLog) {
      return {
        success: false,
        error: "A pending correction request already exists for this attendance log.",
      };
    }
  }

  let originalClockIn: string | null = null;
  let originalClockOut: string | null = null;
  if (payload.attendanceLogId) {
    const { data: origLog } = await supabaseAdmin
      .from("attendance_logs")
      .select("clock_in, clock_out")
      .eq("id", payload.attendanceLogId)
      .eq("employee_id", employee.id)
      .maybeSingle<{ clock_in: string | null; clock_out: string | null }>();
    if (origLog) {
      originalClockIn = origLog.clock_in;
      originalClockOut = origLog.clock_out;
    }
  }

  const { data: inserted, error: insertErr } = await supabaseAdmin
    .from("attendance_correction_requests")
    .insert({
      tenant_id: employee.tenant_id,
      employee_id: employee.id,
      attendance_log_id: payload.attendanceLogId || null,
      target_date: targetDate,
      correction_type: correctionType,
      original_clock_in: originalClockIn,
      original_clock_out: originalClockOut,
      requested_clock_in: reqInDate.toISOString(),
      requested_clock_out: reqOutIso,
      reason,
      status: "pending",
    })
    .select("id")
    .single();

  if (insertErr || !inserted) {
    return { success: false, error: insertErr?.message || "Failed to submit correction request." };
  }

  // Notify HR/admin profiles
  const { data: empProfile } = await supabaseAdmin
    .from("profiles")
    .select("first_name, last_name")
    .eq("id", user.id)
    .maybeSingle<{ first_name: string | null; last_name: string | null }>();

  const employeeName =
    [empProfile?.first_name, empProfile?.last_name].filter(Boolean).join(" ").trim() || "An employee";

  const hrRecipientIds = await resolveHrNotificationRecipients({
    tenantId: employee.tenant_id,
    domain: "attendance",
    excludeUserId: user.id,
  });
  if (hrRecipientIds.length > 0) {
    await sendNotifications(
      hrRecipientIds.map((recipientId) => ({
        recipientId,
        senderId: user.id,
        type: "general",
        portalScope: "hr",
        title: "Attendance Correction Request",
        body: `${employeeName} submitted a ${correctionType} correction for ${targetDate}.`,
        actionUrl: "/hr/attendance",
      })),
      "submitAttendanceCorrectionAction"
    );
  }

  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  revalidatePath("/hr/attendance");
  return {
    success: true,
    message: "Attendance correction request submitted for HR review.",
    requestId: inserted.id,
  };
}

export type SubmitOvertimeRequestPayload = {
  workDate: string;
  startTime: string;
  endTime: string;
  reason: string;
};

export type OvertimeActionResult =
  | {
      success: true;
      message: string;
      requestId?: string;
      status?: "pending_supervisor" | "pending_hr" | "pending";
    }
  | { success: false; error: string };

export async function submitOvertimeRequestAction(
  payload: SubmitOvertimeRequestPayload
): Promise<OvertimeActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const employee = await resolveCurrentEmployee(user.id);
  if (!employee) {
    return { success: false, error: "Employee profile not found. Please contact HR." };
  }

  const todayManila = getTodayLocalDateStr();
  const workDate = payload.workDate?.trim();
  const startTime = payload.startTime?.trim();
  const endTime = payload.endTime?.trim();
  const reason = payload.reason?.trim();

  if (!workDate || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
    return { success: false, error: "Please select a valid work date." };
  }
  if (workDate < todayManila) {
    return { success: false, error: "Overtime requests cannot be submitted for past dates." };
  }
  if (!reason || reason.length < 5) {
    return { success: false, error: "Please provide a reason (at least 5 characters)." };
  }

  const supabaseAdmin = getAdminClient();

  const { data: latestSchedule } = await supabaseAdmin
    .from("schedules")
    .select("shift_start, shift_end, work_days, daily_work_modes")
    .eq("employee_id", employee.id)
    .eq("is_published", true)
    .lte("week_start", workDate)
    .order("week_start", { ascending: false })
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle<{
      shift_start?: string | null;
      shift_end?: string | null;
      work_days?: string[] | null;
      daily_work_modes?: Record<string, string | null | undefined> | null;
    }>();

  const requestedType = (payload as { overtimeType?: string }).overtimeType;
  const guardrail = validateAndClassifyOvertimeRequest({
    workDate,
    startTime,
    endTime,
    requestedType:
      requestedType === "rdot"
        ? "rdot"
        : requestedType === "regular_ot"
          ? "regular_ot"
          : null,
    workDays:
      Array.isArray(latestSchedule?.work_days) && latestSchedule.work_days.length > 0
        ? latestSchedule.work_days
        : employee.work_days ?? null,
    dailyWorkModes:
      latestSchedule?.daily_work_modes &&
        Object.keys(latestSchedule.daily_work_modes).length > 0
        ? latestSchedule.daily_work_modes
        : employee.daily_work_modes ?? null,
    shiftStart: latestSchedule?.shift_start ?? employee.shift_start ?? "08:00",
    shiftEnd: latestSchedule?.shift_end ?? employee.shift_end ?? "17:00",
  });

  if (!guardrail.valid) {
    return { success: false, error: guardrail.error || "Invalid overtime request." };
  }

  const overtimeType = guardrail.resolvedType;

  const { data: existing } = await supabaseAdmin
    .from("overtime_requests")
    .select("id, status")
    .eq("employee_id", employee.id)
    .eq("work_date", workDate)
    .in("status", ["pending", "pending_supervisor", "pending_hr", "approved"])
    .is("used_at", null)
    .limit(1)
    .maybeSingle();

  if (existing) {
    return {
      success: false,
      error: `You already have a ${existing.status.replace(/_/g, " ")} overtime request for ${workDate}.`,
    };
  }

  // Phase 2: Two-stage routing (active non-HR reports_to -> pending_supervisor, else pending_hr)
  const supResolution = await resolveDirectSupervisorForRouting(supabaseAdmin, employee);
  const hasSupervisor = supResolution.hasSupervisor;
  const initialOtStatus = hasSupervisor ? "pending_supervisor" : "pending_hr";

  let { data: inserted, error: insertErr } = await supabaseAdmin
    .from("overtime_requests")
    .insert({
      tenant_id: employee.tenant_id,
      employee_id: employee.id,
      work_date: workDate,
      start_time: startTime,
      end_time: endTime,
      overtime_type: overtimeType,
      reason,
      status: initialOtStatus,
      supervisor_id: supResolution.supervisorEmployeeId,
      requested_by: user.id,
    })
    .select("id")
    .single();

  if (
    insertErr &&
    /overtime_type|supervisor_id|check constraint|invalid input value/i.test(insertErr.message)
  ) {
    const fallbackRes = await supabaseAdmin
      .from("overtime_requests")
      .insert({
        tenant_id: employee.tenant_id,
        employee_id: employee.id,
        work_date: workDate,
        start_time: startTime,
        end_time: endTime,
        reason,
        status: "pending",
        requested_by: user.id,
      })
      .select("id")
      .single();
    inserted = fallbackRes.data;
    insertErr = fallbackRes.error;
  }

  if (insertErr || !inserted) {
    return { success: false, error: insertErr?.message || "Failed to submit overtime request." };
  }

  const { data: empProfile } = await supabaseAdmin
    .from("profiles")
    .select("first_name, last_name")
    .eq("id", user.id)
    .maybeSingle<{ first_name: string | null; last_name: string | null }>();

  const employeeName =
    [empProfile?.first_name, empProfile?.last_name].filter(Boolean).join(" ").trim() || "An employee";

  if (hasSupervisor && supResolution.supervisorProfileId) {
    if (supResolution.supervisorProfileId !== user.id) {
      await sendNotification({
        recipientId: supResolution.supervisorProfileId,
        senderId: user.id,
        type: "general",
        portalScope: "employee",
        title: "Team Overtime Request Pending Review",
        body: `${employeeName} requested overtime on ${workDate} (${startTime}–${endTime}). Review and forward to HR.`,
        actionUrl: "/employee/team",
        actionName: "submitOvertimeRequestAction",
      });
    }
  } else {
    const hrRecipientIds = await resolveHrNotificationRecipients({
      tenantId: employee.tenant_id,
      domain: "attendance",
      excludeUserId: user.id,
    });
    if (hrRecipientIds.length > 0) {
      await sendNotifications(
        hrRecipientIds.map((recipientId) => ({
          recipientId,
          senderId: user.id,
          type: "general",
          portalScope: "hr",
          title: "Overtime Request Pending HR Approval",
          body: `${employeeName} requested ${overtimeType === "rdot" ? "rest-day overtime" : "overtime"} on ${workDate} (${startTime}–${endTime}).`,
          actionUrl: "/hr/attendance",
        })),
        "submitOvertimeRequestAction"
      );
    }
  }

  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  revalidatePath("/employee/team");
  revalidatePath("/hr/attendance");
  return {
    success: true,
    message: hasSupervisor
      ? "Overtime request submitted to your supervisor for initial approval."
      : "Overtime request submitted for HR approval.",
    requestId: inserted.id,
    status: initialOtStatus,
  };
}

export async function cancelOvertimeRequestAction(
  requestId: string
): Promise<OvertimeActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const employee = await resolveCurrentEmployee(user.id);
  if (!employee) {
    return { success: false, error: "Employee profile not found." };
  }

  const supabaseAdmin = getAdminClient();
  const { data: reqRow } = await supabaseAdmin
    .from("overtime_requests")
    .select("id, status, used_at")
    .eq("id", requestId)
    .eq("employee_id", employee.id)
    .maybeSingle<{ id: string; status: string; used_at: string | null }>();

  if (!reqRow) {
    return { success: false, error: "Overtime request not found." };
  }

  const canCancel =
    ["pending", "pending_supervisor", "pending_hr"].includes(reqRow.status) ||
    (reqRow.status === "approved" && reqRow.used_at === null);
  if (!canCancel) {
    return { success: false, error: "This overtime request can no longer be cancelled." };
  }

  const { error: updateErr } = await supabaseAdmin
    .from("overtime_requests")
    .update({ status: "cancelled" })
    .eq("id", requestId)
    .eq("employee_id", employee.id);

  if (updateErr) {
    return { success: false, error: updateErr.message };
  }

  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  revalidatePath("/hr/attendance");
  return { success: true, message: "Overtime request cancelled." };
}

export interface WorkModeRequestPayload {
  requestDate: string;
  requestedMode: "onsite" | "wfh";
  reason: string;
}

export interface WorkModeRequestActionResult {
  success: boolean;
  message?: string;
  error?: string;
  requestId?: string;
  status?: "pending_supervisor" | "pending_hr";
}

export async function submitWorkModeRequestAction(
  payload: WorkModeRequestPayload
): Promise<WorkModeRequestActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const employee = await resolveCurrentEmployee(user.id);
  if (!employee) {
    return { success: false, error: "Employee profile not found. Please contact HR." };
  }

  const todayManila = getTodayLocalDateStr();
  const requestDate = payload.requestDate?.trim();
  const requestedMode = payload.requestedMode;
  const reason = payload.reason?.trim();

  if (!requestDate || !/^\d{4}-\d{2}-\d{2}$/.test(requestDate)) {
    return { success: false, error: "Please select a valid date." };
  }
  if (requestDate < todayManila) {
    return { success: false, error: "Work mode changes cannot be requested for past dates." };
  }
  if (requestedMode !== "onsite" && requestedMode !== "wfh") {
    return { success: false, error: "Please select WFH or Onsite." };
  }
  if (!reason || reason.length < 5 || reason.length > 1000) {
    return { success: false, error: "Please provide a brief reason (5 to 1,000 characters)." };
  }
  if (!employee.tenant_id) {
    return { success: false, error: "Tenant ID is missing on your employee profile." };
  }

  const supabaseAdmin = getAdminClient();

  const { data: existing } = await supabaseAdmin
    .from("work_mode_requests")
    .select("id, status")
    .eq("employee_id", employee.id)
    .eq("request_date", requestDate)
    .in("status", ["pending_supervisor", "pending_hr"])
    .limit(1)
    .maybeSingle();

  if (existing) {
    return {
      success: false,
      error: `You already have a pending work mode change request for ${requestDate}.`,
    };
  }

  const supResolution = await resolveDirectSupervisorForRouting(supabaseAdmin, employee);
  const hasSupervisor = supResolution.hasSupervisor;
  const initialStatus: "pending_supervisor" | "pending_hr" = hasSupervisor
    ? "pending_supervisor"
    : "pending_hr";

  const { data: inserted, error: insertErr } = await supabaseAdmin
    .from("work_mode_requests")
    .insert({
      tenant_id: employee.tenant_id,
      employee_id: employee.id,
      supervisor_id: supResolution.supervisorEmployeeId,
      request_date: requestDate,
      requested_mode: requestedMode,
      reason,
      status: initialStatus,
    })
    .select("id")
    .single();

  if (insertErr || !inserted) {
    return {
      success: false,
      error: insertErr?.message || "Failed to submit work mode change request.",
    };
  }

  const { data: empProfile } = await supabaseAdmin
    .from("profiles")
    .select("first_name, last_name")
    .eq("id", user.id)
    .maybeSingle<{ first_name: string | null; last_name: string | null }>();

  const employeeName =
    [empProfile?.first_name, empProfile?.last_name].filter(Boolean).join(" ").trim() ||
    "An employee";
  const modeLabel = requestedMode === "wfh" ? "WFH" : "Onsite";

  if (hasSupervisor && supResolution.supervisorProfileId) {
    if (supResolution.supervisorProfileId !== user.id) {
      await sendNotification({
        recipientId: supResolution.supervisorProfileId,
        senderId: user.id,
        type: "schedule_published",
        portalScope: "employee",
        title: `Work Mode Change Request: ${employeeName}`,
        body: `${employeeName} requested ${modeLabel} on ${requestDate}. Reason: ${reason}`,
        actionUrl: "/employee/team",
        actionName: "submitWorkModeChangeRequestAction",
      });
    }
  } else {
    const hrRecipientIds = await resolveHrNotificationRecipients({
      tenantId: employee.tenant_id,
      domain: "attendance",
      excludeUserId: user.id,
    });
    if (hrRecipientIds.length > 0) {
      await sendNotifications(
        hrRecipientIds.map((recipientId) => ({
          recipientId,
          senderId: user.id,
          type: "general",
          portalScope: "hr",
          title: `Work Mode Change Request (HR Review): ${employeeName}`,
          body: `${employeeName} requested ${modeLabel} on ${requestDate}. Reason: ${reason}`,
          actionUrl: "/hr/attendance",
        })),
        "submitWorkModeChangeRequestAction"
      );
    }
  }

  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  revalidatePath("/employee/team");
  revalidatePath("/hr/attendance");
  return {
    success: true,
    message: hasSupervisor
      ? `Work mode change to ${modeLabel} submitted for supervisor approval.`
      : `Work mode change to ${modeLabel} submitted for HR approval.`,
    requestId: inserted.id,
    status: initialStatus,
  };
}

export async function cancelWorkModeRequestAction(
  requestId: string
): Promise<WorkModeRequestActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const employee = await resolveCurrentEmployee(user.id);
  if (!employee) {
    return { success: false, error: "Employee profile not found." };
  }

  const supabaseAdmin = getAdminClient();
  const { data: reqRow } = await supabaseAdmin
    .from("work_mode_requests")
    .select("id, employee_id, status")
    .eq("id", requestId)
    .maybeSingle<{ id: string; employee_id: string; status: string }>();

  if (!reqRow || reqRow.employee_id !== employee.id) {
    return { success: false, error: "Work mode request not found." };
  }

  if (reqRow.status !== "pending_supervisor" && reqRow.status !== "pending_hr") {
    return {
      success: false,
      error: `Only pending work mode requests can be cancelled (current: ${reqRow.status}).`,
    };
  }

  const { error: updateErr } = await supabaseAdmin
    .from("work_mode_requests")
    .update({
      status: "cancelled",
      updated_at: new Date().toISOString(),
    })
    .eq("id", reqRow.id)
    .eq("employee_id", employee.id);

  if (updateErr) {
    return { success: false, error: updateErr.message };
  }

  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  revalidatePath("/employee/team");
  revalidatePath("/hr/attendance");
  return {
    success: true,
    message: "Work mode change request cancelled.",
    requestId: reqRow.id,
  };
}
