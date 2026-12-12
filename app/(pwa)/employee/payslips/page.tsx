import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Payslips",
};
import { getCachedEmployee, getCachedProfile, getCachedUser } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import EmployeePayslipsClient from "./employee-payslips-client";
import { getJobPostingPositionForProfile } from "@/lib/employee-position-server";
import { resolveEmployeeSourceOfTruth } from "@/lib/work-arrangement";
import type { EmployeePayslip } from "@/lib/types";

export default async function EmployeePayslipsPage() {
  const admin = getAdminClient();
  const user = await getCachedUser();

  if (!user) redirect("/login");

  // Deduplicated profile + employee lookup + linked job in parallel
  const [profile, employee, linkedJob] = await Promise.all([
    getCachedProfile(user.id),
    getCachedEmployee(user.id),
    getJobPostingPositionForProfile(user.id),
  ]);

  if (!employee) {
    redirect("/applicant/dashboard");
  }

  // Fetch tenant company name and published/paid payslips in parallel
  const [tenantRes, payslipsRes] = await Promise.all([
    employee.tenant_id
      ? admin
          .from("tenants")
          .select("name")
          .eq("id", employee.tenant_id)
          .maybeSingle<{ name?: string | null }>()
      : Promise.resolve({ data: null }),
    admin
      .from("payslips")
      .select("*, payroll_periods(period_start, period_end, pay_date)")
      .eq("employee_id", employee.id)
      .in("status", ["published", "paid"])
      .order("created_at", { ascending: false }),
  ]);

  const companyName = tenantRes.data?.name || "Kayod Corporation";
  const rawPayslips = payslipsRes.data ?? [];
  const payslips: EmployeePayslip[] = rawPayslips.map((p: any) => {
    const period = Array.isArray(p.payroll_periods) ? p.payroll_periods[0] : p.payroll_periods;
    const basicPay = Number(p.basic_pay || 0);
    const allowances = Number(p.allowances || 0);
    const overtimePay = Number(p.overtime_pay || 0);
    const bonuses = Number(p.bonuses || 0);
    const sss = Number(p.sss_contribution ?? p.sss_deduction ?? 0);
    const philhealth = Number(p.philhealth_contrib ?? p.philhealth_deduction ?? 0);
    const pagibig = Number(p.pagibig_contrib ?? p.pagibig_deduction ?? 0);
    const tax = Number(p.withholding_tax || 0);
    const other = Number(p.other_deductions || 0);
    const computedGross = basicPay + allowances + overtimePay + bonuses;
    const computedDeductions = sss + philhealth + pagibig + tax + other;
    const grossPay = Number(p.gross_pay ?? computedGross);
    const totalDeductions = Number(p.total_deductions ?? computedDeductions);
    const netPay = Number(p.net_pay ?? (grossPay - totalDeductions));

    return {
      ...p,
      payroll_period_start: period?.period_start ?? p.payroll_period_start ?? "",
      payroll_period_end: period?.period_end ?? p.payroll_period_end ?? "",
      pay_date: period?.pay_date ?? p.pay_date ?? p.created_at ?? "",
      gross_pay: grossPay,
      basic_pay: basicPay,
      allowances,
      overtime_pay: overtimePay,
      sss_deduction: sss,
      philhealth_deduction: philhealth,
      pagibig_deduction: pagibig,
      withholding_tax: tax,
      other_deductions: other,
      total_deductions: totalDeductions,
      net_pay: netPay,
    };
  });

  payslips.sort((a, b) => new Date(b.pay_date || b.created_at).getTime() - new Date(a.pay_date || a.created_at).getTime());

  const employeeName = profile
    ? `${profile.first_name ?? ""} ${profile.last_name ?? ""}`.trim() || "Employee"
    : "Employee";
  const employeeIdNumber = employee.employee_number ?? "N/A";
  const jobTitle = resolveEmployeeSourceOfTruth({
    employee: { job_title: employee.job_title },
    offer: linkedJob ? { job_title: linkedJob.offerTitle } : null,
    jobPosting: linkedJob ? { title: linkedJob.title } : null,
  }).position;

  return (
    <EmployeePayslipsClient
      payslips={payslips}
      employeeName={employeeName}
      employeeIdNumber={employeeIdNumber}
      jobTitle={jobTitle}
      companyName={companyName}
    />
  );
}
