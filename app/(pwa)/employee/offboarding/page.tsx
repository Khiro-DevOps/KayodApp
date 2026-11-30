import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import PageContainer from "@/components/ui/page-container";
import {
  getDefaultResignationLastDay,
  type ClearanceItemStatus,
  type FinalPayBreakdown,
  type OffboardingStatus,
  type SeparationType,
} from "@/lib/offboarding-calculations";
import EmployeeOffboardingClient from "./employee-offboarding-client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Resignation & Offboarding | Kayod",
  description:
    "Submit a formal signed voluntary resignation, track exit clearance, and download your Certificate of Employment and Final Pay summary.",
};

export interface EmployeeOffboardingCaseData {
  id: string;
  separationType: SeparationType;
  status: OffboardingStatus;
  noticeSubmittedAt: string;
  lastWorkingDay: string;
  earlyReleaseRequested: boolean;
  earlyReleaseApproved: boolean | null;
  resignationReason: string | null;
  resignationLetterPdfPath: string | null;
  resignationLetterHash: string | null;
  resignationSignedAt: string | null;
  finalPayDueDate: string;
  finalPayBreakdown: FinalPayBreakdown | null;
  finalPayPdfPath: string | null;
  coePdfPath: string | null;
  coeIncludeCompensation: boolean;
  completedAt: string | null;
  clearanceItems: Array<{
    id: string;
    department: string;
    itemTitle: string;
    status: ClearanceItemStatus;
    remarks: string | null;
    clearedAt: string | null;
  }>;
}

export default async function EmployeeOffboardingPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const admin = getAdminClient();
  const { data: employee } = await admin
    .from("employees")
    .select(
      `
      id, tenant_id, employment_status, job_title, employee_number, start_date,
      departments(name),
      profiles(first_name, last_name)
    `
    )
    .eq("profile_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!employee) {
    redirect("/applicant/dashboard");
  }

  const emp = employee as Record<string, unknown>;
  const profRaw = Array.isArray(emp.profiles) ? emp.profiles[0] : emp.profiles;
  const prof = (profRaw ?? {}) as { first_name?: string | null; last_name?: string | null };
  const deptRaw = Array.isArray(emp.departments) ? emp.departments[0] : emp.departments;
  const dept = (deptRaw ?? {}) as { name?: string | null };

  const employeeName =
    [prof.first_name, prof.last_name].filter(Boolean).join(" ").trim() || "Employee";
  const employeePosition = (emp.job_title as string | null) || "Employee";
  const employeeDepartment = dept.name ?? "General";
  const employeeNumber = (emp.employee_number as string | null) ?? null;
  const tenantId = (emp.tenant_id as string | null) ?? null;

  let companyName = "Kayod Corporation";
  if (tenantId) {
    const { data: tenant } = await admin
      .from("tenants")
      .select("name")
      .eq("id", tenantId)
      .maybeSingle<{ name?: string | null }>();
    if (tenant?.name) companyName = tenant.name;
  }

  const { data: rawCases } = await admin
    .from("offboarding_cases")
    .select(
      `
      *,
      clearance_items:offboarding_clearance_items(
        id, department, item_title, status, remarks, cleared_at
      )
    `
    )
    .eq("employee_id", String(emp.id))
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(1);

  const raw = rawCases?.[0] as Record<string, unknown> | undefined;
  const activeCase: EmployeeOffboardingCaseData | null = raw
    ? {
        id: String(raw.id),
        separationType: String(raw.separation_type) as SeparationType,
        status: String(raw.status) as OffboardingStatus,
        noticeSubmittedAt: String(raw.notice_submitted_at),
        lastWorkingDay: String(raw.last_working_day),
        earlyReleaseRequested: Boolean(raw.early_release_requested),
        earlyReleaseApproved:
          typeof raw.early_release_approved === "boolean"
            ? raw.early_release_approved
            : null,
        resignationReason: (raw.resignation_reason as string | null) ?? null,
        resignationLetterPdfPath: (raw.resignation_letter_pdf_path as string | null) ?? null,
        resignationLetterHash: (raw.resignation_letter_hash as string | null) ?? null,
        resignationSignedAt: (raw.resignation_signed_at as string | null) ?? null,
        finalPayDueDate: String(raw.final_pay_due_date),
        finalPayBreakdown: (raw.final_pay_breakdown as FinalPayBreakdown | null) ?? null,
        finalPayPdfPath: (raw.final_pay_pdf_path as string | null) ?? null,
        coePdfPath: (raw.coe_pdf_path as string | null) ?? null,
        coeIncludeCompensation: Boolean(raw.coe_include_compensation),
        completedAt: (raw.completed_at as string | null) ?? null,
        clearanceItems: Array.isArray(raw.clearance_items)
          ? (raw.clearance_items as Array<Record<string, unknown>>).map((item) => ({
              id: String(item.id),
              department: String(item.department),
              itemTitle: String(item.item_title),
              status: String(item.status) as ClearanceItemStatus,
              remarks: (item.remarks as string | null) ?? null,
              clearedAt: (item.cleared_at as string | null) ?? null,
            }))
          : [],
      }
    : null;

  return (
    <PageContainer>
      <EmployeeOffboardingClient
        companyName={companyName}
        employeeName={employeeName}
        employeePosition={employeePosition}
        employeeDepartment={employeeDepartment}
        employeeNumber={employeeNumber}
        isSeparated={emp.employment_status === "separated"}
        defaultLastWorkingDay={getDefaultResignationLastDay()}
        activeCase={activeCase}
      />
    </PageContainer>
  );
}
