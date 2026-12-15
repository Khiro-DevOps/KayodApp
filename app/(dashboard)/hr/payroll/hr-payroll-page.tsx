import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import type { PayrollPeriod, Payslip, Employee, Profile } from "@/lib/types";
import {
  computeEmployeeDemoPayslip,
  type AttendanceDaySegmentRow,
  type HolidayCalendarEntry,
  type MonthlyDivisor,
} from "@/lib/payroll-calculator";
import { addDaysIso } from "@/lib/attendance/clock-in-engine";
import { fetchMergedHolidaysForTenantYears } from "@/lib/attendance/tenant-holidays-server";
import { resolveOfferCompensation, type OfferSalarySource } from "@/lib/offer-salary";
import { getJobPostingPositionsByProfileIds } from "@/lib/employee-position-server";
import { resolveEmployeeSourceOfTruth } from "@/lib/work-arrangement";
import { normalizeJobLevel } from "@/lib/workforce-hierarchy";
import HRPayrollClient, {
  type HydratedPayslipRow,
  type PeriodDirectoryItem,
  type PreRunRosterRow,
} from "./hr-payroll-client";

interface EmployeeWithProfile extends Employee {
  profiles: Profile;
}

function getInitials(first?: string | null, last?: string | null): string {
  const f = (first ?? "").trim().charAt(0).toUpperCase();
  const l = (last ?? "").trim().charAt(0).toUpperCase();
  return `${f}${l}` || "EM";
}

