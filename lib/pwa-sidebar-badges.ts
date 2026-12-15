import type { SupabaseClient } from "@supabase/supabase-js";
import { getRoomAccess } from "@/lib/interview-room-access";
import { isPastConfirmedInterview } from "@/lib/interview-guardrails";
import { isTerminalApplicationStatus } from "@/lib/technical-interviews";
import { getRequiredRequirements } from "@/lib/onboarding-progress";

const DEFAULT_TENANT_ID = "00000000-0000-0000-0000-000000000001";

export interface EmployeeSidebarBadges {
  schedule: string | null;
  leaves: string | null;
  team: string | null;
  onboarding: string | null;
  notices: string | null;
}

export const EMPTY_EMPLOYEE_SIDEBAR_BADGES: EmployeeSidebarBadges = {
  schedule: null,
  leaves: null,
  team: null,
  onboarding: null,
  notices: null,
};

export interface ApplicantSidebarBadges {
  applications: string | null;
  interviews: string | null;
}

export const EMPTY_APPLICANT_SIDEBAR_BADGES: ApplicantSidebarBadges = {
  applications: null,
  interviews: null,
};

const TERMINAL_APPLICATION_STATUSES = new Set([
  "withdrawn",
  "rejected",
  "closed",
  "expired",
  "hired",
  "hire_confirmed",
]);

const TERMINAL_INTERVIEW_STATUSES = new Set([
  "completed",
  "cancelled",
  "no_show",
  "superseded",
]);

function toBadge(count: number | null | undefined): string | null {
  return count && count > 0 ? String(count) : null;
}

