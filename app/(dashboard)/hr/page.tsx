import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Dashboard",
};
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { getHrSessionContext } from "@/lib/rbac/server";
import { HR_ROLE_LABELS, type HrSubRole } from "@/lib/rbac/permissions";
import { effectiveRole } from "@/lib/roles";
import { getHrJobScope } from "@/lib/hr-job-scope";
import { getJobPostingPositionsByProfileIds } from "@/lib/employee-position-server";
import { resolveEmployeeSourceOfTruth } from "@/lib/work-arrangement";
import HRDashboardView, {
  type PayrollBlockerItem,
  type PayrollRosterItem,
  type PayrollRunSummaryData,
  type PipelineStageCount,
  type TopCandidateMatch,
  type WorkforceHealthMetrics,
} from "./hr-dashboard-view";

export const dynamic = "force-dynamic";

type RawJobPosting = {
  id: string;
  title: string | null;
  created_by: string | null;
  is_published: boolean | null;
};

type RawApplication = {
  id: string;
  job_id: string;
  status: string | null;
  match_score: number | null;
  created_at: string | null;
  candidate:
    | {
        first_name: string | null;
        last_name: string | null;
        avatar_url: string | null;
        email: string | null;
      }
    | Array<{
        first_name: string | null;
        last_name: string | null;
        avatar_url: string | null;
        email: string | null;
      }>
    | null;
  job:
    | { id: string; title: string | null }
    | Array<{ id: string; title: string | null }>
    | null;
};

function mapTopCandidates(apps: RawApplication[], limit = 4): TopCandidateMatch[] {
  const excludedStatuses = new Set(["rejected", "withdrawn", "hired", "hire_confirmed"]);
  const activeApps = apps.filter(
    (app) => !excludedStatuses.has(String(app.status ?? "").toLowerCase())
  );

  return [...activeApps]
    .sort((a, b) => {
      const aScore = a.match_score !== null && a.match_score !== undefined ? Number(a.match_score) : -1;
      const bScore = b.match_score !== null && b.match_score !== undefined ? Number(b.match_score) : -1;
      if (bScore !== aScore) return bScore - aScore;
      return String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""));
    })
    .slice(0, limit)
    .map((app) => {
      const candidate = Array.isArray(app.candidate) ? app.candidate[0] : app.candidate;
      const job = Array.isArray(app.job) ? app.job[0] : app.job;
      const firstName = candidate?.first_name ?? "";
      const lastName = candidate?.last_name ?? "";
      const name =
        `${firstName} ${lastName}`.trim() ||
        candidate?.email?.split("@")[0] ||
        "Applicant";
      const jobTitle = job?.title ?? "Job Applicant";
      const matchScore =
        app.match_score !== null && app.match_score !== undefined
          ? Math.round(Number(app.match_score))
          : null;

      return {
        id: app.id,
        name,
        jobTitle,
        avatarUrl: candidate?.avatar_url ?? null,
        matchScore,
      };
    });
}

function buildPipelineStages(apps: RawApplication[]): PipelineStageCount[] {
  const counts = {
    applied: 0,
    screening: 0,
    interviewing: 0,
    offer: 0,
    hired: 0,
  };

  for (const app of apps) {
    const s = String(app.status ?? "applied").toLowerCase();
    if (["new", "applied", "draft", "submitted"].includes(s)) {
      counts.applied += 1;
    } else if (["new_screening", "screening", "under_review", "shortlisted"].includes(s)) {
      counts.screening += 1;
    } else if (
      [
        "hr_interview",
        "technical_interview",
        "interview",
        "interviewing",
        "interview_scheduled",
        "interviewed",
      ].includes(s)
    ) {
      counts.interviewing += 1;
    } else if (
      ["offer", "offer_sent", "negotiating", "offer_accepted", "pre_employment"].includes(s)
    ) {
      counts.offer += 1;
    } else if (["hired", "hire_confirmed"].includes(s)) {
      counts.hired += 1;
    }
  }

  return [
    { key: "applied", label: "Applied", count: counts.applied, tone: "indigo" },
    { key: "screening", label: "Screening", count: counts.screening, tone: "violet" },
    { key: "interviewing", label: "Interviewing", count: counts.interviewing, tone: "amber" },
    { key: "offer", label: "Offer", count: counts.offer, tone: "emerald" },
    { key: "hired", label: "Hired", count: counts.hired, tone: "emerald" },
  ];
}

