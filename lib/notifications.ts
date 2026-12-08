import "server-only";
import { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  inferNotificationPortalScope,
  type NotificationPortalScope,
} from "@/lib/notification-scope";

export const NOTIFICATION_TYPES = [
  "application_submitted",
  "application_status_changed",
  "interview_scheduled",
  "interview_reminder",
  "interview_cancelled",
  "offer_letter",
  "leave_status_changed",
  "payroll_processed",
  "schedule_published",
  "general",
  "interview_rescheduled",
  "hire_confirmed",
  "offer_candidate_signed",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Returns the type if it is a valid notification_type enum value, else "general". */
export function toNotificationType(type: string): NotificationType {
  return (NOTIFICATION_TYPES as readonly string[]).includes(type)
    ? (type as NotificationType)
    : "general";
}

export interface SendNotificationParams {
  /** Kept for signature compatibility; inserts always use the admin client. */
  supabase?: SupabaseClient;
  recipientId: string;
  type: string;
  title: string;
  body: string;
  actionUrl?: string;
  senderId?: string;
  actionName?: string;
  portalScope?: NotificationPortalScope;
  metadata?: Record<string, unknown>;
}

function buildNotificationInsertRow({
  recipientId,
  type,
  title,
  body,
  actionUrl,
  senderId,
  portalScope,
  metadata,
}: SendNotificationParams): Record<string, unknown> {
  const resolvedScope = inferNotificationPortalScope({
    portalScope,
    actionUrl,
    type,
  });
  return {
    recipient_id: recipientId,
    sender_id: senderId ?? null,
    type: toNotificationType(type),
    portal_scope: resolvedScope,
    title,
    body,
    action_url: actionUrl ?? null,
    is_read: false,
    ...(metadata ? { metadata } : {}),
  };
}

export async function sendNotification(params: SendNotificationParams) {
  const { recipientId, actionName = "sendNotification" } = params;
  if (!recipientId) return;

  try {
    const admin = getAdminClient();
    const payload = buildNotificationInsertRow(params);

    let { error } = await admin.from("notifications").insert(payload);

    if (
      error &&
      (error.message?.includes("portal_scope") ||
        error.message?.includes("metadata") ||
        error.message?.includes("schema cache"))
    ) {
      const { portal_scope: _ps, metadata: _md, ...fallbackPayload } = payload;
      void _ps;
      void _md;
      const retry = await admin.from("notifications").insert(fallbackPayload);
      error = retry.error;
    }

    if (error) {
      console.error(`${actionName}: failed to insert notification for recipient ${recipientId}:`, error.message);
    }
  } catch (err) {
    console.error(`${actionName}: notification insert threw for recipient ${recipientId}:`, err);
  }
}

export async function sendNotifications(
  items: SendNotificationParams[],
  actionName = "sendNotifications"
) {
  const validItems = items.filter((item) => Boolean(item.recipientId));
  if (validItems.length === 0) return;
  if (validItems.length === 1) {
    await sendNotification({
      ...validItems[0],
      actionName: validItems[0].actionName ?? actionName,
    });
    return;
  }

  try {
    const admin = getAdminClient();
    const payloads = validItems.map(buildNotificationInsertRow);

    let { error } = await admin.from("notifications").insert(payloads);

    if (
      error &&
      (error.message?.includes("portal_scope") ||
        error.message?.includes("metadata") ||
        error.message?.includes("schema cache"))
    ) {
      const fallbackPayloads = payloads.map(({ portal_scope: _ps, metadata: _md, ...rest }) => {
        void _ps;
        void _md;
        return rest;
      });
      const retry = await admin.from("notifications").insert(fallbackPayloads);
      error = retry.error;
    }

    if (error) {
      console.error(`${actionName}: failed to batch insert ${validItems.length} notifications:`, error.message);
    }
  } catch (err) {
    console.error(`${actionName}: notification batch insert threw:`, err);
  }
}

interface NotifyJobCreatorParams {
  jobId: string;
  type: string;
  title: string;
  body: string;
  link?: string | null;
  /** Not persisted: notifications table has no metadata column. Logged on failure only. */
  metadata?: Record<string, unknown>;
  senderId?: string | null;
}

/**
 * Inserts ONE notification for job_postings.created_by of the given job.
 * Uses the admin client. Never throws into the calling action.
 */
export async function notifyJobCreator({
  jobId,
  type,
  title,
  body,
  link,
  metadata,
  senderId,
}: NotifyJobCreatorParams): Promise<void> {
  try {
    const admin = getAdminClient();
    const { data: job, error: jobError } = await admin
      .from("job_postings")
      .select("created_by")
      .eq("id", jobId)
      .maybeSingle();

    if (jobError) {
      console.error(`notifyJobCreator: failed to load job ${jobId}:`, jobError.message, metadata ?? {});
      return;
    }

    const createdBy = (job as { created_by: string | null } | null)?.created_by ?? null;
    if (!createdBy) {
      console.error(`notifyJobCreator: job ${jobId} has no created_by; notification skipped`, metadata ?? {});
      return;
    }

    await sendNotification({
      recipientId: createdBy,
      senderId: senderId ?? undefined,
      type,
      portalScope: "hr",
      title,
      body,
      actionUrl: link ?? undefined,
      actionName: "notifyJobCreator",
      metadata,
    });
  } catch (err) {
    console.error(`notifyJobCreator: threw for job ${jobId}:`, err);
  }
}

export type HrNotificationDomain =
  | "recruitment"
  | "offer_pending_approval"
  | "employee_relations"
  | "attendance"
  | "leave"
  | "incident_report"
  | "offboarding"
  | "payroll";

export interface ResolveHrNotificationRecipientsParams {
  tenantId?: string | null;
  domain: HrNotificationDomain;
  jobId?: string | null;
  jobCreatorId?: string | null;
  assignedRecruiterId?: string | null;
  excludeUserId?: string | null;
}

const RECRUITMENT_DOMAINS = new Set<HrNotificationDomain>(["recruitment"]);
const EMPLOYEE_RELATIONS_ROLES = new Set(["hr_admin", "hr_generalist"]);
const RECRUITMENT_ROLES = new Set(["recruiter", "hr_admin"]);

/**
 * Resolves active tenant HR recipient user IDs scoped by HR sub-role and domain:
 * - `recruitment`: job creator / assigned recruiter + `recruiter` & `hr_admin` (excludes `hr_generalist`-only unless job creator)
 * - `offer_pending_approval`: `hr_admin` only
 * - `employee_relations` / `attendance` / `leave` / `incident_report` / `offboarding` / `payroll`: `hr_admin` & `hr_generalist` (excludes `recruiter`-only)
 */
export async function resolveHrNotificationRecipients({
  tenantId,
  domain,
  jobId,
  jobCreatorId,
  assignedRecruiterId,
  excludeUserId,
}: ResolveHrNotificationRecipientsParams): Promise<string[]> {
  const recipientSet = new Set<string>();
  const admin = getAdminClient();

  let resolvedCreatorId = jobCreatorId ?? null;
  const resolvedRecruiterId = assignedRecruiterId ?? null;
  let resolvedTenantId = typeof tenantId === "string" ? tenantId.trim() : "";

  if (
    RECRUITMENT_DOMAINS.has(domain) &&
    jobId &&
    (!resolvedCreatorId || !resolvedTenantId)
  ) {
    try {
      const { data: jobRow } = await admin
        .from("job_postings")
        .select("tenant_id, created_by")
        .eq("id", jobId)
        .maybeSingle<{ tenant_id?: string | null; created_by?: string | null }>();

      if (jobRow) {
        if (!resolvedCreatorId && jobRow.created_by) {
          resolvedCreatorId = jobRow.created_by;
        }
        if (!resolvedTenantId && jobRow.tenant_id) {
          resolvedTenantId = jobRow.tenant_id.trim();
        }
      }
    } catch {
      // Non-blocking lookup
    }
  }

  if (RECRUITMENT_DOMAINS.has(domain)) {
    if (resolvedCreatorId) recipientSet.add(resolvedCreatorId);
    if (resolvedRecruiterId) recipientSet.add(resolvedRecruiterId);
  }

  if (resolvedTenantId) {
    const allowedRoles =
      domain === "offer_pending_approval"
        ? new Set(["hr_admin"])
        : RECRUITMENT_DOMAINS.has(domain)
          ? RECRUITMENT_ROLES
          : EMPLOYEE_RELATIONS_ROLES;

    let resolvedFromTenantMembers = false;

    try {
      const { data: memberRows, error: memberError } = await admin
        .from("tenant_members")
        .select("user_id, is_active, profiles!inner(id, role, hr_role, is_tenant_owner)")
        .eq("tenant_id", resolvedTenantId)
        .eq("is_active", true);

      if (!memberError && Array.isArray(memberRows) && memberRows.length > 0) {
        resolvedFromTenantMembers = true;
        for (const row of memberRows as Array<{
          user_id?: string | null;
          profiles?:
            | {
                id?: string | null;
                role?: string | null;
                hr_role?: string | null;
                is_tenant_owner?: boolean | null;
              }
            | Array<{
                id?: string | null;
                role?: string | null;
                hr_role?: string | null;
                is_tenant_owner?: boolean | null;
              }>
            | null;
        }>) {
          const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
          const rawHrRole = typeof prof?.hr_role === "string" ? prof.hr_role.trim() : "";
          const profileRole = typeof prof?.role === "string" ? prof.role.trim() : "";
          const isHrProfileRole = [
            "hr_manager",
            "admin",
            "hr",
            "payroll_officer",
          ].includes(profileRole);
          const effectiveHrRole =
            rawHrRole ||
            (prof?.is_tenant_owner
              ? "hr_admin"
              : profileRole === "payroll_officer"
                ? "hr_generalist"
                : isHrProfileRole
                  ? "hr_admin"
                  : "");
          const recipientId = prof?.id ?? row.user_id ?? null;
          if (recipientId && allowedRoles.has(effectiveHrRole)) {
            recipientSet.add(recipientId);
          }
        }
      }
    } catch {
      // Fallback to tenant-scoped profiles query below
    }

    if (!resolvedFromTenantMembers || recipientSet.size === 0) {
      // NOTE: only filter on values that exist in the `user_role` enum
      // ("payroll_officer" is an hr_role, not a user_role — including it
      // makes Postgres reject the whole query and yields zero recipients).
      const { data: profileRows, error: profileErr } = await admin
        .from("profiles")
        .select("id, hr_role, is_tenant_owner, role")
        .eq("tenant_id", resolvedTenantId)
        .in("role", ["hr_manager", "admin", "hr"]);

      if (profileErr) {
        console.error(
          "resolveHrNotificationRecipients: profiles lookup failed:",
          profileErr.message
        );
      }

      for (const row of (profileRows ?? []) as Array<{
        id?: string | null;
        hr_role?: string | null;
        is_tenant_owner?: boolean | null;
        role?: string | null;
      }>) {
        const rawHrRole = typeof row.hr_role === "string" ? row.hr_role.trim() : "";
        const profileRole = typeof row.role === "string" ? row.role.trim() : "";
        const effectiveHrRole =
          rawHrRole ||
          (row.is_tenant_owner
            ? "hr_admin"
            : profileRole === "payroll_officer"
              ? "hr_generalist"
              : ["hr_manager", "admin", "hr"].includes(profileRole)
                ? "hr_admin"
                : "");
        if (row.id && allowedRoles.has(effectiveHrRole)) {
          recipientSet.add(row.id);
        }
      }
    }
  }

  if (excludeUserId) {
    recipientSet.delete(excludeUserId);
  }

  return Array.from(recipientSet);
}

export interface NotifyJobApplicationSubmittedParams {
  jobId: string;
  jobTitle?: string | null;
  tenantId?: string | null;
  jobCreatorId?: string | null;
  applicantId: string;
  applicantName?: string | null;
  applicationId: string;
  matchScore?: number | null;
}

/**
 * Emits a `portal_scope: 'hr'` `application_submitted` notification to the job creator
 * and active tenant recruitment stakeholders (`recruiter` & `hr_admin`).
 */
export async function notifyJobApplicationSubmitted({
  jobId,
  jobTitle,
  tenantId,
  jobCreatorId,
  applicantId,
  applicantName,
  applicationId,
  matchScore,
}: NotifyJobApplicationSubmittedParams): Promise<string[]> {
  try {
    const recipientIds = await resolveHrNotificationRecipients({
      tenantId,
      domain: "recruitment",
      jobId,
      jobCreatorId,
      excludeUserId: applicantId,
    });

    if (recipientIds.length === 0) {
      return [];
    }

    const displayName = applicantName?.trim() || "A candidate";
    const displayTitle = jobTitle?.trim() || "your job posting";
    const scoreSuffix =
      typeof matchScore === "number" && Number.isFinite(matchScore)
        ? ` (${Math.round(matchScore)}% match)`
        : "";

    await Promise.all(
      recipientIds.map((recipientId) =>
        sendNotification({
          recipientId,
          senderId: applicantId,
          type: "application_submitted",
          portalScope: "hr",
          title: "New Job Application 📄",
          body: `${displayName} applied for ${displayTitle}${scoreSuffix}.`,
          actionUrl: `/hr/applicants?job=${jobId}&scope=all`,
          actionName: "notifyJobApplicationSubmitted",
          metadata: {
            applicationId,
            jobId,
            matchScore: typeof matchScore === "number" ? Math.round(matchScore) : null,
          },
        })
      )
    );

    return recipientIds;
  } catch (err) {
    console.error(`notifyJobApplicationSubmitted: failed for job ${jobId}:`, err);
    return [];
  }
}

export interface NotifyTenantOfferDecisionMakersParams {
  tenantId: string | null | undefined;
  excludeUserId?: string | null;
  type?: string;
  title: string;
  body: string;
  actionUrl: string;
  senderId?: string | null;
  actionName?: string;
}

const OFFER_DECISION_MAKER_ROLES = new Set(["hr_admin", "hr_generalist"]);

/**
 * Queries all active tenant_members (`is_active = true`) for `tenantId` whose
 * `profiles.hr_role` is `'hr_admin'` or `'hr_generalist'` (falling back to
 * tenant-scoped `profiles` when `tenant_members` is unavailable or empty),
 * excludes `excludeUserId`, and dispatches shared notifications strictly within
 * `tenantId`. Never throws into the calling action.
 */
export async function notifyTenantOfferDecisionMakers({
  tenantId,
  excludeUserId,
  type = "offer_letter",
  title,
  body,
  actionUrl,
  senderId,
  actionName = "notifyTenantOfferDecisionMakers",
}: NotifyTenantOfferDecisionMakersParams): Promise<string[]> {
  const normalizedTenantId = typeof tenantId === "string" ? tenantId.trim() : "";
  if (!normalizedTenantId) {
    return [];
  }

  try {
    const admin = getAdminClient();
    const recipientSet = new Set<string>();
    let resolvedFromTenantMembers = false;

    try {
      const { data: memberRows, error: memberError } = await admin
        .from("tenant_members")
        .select("user_id, is_active, profiles!inner(id, hr_role)")
        .eq("tenant_id", normalizedTenantId)
        .eq("is_active", true);

      if (!memberError && Array.isArray(memberRows) && memberRows.length > 0) {
        resolvedFromTenantMembers = true;
        for (const row of memberRows as Array<{
          user_id?: string | null;
          profiles?:
            | { id?: string | null; hr_role?: string | null }
            | Array<{ id?: string | null; hr_role?: string | null }>
            | null;
        }>) {
          const prof = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
          const hrRole = typeof prof?.hr_role === "string" ? prof.hr_role.trim() : "";
          const recipientId = prof?.id ?? row.user_id ?? null;
          if (recipientId && OFFER_DECISION_MAKER_ROLES.has(hrRole)) {
            recipientSet.add(recipientId);
          }
        }
      }
    } catch {
      // Fallback to tenant-scoped profiles query below when tenant_members is not present.
    }

    if (!resolvedFromTenantMembers) {
      const { data: profileRows, error: profileError } = await admin
        .from("profiles")
        .select("id, hr_role, is_tenant_owner")
        .eq("tenant_id", normalizedTenantId)
        .in("role", ["hr_manager", "admin", "hr"]);

      if (profileError) {
        console.error(
          `${actionName}: failed to query tenant HR decision makers for tenant ${normalizedTenantId}:`,
          profileError.message
        );
        return [];
      }

      for (const row of (profileRows ?? []) as Array<{
        id?: string | null;
        hr_role?: string | null;
        is_tenant_owner?: boolean | null;
      }>) {
        const effectiveRole =
          typeof row.hr_role === "string" && row.hr_role.trim()
            ? row.hr_role.trim()
            : row.is_tenant_owner
              ? "hr_admin"
              : "";
        if (
          row.id &&
          (OFFER_DECISION_MAKER_ROLES.has(effectiveRole) || Boolean(row.is_tenant_owner))
        ) {
          recipientSet.add(row.id);
        }
      }
    }

    // Fallback for single-account DevRoleToggle testing: if no hr_admin/hr_generalist
    // was found (e.g., sole tenant HR user temporarily toggled to recruiter), include
    // the triggering sender so they receive the handover alert when switching back.
    if (recipientSet.size === 0 && senderId) {
      recipientSet.add(senderId);
    }

    // Only exclude the triggering actor in production when at least one OTHER active
    // HR decision maker exists in the tenant, so single-account / DevRoleToggle testing
    // never drops handover notifications.
    const isDevEnvironment = process.env.NODE_ENV !== "production";
    if (excludeUserId && !isDevEnvironment && recipientSet.size > 1) {
      recipientSet.delete(excludeUserId);
    }

    const recipientIds = Array.from(recipientSet);
    if (recipientIds.length === 0) {
      return [];
    }

    await Promise.all(
      recipientIds.map((recipientId) =>
        sendNotification({
          recipientId,
          senderId: senderId ?? undefined,
          type,
          title,
          body,
          actionUrl,
          actionName,
        })
      )
    );

    return recipientIds;
  } catch (err) {
    console.error(`${actionName}: failed for tenant ${normalizedTenantId}:`, err);
    return [];
  }
}