export async function computeEmployeeSidebarBadges(params: {
  client: SupabaseClient;
  userId: string;
  employeeId: string | null | undefined;
  tenantId: string | null | undefined;
  showMyTeamNav: boolean;
  isSeparated: boolean;
}): Promise<EmployeeSidebarBadges> {
  const { client, userId, employeeId, tenantId, showMyTeamNav, isSeparated } = params;

  if (!employeeId || isSeparated) {
    return EMPTY_EMPLOYEE_SIDEBAR_BADGES;
  }

  const resolvedTenantId = tenantId?.trim() || DEFAULT_TENANT_ID;

  try {
    const [
      overtimeRes,
      workModeRes,
      undertimeRes,
      correctionsRes,
      leavesRes,
      reqsRes,
      submittedDocsRes,
      noticesRes,
      directReportsRes,
      techInterviewsRes,
      filedIncidentsRes,
    ] = await Promise.all([
      client
        .from("overtime_requests")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", employeeId)
        .in("status", ["pending", "pending_hr", "pending_supervisor"]),
      client
        .from("work_mode_requests")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", employeeId)
        .in("status", ["pending", "pending_hr", "pending_supervisor"]),
      client
        .from("undertime_requests")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", employeeId)
        .in("status", ["pending", "pending_hr", "pending_supervisor"]),
      client
        .from("attendance_correction_requests")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", employeeId)
        .eq("status", "pending"),
      client
        .from("leave_requests")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", employeeId)
        .in("status", ["pending", "pending_supervisor", "pending_hr"]),
      client
        .from("onboarding_document_requirements")
        .select("id, is_required")
        .eq("tenant_id", resolvedTenantId),
      client
        .from("employee_onboarding_documents")
        .select("requirement_id, status")
        .eq("employee_id", employeeId),
      client
        .from("incident_reports")
        .select("id, status, nte_issued_at, nte_acknowledged_at, decision_document_path, decision_acknowledged_at")
        .eq("employee_id", employeeId)
        .neq("status", "draft"),
      showMyTeamNav
        ? client
            .from("employees")
            .select("id")
            .eq("reports_to", employeeId)
            .eq("employment_status", "active")
        : Promise.resolve({ data: [] as Array<{ id: string }> }),
      showMyTeamNav
        ? client
            .from("interview_schedules")
            .select("id, status, application:job_applications!interview_schedules_application_id_fkey(status)")
            .eq("panelist_user_id", userId)
            .eq("interview_type", "technical_interview")
            .neq("status", "cancelled")
        : Promise.resolve({
            data: [] as Array<{
              id: string;
              status: string;
              application?: { status?: string | null } | Array<{ status?: string | null }> | null;
            }>,
          }),
      showMyTeamNav
        ? client
            .from("incident_reports")
            .select("id", { count: "exact", head: true })
            .eq("reported_by", userId)
            .in("status", ["draft", "nte_issued", "explanation_submitted", "under_review"])
        : Promise.resolve({ count: 0 }),
    ]);

    const scheduleCount =
      (overtimeRes.count ?? 0) +
      (workModeRes.count ?? 0) +
      (undertimeRes.count ?? 0) +
      (correctionsRes.count ?? 0);

    const leavesCount = leavesRes.count ?? 0;

    // Onboarding incomplete/pending tasks (required items that are missing, pending, or rejected)
    let requirements = reqsRes.data ?? [];
    if (requirements.length === 0 && resolvedTenantId !== DEFAULT_TENANT_ID) {
      const { data: fallbackReqs } = await client
        .from("onboarding_document_requirements")
        .select("id, is_required")
        .eq("tenant_id", DEFAULT_TENANT_ID);
      requirements = fallbackReqs ?? [];
    }
    const requiredRequirements = getRequiredRequirements(requirements);
    const docStatusByReqId = new Map<string, string>();
    for (const doc of submittedDocsRes.data ?? []) {
      docStatusByReqId.set(String(doc.requirement_id), String(doc.status ?? "pending"));
    }
    let onboardingPendingCount = 0;
    for (const req of requiredRequirements) {
      const status = docStatusByReqId.get(String(req.id)) ?? "pending";
      if (status === "pending" || status === "rejected") {
        onboardingPendingCount += 1;
      }
    }

    // Unread / unacknowledged disciplinary notices
    let noticesUnreadCount = 0;
    for (const row of noticesRes.data ?? []) {
      const needsNteAck = Boolean(row.nte_issued_at) && !row.nte_acknowledged_at;
      const needsDecisionAck = Boolean(row.decision_document_path) && !row.decision_acknowledged_at;
      const awaitingExplanation = String(row.status ?? "") === "nte_issued";
      if (needsNteAck || needsDecisionAck || awaitingExplanation) {
        noticesUnreadCount += 1;
      }
    }

    // My Team actionable items
    let teamCount = 0;
    if (showMyTeamNav) {
      const directReportIds = (directReportsRes.data ?? [])
        .map((r: { id: string }) => r.id)
        .filter(Boolean);

      const activeTechCount = (techInterviewsRes.data ?? []).filter((row) => {
        const app = Array.isArray(row.application) ? row.application[0] : row.application;
        return !isTerminalApplicationStatus(app?.status ?? null);
      }).length;

      let directReportActionCount = 0;
      if (directReportIds.length > 0) {
        const [
          teamLeavesRes,
          teamOtRes,
          teamWorkModeRes,
          teamUndertimeRes,
          teamGeofenceRes,
          teamOffboardingRes,
        ] = await Promise.all([
          client
            .from("leave_requests")
            .select("id", { count: "exact", head: true })
            .in("employee_id", directReportIds)
            .in("status", ["pending_supervisor", "pending"]),
          client
            .from("overtime_requests")
            .select("id", { count: "exact", head: true })
            .in("employee_id", directReportIds)
            .in("status", ["pending_supervisor", "pending"]),
          client
            .from("work_mode_requests")
            .select("id", { count: "exact", head: true })
            .in("employee_id", directReportIds)
            .eq("status", "pending_supervisor"),
          client
            .from("undertime_requests")
            .select("id", { count: "exact", head: true })
            .in("employee_id", directReportIds)
            .eq("status", "pending_supervisor"),
          client
            .from("geofence_exception_requests")
            .select("id", { count: "exact", head: true })
            .in("employee_id", directReportIds)
            .eq("review_status", "pending_tl_review"),
          client
            .from("offboarding_cases")
            .select("id", { count: "exact", head: true })
            .in("employee_id", directReportIds)
            .not("status", "in", '("completed","cancelled")'),
        ]);

        directReportActionCount =
          (teamLeavesRes.count ?? 0) +
          (teamOtRes.count ?? 0) +
          (teamWorkModeRes.count ?? 0) +
          (teamUndertimeRes.count ?? 0) +
          (teamGeofenceRes.count ?? 0) +
          (teamOffboardingRes.count ?? 0);
      }

      teamCount = directReportActionCount + activeTechCount + (filedIncidentsRes.count ?? 0);
    }

    return {
      schedule: toBadge(scheduleCount),
      leaves: toBadge(leavesCount),
      team: toBadge(teamCount),
      onboarding: toBadge(onboardingPendingCount),
      notices: toBadge(noticesUnreadCount),
    };
  } catch (err) {
    console.error("computeEmployeeSidebarBadges error:", err);
    return EMPTY_EMPLOYEE_SIDEBAR_BADGES;
  }
}