export default async function HRDashboardPage() {
  const ctx = await getHrSessionContext();
  if (!ctx) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      redirect("/login");
    }
    const { data: prof } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle<{ role: string | null }>();
    const role = effectiveRole(prof?.role, user.user_metadata?.role as string | undefined);
    if (role === "employee") {
      redirect("/employee/dashboard");
    }
    redirect("/applicant/dashboard");
  }

  const supabase = await createClient();
  const admin = getAdminClient();

  const { data: profile } = await supabase
    .from("profiles")
    .select("first_name, last_name")
    .eq("id", ctx.id)
    .maybeSingle<{ first_name: string | null; last_name: string | null }>();

  const fullName = profile
    ? `${profile.first_name ?? ""} ${profile.last_name ?? ""}`.trim() || "HR Manager"
    : "HR Manager";

  const hrRole: HrSubRole = ctx.hr_role;
  const roleLabelText = HR_ROLE_LABELS[hrRole];

  const jobScope = await getHrJobScope(admin, ctx.id);
  const tenantId = jobScope.tenantId;

  // Fetch tenant employees (shared across admin/generalist & payroll)
  let employeesQuery = admin
    .from("employees")
    .select(
      "id, profile_id, job_title, work_mode, base_salary, salary, employment_status, profiles ( first_name, last_name )"
    )
    .order("created_at", { ascending: false });
  if (tenantId) {
    employeesQuery = employeesQuery.eq("tenant_id", tenantId);
  }
  const { data: employeeRows } = await employeesQuery;
  const tenantEmployees = (employeeRows ?? []) as Array<{
    id: string;
    profile_id: string | null;
    job_title: string | null;
    work_mode: string | null;
    base_salary: number | null;
    salary: number | null;
    employment_status: string | null;
    profiles:
      | { first_name: string | null; last_name: string | null }
      | Array<{ first_name: string | null; last_name: string | null }>
      | null;
  }>;
  const tenantEmployeeIds = tenantEmployees.map((e) => e.id);
  const empNameMap = new Map<string, string>();
  for (const emp of tenantEmployees) {
    const prof = Array.isArray(emp.profiles) ? emp.profiles[0] : emp.profiles;
    const name =
      [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() || "Employee";
    empNameMap.set(emp.id, name);
  }

  // Today boundaries
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  // ── Payroll Officer Dashboard Data ──────────────────────────────────────────
  if (hrRole === "payroll_officer") {
    const activeEmployees = tenantEmployees.filter(
      (e) => !e.employment_status || e.employment_status === "active"
    );
    const activePayrollHeadcount = activeEmployees.length;

    const activeProfileIds = Array.from(
      new Set(activeEmployees.map((e) => e.profile_id).filter((id): id is string => Boolean(id)))
    );
    const jobPostingByProfileId = await getJobPostingPositionsByProfileIds(activeProfileIds);

    const now = new Date();
    const monthStartIso = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

    let otQuery = admin
      .from("overtime_requests")
      .select("id, employee_id, work_date, start_time, end_time, overtime_type, status, created_at")
      .in("status", ["pending", "pending_hr", "pending_supervisor"])
      .order("created_at", { ascending: false })
      .limit(20);
    if (tenantId) {
      otQuery = otQuery.or(`tenant_id.eq.${tenantId},tenant_id.is.null`);
    }

    let utQuery = admin
      .from("undertime_requests")
      .select("id, employee_id, work_date, undertime_type, undertime_minutes, status, created_at")
      .in("status", ["pending", "pending_hr", "pending_supervisor"])
      .order("created_at", { ascending: false })
      .limit(20);
    if (tenantId) {
      utQuery = utQuery.eq("tenant_id", tenantId);
    }

    let corrQuery = admin
      .from("attendance_correction_requests")
      .select("id, employee_id, target_date, correction_type, status, created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(20);
    if (tenantId) {
      corrQuery = corrQuery.eq("tenant_id", tenantId);
    }

    let payslipsQuery = admin
      .from("payslips")
      .select("id, employee_id, payroll_period_id, gross_pay, net_pay, status, created_at, updated_at");
    if (tenantId && tenantEmployeeIds.length > 0) {
      payslipsQuery = payslipsQuery.in("employee_id", tenantEmployeeIds);
    }

    const [
      { data: pendingOtRows },
      { data: pendingUtRows },
      { data: pendingCorrRows },
      { data: payslipRows },
      { data: latestPeriod },
    ] = await Promise.all([
      otQuery,
      utQuery,
      corrQuery,
      tenantId && tenantEmployeeIds.length === 0 ? Promise.resolve({ data: [] }) : payslipsQuery,
      admin
        .from("payroll_periods")
        .select("id, period_start, period_end, pay_date, status")
        .order("period_start", { ascending: false })
        .limit(1)
        .maybeSingle<{
          id: string;
          period_start: string;
          period_end: string;
          pay_date: string;
          status: string;
        }>(),
    ]);

    const filteredOt = (pendingOtRows ?? []).filter(
      (r) => !tenantId || tenantEmployeeIds.includes(r.employee_id)
    );
    const filteredUt = (pendingUtRows ?? []).filter(
      (r) => !tenantId || tenantEmployeeIds.includes(r.employee_id)
    );
    const filteredCorr = (pendingCorrRows ?? []).filter(
      (r) => !tenantId || tenantEmployeeIds.includes(r.employee_id)
    );

    const pendingTimeBlockers = filteredOt.length + filteredUt.length + filteredCorr.length;

    const blockers: PayrollBlockerItem[] = [
      ...filteredOt.map((r) => ({
        id: `ot-${r.id}`,
        kind: "overtime" as const,
        employeeName: empNameMap.get(r.employee_id) ?? "Employee",
        dateLabel: r.work_date,
        detail: `${r.overtime_type === "rdot" ? "Rest Day OT" : "Overtime"} • ${String(r.start_time).slice(0, 5)}–${String(r.end_time).slice(0, 5)}`,
        status: r.status,
        href: "/hr/attendance",
      })),
      ...filteredUt.map((r) => ({
        id: `ut-${r.id}`,
        kind: "undertime" as const,
        employeeName: empNameMap.get(r.employee_id) ?? "Employee",
        dateLabel: r.work_date,
        detail: `Undertime • ${r.undertime_minutes ?? 0} mins`,
        status: r.status,
        href: "/hr/attendance",
      })),
      ...filteredCorr.map((r) => ({
        id: `corr-${r.id}`,
        kind: "correction" as const,
        employeeName: empNameMap.get(r.employee_id) ?? "Employee",
        dateLabel: r.target_date,
        detail: `Correction (${String(r.correction_type ?? "log").replace(/_/g, " ")})`,
        status: r.status,
        href: "/hr/attendance",
      })),
    ]
      .sort((a, b) => b.dateLabel.localeCompare(a.dateLabel))
      .slice(0, 8);

    const allPayslips = (payslipRows ?? []) as Array<{
      id: string;
      employee_id: string;
      payroll_period_id: string;
      gross_pay: number | null;
      net_pay: number | null;
      status: string;
      created_at: string | null;
      updated_at: string | null;
    }>;

    const draftPendingPayslips = allPayslips.filter(
      (p) => p.status === "draft" || p.status === "pending_approval"
    ).length;

    const releasedPayslipsThisMonth = allPayslips.filter((p) => {
      if (p.status !== "published" && p.status !== "paid") return false;
      const ts = p.updated_at || p.created_at || "";
      return ts >= monthStartIso;
    }).length;

    let payrollRunSummary: PayrollRunSummaryData | null = null;
    const periodSlipByEmployeeId = new Map<string, string>();
    if (latestPeriod) {
      const periodSlips = allPayslips.filter((p) => p.payroll_period_id === latestPeriod.id);
      for (const slip of periodSlips) {
        periodSlipByEmployeeId.set(slip.employee_id, slip.status);
      }
      const totalNet = periodSlips.reduce((sum, p) => sum + Number(p.net_pay ?? 0), 0);
      const totalGross = periodSlips.reduce((sum, p) => sum + Number(p.gross_pay ?? 0), 0);
      payrollRunSummary = {
        periodId: latestPeriod.id,
        periodStart: latestPeriod.period_start,
        periodEnd: latestPeriod.period_end,
        payDate: latestPeriod.pay_date,
        status: latestPeriod.status,
        payslipCount: periodSlips.length,
        totalGross,
        totalNet,
      };
    }

    const payrollRoster: PayrollRosterItem[] = activeEmployees.map((emp) => {
      const linkedJob = emp.profile_id ? jobPostingByProfileId[emp.profile_id] : undefined;
      const sourceOfTruth = resolveEmployeeSourceOfTruth({
        employee: { job_title: emp.job_title, work_mode: emp.work_mode },
        offer: linkedJob
          ? { job_title: linkedJob.offerTitle, work_setup: linkedJob.offerWorkSetup }
          : null,
        jobPosting: linkedJob
          ? {
              title: linkedJob.title,
              department: linkedJob.departmentName,
              work_setup: linkedJob.jobWorkSetup,
            }
          : null,
      });

      const rawSetup = sourceOfTruth.workSetup;
      const workSetupLabel: PayrollRosterItem["workSetupLabel"] =
        rawSetup === "hybrid" ? "Hybrid" : rawSetup === "remote" ? "WFH" : "Onsite";

      const slipStatus = periodSlipByEmployeeId.get(emp.id);
      const periodStatus: PayrollRosterItem["periodStatus"] =
        slipStatus === "paid" || slipStatus === "published"
          ? "Paid"
          : slipStatus === "draft" || slipStatus === "pending_approval"
            ? "Included in Draft"
            : "Pending Run";

      return {
        id: emp.id,
        name: empNameMap.get(emp.id) ?? "Employee",
        role: sourceOfTruth.position || emp.job_title || "Employee",
        workSetupLabel,
        monthlyBaseSalary: Number(emp.base_salary ?? emp.salary ?? 0),
        periodStatus,
      };
    });

    return (
      <HRDashboardView
        hrRole={hrRole}
        fullName={fullName}
        roleLabelText={roleLabelText}
        totalEmployees={activePayrollHeadcount}
        activeJobs={0}
        pendingLeaves={0}
        interviewsToday={0}
        topCandidates={[]}
        payrollMetrics={{
          activePayrollHeadcount,
          pendingTimeBlockers,
          draftPendingPayslips,
          releasedPayslipsThisMonth,
        }}
        payrollBlockers={blockers}
        payrollRoster={payrollRoster}
        payrollRunSummary={payrollRunSummary}
      />
    );
  }

  // ── Jobs + Applications + Interviews (Admin, Generalist, Recruiter) ─────────
  const { data: jobRows } = await admin
    .from("job_postings")
    .select("id, title, created_by, is_published")
    .or(jobScope.filter);

  const orgJobs = (jobRows ?? []) as RawJobPosting[];
  const scopedJobs =
    hrRole === "recruiter"
      ? orgJobs.filter((j) => j.created_by === ctx.id)
      : orgJobs;
  const scopedJobIds = scopedJobs.map((j) => j.id);
  const activeJobsCount = scopedJobs.filter((j) => Boolean(j.is_published)).length;

  const { data: rawApps } =
    scopedJobIds.length > 0
      ? await admin
          .from("job_applications")
          .select(
            `
            id,
            job_id,
            status,
            match_score,
            created_at,
            candidate:profiles ( first_name, last_name, avatar_url, email ),
            job:job_postings ( id, title )
          `
          )
          .in("job_id", scopedJobIds)
          .order("match_score", { ascending: false, nullsFirst: false })
          .order("created_at", { ascending: false })
      : { data: [] };

  const typedApps = (rawApps ?? []) as unknown as RawApplication[];
  const topCandidates = mapTopCandidates(typedApps, 4);

  // Interviews today (scoped to job_id when recruiter, or tenant jobs when available)
  let interviewsQuery = admin
    .from("interviews")
    .select("id", { count: "exact", head: true })
    .gte("scheduled_at", todayStart.toISOString())
    .lte("scheduled_at", todayEnd.toISOString());
  if (scopedJobIds.length > 0) {
    interviewsQuery = interviewsQuery.in("job_id", scopedJobIds);
  }

  if (hrRole === "recruiter") {
    const { count: interviewsToday } =
      scopedJobIds.length > 0 ? await interviewsQuery : { count: 0 };

    const pendingOffersCount = typedApps.filter((a) =>
      ["offer", "offer_sent", "negotiating"].includes(String(a.status ?? "").toLowerCase())
    ).length;

    const pipelineStages = buildPipelineStages(typedApps);

    return (
      <HRDashboardView
        hrRole={hrRole}
        fullName={fullName}
        roleLabelText={roleLabelText}
        totalEmployees={0}
        activeJobs={activeJobsCount}
        pendingLeaves={0}
        interviewsToday={interviewsToday ?? 0}
        topCandidates={topCandidates}
        recruiterMetrics={{
          myActiveJobs: activeJobsCount,
          totalApplicants: typedApps.length,
          interviewsToday: interviewsToday ?? 0,
          pendingOffers: pendingOffersCount,
        }}
        pipelineStages={pipelineStages}
      />
    );
  }

  // ── HR Admin & HR Generalist (including Workforce Health Index) ─────────────
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  let leavesQuery = admin
    .from("leave_requests")
    .select("id, status");
  if (tenantId && tenantEmployeeIds.length > 0) {
    leavesQuery = leavesQuery.in("employee_id", tenantEmployeeIds);
  }

  let attendanceLogsQuery = admin
    .from("attendance_logs")
    .select("id, late_minutes, zone_status")
    .gte("created_at", thirtyDaysAgo.toISOString())
    .limit(1000);
  if (tenantId) {
    attendanceLogsQuery = attendanceLogsQuery.eq("tenant_id", tenantId);
  }

  const scopedAppIds = typedApps.map((a) => a.id);
  const offersQuery =
    scopedAppIds.length > 0
      ? admin
          .from("job_offers")
          .select("id, status, accepted_at")
          .in("application_id", scopedAppIds)
      : Promise.resolve({ data: [] });

  const [
    { data: leaveRows },
    { count: interviewsToday },
    { data: attendanceRows },
    { data: offerRows },
  ] = await Promise.all([
    tenantId && tenantEmployeeIds.length === 0 ? Promise.resolve({ data: [] }) : leavesQuery,
    scopedJobIds.length > 0 ? interviewsQuery : Promise.resolve({ count: 0 }),
    attendanceLogsQuery,
    offersQuery,
  ]);

  const allLeaves = (leaveRows ?? []) as Array<{ id: string; status: string | null }>;
  const pendingLeaves = allLeaves.filter((l) =>
    ["pending", "pending_hr", "pending_supervisor"].includes(
      String(l.status ?? "").toLowerCase()
    )
  ).length;
  const approvedLeaves = allLeaves.filter(
    (l) => String(l.status ?? "").toLowerCase() === "approved"
  ).length;

  // 1. Active Retention Rate
  const activeEmpCount = tenantEmployees.filter((e) =>
    ["active", "onboarding", "on_leave", ""].includes(
      String(e.employment_status ?? "").toLowerCase()
    )
  ).length;
  const separatedEmpCount = tenantEmployees.filter((e) =>
    ["separated", "terminated", "inactive"].includes(
      String(e.employment_status ?? "").toLowerCase()
    )
  ).length;
  const retentionTotal = activeEmpCount + separatedEmpCount;
  const retentionPct =
    retentionTotal > 0 ? Math.round((activeEmpCount / retentionTotal) * 100) : null;

  // 2. Attendance Punctuality (30d)
  const attLogs = (attendanceRows ?? []) as Array<{
    id: string;
    late_minutes: number | null;
    zone_status: string | null;
  }>;
  const onTimeLogs = attLogs.filter(
    (l) => (l.late_minutes ?? 0) === 0 && l.zone_status !== "outside_zone"
  ).length;
  const punctualityPct =
    attLogs.length > 0 ? Math.round((onTimeLogs / attLogs.length) * 100) : null;

  // 3. Schedule & Leave Stability
  const reviewedLeaves = allLeaves.filter(
    (l) => !["cancelled"].includes(String(l.status ?? "").toLowerCase())
  );
  const leaveStabilityPct =
    reviewedLeaves.length > 0
      ? Math.round((approvedLeaves / reviewedLeaves.length) * 100)
      : activeEmpCount > 0
        ? 100
        : null;

  // 4. Hiring Velocity / Offer Acceptance
  const typedOffers = (offerRows ?? []) as Array<{
    id: string;
    status: string | null;
    accepted_at: string | null;
  }>;
  const signedOffers = typedOffers.filter(
    (o) => String(o.status ?? "").toLowerCase() === "accepted" || Boolean(o.accepted_at)
  ).length;
  const offerAcceptancePct =
    typedOffers.length > 0 ? Math.round((signedOffers / typedOffers.length) * 100) : null;

  const workforceHealth: WorkforceHealthMetrics = {
    retention: {
      percentage: retentionPct,
      detail:
        retentionTotal > 0
          ? `${activeEmpCount} active of ${retentionTotal} total headcount`
          : "No employee records yet",
    },
    punctuality: {
      percentage: punctualityPct,
      detail:
        attLogs.length > 0
          ? `${onTimeLogs} on-time & verified of ${attLogs.length} logs (30d)`
          : "No attendance logs in last 30 days",
    },
    leaveStability: {
      percentage: leaveStabilityPct,
      detail:
        reviewedLeaves.length > 0
          ? `${approvedLeaves} approved of ${reviewedLeaves.length} leave requests`
          : activeEmpCount > 0
            ? "Full team availability — 0 leave requests"
            : "No leave history yet",
    },
    offerAcceptance: {
      percentage: offerAcceptancePct,
      detail:
        typedOffers.length > 0
          ? `${signedOffers} accepted of ${typedOffers.length} issued offers`
          : "No offers issued yet",
    },
  };

  return (
    <HRDashboardView
      hrRole={hrRole}
      fullName={fullName}
      roleLabelText={roleLabelText}
      totalEmployees={tenantEmployees.length}
      activeJobs={activeJobsCount}
      pendingLeaves={pendingLeaves}
      interviewsToday={interviewsToday ?? 0}
      topCandidates={topCandidates}
      workforceHealth={workforceHealth}
    />
  );
}
