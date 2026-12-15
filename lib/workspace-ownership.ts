import "server-only";

import type { getAdminClient } from "@/lib/supabase/admin";
import { resolveEffectiveHrRole } from "@/lib/rbac/permissions";

/**
 * Determines whether the given HR user is the Workspace Owner of `tenantId`.
 *
 * Primary source of truth:
 * - `profiles.is_tenant_owner = true` (set atomically by `create_tenant_for_hr`
 *   and explicitly `false` for invited HR staff via `accept_hr_invite`).
 *
 * Legacy fallback (only when NO profile in the tenant has `is_tenant_owner = true`):
 * - User must NOT have an invite record in `tenant_invites` for this tenant,
 *   must hold effective `hr_admin` role, and their employee record must have
 *   `reports_to IS NULL`.
 */
export async function resolveIsWorkspaceOwner(
  admin: ReturnType<typeof getAdminClient>,
  params: {
    tenantId: string | null | undefined;
    profileId: string | null | undefined;
    hrRole?: string | null;
    isTenantOwnerFlag?: boolean | null;
    employeeReportsTo?: string | null;
  }
): Promise<boolean> {
  const { tenantId, profileId } = params;
  if (!tenantId || !profileId) {
    return false;
  }

  if (Boolean(params.isTenantOwnerFlag)) {
    return true;
  }

  try {
    const { data: explicitOwners } = await admin
      .from("profiles")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("is_tenant_owner", true);

    if (Array.isArray(explicitOwners) && explicitOwners.length > 0) {
      return explicitOwners.some((row) => row.id === profileId);
    }

    const effectiveHrRole = resolveEffectiveHrRole(params.hrRole, false);
    if (effectiveHrRole !== "hr_admin") {
      return false;
    }

    if (params.employeeReportsTo !== null && params.employeeReportsTo !== undefined) {
      return false;
    }

    const { data: profileRow } = await admin
      .from("profiles")
      .select("email, is_tenant_owner")
      .eq("id", profileId)
      .eq("tenant_id", tenantId)
      .maybeSingle<{ email?: string | null; is_tenant_owner?: boolean | null }>();

    if (!profileRow) {
      return false;
    }

    if (Boolean(profileRow.is_tenant_owner)) {
      return true;
    }

    const normalizedEmail = (profileRow.email ?? "").trim().toLowerCase();
    if (normalizedEmail) {
      const { data: inviteMatch } = await admin
        .from("tenant_invites")
        .select("id")
        .eq("tenant_id", tenantId)
        .eq("invited_email", normalizedEmail)
        .limit(1)
        .maybeSingle<{ id: string }>();

      if (inviteMatch?.id) {
        return false;
      }
    }

    return true;
  } catch (err) {
    console.warn("[resolveIsWorkspaceOwner] fallback lookup failed:", err);
    return false;
  }
}

