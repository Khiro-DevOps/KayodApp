import "server-only";
import type { getAdminClient } from "@/lib/supabase/admin";

export type DevResolvedProfile = {
  id: string;
  email: string | null;
  role: string | null;
  hr_role: string | null;
  is_tenant_owner: boolean | null;
  tenant_id: string | null;
};

/**
 * Resolves a profile by email (case-insensitive) or userId using the admin client.
 * Kept in a plain server-only module (NOT a `"use server"` action file) so it is
 * never exposed as a callable Next.js Server Action endpoint.
 */
export async function findAndSyncDevProfile(
  admin: ReturnType<typeof getAdminClient>,
  params: { email?: string | null; fallbackUserId?: string | null }
): Promise<{ profile: DevResolvedProfile | null; error?: string }> {
  const trimmedEmail = params.email?.trim().toLowerCase() || "";
  let profile: DevResolvedProfile | null = null;

  if (trimmedEmail) {
    const { data, error } = await admin
      .from("profiles")
      .select("id, email, role, hr_role, is_tenant_owner, tenant_id")
      .ilike("email", trimmedEmail)
      .maybeSingle<DevResolvedProfile>();

    if (error) {
      return { profile: null, error: error.message };
    }
    profile = data ?? null;

    if (!profile) {
      const { data: listData } = await admin.auth.admin.listUsers({
        page: 1,
        perPage: 1000,
      });
      const authUser = (listData?.users ?? []).find(
        (u) => u.email?.trim().toLowerCase() === trimmedEmail
      );
      if (authUser) {
        const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
        const [{ data: tm }, { data: ti }] = await Promise.all([
          admin
            .from("tenant_members")
            .select("tenant_id, role")
            .eq("user_id", authUser.id)
            .eq("is_active", true)
            .maybeSingle<{ tenant_id?: string | null; role?: string | null }>(),
          admin
            .from("tenant_invites")
            .select("tenant_id, invited_hr_role")
            .ilike("invited_email", trimmedEmail)
            .not("accepted_at", "is", null)
            .order("accepted_at", { ascending: false })
            .limit(1)
            .maybeSingle<{ tenant_id?: string | null; invited_hr_role?: string | null }>(),
        ]);

        const resolvedTenantId =
          tm?.tenant_id ??
          ti?.tenant_id ??
          (typeof meta.tenant_id === "string" ? meta.tenant_id : null);
        const resolvedHrRole =
          tm?.role ??
          ti?.invited_hr_role ??
          (typeof meta.hr_role === "string" ? meta.hr_role : null);
        const isHr =
          Boolean(resolvedTenantId) ||
          ["hr", "hr_manager", "hr_admin", "hr_generalist", "recruiter", "admin"].includes(
            String(meta.role ?? "").toLowerCase()
          );

        const upsertRow = {
          id: authUser.id,
          email: trimmedEmail,
          first_name:
            typeof meta.first_name === "string" && meta.first_name.trim()
              ? meta.first_name.trim()
              : trimmedEmail.split("@")[0],
          last_name:
            typeof meta.last_name === "string" ? meta.last_name.trim() : "",
          role: isHr ? "hr_manager" : "candidate",
          hr_role: resolvedHrRole ?? (isHr ? "hr_generalist" : null),
          tenant_id: resolvedTenantId,
          updated_at: new Date().toISOString(),
        };

        const { data: created } = await admin
          .from("profiles")
          .upsert(upsertRow, { onConflict: "id" })
          .select("id, email, role, hr_role, is_tenant_owner, tenant_id")
          .maybeSingle<DevResolvedProfile>();
        profile = created ?? null;
      }
    }
  } else if (params.fallbackUserId) {
    const { data, error } = await admin
      .from("profiles")
      .select("id, email, role, hr_role, is_tenant_owner, tenant_id")
      .eq("id", params.fallbackUserId)
      .maybeSingle<DevResolvedProfile>();
    if (error) {
      return { profile: null, error: error.message };
    }
    profile = data ?? null;
  }

  if (!profile) {
    return {
      profile: null,
      error: trimmedEmail
        ? `No profile was found for ${trimmedEmail}.`
        : "No profile was found.",
    };
  }

  if (!profile.tenant_id || !profile.hr_role) {
    const emailToMatch = (profile.email ?? trimmedEmail).trim().toLowerCase();
    const [{ data: tm }, { data: ti }] = await Promise.all([
      admin
        .from("tenant_members")
        .select("tenant_id, role")
        .eq("user_id", profile.id)
        .eq("is_active", true)
        .maybeSingle<{ tenant_id?: string | null; role?: string | null }>(),
      emailToMatch
        ? admin
            .from("tenant_invites")
            .select("tenant_id, invited_hr_role")
            .ilike("invited_email", emailToMatch)
            .not("accepted_at", "is", null)
            .order("accepted_at", { ascending: false })
            .limit(1)
            .maybeSingle<{ tenant_id?: string | null; invited_hr_role?: string | null }>()
        : Promise.resolve({ data: null }),
    ]);

    const patch: Record<string, unknown> = {};
    const inferredTenantId = tm?.tenant_id ?? ti?.tenant_id ?? null;
    const inferredHrRole = tm?.role ?? ti?.invited_hr_role ?? null;
    if (!profile.tenant_id && inferredTenantId) {
      patch.tenant_id = inferredTenantId;
    }
    if (!profile.hr_role && inferredHrRole) {
      patch.hr_role = inferredHrRole;
    }
    if (!profile.email && emailToMatch) {
      patch.email = emailToMatch;
    }
    if (Object.keys(patch).length > 0) {
      patch.updated_at = new Date().toISOString();
      const { data: backfilled } = await admin
        .from("profiles")
        .update(patch)
        .eq("id", profile.id)
        .select("id, email, role, hr_role, is_tenant_owner, tenant_id")
        .maybeSingle<DevResolvedProfile>();
      if (backfilled) {
        profile = backfilled;
      }
    }
  }

  return { profile };
}