export default async function HRPayrollPage({
  selectedPeriodId,
  errorMessage,
}: {
  selectedPeriodId?: string;
  errorMessage?: string;
} = {}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const admin = getAdminClient();
  const { data: hrProfile } = await admin
    .from("profiles")
    .select("tenant_id")
    .eq("id", user.id)
    .maybeSingle<{ tenant_id?: string | null }>();
  const tenantId = hrProfile?.tenant_id ?? null;
  if (!tenantId) redirect("/dashboard");

  // Active employees, payroll periods, and departments strictly scoped to caller's tenant
  const [{ data: employees }, { data: periods }, { data: departments }] =
    await Promise.all([
      admin
        .from("employees")
        .select("*, profiles(first_name, last_name, email)")
        .eq("employment_status", "active")
        .eq("tenant_id", tenantId)
        .returns<EmployeeWithProfile[]>(),
      admin
        .from("payroll_periods")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("period_start", { ascending: false })
        .returns<PayrollPeriod[]>(),
      admin
        .from("departments")
        .select("id, name")
        .eq("tenant_id", tenantId)
        .returns<Array<{ id: string; name: string }>>(),
    ]);

  const deptNameById = new Map<string, string>();
  for (const d of departments ?? []) {
    deptNameById.set(d.id, d.name);
  }

  const activeEmployeeCount = employees?.length ?? 0;
  const payrollProfileIds = Array.from(
    new Set((employees ?? []).map((e) => e.profile_id).filter(Boolean))
  );
  const jobPostingByProfileId =
    await getJobPostingPositionsByProfileIds(payrollProfileIds);

  // Lightweight payslip counts across all periods
  const periodIds = (periods ?? []).map((p) => p.id);
  const slipCountByPeriod = new Map<string, number>();
  if (periodIds.length > 0) {
    const { data: allSlipsMeta } = await admin
      .from("payslips")
      .select("id, payroll_period_id")
      .eq("tenant_id", tenantId)
      .in("payroll_period_id", periodIds);
    for (const s of allSlipsMeta ?? []) {
      const pid = (s as { payroll_period_id?: string }).payroll_period_id;
      if (pid) {
        slipCountByPeriod.set(pid, (slipCountByPeriod.get(pid) ?? 0) + 1);
      }
    }
  }

  const periodDirectory: PeriodDirectoryItem[] = (periods ?? []).map((period) => ({
    period,
    payslipCount: slipCountByPeriod.get(period.id) ?? 0,
  }));

  // Resolve selected period: explicit URL periodId -> most recent pending_approval -> most recent draft -> latest period
  let reviewPeriod: PayrollPeriod | null = null;
  if (selectedPeriodId && periods) {
    reviewPeriod = periods.find((p) => p.id === selectedPeriodId) ?? null;
  }
  if (!reviewPeriod && periods && periods.length > 0) {
    reviewPeriod =
      periods.find((p) => p.status === "pending_approval") ??
      periods.find((p) => p.status === "draft") ??
      periods[0] ??
      null;
  }

  let reviewPayslips: Payslip[] = [];
  let preRunRoster: PreRunRosterRow[] = [];

  if (reviewPeriod) {
    const activeEmpList = employees ?? [];
    const empIds = activeEmpList.map((e) => e.id);
    const periodStartIso = String(reviewPeriod.period_start).slice(0, 10);
    const periodEndIso = String(reviewPeriod.period_end).slice(0, 10);
    const lookbackStart = addDaysIso(periodStartIso, -14);

    const periodYears = Array.from(
      new Set([
        Number.parseInt(lookbackStart.slice(0, 4), 10),
        Number.parseInt(periodStartIso.slice(0, 4), 10),
        Number.parseInt(periodEndIso.slice(0, 4), 10),
      ])
    ).filter((y) => Number.isFinite(y));

    const [
      { data: slips },
      { data: periodLogs },
      { data: periodLeaves },
      { data: periodOvertimes },
      { data: periodUndertimes },
      { data: periodSegmentsData },
      periodHolidays,
    ] = await Promise.all([
      admin
        .from("payslips")
        .select("*, employees(profiles(first_name, last_name))")
        .eq("payroll_period_id", reviewPeriod.id)
        .eq("tenant_id", tenantId)
        .returns<Payslip[]>(),
      empIds.length > 0
        ? admin
            .from("attendance_logs")
            .select(
              "employee_id, date, target_shift_date, clock_in, clock_out, late_minutes, undertime_minutes, night_diff_minutes, is_rest_day_work, overbreak_minutes, overlunch_minutes, total_lunch_minutes, total_break_minutes, expected_work_mins"
            )
            .eq("tenant_id", tenantId)
            .in("employee_id", empIds)
            .gte("clock_in", `${lookbackStart}T00:00:00+08:00`)
            .lte("clock_in", `${periodEndIso}T23:59:59.999+08:00`)
        : Promise.resolve({ data: [] }),
      empIds.length > 0
        ? admin
            .from("leave_requests")
            .select("employee_id, leave_type, start_date, end_date, status")
            .eq("tenant_id", tenantId)
            .in("employee_id", empIds)
            .eq("status", "approved")
            .lte("start_date", periodEndIso)
            .gte("end_date", lookbackStart)
        : Promise.resolve({ data: [] }),
      empIds.length > 0
        ? admin
            .from("overtime_requests")
            .select("employee_id, work_date, start_time, end_time, overtime_type")
            .eq("tenant_id", tenantId)
            .in("employee_id", empIds)
            .eq("status", "approved")
            .gte("work_date", periodStartIso)
            .lte("work_date", periodEndIso)
        : Promise.resolve({ data: [] }),
      empIds.length > 0
        ? admin
            .from("undertime_requests")
            .select(
              "employee_id, work_date, undertime_type, scheduled_out, requested_in, requested_out, undertime_minutes, deduction_mode, status"
            )
            .eq("tenant_id", tenantId)
            .in("employee_id", empIds)
            .eq("status", "approved")
            .gte("work_date", periodStartIso)
            .lte("work_date", periodEndIso)
        : Promise.resolve({ data: [] }),
      empIds.length > 0
        ? admin
            .from("attendance_day_segments")
            .select(
              "employee_id, segment_date, day_type, regular_mins, approved_ot_mins, unapproved_ot_mins, nsd_regular_mins, nsd_approved_ot_mins, nsd_unapproved_ot_mins"
            )
            .eq("tenant_id", tenantId)
            .in("employee_id", empIds)
            .gte("segment_date", lookbackStart)
            .lte("segment_date", periodEndIso)
        : Promise.resolve({ data: [] }),
      fetchMergedHolidaysForTenantYears(tenantId, periodYears, admin) as Promise<
        HolidayCalendarEntry[]
      >,
    ]);
    reviewPayslips = slips ?? [];

    const offerIds = activeEmpList
      .map((e) => (e as { job_offer_id?: string | null }).job_offer_id)
      .filter((id): id is string => Boolean(id));
    const appIds = activeEmpList
      .map((e) => (e as { application_id?: string | null }).application_id)
      .filter((id): id is string => Boolean(id));

    const offerById = new Map<string, OfferSalarySource>();
    const offerByAppId = new Map<string, OfferSalarySource>();

    if (offerIds.length > 0) {
      const { data: offersById } = await admin
        .from("job_offers")
        .select("id, application_id, salary, financial_package, job_metadata, metadata")
        .in("id", offerIds);
      for (const row of offersById ?? []) {
        offerById.set(row.id, row as OfferSalarySource);
        if (row.application_id && !offerByAppId.has(row.application_id)) {
          offerByAppId.set(row.application_id, row as OfferSalarySource);
        }
      }
    }
    if (appIds.length > 0) {
      const { data: offersByApp } = await admin
        .from("job_offers")
        .select("id, application_id, salary, financial_package, job_metadata, metadata")
        .in("application_id", appIds)
        .order("created_at", { ascending: false });
      for (const row of offersByApp ?? []) {
        if (row.application_id && !offerByAppId.has(row.application_id)) {
          offerByAppId.set(row.application_id, row as OfferSalarySource);
        }
      }
    }

    const validDivisors: readonly MonthlyDivisor[] = [365, 313, 309, 261, 257];

    preRunRoster = activeEmpList.map((emp) => {
      const empRec = emp as unknown as {
        id: string;
        profile_id?: string | null;
        department_id?: string | null;
        job_title?: string | null;
        job_level?: string | null;
        base_salary?: number | null;
        salary?: number | null;
        start_date?: string | null;
        hire_date?: string | null;
        pay_basis?: string | null;
        monthly_divisor?: number | null;
        pay_frequency?: string | null;
        shift_start?: string | null;
        shift_end?: string | null;
        work_days?: string[] | null;
        monthly_allowance?: number | string | null;
        attendance_incentive?: number | string | null;
        job_offer_id?: string | null;
        application_id?: string | null;
        profiles?: { first_name?: string | null; last_name?: string | null } | null;
      };
      const baseSalary = Number(empRec.base_salary ?? empRec.salary ?? 0);
      const linkedOffer =
        (empRec.job_offer_id ? offerById.get(empRec.job_offer_id) : undefined) ??
        (empRec.application_id ? offerByAppId.get(empRec.application_id) : undefined) ??
        null;
      const comp = resolveOfferCompensation(linkedOffer, null, baseSalary);
      const contractMonthlyAllowance =
        empRec.monthly_allowance !== null &&
        empRec.monthly_allowance !== undefined &&
        Number(empRec.monthly_allowance) > 0
          ? Number(empRec.monthly_allowance)
          : comp.monthlyAllowance;
      const contractAttendanceIncentive =
        empRec.attendance_incentive !== null &&
        empRec.attendance_incentive !== undefined &&
        Number(empRec.attendance_incentive) > 0
          ? Number(empRec.attendance_incentive)
          : comp.attendanceIncentive;

      const contractIncentives =
        comp.itemizedIncentives.length > 0
          ? comp.itemizedIncentives.map((item) => ({
              label: item.label,
              amount: item.amount,
              type:
                item.key === "attendance_incentive"
                  ? ("attendance" as const)
                  : ("performance" as const),
            }))
          : contractAttendanceIncentive > 0
            ? [
                {
                  label: "Perfect Attendance Incentive",
                  amount: contractAttendanceIncentive,
                  type: "attendance" as const,
                },
              ]
            : [];

      const empSegments = ((periodSegmentsData ?? []) as Array<
        AttendanceDaySegmentRow & { employee_id: string }
      >).filter((s) => s.employee_id === empRec.id);
      const empDivisor = validDivisors.includes(empRec.monthly_divisor as MonthlyDivisor)
        ? (empRec.monthly_divisor as MonthlyDivisor)
        : undefined;

      const computed = computeEmployeeDemoPayslip({
        monthlyBaseSalary: baseSalary,
        payBasis: empRec.pay_basis === "daily" ? "daily" : "monthly",
        monthlyDivisor: empDivisor,
        payFrequency: empRec.pay_frequency,
        periodStart: reviewPeriod.period_start,
        periodEnd: reviewPeriod.period_end,
        startDate: empRec.start_date ?? empRec.hire_date ?? null,
        shiftStart: empRec.shift_start,
        shiftEnd: empRec.shift_end,
        workDays: Array.isArray(empRec.work_days) ? empRec.work_days : null,
        attendanceLogs: (periodLogs ?? []).filter((l) => l.employee_id === empRec.id),
        daySegments: empSegments.length > 0 ? empSegments : undefined,
        holidays: periodHolidays.length > 0 ? periodHolidays : undefined,
        approvedLeaves: (periodLeaves ?? []).filter((lr) => lr.employee_id === empRec.id),
        approvedOvertimes: (periodOvertimes ?? []).filter((ot) => ot.employee_id === empRec.id),
        approvedUndertimes: (periodUndertimes ?? []).filter((ut) => ut.employee_id === empRec.id),
        contractMonthlyAllowance,
        contractAttendanceIncentive,
        contractAllowances: comp.itemizedAllowances,
        contractIncentives,
      });

      const name =
        [empRec.profiles?.first_name, empRec.profiles?.last_name]
          .filter(Boolean)
          .join(" ")
          .trim() || "Employee";

      const allowancesLabel =
        comp.itemizedAllowances.length > 0
          ? comp.itemizedAllowances
              .map((a) => `${a.label} ₱${a.amount.toLocaleString()}`)
              .join(", ")
          : contractMonthlyAllowance > 0
            ? `₱${contractMonthlyAllowance.toLocaleString()}/mo`
            : "None";

      const incentivesLabel =
        contractIncentives.length > 0
          ? contractIncentives
              .map((i) => `${i.label} ₱${i.amount.toLocaleString()}`)
              .join(", ")
          : "None";

      const linkedJob = empRec.profile_id
        ? jobPostingByProfileId[empRec.profile_id]
        : undefined;
      const sourceOfTruth = resolveEmployeeSourceOfTruth({
        employee: { job_title: empRec.job_title },
        offer: linkedJob ? { job_title: linkedJob.offerTitle } : null,
        jobPosting: linkedJob ? { title: linkedJob.title } : null,
      });
      const resolvedDepartment =
        (empRec.department_id ? deptNameById.get(empRec.department_id) : null) ??
        sourceOfTruth.department;

      return {
        employeeId: empRec.id,
        name,
        initials: getInitials(empRec.profiles?.first_name, empRec.profiles?.last_name),
        role: sourceOfTruth.position,
        department: resolvedDepartment,
        jobLevel: normalizeJobLevel(empRec.job_level),
        baseSalary,
        allowancesLabel,
        incentivesLabel,
        otHours: computed.breakdown.eligibleOtHours,
        nightDiffHours: computed.breakdown.nightDiffHours,
        lateMinutes: computed.breakdown.totalLateMinutes,
        overbreakMinutes: computed.breakdown.totalOverbreakMinutes,
        absentDays: computed.breakdown.unexcusedAbsentDays,
        isProrated: computed.breakdown.isProrated,
        projectedGross: computed.gross_pay,
        projectedDeductions: computed.total_deductions,
        projectedNet: computed.net_pay,
      };
    });
  }

  const rosterByEmpId = new Map(preRunRoster.map((r) => [r.employeeId, r]));

  const hydratedPayslips: HydratedPayslipRow[] = reviewPayslips.map((slip) => {
    const empJoin = (
      slip as unknown as {
        employees?: { profiles?: { first_name?: string | null; last_name?: string | null } };
      }
    ).employees;
    const roster = rosterByEmpId.get(slip.employee_id);
    const employeeName =
      roster?.name ||
      [empJoin?.profiles?.first_name, empJoin?.profiles?.last_name]
        .filter(Boolean)
        .join(" ")
        .trim() ||
      "Employee";

    return {
      slip,
      employeeName,
      initials:
        roster?.initials ||
        getInitials(empJoin?.profiles?.first_name, empJoin?.profiles?.last_name),
      role: roster?.role || "Employee",
      department: roster?.department || "",
      jobLevel: roster?.jobLevel ?? "staff",
      otHours: roster?.otHours ?? 0,
      nightDiffHours: roster?.nightDiffHours ?? 0,
      lateMinutes: roster?.lateMinutes ?? 0,
      overbreakMinutes: roster?.overbreakMinutes ?? 0,
      absentDays: roster?.absentDays ?? 0,
      isProrated: roster?.isProrated ?? false,
    };
  });

  const totalPeriods = periods?.length ?? 0;
  const draftOrPendingSlipsCount = reviewPayslips.filter(
    (s) => s.status === "draft" || s.status === "pending_approval"
  ).length;
  const publishedOrPaidSlipsCount = reviewPayslips.filter((s) => {
    const st = String(s.status);
    return st === "published" || st === "paid" || st === "approved";
  }).length;

  return (
    <HRPayrollClient
      activeEmployeeCount={activeEmployeeCount}
      totalPeriods={totalPeriods}
      draftOrPendingSlipsCount={draftOrPendingSlipsCount}
      publishedOrPaidSlipsCount={publishedOrPaidSlipsCount}
      periods={periodDirectory}
      reviewPeriod={reviewPeriod}
      reviewPayslips={hydratedPayslips}
      preRunRoster={preRunRoster}
      errorMessage={errorMessage}
    />
  );
}
