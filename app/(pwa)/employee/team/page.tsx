import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import PageContainer from "@/components/ui/page-container";
import { PortalHeroBanner, PortalHeroStatTile } from "@/components/pwa/PortalHeroBanner";
import { normalizeJobLevel } from "@/lib/workforce-hierarchy";
import {
  resolveDailyWorkModel,
  type DailyWorkModel,
} from "@/lib/work-arrangement";
import {
  DAYS_FULL,
  normalizeDaysToFull,
  parseHybridScheduleNotes,
} from "@/lib/hybrid-schedule";
import TeamHubClient, {
  type SupervisorFiledIncident,
  type TeamApprovalItem,
  type TeamDirectReport,
  type TeamGeofenceExceptionItem,
  type TeamLiveShiftStatus,
} from "./team-hub-client";
import type { SupervisorUndertimeItem } from "@/components/undertime/SupervisorUndertimeQueue";
import type { SupervisorTechnicalInterviewItem } from "@/components/interviews/SupervisorTechnicalInterviewsCard";
import type { TeamOffboardingCaseItem } from "@/components/offboarding/TeamOffboardingPanel";
import type { ClearanceItemStatus, OffboardingStatus, SeparationType } from "@/lib/offboarding-calculations";
import type { TechnicalScorecardRecord } from "@/lib/technical-interviews";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata = {
  title: "My Team",
  description: "View your direct reports, today's work mode, and team schedule",
};

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "E";
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
}

function normalizeWorkMode(workMode?: string | null): "onsite" | "hybrid" | "wfh" {
  const raw = (workMode || "onsite").trim().toLowerCase();
  if (raw === "hybrid") return "hybrid";
  if (raw === "wfh" || raw === "remote") return "wfh";
  return "onsite";
}

