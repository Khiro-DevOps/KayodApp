import "server-only";

import { getAdminClient } from "@/lib/supabase/admin";
import { canFinalizeSeparationToday } from "@/lib/offboarding-calculations";
import { buildSeparationTransitionNotification } from "@/lib/notification-scope";
import { sendNotification } from "@/lib/notifications";
import {
  ACTIVE_EMPLOYMENT_STATUSES,
  resolveEffectivePortalRole,
} from "@/lib/auth-routing";
import type { UserRole } from "@/lib/types";

export interface SeparationNotificationContext {
  caseId: string;
  employeeId?: string | null;
  tenantId?: string | null;
  separationType?: string | null;
  reason?: string | null;
  lastWorkingDay?: string | null;
}

/**
 * Syncs Supabase Auth `user_metadata.role` to `'applicant'`, deactivates
 * any employee `tenant_memberships` rows, marks stale unread `'employee'`
 * notifications as read, and sends one idempotent separation-sensitive
 * `'applicant'` transition notification confirming verified work experience.
 */
export async function syncSeparatedUserAuthAndMembership(
  admin: ReturnType<typeof getAdminClient>,
  userId: string,
  nowIso: string = new Date().toISOString(),
  offboardingCtx?: SeparationNotificationContext | null
): Promise<void> {
  try {
    const { data: userRes } = await admin.auth.admin.getUserById(userId);
    const existingMeta = (userRes?.user?.user_metadata ?? {}) as Record<
      string,
      unknown
    >;
    if (existingMeta.role !== "applicant") {
      await admin.auth.admin.updateUserById(userId, {
        user_metadata: {
          ...existingMeta,
          role: "applicant",
        },
      });
    }
  } catch (err) {
    console.warn("syncSeparatedUserAuthAndMembership auth metadata warning:", err);
  }

  try {
    await admin
      .from("tenant_memberships")
      .update({
        status: "inactive",
        updated_at: nowIso,
      })
      .eq("user_id", userId)
      .eq("role", "employee");
  } catch {
    // tenant_memberships table may not exist in all environments
  }

  // 1. Purge all employee-portal notifications on separation
  try {
    const { error: scopeDeleteErr } = await admin
      .from("notifications")
      .delete()
      .eq("recipient_id", userId)
      .eq("portal_scope", "employee");

    if (scopeDeleteErr) {
      await admin
        .from("notifications")
        .delete()
        .eq("recipient_id", userId)
        .like("action_url", "/employee%");
    }
  } catch (err) {
    console.warn("syncSeparatedUserAuthAndMembership employee notification purge warning:", err);
  }

  // 2. Purge stale applicant-portal notifications (pre-hire / previous separations) and insert one idempotent separation transition notice
  try {
    let resolvedCase = offboardingCtx ?? null;
    if (!resolvedCase) {
      const { data: latestCase, error: latestCaseErr } = await admin
        .from("offboarding_cases")
        .select("id, employee_id, tenant_id, separation_type, resignation_reason, last_working_day")
        .eq("user_id", userId)
        .eq("status", "completed")
        .order("completed_at", { ascending: false })
        .limit(1)
        .maybeSingle<{
          id: string;
          employee_id: string | null;
          tenant_id: string | null;
          separation_type: string | null;
          resignation_reason: string | null;
          last_working_day: string | null;
        }>();

      if (latestCaseErr) {
        console.warn("syncSeparatedUserAuthAndMembership offboarding_cases lookup warning:", latestCaseErr.message);
      }

      if (latestCase) {
        resolvedCase = {
          caseId: latestCase.id,
          employeeId: latestCase.employee_id,
          tenantId: latestCase.tenant_id,
          separationType: latestCase.separation_type,
          reason: latestCase.resignation_reason,
          lastWorkingDay: latestCase.last_working_day,
        };
      } else {
        // Fallback: look up separated employee row via profile_id, then check offboarding_cases by employee_id
        const { data: sepEmp } = await admin
          .from("employees")
          .select("id, tenant_id, job_title, start_date, end_date, created_at")
          .eq("profile_id", userId)
          .eq("employment_status", "separated")
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle<{
            id: string;
            tenant_id: string | null;
            job_title?: string | null;
            start_date?: string | null;
            end_date?: string | null;
            created_at?: string | null;
          }>();

        if (sepEmp) {
          const { data: caseByEmp } = await admin
            .from("offboarding_cases")
            .select("id, employee_id, tenant_id, separation_type, resignation_reason, last_working_day")
            .eq("employee_id", sepEmp.id)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle<{
              id: string;
              employee_id: string | null;
              tenant_id: string | null;
              separation_type: string | null;
              resignation_reason: string | null;
              last_working_day: string | null;
            }>();

          resolvedCase = caseByEmp
            ? {
                caseId: caseByEmp.id,
                employeeId: caseByEmp.employee_id ?? sepEmp.id,
                tenantId: caseByEmp.tenant_id ?? sepEmp.tenant_id,
                separationType: caseByEmp.separation_type,
                reason: caseByEmp.resignation_reason,
                lastWorkingDay: caseByEmp.last_working_day ?? sepEmp.end_date ?? null,
              }
            : {
                caseId: `emp-${sepEmp.id}`,
                employeeId: sepEmp.id,
                tenantId: sepEmp.tenant_id,
                separationType: "voluntary_resignation",
                reason: null,
                lastWorkingDay: sepEmp.end_date ?? null,
              };
        }
      }
    }

    if (!resolvedCase?.caseId) return;

    // Fetch existing applicant-scoped notifications to purge stale ones and preserve strict single-row idempotency
    let hasCurrentTransitionNotice = false;
    const TRANSITION_TITLE_PREFIXES = [
      "Applicant Portal Ready",
      "Career Transition Support",
      "Contract Completed — Applicant Portal",
      "Account Transitioned to Applicant Portal",
    ];
    const isTransitionNotificationRow = (row: {
      action_url?: string | null;
      title?: string | null;
      metadata?: Record<string, unknown> | null;
    }) => {
      const metaCaseId =
        row.metadata && typeof row.metadata === "object"
          ? row.metadata.offboarding_case_id
          : null;
      if (metaCaseId && metaCaseId === resolvedCase?.caseId) return true;
      if (row.action_url === "/applicant/profile") return true;
      const titleStr = String(row.title ?? "");
      return TRANSITION_TITLE_PREFIXES.some((prefix) =>
        titleStr.startsWith(prefix)
      );
    };

    try {
      const { data: existingApplicantNotifs, error: listAppErr } = await admin
        .from("notifications")
        .select("id, portal_scope, action_url, title, metadata, created_at")
        .eq("recipient_id", userId)
        .order("created_at", { ascending: true });

      if (!listAppErr && Array.isArray(existingApplicantNotifs)) {
        const staleIds: string[] = [];
        const transitionMatches: Array<{ id: string }> = [];

        for (const row of existingApplicantNotifs as Array<{
          id: string;
          portal_scope?: string | null;
          action_url?: string | null;
          title?: string | null;
          metadata?: Record<string, unknown> | null;
        }>) {
          const isApplicantScope =
            row.portal_scope === "applicant" ||
            (!row.portal_scope &&
              !String(row.action_url ?? "").startsWith("/employee") &&
              !String(row.action_url ?? "").startsWith("/hr"));
          if (!isApplicantScope) continue;

          if (isTransitionNotificationRow(row)) {
            transitionMatches.push({ id: row.id });
          } else {
            staleIds.push(row.id);
          }
        }

        if (transitionMatches.length > 0) {
          hasCurrentTransitionNotice = true;
          // Deduplicate: keep only the earliest transition notification row and delete extras
          for (const extra of transitionMatches.slice(1)) {
            staleIds.push(extra.id);
          }
        }

        if (staleIds.length > 0) {
          await admin.from("notifications").delete().in("id", staleIds);
        }
      } else if (listAppErr) {
        // Fallback when `portal_scope` or `metadata` isn't in schema cache yet
        const { data: fallbackRows } = await admin
          .from("notifications")
          .select("id, action_url, title, created_at")
          .eq("recipient_id", userId)
          .order("created_at", { ascending: true });

        const fallbackRowsArr = (fallbackRows ?? []) as Array<{
          id: string;
          action_url?: string | null;
          title?: string | null;
        }>;
        const transitionMatches = fallbackRowsArr.filter((r) =>
          isTransitionNotificationRow(r)
        );
        const idsToDelete: string[] = [];
        if (transitionMatches.length > 0) {
          hasCurrentTransitionNotice = true;
          for (const extra of transitionMatches.slice(1)) {
            idsToDelete.push(extra.id);
          }
        }
        for (const r of fallbackRowsArr) {
          if (
            !isTransitionNotificationRow(r) &&
            !String(r.action_url ?? "").startsWith("/employee") &&
            !String(r.action_url ?? "").startsWith("/hr")
          ) {
            idsToDelete.push(r.id);
          }
        }
        if (idsToDelete.length > 0) {
          await admin.from("notifications").delete().in("id", idsToDelete);
        }
      }
    } catch (purgeAppErr) {
      console.warn("syncSeparatedUserAuthAndMembership stale applicant purge warning:", purgeAppErr);
    }

    if (hasCurrentTransitionNotice) {
      return;
    }

    const [{ data: empRow }, { data: tenantRow }] = await Promise.all([
      resolvedCase.employeeId
        ? admin
            .from("employees")
            .select("job_title, start_date, end_date, created_at, tenant_id")
            .eq("id", resolvedCase.employeeId)
            .maybeSingle<{
              job_title?: string | null;
              start_date?: string | null;
              end_date?: string | null;
              created_at?: string | null;
              tenant_id?: string | null;
            }>()
        : Promise.resolve({ data: null }),
      resolvedCase.tenantId
        ? admin
            .from("tenants")
            .select("name")
            .eq("id", resolvedCase.tenantId)
            .maybeSingle<{ name?: string | null }>()
        : Promise.resolve({ data: null }),
    ]);

    const copy = buildSeparationTransitionNotification({
      separationType: resolvedCase.separationType,
      reason: resolvedCase.reason,
      companyName: tenantRow?.name,
      positionTitle: empRow?.job_title,
      startDate: empRow?.start_date ?? empRow?.created_at ?? null,
      lastWorkingDay: resolvedCase.lastWorkingDay ?? empRow?.end_date ?? null,
    });

    await sendNotification({
      recipientId: userId,
      type: "general",
      portalScope: "applicant",
      title: copy.title,
      body: copy.body,
      actionUrl: "/applicant/profile",
      actionName: "syncSeparatedUserAuthAndMembership",
      metadata: {
        offboarding_case_id: resolvedCase.caseId,
        separation_category: copy.category,
      },
    });
  } catch (err) {
    console.warn("syncSeparatedUserAuthAndMembership transition notification warning:", err);
  }
}

