"use server";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { sendNotification } from "@/lib/notifications";
import {
  computeEmployeeDemoPayslip,
  type AttendanceDaySegmentRow,
  type HolidayCalendarEntry,
  type MonthlyDivisor,
} from "@/lib/payroll-calculator";
import { fetchMergedHolidaysForTenantYears } from "@/lib/attendance/tenant-holidays-server";
import { resolveOfferCompensation, type OfferSalarySource } from "@/lib/offer-salary";
import { canHr } from "@/lib/rbac/permissions";
import { getHrSessionContext } from "@/lib/rbac/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

async function verifyHR(
  _user: { id: string; user_metadata?: Record<string, unknown>; raw_user_meta_data?: Record<string, unknown> }
) {
  const ctx = await getHrSessionContext();
  if (!ctx) return false;
  return canHr(ctx.hr_role, "payroll:manage", ctx.is_tenant_owner);
}

export async function createPayrollPeriod(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!await verifyHR(user)) redirect("/dashboard");

  const periodStart = String(formData.get("period_start") ?? "").trim();
  const periodEnd   = String(formData.get("period_end") ?? "").trim();
  const payDate     = String(formData.get("pay_date") ?? "").trim();

  if (!periodStart || !periodEnd || !payDate) {
    redirect("/hr/payslips?error=All+period+dates+are+required");
  }

  const admin = getAdminClient();
  const { data: insertedPeriod, error } = await admin
    .from("payroll_periods")
    .insert({
      period_start: periodStart,
      period_end:   periodEnd,
      pay_date:     payDate,
      status:       "draft",
      created_by:   user.id,
    })
    .select("id")
    .maybeSingle();

  if (error) redirect(`/hr/payslips?error=${encodeURIComponent(error.message)}`);

  revalidatePath("/hr/payroll");
  revalidatePath("/hr/payslips");
  redirect(insertedPeriod?.id ? `/hr/payslips?periodId=${insertedPeriod.id}` : "/hr/payslips");
}

