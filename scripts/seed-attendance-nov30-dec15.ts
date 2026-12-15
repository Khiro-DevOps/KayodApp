import * as dotenv from "dotenv";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import {
  resolveDoleDayType,
  type HolidayCalendarEntry,
} from "../lib/attendance/clock-out-engine";
import { getPhilippineHolidaysForYear } from "../lib/ph-holidays";

// ============================================================================
// Constants
// ============================================================================

const SG_TENANT_ID = "d4daade6-70b7-4dc3-9049-5e7b3fde52c0";
const PERIOD_START = "2026-11-30";
const PERIOD_END = "2026-12-15";
const PAYROLL_START = "2026-12-01";
const PAYROLL_END = "2026-12-15";
const SEED_TAG = "[SEED:NOV30_DEC15]";
const WEEK_STARTS = ["2026-11-30", "2026-12-07", "2026-12-14"] as const;

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

interface EmployeeRow {
  id: string;
  employee_number: string | null;
  employment_status: string | null;
  is_active: boolean | null;
  start_date: string | null;
  work_mode: string | null;
  work_location_id: string | null;
  shift_start: string | null;
  shift_end: string | null;
  work_days: string[] | null;
  daily_work_modes: Record<string, string> | null;
  reports_to: string | null;
  pay_basis: string | null;
  monthly_divisor: number | null;
  profile:
    | { first_name: string | null; last_name: string | null; email: string | null }
    | Array<{ first_name: string | null; last_name: string | null; email: string | null }>
    | null;
}

interface BranchRow {
  id: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  is_primary: boolean;
}

interface LeaveExceptionSpec {
  employeeNumber: string;
  leaveType: "sick" | "vacation";
  ledgerType: "SL" | "VL";
  startDate: string;
  endDate: string;
  totalDays: number;
  reason: string;
}

// ============================================================================
// Realistic Attendance Exception Scenarios (Nov 30 – Dec 15, 2026)
// ============================================================================

/**
 * Occasional Lates (2 employees)
 */
const LATE_EXCEPTIONS = new Map<string, Map<string, number>>([
  [
    "EMP-0167", // Joshua Lim (08:00–17:00)
    new Map([
      ["2026-12-03", 18], // 08:18 AM
      ["2026-12-10", 32], // 08:32 AM
    ]),
  ],
  [
    "EMP-0901", // Ramon Pascual (09:00–18:00)
    new Map([
      ["2026-12-02", 18], // 09:18 AM
      ["2026-12-09", 45], // 09:45 AM
    ]),
  ],
]);

/**
 * Isolated Unexcused Absences (1 employee) — no clock-in & no approved leave
 */
const ABSENT_EXCEPTIONS = new Map<string, Set<string>>([
  ["EMP-0905", new Set(["2026-12-07"])], // Paolo Villanueva
]);

/**
 * Approved Leaves (2 employees)
 */
const LEAVE_EXCEPTIONS: LeaveExceptionSpec[] = [
  {
    employeeNumber: "EMP-0161", // Mark Anthony Reyes
    leaveType: "sick",
    ledgerType: "SL",
    startDate: "2026-12-11",
    endDate: "2026-12-11",
    totalDays: 1,
    reason: `Fever and medical consultation ${SEED_TAG}`,
  },
  {
    employeeNumber: "EMP-0902", // Camille Soriano
    leaveType: "vacation",
    ledgerType: "VL",
    startDate: "2026-12-03",
    endDate: "2026-12-04",
    totalDays: 2,
    reason: `Pre-approved family out-of-town trip ${SEED_TAG}`,
  },
];

// ============================================================================
// Helpers
// ============================================================================

function getAdminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function getWorkdaysInRange(startIso: string, endIso: string): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${startIso}T00:00:00Z`);
  const end = new Date(`${endIso}T00:00:00Z`);
  while (cursor <= end) {
    const day = cursor.getUTCDay();
    if (day >= 1 && day <= 5) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function getShortDayName(dateIso: string): string {
  const dt = new Date(`${dateIso}T00:00:00Z`);
  return DAY_NAMES[dt.getUTCDay()] ?? "Mon";
}

function parseHmToMinutes(hm: string | null | undefined, fallbackMins: number): number {
  if (!hm) return fallbackMins;
  const [hStr, mStr] = hm.split(":");
  const h = Number.parseInt(hStr ?? "", 10);
  const m = Number.parseInt(mStr ?? "0", 10);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return fallbackMins;
  return h * 60 + m;
}

function minutesToHm(totalMins: number): string {
  const wrapped = ((totalMins % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function manilaIso(dateIso: string, hm: string): string {
  return `${dateIso}T${hm}:00+08:00`;
}

function deterministicJitter(seedStr: string, min: number, max: number): number {
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash * 31 + seedStr.charCodeAt(i)) | 0;
  }
  const span = max - min + 1;
  return min + (Math.abs(hash) % span);
}

function normalizeWorkMode(mode: string | null | undefined): "onsite" | "hybrid" | "remote" {
  const m = (mode ?? "onsite").trim().toLowerCase();
  if (m === "remote" || m === "wfh") return "remote";
  if (m === "hybrid") return "hybrid";
  return "onsite";
}

function normalizeDailyWorkModes(
  raw: Record<string, string> | null | undefined,
  workMode: "onsite" | "hybrid" | "remote"
): Record<string, "onsite" | "wfh" | "off"> {
  if (raw && Object.keys(raw).length > 0) {
    const out: Record<string, "onsite" | "wfh" | "off"> = {};
    for (const d of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
      const v = String(raw[d] ?? (d === "Sat" || d === "Sun" ? "off" : workMode === "remote" ? "wfh" : "onsite")).toLowerCase();
      out[d] = v === "wfh" || v === "remote" ? "wfh" : v === "off" ? "off" : "onsite";
    }
    return out;
  }
  const weekdayVal: "onsite" | "wfh" = workMode === "remote" ? "wfh" : "onsite";
  return {
    Mon: weekdayVal,
    Tue: weekdayVal,
    Wed: weekdayVal,
    Thu: weekdayVal,
    Fri: weekdayVal,
    Sat: "off",
    Sun: "off",
  };
}

// ============================================================================
// Cleanup (--cleanup or pre-seed reset)
// ============================================================================

async function cleanupSeededRecords(admin: SupabaseClient): Promise<void> {
  const { data: deletedLogs, error: delLogErr } = await admin
    .from("attendance_logs")
    .delete()
    .eq("tenant_id", SG_TENANT_ID)
    .gte("date", PERIOD_START)
    .lte("date", PERIOD_END)
    .eq("notes", SEED_TAG)
    .select("id");

  if (delLogErr) {
    throw new Error(`Failed to clean seeded attendance_logs: ${delLogErr.message}`);
  }

  const { data: sgEmps } = await admin
    .from("employees")
    .select("id")
    .eq("tenant_id", SG_TENANT_ID);
  const sgEmpIds = (sgEmps ?? []).map((e) => (e as { id: string }).id);

  let deletedLeaveCount = 0;
  if (sgEmpIds.length > 0) {
    const { data: deletedLeaves, error: delLeaveErr } = await admin
      .from("leave_requests")
      .delete()
      .in("employee_id", sgEmpIds)
      .ilike("reason", `%${SEED_TAG}%`)
      .select("id");

    if (delLeaveErr) {
      throw new Error(`Failed to clean seeded leave_requests: ${delLeaveErr.message}`);
    }
    deletedLeaveCount = deletedLeaves?.length ?? 0;
  }

  console.log(
    `🧹 Cleaned ${deletedLogs?.length ?? 0} seeded attendance_logs and ${deletedLeaveCount} seeded leave_requests.`
  );
}

// ============================================================================
// Main Seed Runner
// ============================================================================

async function runSeed(): Promise<void> {
  const admin = getAdminClient();

  if (process.argv.includes("--cleanup")) {
    await cleanupSeededRecords(admin);
    return;
  }

  console.log("🚀 Seeding Nov 30 – Dec 15, 2026 Schedules, Attendance & Leaves for SG Engineering...\n");

  // 1. Clean any prior [SEED:NOV30_DEC15] records for deterministic idempotency
  await cleanupSeededRecords(admin);

  // 2. Load active SG Engineering employees, HR admin, branches, remote residences, and holidays
  const [
    { data: rawEmployees, error: empErr },
    { data: hrProfile },
    { data: rawBranches },
    { data: rawResidences },
    { data: rawTenantHolidays },
  ] = await Promise.all([
    admin
      .from("employees")
      .select(
        "id, employee_number, employment_status, is_active, start_date, work_mode, work_location_id, shift_start, shift_end, work_days, daily_work_modes, reports_to, pay_basis, monthly_divisor, profile:profiles!profile_id(first_name, last_name, email)"
      )
      .eq("tenant_id", SG_TENANT_ID)
      .eq("employment_status", "active")
      .order("employee_number", { ascending: true }),
    admin
      .from("profiles")
      .select("id, email")
      .eq("tenant_id", SG_TENANT_ID)
      .in("role", ["hr_manager", "hr", "admin"])
      .order("hr_role", { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string; email: string }>(),
    admin
      .from("office_branches")
      .select("id, name, address, latitude, longitude, is_primary")
      .eq("tenant_id", SG_TENANT_ID),
    admin.from("employee_remote_residences").select("employee_id, address, latitude, longitude"),
    admin
      .from("tenant_holidays")
      .select("holiday_date, name, holiday_type")
      .eq("tenant_id", SG_TENANT_ID)
      .gte("holiday_date", PERIOD_START)
      .lte("holiday_date", PERIOD_END),
  ]);

  if (empErr) {
    throw new Error(`Failed to fetch SG Engineering employees: ${empErr.message}`);
  }

  const employees = (rawEmployees ?? []) as EmployeeRow[];
  const branches = (rawBranches ?? []) as BranchRow[];
  const branchById = new Map(branches.map((b) => [b.id, b]));
  const primaryBranch = branches.find((b) => b.is_primary) ?? branches[0] ?? null;

  const residenceByEmpId = new Map<
    string,
    { address: string | null; latitude: number; longitude: number }
  >();
  for (const r of rawResidences ?? []) {
    const row = r as { employee_id: string; address: string | null; latitude: number; longitude: number };
    residenceByEmpId.set(row.employee_id, row);
  }

  // Merge statutory PH holidays + tenant holidays for Nov 30 – Dec 15, 2026
  const holidayEntries: HolidayCalendarEntry[] = getPhilippineHolidaysForYear(2026).map((h) => ({
    date: h.date,
    name: h.name,
    category: h.category,
  }));
  for (const th of rawTenantHolidays ?? []) {
    const row = th as { holiday_date: string; name: string; holiday_type: string };
    holidayEntries.push({
      date: row.holiday_date,
      name: row.name,
      category:
        row.holiday_type === "REGULAR_HOLIDAY"
          ? "regular"
          : row.holiday_type === "DOUBLE_HOLIDAY"
            ? "double_regular"
            : row.holiday_type === "SPECIAL_WORKING"
              ? "special_working"
              : "special_non_working",
    });
  }

  // 3. Upsert published weekly schedules for all active employees across the 3 weeks
  for (const emp of employees) {
    const mode = normalizeWorkMode(emp.work_mode);
    const dailyModes = normalizeDailyWorkModes(emp.daily_work_modes, mode);
    const shiftStart = (emp.shift_start ?? "09:00:00").slice(0, 5);
    const shiftEnd = (emp.shift_end ?? "18:00:00").slice(0, 5);
    const location = mode === "remote" ? "remote" : mode === "hybrid" ? "hybrid" : "office";

    for (const weekStart of WEEK_STARTS) {
      const { error: schedErr } = await admin.from("schedules").upsert(
        {
          employee_id: emp.id,
          created_by: hrProfile?.id ?? null,
          week_start: weekStart,
          shift: "morning",
          shift_start: shiftStart,
          shift_end: shiftEnd,
          work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
          daily_work_modes: dailyModes,
          location,
          notes: `${mode.toUpperCase()} Mon–Fri ${shiftStart}–${shiftEnd}`,
          is_published: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "employee_id,week_start" }
      );
      if (schedErr) {
        throw new Error(`Failed to upsert schedule (${emp.employee_number}, ${weekStart}): ${schedErr.message}`);
      }
    }
  }
  console.log(`✓ Upserted published schedules for ${employees.length} active employees across 3 weeks.`);

  // 4. Upsert approved leave requests & ensure leave balances exist
  const empByNumber = new Map(
    employees
      .filter((e) => e.employee_number)
      .map((e) => [e.employee_number!, e])
  );

  const leaveDatesByEmpNumber = new Map<string, Set<string>>();

  for (const lv of LEAVE_EXCEPTIONS) {
    const emp = empByNumber.get(lv.employeeNumber);
    if (!emp) continue;

    // Ensure leave balance row exists for 2026
    await admin.from("employee_leave_balances").upsert(
      {
        tenant_id: SG_TENANT_ID,
        employee_id: emp.id,
        year: 2026,
        leave_type: lv.ledgerType,
        entitled_days: 12,
        used_days: lv.totalDays,
        pending_days: 0,
        eligibility: "day_1",
        is_active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "employee_id,year,leave_type" }
    );

    const { error: lvErr } = await admin.from("leave_requests").insert({
      employee_id: emp.id,
      leave_type: lv.leaveType,
      status: "approved",
      start_date: lv.startDate,
      end_date: lv.endDate,
      reason: lv.reason,
      supervisor_id: emp.reports_to ?? null,
      supervisor_action_at: `${lv.startDate}T08:00:00+08:00`,
      supervisor_remarks: "Approved by Team Lead.",
      hr_reviewer_id: hrProfile?.id ?? null,
      hr_action_at: `${lv.startDate}T08:30:00+08:00`,
      hr_remarks: "Approved with pay.",
      reviewed_by: hrProfile?.id ?? null,
      reviewed_at: `${lv.startDate}T08:30:00+08:00`,
    });
    if (lvErr) {
      throw new Error(`Failed to insert leave_request for ${lv.employeeNumber}: ${lvErr.message}`);
    }

    const dates = getWorkdaysInRange(lv.startDate, lv.endDate);
    leaveDatesByEmpNumber.set(lv.employeeNumber, new Set(dates));
  }
  console.log(`✓ Seeded ${LEAVE_EXCEPTIONS.length} approved leave requests.`);

  // 5. Fetch any pre-existing non-seed attendance_logs in Nov 30 – Dec 15 so we never duplicate a date
  const { data: existingLogs } = await admin
    .from("attendance_logs")
    .select("employee_id, date, is_late, late_minutes")
    .eq("tenant_id", SG_TENANT_ID)
    .gte("date", PERIOD_START)
    .lte("date", PERIOD_END);

  const existingDatesByEmpId = new Map<string, Set<string>>();
  for (const row of existingLogs ?? []) {
    const r = row as { employee_id: string; date: string };
    const set = existingDatesByEmpId.get(r.employee_id) ?? new Set<string>();
    set.add(r.date);
    existingDatesByEmpId.set(r.employee_id, set);
  }

  // 6. Seed attendance_logs + attendance_day_segments across Nov 30 – Dec 15, 2026
  const allWorkdays = getWorkdaysInRange(PERIOD_START, PERIOD_END);
  const summaryRows: Array<{
    EmpNo: string;
    Employee: string;
    StartDate: string;
    PresentDays: number;
    LateDays: string;
    AbsentDays: string;
    LeaveDays: string;
  }> = [];

  for (const emp of employees) {
    const empNo = emp.employee_number ?? emp.id.slice(0, 8);
    const prof = Array.isArray(emp.profile) ? emp.profile[0] : emp.profile;
    const fullName =
      [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() || empNo;
    const hireDate = emp.start_date ? emp.start_date.slice(0, 10) : "2025-01-01";

    const mode = normalizeWorkMode(emp.work_mode);
    const dailyModes = normalizeDailyWorkModes(emp.daily_work_modes, mode);
    const shiftStartHm = (emp.shift_start ?? "09:00:00").slice(0, 5);
    const shiftEndHm = (emp.shift_end ?? "18:00:00").slice(0, 5);
    const shiftStartMins = parseHmToMinutes(shiftStartHm, 540);
    const shiftEndMins = parseHmToMinutes(shiftEndHm, 1080);

    const branch =
      (emp.work_location_id ? branchById.get(emp.work_location_id) : null) ?? primaryBranch;
    const residence = residenceByEmpId.get(emp.id);

    const lateMap = LATE_EXCEPTIONS.get(empNo);
    const absentSet = ABSENT_EXCEPTIONS.get(empNo);
    const leaveSet = leaveDatesByEmpNumber.get(empNo);
    const existingSet = existingDatesByEmpId.get(emp.id) ?? new Set<string>();

    let presentCount = 0;
    const lateDetails: string[] = [];
    const absentDetails: string[] = [];
    const leaveDetails: string[] = [];

    for (const workDate of allWorkdays) {
      // Respect hire_date: never seed logs before employee start_date
      if (workDate < hireDate) {
        continue;
      }

      if (leaveSet?.has(workDate)) {
        leaveDetails.push(workDate.slice(5));
        continue;
      }

      if (absentSet?.has(workDate)) {
        absentDetails.push(workDate.slice(5));
        continue;
      }

      if (existingSet.has(workDate)) {
        presentCount += 1;
        continue;
      }

      const dayShort = getShortDayName(workDate);
      const effectiveMode: "onsite" | "wfh" =
        mode === "remote" || dailyModes[dayShort] === "wfh" ? "wfh" : "onsite";

      const lateMins = lateMap?.get(workDate) ?? 0;
      const isLate = lateMins > 0;
      const earlyOffset = isLate
        ? lateMins
        : -deterministicJitter(`${empNo}:${workDate}:in`, 3, 12);
      const outOffset = deterministicJitter(`${empNo}:${workDate}:out`, 1, 5);

      const clockInHm = minutesToHm(shiftStartMins + earlyOffset);
      const clockOutHm = minutesToHm(shiftEndMins + outOffset);

      const clockInIso = manilaIso(workDate, clockInHm);
      const clockOutIso = manilaIso(workDate, clockOutHm);
      const scheduledStartIso = manilaIso(workDate, shiftStartHm);
      const scheduledEndIso = manilaIso(workDate, shiftEndHm);

      const regularMins = Math.max(0, 480 - lateMins);
      const totalHours = Number((regularMins / 60).toFixed(2));

      const lat =
        effectiveMode === "wfh" && residence
          ? residence.latitude
          : branch?.latitude ?? 10.331554;
      const lng =
        effectiveMode === "wfh" && residence
          ? residence.longitude
          : branch?.longitude ?? 123.907939;

      const { data: insertedLog, error: logErr } = await admin
        .from("attendance_logs")
        .insert({
          tenant_id: SG_TENANT_ID,
          employee_id: emp.id,
          date: workDate,
          target_shift_date: workDate,
          clock_in: clockInIso,
          clock_out: clockOutIso,
          scheduled_start: scheduledStartIso,
          scheduled_end: scheduledEndIso,
          expected_start: scheduledStartIso,
          expected_end: scheduledEndIso,
          effective_work_start: clockInIso,
          effective_work_mode: effectiveMode,
          work_mode: effectiveMode,
          expected_work_mins: 480,
          expected_lunch_mins: 60,
          expected_break_count: 2,
          total_lunch_minutes: 60,
          total_break_minutes: 60,
          regular_work_minutes: regularMins,
          approved_ot_minutes: 0,
          unapproved_ot_minutes: 0,
          total_hours: totalHours,
          is_late: isLate,
          late_minutes: lateMins,
          status: isLate ? "late" : "present",
          attendance_status: isLate ? "late" : "present",
          zone_status: effectiveMode === "wfh" ? "remote_verified" : "onsite_verified",
          geofence_status: effectiveMode === "wfh" ? "not_required" : "in_zone",
          location_used:
            effectiveMode === "wfh"
              ? residence?.address ?? "Approved WFH Residence"
              : branch?.name ?? "IT Park Office",
          latitude: lat,
          longitude: lng,
          clock_in_lat: lat,
          clock_in_lng: lng,
          clock_out_lat: lat,
          clock_out_lng: lng,
          distance_meters: effectiveMode === "wfh" ? 0 : 15,
          pay_basis: emp.pay_basis ?? "monthly",
          monthly_divisor: emp.monthly_divisor ?? 261,
          shift_kind: "scheduled",
          review_status: "none",
          source: "hr_manual",
          notes: SEED_TAG,
        })
        .select("id")
        .single<{ id: string }>();

      if (logErr || !insertedLog) {
        throw new Error(
          `Failed to insert attendance_log (${empNo} on ${workDate}): ${logErr?.message}`
        );
      }

      const dayType = resolveDoleDayType(workDate, holidayEntries, false);

      const { error: segErr } = await admin.from("attendance_day_segments").upsert(
        {
          tenant_id: SG_TENANT_ID,
          attendance_log_id: insertedLog.id,
          employee_id: emp.id,
          segment_date: workDate,
          day_type: dayType,
          regular_mins: regularMins,
          approved_ot_mins: 0,
          unapproved_ot_mins: 0,
          nsd_regular_mins: 0,
          nsd_approved_ot_mins: 0,
          nsd_unapproved_ot_mins: 0,
        },
        { onConflict: "attendance_log_id,segment_date" }
      );
      if (segErr) {
        throw new Error(
          `Failed to upsert attendance_day_segment (${empNo} on ${workDate}): ${segErr.message}`
        );
      }

      presentCount += 1;
      if (isLate) {
        lateDetails.push(`${workDate.slice(5)} (+${lateMins}m)`);
      }
    }

    summaryRows.push({
      EmpNo: empNo,
      Employee: fullName,
      StartDate: hireDate,
      PresentDays: presentCount,
      LateDays: lateDetails.length > 0 ? lateDetails.join(", ") : "-",
      AbsentDays: absentDetails.length > 0 ? absentDetails.join(", ") : "-",
      LeaveDays: leaveDetails.length > 0 ? leaveDetails.join(", ") : "-",
    });
  }

  // 7. Ensure Dec 1–15, 2026 payroll period exists for SG Engineering
  const { data: existingPeriod } = await admin
    .from("payroll_periods")
    .select("id")
    .eq("tenant_id", SG_TENANT_ID)
    .eq("period_start", PAYROLL_START)
    .eq("period_end", PAYROLL_END)
    .maybeSingle<{ id: string }>();

  if (!existingPeriod) {
    const { error: ppErr } = await admin.from("payroll_periods").insert({
      tenant_id: SG_TENANT_ID,
      period_start: PAYROLL_START,
      period_end: PAYROLL_END,
      pay_date: PAYROLL_END,
      status: "draft",
      created_by: hrProfile?.id ?? null,
    });
    if (ppErr) {
      console.warn(`⚠️  Payroll period insert warning: ${ppErr.message}`);
    } else {
      console.log(`✓ Created draft payroll_period for ${PAYROLL_START} to ${PAYROLL_END}.`);
    }
  } else {
    console.log(`✓ Verified existing payroll_period for ${PAYROLL_START} to ${PAYROLL_END}.`);
  }

  console.log("\n==========================================================================");
  console.log("ATTENDANCE SEED SUMMARY — SG Engineering (Nov 30 – Dec 15, 2026 | 12 Workdays)");
  console.log("==========================================================================");
  console.table(summaryRows);
}

runSeed().catch((err) => {
  console.error("❌ Attendance seed failed:", err);
  process.exit(1);
});