export default async function EmployeeTeamPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const initialTab =
    resolvedSearchParams?.tab === "interviews"
      ? "interviews"
      : resolvedSearchParams?.tab === "offboarding"
        ? "offboarding"
        : "roster";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const admin = getAdminClient();

  const { data: myEmployee, error: myEmployeeError } = await admin
    .from("employees")
    .select("id, tenant_id, job_title, job_level")
    .eq("profile_id", user.id)
    .eq("employment_status", "active")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{
      id: string;
      tenant_id: string | null;
      job_title?: string | null;
      job_level?: string | null;
    }>();

  if (myEmployeeError) {
    console.error("EmployeeTeamPage myEmployee query error:", myEmployeeError);
  }

  if (!myEmployee) {
    const { data: separatedCheck } = await admin
      .from("employees")
      .select("id")
      .eq("profile_id", user.id)
      .eq("employment_status", "separated")
      .limit(1)
      .maybeSingle();
    if (separatedCheck) {
      redirect("/employee/offboarding");
    }
  }

  if (!myEmployee) {
    redirect("/employee/dashboard");
  }

  let directReportsRaw: unknown[] | null = null;
  let directReportsError: { message: string } | null = null;

  let primaryEmpQuery = admin
    .from("employees")
    .select(
      `id, employee_number, job_title, job_level, work_mode, shift_start, shift_end, work_days, hybrid_onsite_days, daily_work_modes, job_offer_id, employment_status, department_id, department:departments!department_id(name), profile:profiles!profile_id(first_name, last_name, email)`,
    )
    .eq("reports_to", myEmployee.id)
    .eq("employment_status", "active");
  if (myEmployee.tenant_id) {
    primaryEmpQuery = primaryEmpQuery.eq("tenant_id", myEmployee.tenant_id);
  }
  const primaryEmpRes = await primaryEmpQuery;

  if (primaryEmpRes.error && /daily_work_modes/i.test(primaryEmpRes.error.message)) {
    let fallbackEmpQuery = admin
      .from("employees")
      .select(
        `id, employee_number, job_title, job_level, work_mode, shift_start, shift_end, work_days, hybrid_onsite_days, job_offer_id, employment_status, department_id, department:departments!department_id(name), profile:profiles!profile_id(first_name, last_name, email)`,
      )
      .eq("reports_to", myEmployee.id)
      .eq("employment_status", "active");
    if (myEmployee.tenant_id) {
      fallbackEmpQuery = fallbackEmpQuery.eq("tenant_id", myEmployee.tenant_id);
    }
    const fallbackEmpRes = await fallbackEmpQuery;
    directReportsRaw = fallbackEmpRes.data;
    directReportsError = fallbackEmpRes.error;
  } else {
    directReportsRaw = primaryEmpRes.data;
    directReportsError = primaryEmpRes.error;
  }

  if (directReportsError) {
    console.error("EmployeeTeamPage directReports query error:", directReportsError);
  }

  const todayPht = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });

  const directReportIds = (directReportsRaw ?? []).map(
    (row) => (row as { id: string }).id,
  );

  const overrideByEmpId = new Map<
    string,
    { override_mode: "onsite" | "wfh"; reason: string }
  >();
  const latestScheduleByEmpId = new Map<
    string,
    {
      shift_start?: string | null;
      shift_end?: string | null;
      work_days?: string[] | null;
      notes?: string | null;
      mon?: string | null;
      tue?: string | null;
      wed?: string | null;
      thu?: string | null;
      fri?: string | null;
      sat?: string | null;
      sun?: string | null;
    }
  >();

  const liveStatusByEmpId = new Map<string, TeamLiveShiftStatus>();

  if (directReportIds.length > 0) {
    const [
      { data: overridesData, error: overridesErr },
      { data: schedulesData },
      { data: todayAttendanceData },
    ] = await Promise.all([
      admin
        .from("employee_work_mode_overrides")
        .select("employee_id, override_mode, reason")
        .in("employee_id", directReportIds)
        .eq("effective_date", todayPht),
      admin
        .from("schedules")
        .select(
          "employee_id, shift_start, shift_end, work_days, notes, mon, tue, wed, thu, fri, sat, sun",
        )
        .in("employee_id", directReportIds)
        .eq("is_published", true)
        .order("week_start", { ascending: false })
        .order("updated_at", { ascending: false }),
      admin
        .from("attendance_logs")
        .select(
          "employee_id, clock_in, clock_out, break_status, active_break_type, overbreak_minutes",
        )
        .in("employee_id", directReportIds)
        .eq("date", todayPht)
        .order("clock_in", { ascending: false }),
    ]);

    for (const att of todayAttendanceData ?? []) {
      const a = att as {
        employee_id?: string | null;
        clock_in?: string | null;
        clock_out?: string | null;
        break_status?: string | null;
        active_break_type?: string | null;
        overbreak_minutes?: number | null;
      };
      if (!a.employee_id || liveStatusByEmpId.has(a.employee_id)) continue;

      let status: TeamLiveShiftStatus = "not_clocked_in";
      if (a.clock_in && !a.clock_out) {
        if (
          (a.overbreak_minutes ?? 0) > 0 ||
          a.break_status === "overbreak"
        ) {
          status = "overbreak";
        } else if (
          a.break_status === "on_lunch" ||
          a.active_break_type === "lunch"
        ) {
          status = "on_lunch";
        } else if (
          a.break_status === "on_break" ||
          a.break_status === "active" ||
          a.active_break_type === "short_break"
        ) {
          status = "on_break";
        } else {
          status = "working";
        }
      } else if (a.clock_in && a.clock_out) {
        status = "clocked_out";
      }
      liveStatusByEmpId.set(a.employee_id, status);
    }

    if (overridesErr) {
      console.error(
        "EmployeeTeamPage overrides query warning:",
        overridesErr.message,
      );
    }

    for (const ov of overridesData ?? []) {
      const row = ov as {
        employee_id?: string | null;
        override_mode?: string | null;
        reason?: string | null;
      };
      const mode = row.override_mode?.trim().toLowerCase();
      if (row.employee_id && (mode === "onsite" || mode === "wfh")) {
        overrideByEmpId.set(row.employee_id, {
          override_mode: mode,
          reason: row.reason ?? "",
        });
      }
    }

    for (const sched of schedulesData ?? []) {
      const row = sched as {
        employee_id?: string | null;
        shift_start?: string | null;
        shift_end?: string | null;
        work_days?: string[] | null;
        notes?: string | null;
        mon?: string | null;
        tue?: string | null;
        wed?: string | null;
        thu?: string | null;
        fri?: string | null;
        sat?: string | null;
        sun?: string | null;
      };
      if (row.employee_id && !latestScheduleByEmpId.has(row.employee_id)) {
        latestScheduleByEmpId.set(row.employee_id, row);
      }
    }
  }

  const directReports: TeamDirectReport[] = (directReportsRaw ?? []).map(
    (row) => {
      const r = row as {
        id: string;
        employee_number?: string | null;
        job_title?: string | null;
        job_level?: string | null;
        work_mode?: string | null;
        shift_start?: string | null;
        shift_end?: string | null;
        work_days?: string[] | null;
        hybrid_onsite_days?: string[] | null;
        daily_work_modes?: Record<string, "onsite" | "wfh" | "rest"> | null;
        employment_status?: string | null;
        department_id?: string | null;
        department?:
        | { name?: string | null }
        | Array<{ name?: string | null }>
        | null;
        profile?:
        | {
          first_name?: string | null;
          last_name?: string | null;
          email?: string | null;
        }
        | Array<{
          first_name?: string | null;
          last_name?: string | null;
          email?: string | null;
        }>
        | null;
      };

      const prof = Array.isArray(r.profile) ? r.profile[0] : r.profile;
      const dept = Array.isArray(r.department)
        ? r.department[0]
        : r.department;

      const fullName =
        [prof?.first_name, prof?.last_name].filter(Boolean).join(" ").trim() ||
        "Employee";

      const contractWorkMode = normalizeWorkMode(r.work_mode);
      const sched = latestScheduleByEmpId.get(r.id);
      const parsedHybrid = parseHybridScheduleNotes(sched?.notes);
      const fallbackOnsiteDays: string[] = Array.isArray(r.hybrid_onsite_days)
        ? normalizeDaysToFull(r.hybrid_onsite_days)
        : Array.isArray(r.work_days)
          ? normalizeDaysToFull(r.work_days)
          : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
      const hybridOnsiteDays = parsedHybrid ? parsedHybrid.onsiteDays : fallbackOnsiteDays;
      const hybridWfhDays = parsedHybrid
        ? parsedHybrid.wfhDays
        : contractWorkMode === "hybrid"
          ? DAYS_FULL.slice(0, 5).filter((d) => !hybridOnsiteDays.includes(d))
          : [];
      const override = overrideByEmpId.get(r.id);

      const scheduledTodayModel: DailyWorkModel = resolveDailyWorkModel({
        contractWorkSetup: contractWorkMode,
        schedule: {
          mon: sched?.mon ?? null,
          tue: sched?.tue ?? null,
          wed: sched?.wed ?? null,
          thu: sched?.thu ?? null,
          fri: sched?.fri ?? null,
          sat: sched?.sat ?? null,
          sun: sched?.sun ?? null,
          onsite_days: hybridOnsiteDays,
          wfh_days: hybridWfhDays,
          work_days:
            Array.isArray(sched?.work_days) && sched.work_days.length > 0
              ? sched.work_days
              : r.work_days ?? null,
          daily_work_modes: r.daily_work_modes ?? null,
          notes: sched?.notes ?? null,
        },
      });

      const todayWorkMode: DailyWorkModel = override
        ? override.override_mode
        : scheduledTodayModel;

      return {
        id: r.id,
        employeeNumber: r.employee_number?.trim() || "—",
        fullName,
        initials: getInitials(fullName),
        email: prof?.email ?? null,
        jobTitle: r.job_title ?? "Staff",
        jobLevel: normalizeJobLevel(r.job_level),
        workMode: contractWorkMode,
        todayWorkMode,
        isEmergencyOverride: Boolean(override),
        overrideReason: override?.reason ?? null,
        hybridOnsiteDays: parsedHybrid?.onsiteDays ?? [],
        shiftStart: sched?.shift_start ?? r.shift_start ?? "08:00",
        shiftEnd: sched?.shift_end ?? r.shift_end ?? "17:00",
        workDays:
          Array.isArray(sched?.work_days) && sched.work_days.length > 0
            ? sched.work_days
            : Array.isArray(r.work_days)
              ? r.work_days
              : [],
        dailyWorkModes:
          r.daily_work_modes && typeof r.daily_work_modes === "object"
            ? r.daily_work_modes
            : undefined,
        employmentStatus: r.employment_status ?? "active",
        liveShiftStatus: liveStatusByEmpId.get(r.id) ?? "not_clocked_in",
        departmentName: dept?.name ?? null,
      };
    },
  );

  const onsiteCount = directReports.filter((r) => r.workMode === "onsite").length;
  const wfhHybridCount = directReports.filter(
    (r) => r.workMode === "wfh" || r.workMode === "hybrid",
  ).length;

  // Phase 2: Fetch pending Leave & Overtime requests from direct reports for Supervisor Queue
  const reportById = new Map(directReports.map((r) => [r.id, r]));
  const pendingApprovals: TeamApprovalItem[] = [];
  const pendingUndertimes: SupervisorUndertimeItem[] = [];

  if (directReportIds.length > 0) {
    const [
      { data: pendingLeaves, error: leavesErr },
      { data: pendingOts, error: otsErr },
      { data: pendingWorkModes, error: wmErr },
      { data: pendingUtRows, error: utErr },
    ] = await Promise.all([
      admin
        .from("leave_requests")
        .select("*")
        .in("employee_id", directReportIds)
        .in("status", ["pending_supervisor", "pending"])
        .order("filed_at", { ascending: false }),
      admin
        .from("overtime_requests")
        .select("*")
        .in("employee_id", directReportIds)
        .in("status", ["pending_supervisor", "pending"])
        .order("created_at", { ascending: false }),
      admin
        .from("work_mode_requests")
        .select("id, employee_id, request_date, requested_mode, reason, status, created_at")
        .in("employee_id", directReportIds)
        .eq("status", "pending_supervisor")
        .order("created_at", { ascending: false }),
      admin
        .from("undertime_requests")
        .select(
          "id, employee_id, work_date, undertime_type, scheduled_in, scheduled_out, requested_in, requested_out, undertime_minutes, reason, coverage_notes, deduction_mode, created_at"
        )
        .in("employee_id", directReportIds)
        .eq("status", "pending_supervisor")
        .order("work_date", { ascending: true }),
    ]);

    if (utErr) {
      console.warn("EmployeeTeamPage pendingUndertimes query warning:", utErr.message);
    }
    for (const row of pendingUtRows ?? []) {
      const u = row as {
        id: string;
        employee_id: string;
        work_date: string;
        undertime_type?: "early_out" | "late_in" | "half_day_first" | "half_day_second";
        scheduled_in?: string | null;
        scheduled_out: string;
        requested_in?: string | null;
        requested_out: string | null;
        undertime_minutes: number;
        reason: string;
        coverage_notes: string | null;
        deduction_mode: "payroll_deduction" | "leave_offset";
        created_at: string | null;
      };
      const member = reportById.get(u.employee_id);
      pendingUndertimes.push({
        id: u.id,
        employeeId: u.employee_id,
        employeeName: member?.fullName ?? "Direct Report",
        employeeInitials: member?.initials ?? "DR",
        employeeJobTitle: member?.jobTitle ?? "Staff",
        workDate: u.work_date,
        undertimeType: u.undertime_type ?? "early_out",
        scheduledIn: u.scheduled_in ?? null,
        scheduledOut: u.scheduled_out,
        requestedIn: u.requested_in ?? null,
        requestedOut: u.requested_out,
        undertimeMinutes: u.undertime_minutes,
        reason: u.reason,
        coverageNotes: u.coverage_notes ?? null,
        deductionMode: u.deduction_mode ?? "payroll_deduction",
        createdAt: u.created_at ?? null,
      });
    }

    if (leavesErr) {
      console.error("EmployeeTeamPage pendingLeaves query error:", leavesErr.message);
    }
    if (otsErr) {
      console.error("EmployeeTeamPage pendingOts query error:", otsErr.message);
    }
    if (wmErr) {
      console.warn("EmployeeTeamPage pendingWorkModes query warning:", wmErr.message);
    }

    for (const row of pendingLeaves ?? []) {
      const l = row as {
        id: string;
        employee_id: string;
        leave_type: string;
        start_date: string;
        end_date: string;
        total_days?: number | null;
        reason?: string | null;
        status: string;
        supervisor_action_at?: string | null;
        requires_document_verification?: boolean | null;
        filed_at?: string | null;
      };
      if (l.supervisor_action_at) continue;
      const member = reportById.get(l.employee_id);
      const startMs = Date.parse(`${l.start_date}T00:00:00Z`);
      const endMs = Date.parse(`${l.end_date}T00:00:00Z`);
      const days =
        typeof l.total_days === "number" && l.total_days > 0
          ? l.total_days
          : Number.isFinite(startMs) && Number.isFinite(endMs)
            ? Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1)
            : 1;
      pendingApprovals.push({
        id: l.id,
        kind: "leave",
        employeeId: l.employee_id,
        employeeName: member?.fullName ?? "Direct Report",
        employeeInitials: member?.initials ?? "DR",
        employeeJobTitle: member?.jobTitle ?? "Staff",
        badgeLabel: `${String(l.leave_type ?? "Leave").replace(/_/g, " ")} (${days}d)`,
        dateRangeLabel:
          l.start_date === l.end_date
            ? l.start_date
            : `${l.start_date} → ${l.end_date}`,
        reason: l.reason ?? null,
        requiresDocVerification: Boolean(l.requires_document_verification),
        createdAt: l.filed_at ?? null,
      });
    }

    for (const row of pendingOts ?? []) {
      const o = row as {
        id: string;
        employee_id: string;
        work_date: string;
        start_time: string;
        end_time: string;
        overtime_type?: string | null;
        reason?: string | null;
        status: string;
        supervisor_action_at?: string | null;
        created_at?: string | null;
      };
      if (o.supervisor_action_at) continue;
      const member = reportById.get(o.employee_id);
      const isRdot = o.overtime_type === "rdot";
      pendingApprovals.push({
        id: o.id,
        kind: "overtime",
        employeeId: o.employee_id,
        employeeName: member?.fullName ?? "Direct Report",
        employeeInitials: member?.initials ?? "DR",
        employeeJobTitle: member?.jobTitle ?? "Staff",
        badgeLabel: `${isRdot ? "RDOT (1.30x)" : "Regular OT (1.25x)"} · ${o.start_time.slice(0, 5)}–${o.end_time.slice(0, 5)}`,
        dateRangeLabel: o.work_date,
        reason: o.reason ?? null,
        requiresDocVerification: false,
        overtimeType: isRdot ? "rdot" : "regular_ot",
        createdAt: o.created_at ?? null,
      });
    }

    for (const row of pendingWorkModes ?? []) {
      const w = row as {
        id: string;
        employee_id: string;
        request_date: string;
        requested_mode: "onsite" | "wfh";
        reason?: string | null;
        created_at?: string | null;
      };
      const member = reportById.get(w.employee_id);
      pendingApprovals.push({
        id: w.id,
        kind: "work_mode",
        employeeId: w.employee_id,
        employeeName: member?.fullName ?? "Direct Report",
        employeeInitials: member?.initials ?? "DR",
        employeeJobTitle: member?.jobTitle ?? "Staff",
        badgeLabel: `Work Mode → ${w.requested_mode === "wfh" ? "WFH" : "Onsite"}`,
        dateRangeLabel: w.request_date,
        reason: w.reason ?? null,
        requiresDocVerification: false,
        createdAt: w.created_at ?? null,
      });
    }
  }

  // Fetch operational status of Incident Reports filed by this supervisor (no confidential HR/explanation/sanction fields)
  const { data: rawFiledIncidents } = await admin
    .from("incident_reports")
    .select(
      `
      id,
      case_number,
      employee_id,
      incident_date,
      offense_category,
      policy_violated,
      description,
      status,
      nte_issued_at,
      nte_deadline_at,
      resolved_at,
      created_at,
      employee:employees!employee_id(
        job_title,
        profile:profiles!profile_id(first_name, last_name)
      )
    `,
    )
    .eq("reported_by", user.id)
    .order("created_at", { ascending: false });

  const filedIncidents: SupervisorFiledIncident[] = (rawFiledIncidents ?? []).map(
    (row) => {
      const r = row as Record<string, unknown>;
      const emp = Array.isArray(r.employee) ? r.employee[0] : r.employee;
      const empObj = (emp ?? {}) as Record<string, unknown>;
      const prof = Array.isArray(empObj.profile)
        ? empObj.profile[0]
        : empObj.profile;
      const profObj = (prof ?? {}) as Record<string, unknown>;
      const employeeName =
        [profObj.first_name, profObj.last_name]
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .join(" ") || "Employee";

      return {
        id: String(r.id),
        caseNumber: String(r.case_number),
        employeeId: String(r.employee_id),
        employeeName,
        employeePosition: (empObj.job_title as string | null) ?? "Staff",
        incidentDate: String(r.incident_date),
        offenseCategory: String(r.offense_category),
        policyViolated: (r.policy_violated as string | null) ?? null,
        description: String(r.description),
        status: String(r.status) as SupervisorFiledIncident["status"],
        nteIssuedAt: (r.nte_issued_at as string | null) ?? null,
        nteDeadlineAt: (r.nte_deadline_at as string | null) ?? null,
        resolvedAt: (r.resolved_at as string | null) ?? null,
        createdAt: String(r.created_at),
      };
    },
  );

  // Load assigned Technical Interviews for this Supervisor (Phase 4A.1)
  const { data: rawTechInterviews } = await admin
    .from("interview_schedules")
    .select(`
      id,
      application_id,
      status,
      scheduled_at,
      duration_minutes,
      meeting_link,
      interview_notes,
      modality,
      negotiation_status,
      reschedule_count,
      requires_recruiter_intervention,
      confirmed_slot,
      application:job_applications!interview_schedules_application_id_fkey (
        id,
        status,
        match_score,
        applicant:profiles!job_applications_applicant_id_fkey ( first_name, last_name, email ),
        job:job_postings!job_applications_job_id_fkey ( title, is_strict_onsite )
      )
    `)
    .eq("panelist_user_id", user.id)
    .eq("interview_type", "technical_interview")
    .neq("status", "cancelled")
    .order("created_at", { ascending: false });

  const techScheduleIds = (rawTechInterviews ?? []).map((row) => String((row as { id: string }).id));
  const scorecardByScheduleId = new Map<string, TechnicalScorecardRecord>();
  const proposalsByTechScheduleId = new Map<string, import("@/lib/interview-negotiation").InterviewProposalRound[]>();
  if (techScheduleIds.length > 0) {
    const [{ data: rawScorecards }, { data: rawProposals }] = await Promise.all([
      admin
        .from("technical_scorecards")
        .select("*")
        .in("interview_schedule_id", techScheduleIds),
      admin
        .from("interview_schedule_proposals")
        .select("*")
        .in("interview_schedule_id", techScheduleIds)
        .order("round_number", { ascending: true }),
    ]);
    for (const sc of (rawScorecards ?? []) as TechnicalScorecardRecord[]) {
      scorecardByScheduleId.set(sc.interview_schedule_id, sc);
    }
    for (const prop of (rawProposals ?? []) as import("@/lib/interview-negotiation").InterviewProposalRound[]) {
      const list = proposalsByTechScheduleId.get(prop.interview_schedule_id) ?? [];
      list.push(prop);
      proposalsByTechScheduleId.set(prop.interview_schedule_id, list);
    }
  }

  const technicalInterviews: SupervisorTechnicalInterviewItem[] = (rawTechInterviews ?? []).map((row) => {
    const r = row as Record<string, unknown>;
    const appObj = (Array.isArray(r.application) ? r.application[0] : r.application) as Record<string, unknown> | null;
    const applicantObj = (Array.isArray(appObj?.applicant) ? appObj?.applicant[0] : appObj?.applicant) as Record<string, unknown> | null;
    const jobObj = (Array.isArray(appObj?.job) ? appObj?.job[0] : appObj?.job) as Record<string, unknown> | null;
    const candidateName =
      [applicantObj?.first_name, applicantObj?.last_name]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .join(" ") ||
      (typeof applicantObj?.email === "string" ? applicantObj.email : "Candidate");

    return {
      id: String(r.id),
      applicationId: String(r.application_id),
      applicationStatus: String(appObj?.status ?? "technical_interview"),
      candidateName,
      jobTitle: String(jobObj?.title ?? "Open Role"),
      matchScore: typeof appObj?.match_score === "number" ? appObj.match_score : null,
      status: String(r.status ?? "awaiting_panelist_schedule"),
      scheduledAt: (r.scheduled_at as string | null) ?? null,
      durationMinutes: typeof r.duration_minutes === "number" ? r.duration_minutes : 60,
      meetingLink: (r.meeting_link as string | null) ?? null,
      hrNotes: (r.interview_notes as string | null) ?? null,
      modality: (String(r.modality ?? "ONLINE").toUpperCase() === "ONSITE" ? "ONSITE" : "ONLINE"),
      negotiationStatus: (r.negotiation_status ?? "PENDING_PROPOSAL") as import("@/lib/interview-negotiation").NegotiationStatus,
      rescheduleCount: typeof r.reschedule_count === "number" ? r.reschedule_count : 0,
      requiresRecruiterIntervention: Boolean(r.requires_recruiter_intervention),
      isStrictOnsite: Boolean(jobObj?.is_strict_onsite),
      proposals: proposalsByTechScheduleId.get(String(r.id)) ?? [],
      scorecard: scorecardByScheduleId.get(String(r.id)) ?? null,
    };
  });

  const directReportNameById = new Map(
    directReports.map((dr) => [dr.id, { name: dr.fullName, jobTitle: dr.jobTitle }])
  );
  let teamOffboardingCases: TeamOffboardingCaseItem[] = [];
  let geofenceExceptions: TeamGeofenceExceptionItem[] = [];
  if (directReportIds.length > 0) {
    const { data: rawGeofenceExceptions } = await admin
      .from("geofence_exception_requests")
      .select(
        "id, attendance_log_id, employee_id, distance_meters, allowed_radius_meters, gps_accuracy_meters, justification_category, justification_note, review_status, reviewer_remarks, created_at"
      )
      .in("employee_id", directReportIds)
      .order("created_at", { ascending: false })
      .limit(50);

    geofenceExceptions = ((rawGeofenceExceptions ?? []) as Array<Record<string, unknown>>).map(
      (row) => {
        const empId = String(row.employee_id);
        const empMeta = directReportNameById.get(empId);
        return {
          id: String(row.id),
          attendanceLogId: String(row.attendance_log_id),
          employeeId: empId,
          employeeName: empMeta?.name ?? "Direct Report",
          jobTitle: empMeta?.jobTitle ?? "Employee",
          distanceMeters: Number(row.distance_meters ?? 0),
          allowedRadiusMeters: Number(row.allowed_radius_meters ?? 200),
          gpsAccuracyMeters:
            row.gps_accuracy_meters != null ? Number(row.gps_accuracy_meters) : null,
          justificationCategory: String(row.justification_category ?? "other"),
          justificationNote: String(row.justification_note ?? ""),
          reviewStatus: String(row.review_status ?? "pending_tl_review") as
            | "pending_tl_review"
            | "validated"
            | "escalated_ir",
          reviewerRemarks: (row.reviewer_remarks as string | null) ?? null,
          createdAt: String(row.created_at),
        };
      }
    );

    const { data: rawOffboarding } = await admin
      .from("offboarding_cases")
      .select(
        `
        id, employee_id, separation_type, status, notice_submitted_at,
        last_working_day, final_pay_due_date, early_release_requested,
        resignation_letter_pdf_path, tl_acknowledged_at, tl_proposed_last_day, tl_notes,
        clearance_items:offboarding_clearance_items(
          id, department, item_title, status, remarks
        )
      `
      )
      .in("employee_id", directReportIds)
      .not("status", "in", '("completed","cancelled")')
      .order("created_at", { ascending: false });

    teamOffboardingCases = (rawOffboarding ?? []).map((raw) => {
      const r = raw as Record<string, unknown>;
      const empId = String(r.employee_id);
      const empMeta = directReportNameById.get(empId);
      const itemsRaw = Array.isArray(r.clearance_items)
        ? (r.clearance_items as Array<Record<string, unknown>>)
        : [];
      return {
        id: String(r.id),
        employeeId: empId,
        employeeName: empMeta?.name ?? "Direct Report",
        jobTitle: empMeta?.jobTitle ?? "Employee",
        separationType: String(r.separation_type) as SeparationType,
        status: String(r.status) as OffboardingStatus,
        noticeSubmittedAt: String(r.notice_submitted_at),
        lastWorkingDay: String(r.last_working_day),
        finalPayDueDate: String(r.final_pay_due_date),
        earlyReleaseRequested: Boolean(r.early_release_requested),
        resignationLetterPdfPath: (r.resignation_letter_pdf_path as string | null) ?? null,
        tlAcknowledgedAt: (r.tl_acknowledged_at as string | null) ?? null,
        tlProposedLastDay: (r.tl_proposed_last_day as string | null) ?? null,
        tlNotes: (r.tl_notes as string | null) ?? null,
        clearanceItems: itemsRaw.map((i) => ({
          id: String(i.id),
          department: String(i.department),
          itemTitle: String(i.item_title),
          status: String(i.status) as ClearanceItemStatus,
          remarks: (i.remarks as string | null) ?? null,
        })),
      };
    });
  }

  return (
    <PageContainer>
      <div className="space-y-6 min-w-0">
        <PortalHeroBanner
          eyebrow="Team Hub"
          title="My Team"
          subtitle="Manage your direct reports, today's work mode, and team schedule"
        >
          <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
            <PortalHeroStatTile label="Direct Reports" value={directReports.length} />
            <PortalHeroStatTile label="Onsite" value={onsiteCount} />
            <PortalHeroStatTile label="WFH / Hybrid" value={wfhHybridCount} />
          </div>
        </PortalHeroBanner>

        <div className="space-y-5 min-w-0">
          <TeamHubClient
            directReports={directReports}
            pendingApprovals={pendingApprovals}
            pendingUndertimes={pendingUndertimes}
            filedIncidents={filedIncidents}
            geofenceExceptions={geofenceExceptions}
            technicalInterviews={technicalInterviews}
            teamOffboardingCases={teamOffboardingCases}
            initialTab={initialTab}
            queryError={directReportsError?.message ?? null}
            todayDateLabel={todayPht}
          />
        </div>
      </div>
    </PageContainer>
  );
}