export async function generatePayslips(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!await verifyHR(user)) redirect("/dashboard");

  const periodId = String(formData.get("period_id") ?? "").trim();
  if (!periodId) redirect("/hr/payslips?error=Missing+payroll+period+ID");

  const customAllowances = Math.max(0, Number(formData.get("allowances") ?? 0) || 0);
  const customBonuses = Math.max(0, Number(formData.get("bonuses") ?? 0) || 0);
  const customOtherDeductions = Math.max(0, Number(formData.get("other_deductions") ?? 0) || 0);
  const customRemarks = String(formData.get("remarks") ?? "").trim();
  const simulateFullMonth =
    formData.get("simulate_full_month") === "on" ||
    formData.get("simulate_full_month") === "true";

  const admin = getAdminClient();
  const { data: hrProfile } = await admin
    .from("profiles")
    .select("tenant_id")
    .eq("id", user.id)
    .maybeSingle<{ tenant_id?: string | null }>();
  const tenantId = hrProfile?.tenant_id ?? null;

  // 1. Get the period dates
  const { data: period, error: periodError } = await admin
    .from("payroll_periods")
    .select("period_start, period_end")
    .eq("id", periodId)
    .single();

  if (periodError || !period) {
    const msg = periodError?.message ?? "Period not found";
    redirect(`/hr/payslips?periodId=${periodId}&error=${encodeURIComponent(msg)}`);
  }

  // 2. Get all active employees (select * so optional compensation columns are included if present)
  let employeesQuery = admin
    .from("employees")
    .select("*")
    .eq("employment_status", "active");
  if (tenantId) {
    employeesQuery = employeesQuery.eq("tenant_id", tenantId);
  }
  const { data: employees, error: employeesError } = await employeesQuery;

  if (employeesError) {
    redirect(`/hr/payslips?periodId=${periodId}&error=${encodeURIComponent(employeesError.message)}`);
  }

  if (!employees || employees.length === 0) {
    redirect(`/hr/payslips?periodId=${periodId}&error=No+active+employees+found`);
  }

  // 2b. Batch-fetch linked job_offers for any employee missing direct allowance/incentive columns
  const offerIds = employees
    .map((e) => (e as { job_offer_id?: string | null }).job_offer_id)
    .filter((id): id is string => Boolean(id));
  const appIds = employees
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

  // 3. Get attendance_logs and approved leave_requests for this period
  const { data: attendanceLogs } = await admin
    .from("attendance_logs")
    .select(
      "employee_id, date, clock_in, clock_out, late_minutes, undertime_minutes, night_diff_minutes, is_rest_day_work, overbreak_minutes, total_lunch_minutes, total_break_minutes"
    )
    .gte("clock_in", `${period.period_start}T00:00:00Z`)
    .lte("clock_in", `${period.period_end}T23:59:59Z`);

  const empIds = employees.map((e) => e.id);
  const [
    { data: approvedLeaves },
    { data: approvedOvertimes },
    { data: approvedUndertimes },
    { data: daySegmentsData },
  ] = await Promise.all([
    admin
      .from("leave_requests")
      .select("employee_id, leave_type, start_date, end_date, status")
      .in("employee_id", empIds)
      .eq("status", "approved")
      .lte("start_date", period.period_end)
      .gte("end_date", period.period_start),
    admin
      .from("overtime_requests")
      .select("employee_id, work_date, start_time, end_time, overtime_type")
      .in("employee_id", empIds)
      .eq("status", "approved")
      .gte("work_date", period.period_start)
      .lte("work_date", period.period_end),
    admin
      .from("undertime_requests")
      .select(
        "employee_id, work_date, undertime_type, scheduled_out, requested_in, requested_out, undertime_minutes, deduction_mode, status"
      )
      .in("employee_id", empIds)
      .eq("status", "approved")
      .gte("work_date", period.period_start)
      .lte("work_date", period.period_end),
    admin
      .from("attendance_day_segments")
      .select(
        "employee_id, segment_date, day_type, regular_mins, approved_ot_mins, unapproved_ot_mins, nsd_regular_mins, nsd_approved_ot_mins, nsd_unapproved_ot_mins"
      )
      .in("employee_id", empIds)
      .gte("segment_date", period.period_start)
      .lte("segment_date", period.period_end),
  ]);

  const periodYears = Array.from(
    new Set([
      Number.parseInt(String(period.period_start).slice(0, 4), 10),
      Number.parseInt(String(period.period_end).slice(0, 4), 10),
    ])
  ).filter((y) => Number.isFinite(y));
  const periodHolidays: HolidayCalendarEntry[] = await fetchMergedHolidaysForTenantYears(
    tenantId,
    periodYears,
    admin
  );

  // 3b. Protect already-published or paid payslips from being overwritten
  const { data: existingLockedSlips } = await admin
    .from("payslips")
    .select("employee_id, status")
    .eq("payroll_period_id", periodId)
    .in("status", ["published", "paid"]);

  const protectedEmployeeIds = new Set(
    (existingLockedSlips ?? []).map((row) => row.employee_id)
  );

  // 4. Build payslips matching exact public.payslips columns in supabase/schema.sql
  const targetEmployees = employees.filter((emp) => !protectedEmployeeIds.has(emp.id));
  const payslips = targetEmployees.map((emp) => {
    const monthlySalary = Number(emp.base_salary ?? emp.salary ?? 0);
    const empRecord = emp as {
      start_date?: string | null;
      hire_date?: string | null;
      pay_basis?: string | null;
      monthly_divisor?: number | null;
      monthly_allowance?: number | string | null;
      attendance_incentive?: number | string | null;
      job_offer_id?: string | null;
      application_id?: string | null;
    };
    const linkedOffer =
      (empRecord.job_offer_id ? offerById.get(empRecord.job_offer_id) : undefined) ??
      (empRecord.application_id ? offerByAppId.get(empRecord.application_id) : undefined) ??
      null;
    const resolvedOfferComp = resolveOfferCompensation(linkedOffer, null, monthlySalary);

    const contractMonthlyAllowance =
      empRecord.monthly_allowance !== null &&
      empRecord.monthly_allowance !== undefined &&
      Number.isFinite(Number(empRecord.monthly_allowance)) &&
      Number(empRecord.monthly_allowance) > 0
        ? Math.max(0, Number(empRecord.monthly_allowance))
        : resolvedOfferComp.monthlyAllowance;

    const contractAttendanceIncentive =
      empRecord.attendance_incentive !== null &&
      empRecord.attendance_incentive !== undefined &&
      Number.isFinite(Number(empRecord.attendance_incentive)) &&
      Number(empRecord.attendance_incentive) > 0
        ? Math.max(0, Number(empRecord.attendance_incentive))
        : resolvedOfferComp.attendanceIncentive;

    const contractIncentives =
      resolvedOfferComp.itemizedIncentives.length > 0
        ? resolvedOfferComp.itemizedIncentives.map((item) => ({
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

    const empLogs = (attendanceLogs ?? []).filter((l) => l.employee_id === emp.id);
    const empLeaves = (approvedLeaves ?? []).filter((lr) => lr.employee_id === emp.id);
    const empOvertimes = (approvedOvertimes ?? []).filter((ot) => ot.employee_id === emp.id);
    const empUndertimes = (approvedUndertimes ?? []).filter((ut) => ut.employee_id === emp.id);
    const empSegments = ((daySegmentsData ?? []) as Array<
      AttendanceDaySegmentRow & { employee_id: string }
    >).filter((s) => s.employee_id === emp.id);
    const validDivisors: readonly MonthlyDivisor[] = [365, 313, 309, 261, 257];
    const empDivisor = validDivisors.includes(empRecord.monthly_divisor as MonthlyDivisor)
      ? (empRecord.monthly_divisor as MonthlyDivisor)
      : undefined;

    const computed = computeEmployeeDemoPayslip({
      monthlyBaseSalary: monthlySalary,
      payBasis: empRecord.pay_basis === "daily" ? "daily" : "monthly",
      monthlyDivisor: empDivisor,
      payFrequency: emp.pay_frequency,
      periodStart: period.period_start,
      periodEnd: period.period_end,
      startDate: empRecord.start_date ?? empRecord.hire_date ?? null,
      shiftStart: emp.shift_start,
      shiftEnd: emp.shift_end,
      workDays: Array.isArray(emp.work_days) ? (emp.work_days as string[]) : null,
      attendanceLogs: empLogs,
      daySegments: empSegments.length > 0 ? empSegments : undefined,
      holidays: empSegments.length > 0 || empDivisor ? periodHolidays : undefined,
      approvedLeaves: empLeaves,
      approvedOvertimes: empOvertimes,
      approvedUndertimes: empUndertimes,
      contractMonthlyAllowance,
      contractAttendanceIncentive,
      contractAllowances: resolvedOfferComp.itemizedAllowances,
      contractIncentives,
      allowances: customAllowances,
      hrBonuses: customBonuses,
      hrOtherDeductions: customOtherDeductions,
      customRemarks,
      simulateFullMonth,
    });

    return {
      payroll_period_id:  periodId,
      employee_id:        emp.id,
      basic_pay:          computed.basic_pay,
      overtime_pay:       computed.overtime_pay,
      allowances:         computed.allowances,
      bonuses:            computed.bonuses,
      sss_contribution:   computed.sss_contribution,
      philhealth_contrib: computed.philhealth_contrib,
      pagibig_contrib:    computed.pagibig_contrib,
      withholding_tax:    computed.withholding_tax,
      other_deductions:   computed.other_deductions,
      status:             "draft",
      remarks:            computed.remarks,
    };
  });

  // 5. Delete existing draft / pending_approval payslips for this period before inserting fresh rows
  // (Never delete already-published or paid payslips)
  const { error: deleteError } = await admin
    .from("payslips")
    .delete()
    .eq("payroll_period_id", periodId)
    .in("status", ["draft", "pending_approval"]);

  if (deleteError) {
    redirect(`/hr/payslips?periodId=${periodId}&error=${encodeURIComponent(deleteError.message)}`);
  }

  if (payslips.length > 0) {
    const { error: insertError } = await admin.from("payslips").insert(payslips);
    if (insertError) {
      redirect(`/hr/payslips?periodId=${periodId}&error=${encodeURIComponent(insertError.message)}`);
    }
  }

  // 6. Advance period status to pending_approval
  const { error: periodUpdateError } = await admin
    .from("payroll_periods")
    .update({ status: "pending_approval" })
    .eq("id", periodId);

  if (periodUpdateError) {
    redirect(`/hr/payslips?periodId=${periodId}&error=${encodeURIComponent(periodUpdateError.message)}`);
  }

  revalidatePath("/hr/payroll");
  revalidatePath("/hr/payslips");
  redirect(`/hr/payslips?periodId=${periodId}`);
}

export async function approvePayroll(input: FormData | string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!await verifyHR(user)) redirect("/dashboard");

  const periodId = typeof input === "string"
    ? input.trim()
    : String(input.get("period_id") ?? "").trim();

  if (!periodId) {
    redirect("/hr/payslips?error=Missing+payroll+period+ID");
  }

  const admin = getAdminClient();

  // Update payslips to "published" (fallback to "paid" if DB enum payroll_status rejects "published")
  let { error: slipsUpdateError } = await admin
    .from("payslips")
    .update({ status: "published" })
    .eq("payroll_period_id", periodId);

  if (slipsUpdateError) {
    const fallback = await admin
      .from("payslips")
      .update({ status: "paid" })
      .eq("payroll_period_id", periodId);
    slipsUpdateError = fallback.error;
  }

  if (slipsUpdateError) {
    redirect(`/hr/payslips?periodId=${periodId}&error=${encodeURIComponent(slipsUpdateError.message)}`);
  }

  const { error: periodUpdateError } = await admin
    .from("payroll_periods")
    .update({ status: "approved", approved_by: user.id })
    .eq("id", periodId);

  if (periodUpdateError) {
    redirect(`/hr/payslips?periodId=${periodId}&error=${encodeURIComponent(periodUpdateError.message)}`);
  }

  // Notify each paid employee
  try {
    const { data: period } = await admin
      .from("payroll_periods")
      .select("period_start, period_end")
      .eq("id", periodId)
      .maybeSingle();

    const { data: slips } = await admin
      .from("payslips")
      .select("employee_id, employees(profile_id)")
      .eq("payroll_period_id", periodId);

    const periodLabel = period
      ? `${period.period_start} to ${period.period_end}`
      : "recent pay period";

    const profileIds = Array.from(
      new Set(
        (slips ?? [])
          .map((s) => {
            const emp = Array.isArray(s.employees) ? s.employees[0] : s.employees;
            return (emp as { profile_id?: string | null } | null)?.profile_id ?? null;
          })
          .filter((id): id is string => Boolean(id))
      )
    );

    await Promise.all(
      profileIds.map((recipientId) =>
        sendNotification({
          recipientId,
          senderId: user.id,
          type: "payroll_processed",
          title: "New Payslip Available",
          body: `Your payslip for ${periodLabel} has been published.`,
          actionUrl: "/employee/payslips",
          actionName: "approvePayroll",
        })
      )
    );
  } catch (notifyErr) {
    console.error("approvePayroll: failed to notify employees:", notifyErr);
  }

  revalidatePath("/hr/payroll");
  revalidatePath("/hr/payslips");
  revalidatePath("/employee/payslips");
  redirect(`/hr/payslips?periodId=${periodId}`);
}

export async function publishSinglePayslip(input: FormData | string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!await verifyHR(user)) redirect("/dashboard");

  const payslipId = typeof input === "string"
    ? input.trim()
    : String(input.get("payslip_id") ?? "").trim();

  if (!payslipId) {
    if (typeof input === "string") return { success: false, error: "Missing payslip id" };
    redirect("/hr/payslips?error=Missing+payslip+id");
  }

  const admin = getAdminClient();
  let { error: updateError } = await admin
    .from("payslips")
    .update({ status: "published" })
    .eq("id", payslipId);

  if (updateError) {
    const fallback = await admin
      .from("payslips")
      .update({ status: "paid" })
      .eq("id", payslipId);
    updateError = fallback.error;
  }

  if (updateError) {
    if (typeof input === "string") return { success: false, error: updateError.message };
    redirect(`/hr/payslips?error=${encodeURIComponent(updateError.message)}`);
  }

  let periodIdForRedirect: string | null = null;
  try {
    const { data: slip } = await admin
      .from("payslips")
      .select("id, payroll_period_id, employees(profile_id), payroll_periods(period_start, period_end)")
      .eq("id", payslipId)
      .maybeSingle();

    periodIdForRedirect = slip?.payroll_period_id ?? null;
    const emp = Array.isArray(slip?.employees) ? slip?.employees[0] : slip?.employees;
    const recipientId = (emp as { profile_id?: string | null } | null)?.profile_id ?? null;
    const period = Array.isArray(slip?.payroll_periods)
      ? slip?.payroll_periods[0]
      : slip?.payroll_periods;
    const periodLabel = period
      ? `${(period as { period_start: string; period_end: string }).period_start} to ${(period as { period_start: string; period_end: string }).period_end}`
      : "recent pay period";

    if (recipientId) {
      await sendNotification({
        recipientId,
        senderId: user.id,
        type: "payroll_processed",
        title: "New Payslip Available",
        body: `Your payslip for ${periodLabel} has been published.`,
        actionUrl: "/employee/payslips",
        actionName: "publishSinglePayslip",
      });
    }
  } catch (notifyErr) {
    console.error("publishSinglePayslip: failed to notify employee:", notifyErr);
  }

  revalidatePath("/hr/payroll");
  revalidatePath("/hr/payslips");
  revalidatePath("/employee/payslips");
  if (typeof input === "string") {
    return { success: true };
  }
  redirect(periodIdForRedirect ? `/hr/payslips?periodId=${periodIdForRedirect}` : "/hr/payslips");
}

export async function rejectPayroll(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!await verifyHR(user)) redirect("/dashboard");

  const periodId = String(formData.get("period_id") ?? "").trim();
  if (!periodId) redirect("/hr/payslips?error=Missing+payroll+period+ID");

  const admin = getAdminClient();

  const { error: periodErr } = await admin
    .from("payroll_periods")
    .update({ status: "draft" })
    .eq("id", periodId);

  if (periodErr) {
    redirect(`/hr/payslips?periodId=${periodId}&error=${encodeURIComponent(periodErr.message)}`);
  }

  const { error: deleteErr } = await admin
    .from("payslips")
    .delete()
    .eq("payroll_period_id", periodId);

  if (deleteErr) {
    redirect(`/hr/payslips?periodId=${periodId}&error=${encodeURIComponent(deleteErr.message)}`);
  }

  revalidatePath("/hr/payroll");
  revalidatePath("/hr/payslips");
  redirect(`/hr/payslips?periodId=${periodId}`);
}