export async function computeApplicantSidebarBadges(params: {
  client: SupabaseClient;
  userId: string;
}): Promise<ApplicantSidebarBadges> {
  const { client, userId } = params;

  try {
    const [appsRes, interviewsRes] = await Promise.all([
      client
        .from("job_applications")
        .select("id, status")
        .eq("applicant_id", userId),
      client
        .from("interview_schedules")
        .select("id, status, negotiation_status, scheduled_at, confirmed_slot, duration_minutes, interview_type")
        .eq("applicant_id", userId),
    ]);

    const activeApplicationsCount = (appsRes.data ?? []).filter((app: { status?: string | null }) => {
      const status = String(app.status ?? "").trim().toLowerCase();
      return !TERMINAL_APPLICATION_STATUSES.has(status);
    }).length;

    const activeInterviewsCount = (interviewsRes.data ?? []).filter(
      (row: {
        status?: string | null;
        negotiation_status?: string | null;
        scheduled_at?: string | null;
        confirmed_slot?: string | null;
        duration_minutes?: number | null;
        interview_type?: string | null;
      }) => {
        const status = String(row.status ?? "").trim().toLowerCase();
        if (TERMINAL_INTERVIEW_STATUSES.has(status)) return false;

        const negotiationStatus = String(row.negotiation_status ?? "").trim().toUpperCase();
        if (negotiationStatus === "CANCELLED") return false;

        if (row.interview_type === "technical_interview") {
          if (
            negotiationStatus === "CONFIRMED" &&
            isPastConfirmedInterview({
              status: "confirmed",
              negotiation_status: negotiationStatus,
              scheduled_at: row.confirmed_slot ?? row.scheduled_at ?? null,
            })
          ) {
            return false;
          }
          return true;
        }

        const access = getRoomAccess({
          status: row.status ?? "scheduled",
          scheduled_at: row.scheduled_at ?? null,
          duration_minutes: row.duration_minutes ?? 60,
        });
        if (access.state === "ended") return false;

        if (
          isPastConfirmedInterview({
            status: row.status ?? "scheduled",
            negotiation_status: row.negotiation_status ?? null,
            scheduled_at: row.scheduled_at ?? null,
          })
        ) {
          return false;
        }

        return true;
      },
    ).length;

    return {
      applications: toBadge(activeApplicationsCount),
      interviews: toBadge(activeInterviewsCount),
    };
  } catch (err) {
    console.error("computeApplicantSidebarBadges error:", err);
    return EMPTY_APPLICANT_SIDEBAR_BADGES;
  }
}
