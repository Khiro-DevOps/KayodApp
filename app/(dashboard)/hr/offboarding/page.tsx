import { getAdminClient } from "@/lib/supabase/admin";
import { requireHrPermission } from "@/lib/rbac/server";
import type {
  ClearanceDepartment,
  ClearanceItemStatus,
  FinalPayBreakdown,
  OffboardingStatus,
  SeparationType,
} from "@/lib/offboarding-calculations";
import HrOffboardingClient from "./offboarding-client";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata = {
  title: "Offboarding & Final Pay | Kayod HR",
  description:
    "Manage employee resignations, terminations, departmental exit clearances, DOLE 30-day final pay, and COE generation.",
};

export interface HrClearanceItemRow {
  id: string;
  offboardingCaseId: string;
  department: ClearanceDepartment | string;
  itemTitle: string;
  status: ClearanceItemStatus;
  remarks: string | null;
  clearedAt: string | null;
}

export interface HrOffboardingCaseRow {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeNumber: string | null;
  employeeEmail: string | null;
  jobTitle: string;
  department: string;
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
  tlAcknowledgedAt: string | null;
  tlProposedLastDay: string | null;
  tlNotes: string | null;
  escalatedAt: string | null;
  accountability: {
    pendingLeavesAndUndertime: number;
    futureShiftsPastLwd: number;
    openIncidentReports: number;
  };
  incidentReportId: string | null;
  finalPayDueDate: string;
  finalPayBreakdown: FinalPayBreakdown | null;
  finalPayPdfPath: string | null;
  coePdfPath: string | null;
  coeIncludeCompensation: boolean;
  completedAt: string | null;
  defaultMonthlySalary: number;
  defaultYtdBasic: number;
  defaultSilDays: number;
  clearanceItems: HrClearanceItemRow[];
}

