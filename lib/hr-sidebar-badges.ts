import type { SupabaseClient } from "@supabase/supabase-js";
import { getStatusesForStage } from "@/lib/application-stages";
import { getHrJobScope } from "@/lib/hr-job-scope";
import { getRoomAccess } from "@/lib/interview-room-access";
import { canHr, type HrSubRole } from "@/lib/rbac/permissions";

export interface HrSidebarBadges {
  applicants: string | null;
  interviews: string | null;
  schedule: string | null;
  attendance: string | null;
  offers: string | null;
  incidents: string | null;
  offboarding: string | null;
}

export const EMPTY_HR_SIDEBAR_BADGES: HrSidebarBadges = {
  applicants: null,
  interviews: null,
  schedule: null,
  attendance: null,
  offers: null,
  incidents: null,
  offboarding: null,
};

const TERMINAL_OFFER_STATUSES = new Set([
  "FULLY_SIGNED",
  "ACCEPTED",
  "SIGNED",
  "HIRED",
  "HIRE_CONFIRMED",
  "DECLINED",
  "WITHDRAWN",
  "EXPIRED",
]);

const TERMINAL_APP_STATUSES = new Set(["hired", "hire_confirmed", "rejected", "withdrawn"]);

function toBadge(count: number | null | undefined): string | null {
  return count && count > 0 ? String(count) : null;
}

