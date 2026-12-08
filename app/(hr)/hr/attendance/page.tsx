import { getAdminClient } from "@/lib/supabase/admin";
import { requireHrPermission } from "@/lib/rbac/server";
import { computeUnexcusedAbsences, getTodayPhtIso } from "@/lib/attendance-absent";
import { getJobPostingPositionsByProfileIds } from "@/lib/employee-position-server";
import {
  resolveDailyWorkModel,
  resolveEmployeeSourceOfTruth,
} from "@/lib/work-arrangement";
import HRAttendanceClient, {
  type AttendanceRow,
  type HRCorrectionRequestRow,
  type HROvertimeRequestRow,
  type HROvertimeEmployeeOption,
  type HRWorkModeRequestRow,
} from "./hr-attendance-client";
import type { HrUndertimeItem } from "@/components/undertime/HrUndertimeQueue";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata = {
  title: "Attendance",
  description: "Review, filter and act on employee attendance logs with geofence flags",
};

// ─── Raw DB row returned by the Supabase query ───────────────────────────────
type RawAttendanceLog = {
  id: string;
  employee_id: string;
  tenant_id: string | null;
  clock_in: string | null;
  clock_out: string | null;
  status: string | null;
  active_break_type: string | null;
  break_status: string | null;
  lunch_start: string | null;
  break_start: string | null;
  short_breaks_used: number | null;
  overbreak_minutes: number | null;
  total_lunch_minutes: number | null;
  total_break_minutes: number | null;
  distance_meters: number | null;
  zone_status:
    | "onsite_verified"
    | "remote_verified"
    | "outside_zone"
    | "location_unverified"
    | "not_required"
    | null;
  flag_reason: string | null;
  overtime_request_id: string | null;
  outside_approved_window: boolean | null;
  created_at: string | null;
  employees: {
    profile_id?: string | null;
    job_title: string | null;
    work_mode: string | null;
    shift_start: string | null;
    profiles: {
      first_name: string | null;
      last_name: string | null;
      avatar_url: string | null;
    } | null;
  } | null;
};