export default async function HrOffboardingPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const ctx = await requireHrPermission("workforce:view");
  const resolvedParams = searchParams ? await searchParams : {};
  const initialCaseId =
    typeof resolvedParams.case === "string" ? resolvedParams.case : null;

  const admin = getAdminClient();
  const tenantId = ctx.tenant_id;

  let casesQuery = admin
    .from("offboarding_cases")
    .select(
      `
      *,
      employee:employees!employee_id(
        id,
        employee_number,
        job_title,
        base_salary,
        salary,
        department:departments!department_id(name),
        profile:profiles!profile_id(first_name, last_name, email)
      ),
      clearance_items:offboarding_clearance_items(
        id,
        offboarding_case_id,
        department,
        item_title,
        status,
        remarks,
        cleared_at
      )
    `
    )
    .order("created_at", { ascending: false });

  if (tenantId) {
    casesQuery = casesQuery.eq("tenant_id", tenantId);
  }

  const { data: rawCases } = await casesQuery;

  const employeeIds = Array.from(
    new Set(
      (rawCases ?? [])
        .map((c) => String((c as { employee_id?: string }).employee_id ?? ""))
        .filter(Boolean)
    )
  );

  const currentYear = new Date().getFullYear();
  const silRemainingByEmpId = new Map<string, number>();
  const ytdBasicByEmpId = new Map<string, number>();
  const pendingLeaveByEmpId = new Map<string, number>();
  const pendingUndertimeByEmpId = new Map<string, number>();
  const futureScheduleWeeksByEmpId = new Map<string, string[]>();
  const openIrByEmpId = new Map<string, number>();

  if (employeeIds.length > 0) {
    const [
      { data: silRows },
      { data: payslipRows },
      { data: leaveRows },
      { data: undertimeRows },
      { data: scheduleRows },
      { data: irRows },
    ] = await Promise.all([
      admin
        .from("employee_leave_balances")
        .select("employee_id, entitled_days, used_days, pending_days")
        .in("employee_id", employeeIds)
        .eq("year", currentYear)
        .eq("leave_type", "SIL")
        .eq("is_active", true),
      admin
        .from("payslips")
        .select("employee_id, basic_pay, created_at")
        .in("employee_id", employeeIds)
        .gte("created_at", `${currentYear}-01-01T00:00:00Z`),
      admin
        .from("leave_requests")
        .select("employee_id")
        .in("employee_id", employeeIds)
        .in("status", ["pending", "pending_supervisor", "pending_hr"]),
      admin
        .from("undertime_requests")
        .select("employee_id")
        .in("employee_id", employeeIds)
        .in("status", ["pending", "pending_supervisor", "pending_hr"]),
      admin
        .from("schedules")
        .select("employee_id, week_start")
        .in("employee_id", employeeIds)
        .eq("is_published", true),
      admin
        .from("incident_reports")
        .select("employee_id")
        .in("employee_id", employeeIds)
        .not("status", "in", '("resolved","dismissed")'),
    ]);

    for (const row of silRows ?? []) {
      const r = row as {
        employee_id: string;
        entitled_days: number;
        used_days: number;
        pending_days: number;
      };
      const rem = Math.max(
        0,
        Number(r.entitled_days || 0) - Number(r.used_days || 0) - Number(r.pending_days || 0)
      );
      silRemainingByEmpId.set(r.employee_id, rem);
    }

    for (const row of payslipRows ?? []) {
      const r = row as { employee_id: string; basic_pay: number };
      const prev = ytdBasicByEmpId.get(r.employee_id) ?? 0;
      ytdBasicByEmpId.set(r.employee_id, prev + Number(r.basic_pay || 0));
    }

    for (const row of leaveRows ?? []) {
      const id = String((row as { employee_id: string }).employee_id);
      pendingLeaveByEmpId.set(id, (pendingLeaveByEmpId.get(id) ?? 0) + 1);
    }

    for (const row of undertimeRows ?? []) {
      const id = String((row as { employee_id: string }).employee_id);
      pendingUndertimeByEmpId.set(id, (pendingUndertimeByEmpId.get(id) ?? 0) + 1);
    }

    for (const row of scheduleRows ?? []) {
      const r = row as { employee_id: string; week_start: string };
      const list = futureScheduleWeeksByEmpId.get(r.employee_id) ?? [];
      list.push(r.week_start);
      futureScheduleWeeksByEmpId.set(r.employee_id, list);
    }

    for (const row of irRows ?? []) {
      const id = String((row as { employee_id: string }).employee_id);
      openIrByEmpId.set(id, (openIrByEmpId.get(id) ?? 0) + 1);
    }
  }

  const cases: HrOffboardingCaseRow[] = (rawCases ?? []).map((raw) => {
    const r = raw as Record<string, unknown>;
    const emp = Array.isArray(r.employee) ? r.employee[0] : r.employee;
    const empObj = (emp ?? {}) as Record<string, unknown>;
    const prof = Array.isArray(empObj.profile) ? empObj.profile[0] : empObj.profile;
    const profObj = (prof ?? {}) as Record<string, unknown>;
    const dept = Array.isArray(empObj.department)
      ? empObj.department[0]
      : empObj.department;
    const deptObj = (dept ?? {}) as Record<string, unknown>;

    const empId = String(r.employee_id);
    const employeeName =
      [profObj.first_name, profObj.last_name]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .join(" ") || "Employee";

    const itemsRaw = Array.isArray(r.clearance_items)
      ? (r.clearance_items as Array<Record<string, unknown>>)
      : [];

    const defaultMonthlySalary = Number(empObj.base_salary ?? empObj.salary ?? 0) || 0;

    return {
      id: String(r.id),
      employeeId: empId,
      employeeName,
      employeeNumber: (empObj.employee_number as string | null) ?? null,
      employeeEmail: (profObj.email as string | null) ?? null,
      jobTitle: (empObj.job_title as string | null) ?? "Employee",
      department: (deptObj.name as string | null) ?? "General",
      separationType: String(r.separation_type) as SeparationType,
      status: String(r.status) as OffboardingStatus,
      noticeSubmittedAt: String(r.notice_submitted_at),
      lastWorkingDay: String(r.last_working_day),
      earlyReleaseRequested: Boolean(r.early_release_requested),
      earlyReleaseApproved:
        typeof r.early_release_approved === "boolean" ? r.early_release_approved : null,
      resignationReason: (r.resignation_reason as string | null) ?? null,
      resignationLetterPdfPath: (r.resignation_letter_pdf_path as string | null) ?? null,
      resignationLetterHash: (r.resignation_letter_hash as string | null) ?? null,
      resignationSignedAt: (r.resignation_signed_at as string | null) ?? null,
      tlAcknowledgedAt: (r.tl_acknowledged_at as string | null) ?? null,
      tlProposedLastDay: (r.tl_proposed_last_day as string | null) ?? null,
      tlNotes: (r.tl_notes as string | null) ?? null,
      escalatedAt: (r.escalated_at as string | null) ?? null,
      accountability: {
        pendingLeavesAndUndertime:
          (pendingLeaveByEmpId.get(empId) ?? 0) +
          (pendingUndertimeByEmpId.get(empId) ?? 0),
        futureShiftsPastLwd: (futureScheduleWeeksByEmpId.get(empId) ?? []).filter(
          (ws) => ws > String(r.last_working_day)
        ).length,
        openIncidentReports: openIrByEmpId.get(empId) ?? 0,
      },
      incidentReportId: (r.incident_report_id as string | null) ?? null,
      finalPayDueDate: String(r.final_pay_due_date),
      finalPayBreakdown: (r.final_pay_breakdown as FinalPayBreakdown | null) ?? null,
      finalPayPdfPath: (r.final_pay_pdf_path as string | null) ?? null,
      coePdfPath: (r.coe_pdf_path as string | null) ?? null,
      coeIncludeCompensation: Boolean(r.coe_include_compensation),
      completedAt: (r.completed_at as string | null) ?? null,
      defaultMonthlySalary,
      defaultYtdBasic: ytdBasicByEmpId.get(empId) ?? defaultMonthlySalary,
      defaultSilDays: silRemainingByEmpId.get(empId) ?? 0,
      clearanceItems: itemsRaw.map((item) => ({
        id: String(item.id),
        offboardingCaseId: String(item.offboarding_case_id),
        department: String(item.department),
        itemTitle: String(item.item_title),
        status: String(item.status) as ClearanceItemStatus,
        remarks: (item.remarks as string | null) ?? null,
        clearedAt: (item.cleared_at as string | null) ?? null,
      })),
    };
  });

  return <HrOffboardingClient initialCases={cases} initialCaseId={initialCaseId} />;
}
