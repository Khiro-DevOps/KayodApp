import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { requireHrPermission } from "@/lib/rbac/server";
import { canManageTenantHolidays } from "@/lib/rbac/permissions";
import { fetchTenantHolidays } from "@/lib/attendance/tenant-holidays-server";
import { getJobPostingPositionsByProfileIds } from "@/lib/employee-position-server";
import { resolveEmployeeSourceOfTruth } from "@/lib/work-arrangement";
import HRSchedulesClient, { type HRScheduleEmployee } from "./hr-schedules-client";
import {
  DAYS_FULL,
  DEFAULT_LUNCH_END,
  DEFAULT_LUNCH_START,
  DEFAULT_SHIFT_END,
  DEFAULT_SHIFT_START,
  getPhtDayInfo,
  normalizeDaysToFull,
  parseHybridScheduleNotes,
  parseLunchScheduleNotes,
} from "@/lib/hybrid-schedule";

export const metadata = {
  title: "Schedules & Work Models",
  description: "Manage employee shifts, onsite days, and hybrid arrangements",
};

export default async function HRSchedulesPage() {
  const hrCtx = await requireHrPermission("attendance:view");

  const admin = getAdminClient();

  let empQuery = admin
    .from("employees")
    .select("*")
    .order("created_at", { ascending: false });
  if (hrCtx.tenant_id) {
    empQuery = empQuery.eq("tenant_id", hrCtx.tenant_id);
  }

  const [
    { data: initialEmployees, error: empError },
    tenantHolidays,
  ] = await Promise.all([
    empQuery,
    fetchTenantHolidays(hrCtx.tenant_id, admin),
  ]);

  let employees = initialEmployees;
  if (empError) {
    const fallback = await admin.from("employees").select("*");
    employees = fallback.data;
  }

  const profileIds = Array.from(
    new Set(
      (employees ?? [])
        .map((e) => (e as { profile_id?: string | null }).profile_id)
        .filter((pid): pid is string => Boolean(pid))
    )
  );
  const profileMap = new Map<string, { first_name?: string | null; last_name?: string | null }>();
  const jobPostingByProfileId = await getJobPostingPositionsByProfileIds(profileIds);
  if (profileIds.length > 0) {
    const { data: profRows } = await admin
      .from("profiles")
      .select("id, first_name, last_name")
      .in("id", profileIds);
    for (const p of profRows ?? []) {
      profileMap.set(p.id, p);
    }
  }

  const today = new Date();
  const dayOfWeek = today.getDay();
  const monday = new Date(today);
  monday.setDate(today.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1));
  monday.setHours(0, 0, 0, 0);
  const weekIsoDates = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const weekStartStr = weekIsoDates[0];
  const weekEndStr = weekIsoDates[6];

  const activeEmployeeIds = (employees ?? []).map((emp) => emp.id);

  const leaveDaysByEmp = new Map<string, number[]>();
  const hybridScheduleByEmp = new Map<
    string,
    { onsiteDays: string[]; wfhDays: string[]; cleanNotes: string }
  >();
  const lunchByEmp = new Map<string, { lunchStart: string; lunchEnd: string }>();
  const liveStatusByEmp = new Map<
    string,
    {
      label: "Working" | "On Lunch" | "On Break (1/2)" | "On Break (2/2)" | "Overbreak" | "Clocked Out";
      overbreakMinutes: number;
    }
  >();

  const todayPht = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(today);

  let pendingLeaveCount = 0;

  if (activeEmployeeIds.length > 0) {
    const [
      { data: approvedLeaves },
      { data: publishedSchedules },
      { data: todayLogs },
      { count: pendingLeavesTotal },
    ] = await Promise.all([
      admin
        .from("leave_requests")
        .select("employee_id, start_date, end_date")
        .in("employee_id", activeEmployeeIds)
        .eq("status", "approved")
        .lte("start_date", weekEndStr)
        .gte("end_date", weekStartStr),
      admin
        .from("schedules")
        .select("employee_id, week_start, notes, updated_at")
        .in("employee_id", activeEmployeeIds)
        .eq("is_published", true)
        .order("week_start", { ascending: false })
        .order("updated_at", { ascending: false }),
      admin
        .from("attendance_logs")
        .select(
          "employee_id, clock_in, clock_out, active_break_type, break_status, short_breaks_used, overbreak_minutes"
        )
        .in("employee_id", activeEmployeeIds)
        .gte("created_at", `${todayPht}T00:00:00+08:00`)
        .order("created_at", { ascending: false }),
      admin
        .from("leave_requests")
        .select("id", { count: "exact", head: true })
        .in("employee_id", activeEmployeeIds)
        .in("status", ["pending", "pending_hr", "pending_supervisor"]),
    ]);

    pendingLeaveCount = pendingLeavesTotal ?? 0;

    for (const log of todayLogs ?? []) {
      if (liveStatusByEmp.has(log.employee_id) || !log.clock_in) continue;
      const overbreakMinutes = log.overbreak_minutes ?? 0;
      let label: "Working" | "On Lunch" | "On Break (1/2)" | "On Break (2/2)" | "Overbreak" | "Clocked Out" =
        "Working";
      if (log.clock_out) {
        label = overbreakMinutes > 0 ? "Overbreak" : "Clocked Out";
      } else if (log.active_break_type === "lunch" || log.break_status === "on_lunch") {
        label = "On Lunch";
      } else if (log.active_break_type === "short_break" || log.break_status === "on_break") {
        label = (log.short_breaks_used ?? 0) >= 2 ? "On Break (2/2)" : "On Break (1/2)";
      } else if (overbreakMinutes > 0) {
        label = "Overbreak";
      }
      liveStatusByEmp.set(log.employee_id, { label, overbreakMinutes });
    }

    for (const lr of approvedLeaves ?? []) {
      const indices = leaveDaysByEmp.get(lr.employee_id) ?? [];
      weekIsoDates.forEach((iso, idx) => {
        if (lr.start_date <= iso && lr.end_date >= iso && !indices.includes(idx)) {
          indices.push(idx);
        }
      });
      leaveDaysByEmp.set(lr.employee_id, indices);
    }

    for (const sched of publishedSchedules ?? []) {
      if (!lunchByEmp.has(sched.employee_id)) {
        lunchByEmp.set(sched.employee_id, parseLunchScheduleNotes(sched.notes));
      }
      if (hybridScheduleByEmp.has(sched.employee_id)) continue;
      const parsed = parseHybridScheduleNotes(sched.notes);
      if (parsed) {
        hybridScheduleByEmp.set(sched.employee_id, parsed);
      }
    }
  }

  type RawEmployeeRow = {
    id: string;
    profile_id?: string | null;
    job_title: string | null;
    work_mode: string | null;
    work_days: string[] | null;
    hybrid_onsite_days: string[] | null;
    shift_start: string | null;
    shift_end: string | null;
    employment_status: string | null;
  };

  const formattedEmployees: HRScheduleEmployee[] = ((employees ?? []) as RawEmployeeRow[])
    .map((emp) => {
      const p = emp.profile_id ? profileMap.get(emp.profile_id) ?? null : null;
      const name = [p?.first_name, p?.last_name].filter(Boolean).join(" ").trim() || "Employee";
      const linkedJob = emp.profile_id ? jobPostingByProfileId[emp.profile_id] : undefined;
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
      const rawModel = sourceOfTruth.workSetup === "remote" ? "wfh" : sourceOfTruth.workSetup;
      const parsedHybrid = hybridScheduleByEmp.get(emp.id);
      const defaultOnsite = Array.isArray(emp.hybrid_onsite_days)
        ? normalizeDaysToFull(emp.hybrid_onsite_days)
        : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
      const onsiteDays = parsedHybrid ? parsedHybrid.onsiteDays : defaultOnsite;
      const wfhDays = parsedHybrid
        ? parsedHybrid.wfhDays
        : rawModel === "hybrid"
          ? DAYS_FULL.slice(0, 5).filter((d) => !onsiteDays.includes(d))
          : [];

      const lunchWindow = lunchByEmp.get(emp.id) ?? {
        lunchStart: DEFAULT_LUNCH_START,
        lunchEnd: DEFAULT_LUNCH_END,
      };
      const liveStatus = liveStatusByEmp.get(emp.id) ?? null;

      return {
        id: emp.id,
        name,
        role: sourceOfTruth.position,
        work_model: rawModel as HRScheduleEmployee["work_model"],
        hybrid_onsite_days: onsiteDays,
        hybrid_wfh_days: wfhDays,
        schedule_notes: parsedHybrid?.cleanNotes || "",
        shift_start: emp.shift_start || DEFAULT_SHIFT_START,
        shift_end: emp.shift_end || DEFAULT_SHIFT_END,
        lunch_start: lunchWindow.lunchStart,
        lunch_end: lunchWindow.lunchEnd,
        live_status: liveStatus?.label ?? null,
        overbreak_minutes: liveStatus?.overbreakMinutes ?? 0,
        leave_days: leaveDaysByEmp.get(emp.id) ?? [],
      };
    });

  const { full: todayDayName } = getPhtDayInfo();
  const canManageHolidays = canManageTenantHolidays(hrCtx);

  return (
    <HRSchedulesClient
      initialEmployees={formattedEmployees}
      todayDayName={todayDayName}
      pendingLeaveCount={pendingLeaveCount ?? 0}
      initialCustomHolidays={tenantHolidays}
      todayPhtIso={todayPht}
      canManageHolidays={canManageHolidays}
    />
  );
}