/**
 * Automatic Cutoff on/after last_working_day:
 * If the user has an active employee record and an offboarding case in 'final_pay_ready'
 * (or 'clearance_in_progress' with all clearance items cleared) where today (Asia/Manila) >= last_working_day,
 * transitions employees.employment_status = 'separated', end_date = last_working_day,
 * offboarding_cases.status = 'completed', profiles.role = 'applicant', and syncs auth metadata.
 */
export async function enforceEffectiveSeparationIfDue(
  userId: string
): Promise<boolean> {
  try {
    const admin = getAdminClient();
    const { data: activeEmployee } = await admin
      .from("employees")
      .select("id")
      .eq("profile_id", userId)
      .in("employment_status", [...ACTIVE_EMPLOYMENT_STATUSES])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (!activeEmployee) return false;

    const { data: candidateCase } = await admin
      .from("offboarding_cases")
      .select("id, tenant_id, separation_type, resignation_reason, last_working_day, status")
      .eq("employee_id", activeEmployee.id)
      .in("status", ["final_pay_ready", "clearance_in_progress"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{
        id: string;
        tenant_id: string | null;
        separation_type: string | null;
        resignation_reason: string | null;
        last_working_day: string;
        status: string;
      }>();

    if (!candidateCase || !canFinalizeSeparationToday(candidateCase.last_working_day)) {
      return false;
    }

    if (candidateCase.status === "clearance_in_progress") {
      const { data: items } = await admin
        .from("offboarding_clearance_items")
        .select("status")
        .eq("offboarding_case_id", candidateCase.id);
      if (!items || items.length === 0 || items.some((i) => i.status !== "cleared")) {
        return false;
      }
    }

    const nowIso = new Date().toISOString();
    await Promise.all([
      admin
        .from("offboarding_cases")
        .update({ status: "completed", completed_at: nowIso })
        .eq("id", candidateCase.id),
      admin
        .from("employees")
        .update({
          employment_status: "separated",
          end_date: candidateCase.last_working_day,
          updated_at: nowIso,
        })
        .eq("id", activeEmployee.id),
      admin
        .from("profiles")
        .update({ role: "applicant", updated_at: nowIso })
        .eq("id", userId)
        .eq("role", "employee"),
    ]);

    await syncSeparatedUserAuthAndMembership(admin, userId, nowIso, {
      caseId: candidateCase.id,
      employeeId: activeEmployee.id,
      tenantId: candidateCase.tenant_id,
      separationType: candidateCase.separation_type,
      reason: candidateCase.resignation_reason,
      lastWorkingDay: candidateCase.last_working_day,
    });

    return true;
  } catch (err) {
    console.error("enforceEffectiveSeparationIfDue error:", err);
    return false;
  }
}

export interface UserRoutingContext {
  role: UserRole;
  hrRole: string | null;
  isTenantOwner: boolean;
  hasActiveEmployee: boolean;
  hasSeparatedEmployee: boolean;
}

/**
 * Resolves the authoritative post-login portal role using `profiles.role` and
 * `employees.employment_status`, ensuring separated accounts route to Applicant Portal.
 */
export async function resolveUserRoutingContext(
  userId: string,
  authRole?: string | null
): Promise<UserRoutingContext> {
  await enforceEffectiveSeparationIfDue(userId);

  const admin = getAdminClient();
  const [{ data: profile }, { data: empRows }] = await Promise.all([
    admin
      .from("profiles")
      .select("role, hr_role, is_tenant_owner")
      .eq("id", userId)
      .maybeSingle<{
        role?: string | null;
        hr_role?: string | null;
        is_tenant_owner?: boolean | null;
      }>(),
    admin
      .from("employees")
      .select("id, employment_status")
      .eq("profile_id", userId),
  ]);

  const rows = (empRows ?? []) as Array<{
    id: string;
    employment_status?: string | null;
  }>;

  const hasActiveEmployee = rows.some((r) =>
    ACTIVE_EMPLOYMENT_STATUSES.includes(
      String(r.employment_status ?? "").toLowerCase() as (typeof ACTIVE_EMPLOYMENT_STATUSES)[number]
    )
  );
  const hasSeparatedEmployee = rows.some(
    (r) => String(r.employment_status ?? "").toLowerCase() === "separated"
  );

  const role = resolveEffectivePortalRole({
    profileRole: profile?.role,
    authRole,
    hasActiveEmployee,
    hasSeparatedEmployee,
  });

  return {
    role,
    hrRole: profile?.hr_role ?? null,
    isTenantOwner: Boolean(profile?.is_tenant_owner),
    hasActiveEmployee,
    hasSeparatedEmployee,
  };
}