export default async function HRAttendancePage() {
  const ctx = await requireHrPermission("attendance:view");

  const admin = getAdminClient();
  const tenantId = ctx.tenant_id ?? null;

  // ── Fetch attendance_logs (last 30 days) joined with employees + profiles ──
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  let logsQuery = admin
    .from("attendance_logs")
    .select(
      `
      id,
      employee_id,
      tenant_id,
      clock_in,
      clock_out,
      status,
      active_break_type,
      break_status,
      lunch_start,
      break_start,
      short_breaks_used,
      overbreak_minutes,
      total_lunch_minutes,
      total_break_minutes,
      distance_meters,
      zone_status,
      flag_reason,
      overtime_request_id,
      outside_approved_window,
      created_at,
      employees (
        profile_id,
        job_title,
        work_mode,
        shift_start,
        profiles (
          first_name,
          last_name,
          avatar_url
        )
      )
    `
    )
    .gte("created_at", thirtyDaysAgo.toISOString())
    .order("created_at", { ascending: false })
    .limit(500);
  if (tenantId) {
    logsQuery = logsQuery.eq("tenant_id", tenantId);
  }
  const { data: rawLogs } = await logsQuery;

  const logs = (rawLogs ?? []) as unknown as RawAttendanceLog[];
  const logIds = logs.map((l) => l.id);
  const geofenceReviewByLogId = new Map<
    string,
    "pending_tl_review" | "validated" | "escalated_ir"
  >();
  if (logIds.length > 0) {
    const { data: geoExcs } = await admin
      .from("geofence_exception_requests")
      .select("attendance_log_id, review_status")
      .in("attendance_log_id", logIds);
    for (const row of (geoExcs ?? []) as Array<{
      attendance_log_id: string;
      review_status: "pending_tl_review" | "validated" | "escalated_ir";
    }>) {
      geofenceReviewByLogId.set(row.attendance_log_id, row.review_status);
    }
  }

  // ── Today's date string for comparisons ────────────────────────────────────
  const todayStr = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD

  // ── Compute metric counts ───────────────────────────────────────────────────
  const todayLogs = logs.filter((l) => {
    if (!l.clock_in) return false;
    return new Date(l.clock_in).toLocaleDateString("en-CA") === todayStr;
  });

  const presentToday = new Set(todayLogs.map((l) => l.employee_id)).size;

  const computeLateness = (clockInIso: string | null, shiftStartRaw: string | null) => {
    if (!clockInIso) return { isLate: false, lateMinutes: 0 };
    const clockInDate = new Date(clockInIso);
    const [hStr, mStr] = (shiftStartRaw ?? "08:00").split(":");
    const targetH = parseInt(hStr, 10);
    const targetM = parseInt(mStr, 10);
    const shiftDate = new Date(clockInDate);
    shiftDate.setHours(Number.isNaN(targetH) ? 8 : targetH, Number.isNaN(targetM) ? 0 : targetM, 0, 0);
    const diffMins = Math.floor((clockInDate.getTime() - shiftDate.getTime()) / 60000);
    if (diffMins > 5) {
      return { isLate: true, lateMinutes: diffMins };
    }
    return { isLate: false, lateMinutes: 0 };
  };

  const lateToday = new Set(
    todayLogs
      .filter(
        (l) =>
          l.overtime_request_id == null &&
          computeLateness(l.clock_in, l.employees?.shift_start ?? null).isLate
      )
      .map((l) => l.employee_id)
  ).size;

  const outsideZoneFlags = logs.filter(
    (l) => l.zone_status === "outside_zone"
  ).length;

  // Fetch today's approved/pending leaves for metric
  let onLeaveCount = 0;
  {
    const todayISO = new Date().toISOString().slice(0, 10);
    const { count } = await admin
      .from("leave_requests")
      .select("id", { count: "exact", head: true })
      .in("status", ["approved", "pending"])
      .lte("start_date", todayISO)
      .gte("end_date", todayISO);
    onLeaveCount = count ?? 0;
  }

  // ── Compute today's unexcused absences for active employees ────────────────
  const todayPht = getTodayPhtIso();

  let activeEmployeesQuery = admin
    .from("employees")
    .select(
      `
      id,
      profile_id,
      job_title,
      work_mode,
      work_days,
      shift_end,
      profiles (
        first_name,
        last_name,
        avatar_url
      )
    `
    )
    .eq("employment_status", "active");
  if (tenantId) {
    activeEmployeesQuery = activeEmployeesQuery.eq("tenant_id", tenantId);
  }
  const { data: activeEmployees } = await activeEmployeesQuery;
  const activeEmpIds = (activeEmployees ?? []).map((e) => e.id);
  const allAttendanceProfileIds = Array.from(
    new Set([
      ...(activeEmployees ?? [])
        .map((e) => (e as { profile_id?: string | null }).profile_id)
        .filter((pid): pid is string => Boolean(pid)),
      ...logs
        .map((l) => l.employees?.profile_id)
        .filter((pid): pid is string => Boolean(pid)),
    ]),
  );
  const jobPostingByProfileId = await getJobPostingPositionsByProfileIds(
    allAttendanceProfileIds,
  );

  const allEmployeeIds = Array.from(
    new Set([
      ...activeEmpIds,
      ...logs.map((l) => l.employee_id).filter(Boolean),
    ]),
  );

  const scheduleNotesByEmpId = new Map<string, string | null>();
  if (allEmployeeIds.length > 0) {
    const { data: pubSchedules } = await admin
      .from("schedules")
      .select("employee_id, notes, week_start, updated_at")
      .in("employee_id", allEmployeeIds)
      .eq("is_published", true)
      .order("week_start", { ascending: false })
      .order("updated_at", { ascending: false });

    for (const s of pubSchedules ?? []) {
      if (!scheduleNotesByEmpId.has(s.employee_id)) {
        scheduleNotesByEmpId.set(s.employee_id, s.notes ?? null);
      }
    }
  }

  const { data: approvedTodayLeaves } = activeEmpIds.length
    ? await admin
        .from("leave_requests")
        .select("employee_id, start_date, end_date, status")
        .in("employee_id", activeEmpIds)
        .eq("status", "approved")
        .lte("start_date", todayPht)
        .gte("end_date", todayPht)
    : { data: [] as { employee_id: string; start_date: string; end_date: string; status: string }[] };

  const absentRows: AttendanceRow[] = [];
  for (const emp of activeEmployees ?? []) {
    const empLogs = logs
      .filter((l) => l.employee_id === emp.id && l.clock_in)
      .map((l) => ({ clock_in: l.clock_in }));
    const empLeaves = (approvedTodayLeaves ?? []).filter(
      (lr) => lr.employee_id === emp.id
    );

    const { absentDays } = computeUnexcusedAbsences({
      periodStart: todayPht,
      periodEnd: todayPht,
      workDays: Array.isArray(emp.work_days) ? (emp.work_days as string[]) : null,
      shiftEnd: emp.shift_end ?? null,
      attendanceLogs: empLogs,
      approvedLeaves: empLeaves,
    });

    if (absentDays > 0) {
      const p = Array.isArray(emp.profiles)
        ? (emp.profiles[0] as { first_name?: string | null; last_name?: string | null; avatar_url?: string | null } | undefined)
        : (emp.profiles as { first_name?: string | null; last_name?: string | null; avatar_url?: string | null } | null);
      const name =
        [p?.first_name, p?.last_name].filter(Boolean).join(" ").trim() || "Employee";

      const linkedJob = (emp as { profile_id?: string | null }).profile_id
        ? jobPostingByProfileId[(emp as { profile_id: string }).profile_id]
        : undefined;
      const sourceOfTruth = resolveEmployeeSourceOfTruth({
        employee: {
          job_title: emp.job_title,
          work_mode: emp.work_mode,
        },
        offer: linkedJob
          ? {
              job_title: linkedJob.offerTitle,
              work_setup: linkedJob.offerWorkSetup,
            }
          : null,
        jobPosting: linkedJob
          ? {
              title: linkedJob.title,
              department: linkedJob.departmentName,
              work_setup: linkedJob.jobWorkSetup,
            }
          : null,
      });
      const todayModel = resolveDailyWorkModel({
        contractWorkSetup: sourceOfTruth.workSetup,
        schedule: {
          notes: scheduleNotesByEmpId.get(emp.id) ?? null,
          work_days: Array.isArray(emp.work_days) ? (emp.work_days as string[]) : null,
        },
      });
      absentRows.push({
        id: `absent-${emp.id}-${todayPht}`,
        employeeName: name,
        avatarUrl: p?.avatar_url ?? null,
        jobTitle: sourceOfTruth.position,
        workSetup: sourceOfTruth.workSetup,
        workModel: todayModel,
        isToday: true,
        isLate: false,
        lateMinutes: 0,
        isAbsent: true,
        date: new Date(`${todayPht}T00:00:00+08:00`).toLocaleDateString("en-PH", {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
        clockIn: null,
        clockOut: null,
        distanceMeters: null,
        zoneStatus: "location_unverified",
        flagReason: "Unexcused absence (no clock-in or approved leave)",
      });
    }
  }

  const absentToday = absentRows.length;

  // ── Shape rows for the client component ────────────────────────────────────
  const rows: AttendanceRow[] = [
    ...absentRows,
    ...logs.map((l) => {
    const emp = l.employees;
    const p = emp?.profiles;
    const name =
      [p?.first_name, p?.last_name].filter(Boolean).join(" ").trim() ||
      "Employee";
    const rawLateness = computeLateness(l.clock_in, emp?.shift_start ?? null);
    const isOvertimeLog = Boolean(l.overtime_request_id);
    const isLate = isOvertimeLog ? false : rawLateness.isLate;
    const lateMinutes = isOvertimeLog ? 0 : rawLateness.lateMinutes;
    const isToday = l.clock_in
      ? new Date(l.clock_in).toLocaleDateString("en-CA") === todayStr
      : false;

    const overbreakMinutes = l.overbreak_minutes ?? 0;
    let breakStatusLabel: AttendanceRow["breakStatusLabel"] = null;
    let activeBreakStartedAt: string | null = null;
    let activeBreakQuotaSeconds: number | null = null;
    if (l.clock_in) {
      if (l.clock_out) {
        breakStatusLabel = "Clocked Out";
      } else if (l.active_break_type === "lunch" || l.break_status === "on_lunch") {
        breakStatusLabel = "On Lunch";
        activeBreakStartedAt = l.lunch_start ?? null;
        activeBreakQuotaSeconds = Math.max(0, 60 - (l.total_lunch_minutes ?? 0)) * 60;
      } else if (l.active_break_type === "short_break" || l.break_status === "on_break") {
        breakStatusLabel = (l.short_breaks_used ?? 0) >= 2 ? "On Break (2/2)" : "On Break (1/2)";
        activeBreakStartedAt = l.break_start ?? null;
        activeBreakQuotaSeconds = 900;
      } else {
        breakStatusLabel = "Working";
      }
    }

    const linkedJob = emp?.profile_id
      ? jobPostingByProfileId[emp.profile_id]
      : undefined;
    const sourceOfTruth = resolveEmployeeSourceOfTruth({
      employee: {
        job_title: emp?.job_title,
        work_mode: emp?.work_mode,
      },
      offer: linkedJob
        ? {
            job_title: linkedJob.offerTitle,
            work_setup: linkedJob.offerWorkSetup,
          }
        : null,
      jobPosting: linkedJob
        ? {
            title: linkedJob.title,
            department: linkedJob.departmentName,
            work_setup: linkedJob.jobWorkSetup,
          }
        : null,
    });
    const logDate = l.clock_in ? new Date(l.clock_in) : l.created_at ? new Date(l.created_at) : new Date();
    const dailyModel = resolveDailyWorkModel({
      contractWorkSetup: sourceOfTruth.workSetup,
      schedule: {
        notes: scheduleNotesByEmpId.get(l.employee_id) ?? null,
      },
      date: logDate,
    });
    return {
      id: l.id,
      employeeName: name,
      avatarUrl: p?.avatar_url ?? null,
      jobTitle: sourceOfTruth.position,
      workSetup: sourceOfTruth.workSetup,
      workModel: dailyModel,
      isToday,
      isLate,
      lateMinutes,
      breakStatusLabel,
      overbreakMinutes,
      activeBreakStartedAt,
      activeBreakQuotaSeconds,
      date: l.clock_in
        ? new Date(l.clock_in).toLocaleDateString("en-PH", {
            year: "numeric",
            month: "short",
            day: "numeric",
          })
        : l.created_at
        ? new Date(l.created_at).toLocaleDateString("en-PH", {
            year: "numeric",
            month: "short",
            day: "numeric",
          })
        : "—",
      clockIn: l.clock_in
        ? new Date(l.clock_in).toLocaleTimeString("en-PH", {
            hour: "2-digit",
            minute: "2-digit",
          })
        : null,
      clockOut: l.clock_out
        ? new Date(l.clock_out).toLocaleTimeString("en-PH", {
            hour: "2-digit",
            minute: "2-digit",
          })
        : null,
      distanceMeters: l.distance_meters ?? null,
      zoneStatus: l.zone_status ?? "location_unverified",
      geofenceReviewStatus: geofenceReviewByLogId.get(l.id) ?? null,
      flagReason: l.flag_reason ?? null,
      isOvertime: Boolean(l.overtime_request_id),
      outsideApprovedWindow: Boolean(l.outside_approved_window),
    };
  }),
  ];

  // ── Fetch attendance correction requests ───────────────────────────────────
  let correctionReqsQuery = admin
    .from("attendance_correction_requests")
    .select(
      `
      id,
      employee_id,
      attendance_log_id,
      target_date,
      correction_type,
      original_clock_in,
      original_clock_out,
      requested_clock_in,
      requested_clock_out,
      reason,
      status,
      review_notes,
      created_at,
      employees (
        profile_id,
        job_title,
        work_mode,
        work_days,
        profiles (
          first_name,
          last_name,
          avatar_url
        )
      )
    `
    )
    .order("created_at", { ascending: false })
    .limit(100);
  if (tenantId) {
    correctionReqsQuery = correctionReqsQuery.eq("tenant_id", tenantId);
  }
  const { data: rawCorrectionReqs } = await correctionReqsQuery;

  const correctionProfileIds = Array.from(
    new Set(
      (rawCorrectionReqs ?? [])
        .map((r) => {
          const emp = Array.isArray(r.employees) ? r.employees[0] : r.employees;
          return (emp as { profile_id?: string | null } | null)?.profile_id;
        })
        .filter((pid): pid is string => Boolean(pid))
    )
  );
  const missingJobProfileIds = correctionProfileIds.filter(
    (pid) => !jobPostingByProfileId[pid]
  );
  const extraJobPostings =
    missingJobProfileIds.length > 0
      ? await getJobPostingPositionsByProfileIds(missingJobProfileIds)
      : {};
  const mergedJobPostingByProfileId = {
    ...jobPostingByProfileId,
    ...extraJobPostings,
  };

  const correctionRequests: HRCorrectionRequestRow[] = (rawCorrectionReqs ?? []).map((r) => {
    const emp = (Array.isArray(r.employees) ? r.employees[0] : r.employees) as {
      profile_id?: string | null;
      job_title?: string | null;
      work_mode?: string | null;
      work_days?: string[] | null;
      profiles?:
        | { first_name?: string | null; last_name?: string | null; avatar_url?: string | null }
        | Array<{ first_name?: string | null; last_name?: string | null; avatar_url?: string | null }>
        | null;
    } | null;
    const prof = Array.isArray(emp?.profiles) ? emp?.profiles[0] : emp?.profiles;
    const employeeName =
      [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() || "Employee";
    const linkedJob = emp?.profile_id
      ? mergedJobPostingByProfileId[emp.profile_id]
      : undefined;
    const sourceOfTruth = resolveEmployeeSourceOfTruth({
      employee: {
        job_title: emp?.job_title,
        work_mode: emp?.work_mode,
      },
      offer: linkedJob
        ? {
            job_title: linkedJob.offerTitle,
            work_setup: linkedJob.offerWorkSetup,
          }
        : null,
      jobPosting: linkedJob
        ? {
            title: linkedJob.title,
            department: linkedJob.departmentName,
            work_setup: linkedJob.jobWorkSetup,
          }
        : null,
    });
    const workModel = resolveDailyWorkModel({
      contractWorkSetup: sourceOfTruth.workSetup,
      schedule: {
        notes: scheduleNotesByEmpId.get(r.employee_id) ?? null,
        work_days: Array.isArray(emp?.work_days) ? emp.work_days : null,
      },
      date: new Date(`${r.target_date}T00:00:00+08:00`),
    });

    return {
      id: r.id,
      employeeId: r.employee_id,
      employeeName,
      avatarUrl: prof?.avatar_url ?? null,
      position: sourceOfTruth.position,
      workSetup: sourceOfTruth.workSetup,
      workModel,
      targetDate: r.target_date,
      correctionType: r.correction_type,
      originalClockIn: r.original_clock_in,
      originalClockOut: r.original_clock_out,
      requestedClockIn: r.requested_clock_in,
      requestedClockOut: r.requested_clock_out,
      reason: r.reason,
      status: r.status as "pending" | "approved" | "rejected",
      reviewNotes: r.review_notes,
      createdAt: r.created_at,
    };
  });

  // ── Fetch overtime requests (flat query to avoid ambiguous FK embedding with supervisor_id) ──
  let overtimeReqsQuery = admin
    .from("overtime_requests")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);
  if (tenantId) {
    overtimeReqsQuery = overtimeReqsQuery.or(`tenant_id.eq.${tenantId},tenant_id.is.null`);
  }
  const { data: rawOvertimeReqs, error: otFetchError } = await overtimeReqsQuery;
  if (otFetchError) {
    console.error("[HR Attendance] overtime_requests fetch error:", otFetchError.message);
  }

  const otEmpIds = Array.from(
    new Set(
      (rawOvertimeReqs ?? [])
        .map((r) => (r as { employee_id?: string | null }).employee_id)
        .filter((id): id is string => Boolean(id))
    )
  );
  const otEmpMap = new Map<
    string,
    {
      profile_id?: string | null;
      job_title?: string | null;
      work_mode?: string | null;
      work_days?: string[] | null;
      tenant_id?: string | null;
      profiles?: {
        first_name?: string | null;
        last_name?: string | null;
        avatar_url?: string | null;
      } | null;
    }
  >();

  if (otEmpIds.length > 0) {
    const { data: otEmps } = await admin
      .from("employees")
      .select(
        "id, tenant_id, profile_id, job_title, work_mode, work_days, profiles:profiles!profile_id(first_name, last_name, avatar_url)"
      )
      .in("id", otEmpIds);

    for (const e of otEmps ?? []) {
      const empRow = e as {
        id: string;
        tenant_id?: string | null;
        profile_id?: string | null;
        job_title?: string | null;
        work_mode?: string | null;
        work_days?: string[] | null;
        profiles?:
          | { first_name?: string | null; last_name?: string | null; avatar_url?: string | null }
          | Array<{ first_name?: string | null; last_name?: string | null; avatar_url?: string | null }>
          | null;
      };
      const prof = Array.isArray(empRow.profiles) ? empRow.profiles[0] : empRow.profiles;
      otEmpMap.set(empRow.id, {
        profile_id: empRow.profile_id,
        job_title: empRow.job_title,
        work_mode: empRow.work_mode,
        work_days: empRow.work_days,
        tenant_id: empRow.tenant_id,
        profiles: prof ?? null,
      });
    }
  }

  const overtimeRequests: HROvertimeRequestRow[] = (rawOvertimeReqs ?? [])
    .filter((r) => {
      if (!tenantId) return true;
      const rowTenant = (r as { tenant_id?: string | null }).tenant_id;
      const empTenant = otEmpMap.get((r as { employee_id: string }).employee_id)?.tenant_id;
      return !rowTenant || rowTenant === tenantId || empTenant === tenantId;
    })
    .map((r) => {
    const emp = otEmpMap.get((r as { employee_id: string }).employee_id) ?? null;
    const prof = emp?.profiles ?? null;
    const employeeName =
      [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() || "Employee";
    const linkedJob = emp?.profile_id
      ? mergedJobPostingByProfileId[emp.profile_id]
      : undefined;
    const sourceOfTruth = resolveEmployeeSourceOfTruth({
      employee: {
        job_title: emp?.job_title,
        work_mode: emp?.work_mode,
      },
      offer: linkedJob
        ? {
            job_title: linkedJob.offerTitle,
            work_setup: linkedJob.offerWorkSetup,
          }
        : null,
      jobPosting: linkedJob
        ? {
            title: linkedJob.title,
            department: linkedJob.departmentName,
            work_setup: linkedJob.jobWorkSetup,
          }
        : null,
    });
    const workModel = resolveDailyWorkModel({
      contractWorkSetup: sourceOfTruth.workSetup,
      schedule: {
        notes: scheduleNotesByEmpId.get(r.employee_id) ?? null,
        work_days: Array.isArray(emp?.work_days) ? emp.work_days : null,
      },
      date: new Date(`${r.work_date}T00:00:00+08:00`),
    });

    return {
      id: r.id,
      employeeId: r.employee_id,
      employeeName,
      avatarUrl: prof?.avatar_url ?? null,
      position: sourceOfTruth.position,
      workSetup: sourceOfTruth.workSetup,
      workModel,
      workDate: r.work_date,
      startTime: r.start_time,
      endTime: r.end_time,
      overtimeType: ((r as { overtime_type?: string | null }).overtime_type === "rdot"
        ? "rdot"
        : "regular_ot") as "regular_ot" | "rdot",
      reason: r.reason,
      status: r.status as HROvertimeRequestRow["status"],
      reviewNote: r.review_note,
      usedAt: r.used_at,
      createdAt: r.created_at,
    };
  });

  const activeEmployeeOptions: HROvertimeEmployeeOption[] = (activeEmployees ?? []).map((emp) => {
    const prof = Array.isArray(emp.profiles) ? emp.profiles[0] : emp.profiles;
    const name =
      [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() || "Employee";
    const linkedJob = emp.profile_id ? mergedJobPostingByProfileId[emp.profile_id] : undefined;
    const sourceOfTruth = resolveEmployeeSourceOfTruth({
      employee: { job_title: emp.job_title, work_mode: emp.work_mode },
      offer: linkedJob
        ? { job_title: linkedJob.offerTitle, work_setup: linkedJob.offerWorkSetup }
        : null,
      jobPosting: linkedJob
        ? { title: linkedJob.title, department: linkedJob.departmentName, work_setup: linkedJob.jobWorkSetup }
        : null,
    });
    return {
      id: emp.id,
      name,
      position: sourceOfTruth.position,
    };
  });

  // Fetch HR Undertime Requests
  let utQuery = admin
    .from("undertime_requests")
    .select(
      "id, tenant_id, employee_id, work_date, undertime_type, scheduled_in, scheduled_out, requested_in, requested_out, undertime_minutes, leave_credits_deducted, reason, coverage_notes, deduction_mode, status, supervisor_acted_at, hr_acted_at, rejection_reason, created_at"
    )
    .order("created_at", { ascending: false })
    .limit(100);
  if (tenantId) {
    utQuery = utQuery.eq("tenant_id", tenantId);
  }
  const { data: rawUtRows } = await utQuery;

  const utEmpIds = Array.from(
    new Set((rawUtRows ?? []).map((u) => (u as { employee_id: string }).employee_id).filter(Boolean))
  );
  const utEmpNameMap = new Map<string, { name: string; jobTitle: string | null }>();
  if (utEmpIds.length > 0) {
    const { data: utEmps } = await admin
      .from("employees")
      .select("id, job_title, profiles ( first_name, last_name )")
      .in("id", utEmpIds);
    for (const e of utEmps ?? []) {
      const empRow = e as {
        id: string;
        job_title: string | null;
        profiles:
          | { first_name: string | null; last_name: string | null }
          | Array<{ first_name: string | null; last_name: string | null }>
          | null;
      };
      const prof = Array.isArray(empRow.profiles) ? empRow.profiles[0] : empRow.profiles;
      const name =
        [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() || "Employee";
      utEmpNameMap.set(empRow.id, { name, jobTitle: empRow.job_title ?? null });
    }
  }

  const undertimeRequests: HrUndertimeItem[] = (rawUtRows ?? []).map((r) => {
    const row = r as {
      id: string;
      employee_id: string;
      work_date: string;
      undertime_type?: HrUndertimeItem["undertimeType"];
      scheduled_in?: string | null;
      scheduled_out: string;
      requested_in?: string | null;
      requested_out: string | null;
      undertime_minutes: number;
      leave_credits_deducted?: number | null;
      reason: string;
      coverage_notes: string | null;
      deduction_mode: "payroll_deduction" | "leave_offset";
      status: HrUndertimeItem["status"];
      supervisor_acted_at: string | null;
      hr_acted_at: string | null;
      rejection_reason: string | null;
      created_at: string;
    };
    const empInfo = utEmpNameMap.get(row.employee_id);
    return {
      id: row.id,
      employeeId: row.employee_id,
      employeeName: empInfo?.name ?? "Employee",
      employeeJobTitle: empInfo?.jobTitle ?? null,
      workDate: row.work_date,
      undertimeType: row.undertime_type ?? "early_out",
      scheduledIn: row.scheduled_in ?? null,
      scheduledOut: row.scheduled_out,
      requestedIn: row.requested_in ?? null,
      requestedOut: row.requested_out,
      undertimeMinutes: row.undertime_minutes,
      leaveCreditsDeducted: Number(row.leave_credits_deducted ?? 0),
      reason: row.reason,
      coverageNotes: row.coverage_notes ?? null,
      deductionMode: row.deduction_mode ?? "payroll_deduction",
      status: row.status,
      supervisorActedAt: row.supervisor_acted_at ?? null,
      hrActedAt: row.hr_acted_at ?? null,
      rejectionReason: row.rejection_reason ?? null,
      createdAt: row.created_at,
    };
  });

  // Fetch HR Work Mode Requests
  let wmQuery = admin
    .from("work_mode_requests")
    .select(
      "id, tenant_id, employee_id, request_date, requested_mode, reason, status, reviewer_remarks, created_at"
    )
    .order("created_at", { ascending: false })
    .limit(100);
  if (tenantId) {
    wmQuery = wmQuery.eq("tenant_id", tenantId);
  }
  const { data: rawWmRows } = await wmQuery;

  const wmEmpIds = Array.from(
    new Set((rawWmRows ?? []).map((w) => (w as { employee_id: string }).employee_id).filter(Boolean))
  );
  const wmEmpMap = new Map<string, { name: string; avatarUrl: string | null; position: string | null }>();
  if (wmEmpIds.length > 0) {
    const { data: wmEmps } = await admin
      .from("employees")
      .select("id, job_title, profiles ( first_name, last_name, avatar_url )")
      .in("id", wmEmpIds);
    for (const e of wmEmps ?? []) {
      const empRow = e as {
        id: string;
        job_title: string | null;
        profiles:
          | { first_name: string | null; last_name: string | null; avatar_url: string | null }
          | Array<{ first_name: string | null; last_name: string | null; avatar_url: string | null }>
          | null;
      };
      const prof = Array.isArray(empRow.profiles) ? empRow.profiles[0] : empRow.profiles;
      const name =
        [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() || "Employee";
      wmEmpMap.set(empRow.id, {
        name,
        avatarUrl: prof?.avatar_url ?? null,
        position: empRow.job_title ?? null,
      });
    }
  }

  const workModeRequests: HRWorkModeRequestRow[] = (rawWmRows ?? []).map((r) => {
    const row = r as {
      id: string;
      employee_id: string;
      request_date: string;
      requested_mode: "onsite" | "wfh";
      reason: string;
      status: HRWorkModeRequestRow["status"];
      reviewer_remarks: string | null;
      created_at: string;
    };
    const empInfo = wmEmpMap.get(row.employee_id);
    return {
      id: row.id,
      employeeId: row.employee_id,
      employeeName: empInfo?.name ?? "Employee",
      avatarUrl: empInfo?.avatarUrl ?? null,
      position: empInfo?.position ?? null,
      requestDate: row.request_date,
      requestedMode: row.requested_mode,
      reason: row.reason,
      status: row.status,
      reviewerRemarks: row.reviewer_remarks ?? null,
      createdAt: row.created_at,
    };
  });

  return (
    <HRAttendanceClient
      rows={rows}
      correctionRequests={correctionRequests}
      overtimeRequests={overtimeRequests}
      undertimeRequests={undertimeRequests}
      workModeRequests={workModeRequests}
      activeEmployees={activeEmployeeOptions}
      todayDateStr={todayPht}
      tenantId={tenantId}
      metrics={{
        presentToday,
        lateToday,
        outsideZoneFlags,
        onLeave: onLeaveCount,
        absentToday,
      }}
    />
  );
}