function getPhtTodayBoundsIso(): { startIso: string; endIso: string } {
  const phtDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const start = new Date(`${phtDate}T00:00:00+08:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60_000);
  return { startIso: start.toISOString(), endIso: end.toISOString() };
}

export async function computeHrSidebarBadges(params: {
  client: SupabaseClient;
  userId: string;
  tenantId: string | null;
  hrRole: HrSubRole;
  isTenantOwner: boolean;
}): Promise<HrSidebarBadges> {
  const { client, userId, hrRole, isTenantOwner } = params;
  const jobScope = await getHrJobScope(client, userId);
  const tenantId = params.tenantId ?? jobScope.tenantId ?? null;

  const canAts = canHr(hrRole, "ats:view", isTenantOwner);
  const canInterviews = canHr(hrRole, "interviews:conduct", isTenantOwner);
  const canAttendance = canHr(hrRole, "attendance:view", isTenantOwner);
  const canOffers = canHr(hrRole, "offers:draft", isTenantOwner);
  const canIncidents = canHr(hrRole, "ir:manage", isTenantOwner);
  const canOffboarding = canHr(hrRole, "workforce:view", isTenantOwner);

  const needsJobs = canAts || canOffers;
  const needsEmployees = canAttendance && Boolean(tenantId);

  const [jobsRes, empRes] = await Promise.all([
    needsJobs
      ? client.from("job_postings").select("id, tenant_id").or(jobScope.filter)
      : Promise.resolve({ data: [] as Array<{ id: string; tenant_id?: string | null }> }),
    needsEmployees && tenantId
      ? client.from("employees").select("id").eq("tenant_id", tenantId)
      : Promise.resolve({ data: [] as Array<{ id: string }> }),
  ]);

  const scopedJobIds = (jobsRes.data ?? []).map((j: { id: string }) => j.id).filter(Boolean);
  const tenantEmpIds = (empRes.data ?? []).map((e: { id: string }) => e.id).filter(Boolean);

  const phtTodayBounds = getPhtTodayBoundsIso();

  const [
    applicantsRes,
    interviewsRes,
    leavesRes,
    correctionsRes,
    overtimeRes,
    undertimeRes,
    workModeRes,
    offerAppsRes,
    offersRes,
    incidentsRes,
    offboardingRes,
  ] = await Promise.all([
    // 1. Applicants (New & Screening)
    canAts && scopedJobIds.length > 0
      ? client
          .from("job_applications")
          .select("id", { count: "exact", head: true })
          .in("job_id", scopedJobIds)
          .in("status", getStatusesForStage("new_screening"))
      : Promise.resolve({ count: 0 }),

    // 2. Interviews (active interviews scheduled for today in PHT, excluding ended sessions)
    canInterviews
      ? client
          .from("interview_schedules")
          .select(
            "id, tenant_id, interviewer_id, scheduled_at, duration_minutes, status, meeting_type, direct_job:job_postings!interview_schedules_job_id_fkey(tenant_id), application:job_applications!interview_schedules_application_id_fkey(job:job_postings!job_applications_job_id_fkey(tenant_id))"
          )
          .in("status", ["scheduled", "confirmed", "in_progress", "rescheduled"])
          .gte("scheduled_at", phtTodayBounds.startIso)
          .lt("scheduled_at", phtTodayBounds.endIso)
      : Promise.resolve({ data: [], error: null }),

    // 3. Schedule (Pending Leave Requests)
    canAttendance && tenantEmpIds.length > 0
      ? client
          .from("leave_requests")
          .select("id", { count: "exact", head: true })
          .in("employee_id", tenantEmpIds)
          .in("status", ["pending", "pending_hr", "pending_supervisor"])
      : Promise.resolve({ count: 0 }),

    // 4a. Attendance Corrections (pending)
    canAttendance && tenantEmpIds.length > 0
      ? client
          .from("attendance_correction_requests")
          .select("id", { count: "exact", head: true })
          .in("employee_id", tenantEmpIds)
          .eq("status", "pending")
      : Promise.resolve({ count: 0 }),

    // 4b. Overtime Requests (pending / pending_hr / pending_supervisor)
    canAttendance && tenantId
      ? client
          .from("overtime_requests")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenantId)
          .in("status", ["pending", "pending_hr", "pending_supervisor"])
      : Promise.resolve({ count: 0 }),

    // 4c. Undertime Requests (pending_hr)
    canAttendance && tenantId
      ? client
          .from("undertime_requests")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenantId)
          .eq("status", "pending_hr")
      : Promise.resolve({ count: 0 }),

    // 4d. Work Mode Requests (pending_hr / pending_supervisor)
    canAttendance && tenantId
      ? client
          .from("work_mode_requests")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenantId)
          .in("status", ["pending_hr", "pending_supervisor"])
      : Promise.resolve({ count: 0 }),

    // 5a. Offers: candidates in offer stage
    canOffers && scopedJobIds.length > 0
      ? client
          .from("job_applications")
          .select("id, status")
          .in("job_id", scopedJobIds)
          .in("status", getStatusesForStage("offer"))
      : Promise.resolve({ data: [] as Array<{ id: string; status: string | null }> }),

    // 5b. Offers: job_offers for tenant
    canOffers && tenantId
      ? client
          .from("job_offers")
          .select("id, application_id, status, is_active, tenant_id")
          .eq("tenant_id", tenantId)
      : Promise.resolve({
          data: [] as Array<{
            id: string;
            application_id?: string | null;
            status?: string | null;
            is_active?: boolean | null;
          }>,
        }),

    // 6. Incident Reports (active, excluding resolved/dismissed/closed)
    canIncidents && tenantId
      ? client
          .from("incident_reports")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenantId)
          .in("status", ["draft", "nte_issued", "explanation_submitted", "under_review"])
      : Promise.resolve({ count: 0 }),

    // 7. Offboarding (active, excluding completed/cancelled)
    canOffboarding && tenantId
      ? client
          .from("offboarding_cases")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenantId)
          .in("status", ["pending_review", "clearance_in_progress", "final_pay_ready"])
      : Promise.resolve({ count: 0 }),
  ]);

  // Compute Interviews count (today only, excluding ended sessions)
  let interviewsCount = 0;
  if (canInterviews && !interviewsRes.error && interviewsRes.data) {
    interviewsCount = interviewsRes.data.filter((row: {
      tenant_id?: string | null;
      interviewer_id?: string | null;
      scheduled_at?: string | null;
      duration_minutes?: number | null;
      status?: string | null;
      meeting_type?: string | null;
      direct_job?: { tenant_id?: string | null } | Array<{ tenant_id?: string | null }> | null;
      application?:
        | { job?: { tenant_id?: string | null } | Array<{ tenant_id?: string | null }> | null }
        | Array<{ job?: { tenant_id?: string | null } | Array<{ tenant_id?: string | null }> | null }>
        | null;
    }) => {
      const access = getRoomAccess({
        scheduled_at: row.scheduled_at,
        duration_minutes: row.duration_minutes,
        status: row.status,
        meeting_type: "online",
      });
      if (access.state === "ended" || access.state === "closed") {
        return false;
      }

      const directJob = Array.isArray(row.direct_job) ? row.direct_job[0] : row.direct_job;
      const app = Array.isArray(row.application) ? row.application[0] : row.application;
      const appJob = Array.isArray(app?.job) ? app?.job[0] : app?.job;
      const rowTenantId = row.tenant_id ?? directJob?.tenant_id ?? appJob?.tenant_id ?? null;
      if (tenantId) {
        return rowTenantId === tenantId;
      }
      return row.interviewer_id === userId;
    }).length;
  }

  // Compute Attendance total pending requests
  const attendanceCount =
    (correctionsRes.count ?? 0) +
    (overtimeRes.count ?? 0) +
    (undertimeRes.count ?? 0) +
    (workModeRes.count ?? 0);

  // Compute Offers active pipeline count (deduplicated by application_id)
  let offersCount = 0;
  if (canOffers) {
    const offerByApp = new Map<string, { status: string; isActive: boolean }>();
    for (const row of offersRes.data ?? []) {
      const r = row as {
        id: string;
        application_id?: string | null;
        status?: string | null;
        is_active?: boolean | null;
      };
      const key = r.application_id || r.id;
      const prev = offerByApp.get(key);
      const isActive = r.is_active === true;
      if (!prev || (!prev.isActive && isActive)) {
        offerByApp.set(key, {
          status: String(r.status ?? "").trim().toUpperCase(),
          isActive,
        });
      }
    }

    const activeOfferAppIds = new Set<string>();
    const terminalOfferAppIds = new Set<string>();

    for (const [appId, info] of offerByApp.entries()) {
      if (TERMINAL_OFFER_STATUSES.has(info.status)) {
        terminalOfferAppIds.add(appId);
      } else {
        activeOfferAppIds.add(appId);
      }
    }

    for (const appRow of offerAppsRes.data ?? []) {
      const app = appRow as { id: string; status: string | null };
      const st = String(app.status ?? "").trim().toLowerCase();
      if (!TERMINAL_APP_STATUSES.has(st) && !terminalOfferAppIds.has(app.id)) {
        activeOfferAppIds.add(app.id);
      }
    }

    offersCount = activeOfferAppIds.size;
  }

  return {
    applicants: toBadge(applicantsRes.count),
    interviews: toBadge(interviewsCount),
    schedule: toBadge(leavesRes.count),
    attendance: toBadge(attendanceCount),
    offers: toBadge(offersCount),
    incidents: toBadge(incidentsRes.count),
    offboarding: toBadge(offboardingRes.count),
  };
}
