import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { getHrSessionContext } from "@/lib/rbac/server";
import { resolveEffectiveHrRole, type HrSubRole } from "@/lib/rbac/permissions";
import { computeHrSidebarBadges } from "@/lib/hr-sidebar-badges";
import HrDashboardShell from "./hr-dashboard-shell";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const ctx = await getHrSessionContext();

  if (!ctx) {
    redirect("/login");
  }

  let initialHrRole: HrSubRole = ctx.hr_role;
  let initialIsTenantOwner = ctx.is_tenant_owner;
  let initialDisplayName = "Admin User";
  let initialCompanyName = "Company";
  let initialAvatarUrl: string | null = null;

  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("first_name, last_name, avatar_url, tenant_id, hr_role, is_tenant_owner, tenants(name)")
    .eq("id", ctx.id)
    .maybeSingle<{
      first_name?: string | null;
      last_name?: string | null;
      avatar_url?: string | null;
      tenant_id?: string | null;
      hr_role?: string | null;
      is_tenant_owner?: boolean | null;
      tenants?: { name?: string | null } | Array<{ name?: string | null }> | null;
    }>();

  if (profile) {
    initialIsTenantOwner = Boolean(profile.is_tenant_owner);
    initialHrRole = resolveEffectiveHrRole(profile.hr_role, initialIsTenantOwner);
    initialDisplayName =
      [profile.first_name ?? "", profile.last_name ?? ""]
        .filter(Boolean)
        .join(" ") || "Admin User";
    initialAvatarUrl = profile.avatar_url ?? null;

    const tenantRel = Array.isArray(profile.tenants)
      ? profile.tenants[0]
      : profile.tenants;
    let resolvedCompany = tenantRel?.name?.trim() || "";
    if (!resolvedCompany && profile.tenant_id) {
      const { data: tenantRow } = await supabase
        .from("tenants")
        .select("name")
        .eq("id", profile.tenant_id)
        .maybeSingle<{ name?: string | null }>();
      resolvedCompany = tenantRow?.name?.trim() || "";
    }
    initialCompanyName = resolvedCompany || "Company";
  }

  const admin = getAdminClient();
  const resolvedTenantId = profile?.tenant_id ?? ctx.tenant_id ?? null;

  let activeEmployeeQuery = admin
    .from("employees")
    .select("id")
    .eq("profile_id", ctx.id)
    .eq("employment_status", "active")
    .limit(1);
  if (resolvedTenantId) {
    activeEmployeeQuery = activeEmployeeQuery.eq("tenant_id", resolvedTenantId);
  }

  const [initialBadges, { data: activeEmployeeRow }] = await Promise.all([
    computeHrSidebarBadges({
      client: admin,
      userId: ctx.id,
      tenantId: resolvedTenantId,
      hrRole: initialHrRole,
      isTenantOwner: initialIsTenantOwner,
    }),
    activeEmployeeQuery.maybeSingle<{ id: string }>(),
  ]);

  const canSwitchToEmployee = Boolean(activeEmployeeRow?.id);

  return (
    <HrDashboardShell
      userId={ctx.id}
      initialHrRole={initialHrRole}
      initialIsTenantOwner={initialIsTenantOwner}
      initialDisplayName={initialDisplayName}
      initialCompanyName={initialCompanyName}
      initialAvatarUrl={initialAvatarUrl}
      initialBadges={initialBadges}
      canSwitchToEmployee={canSwitchToEmployee}
    >
      {children}
    </HrDashboardShell>
  );
}
