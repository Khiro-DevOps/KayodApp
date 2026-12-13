import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { getHrSessionContext } from "@/lib/rbac/server";
import { canHr, resolveEffectiveHrRole, type HrSubRole } from "@/lib/rbac/permissions";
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

  let initialInterviewsBadge: string | null = null;
  if (canHr(initialHrRole, "interviews:conduct", initialIsTenantOwner)) {
    const admin = getAdminClient();
    const phtDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const phtTodayStartIso = new Date(`${phtDate}T00:00:00+08:00`).toISOString();

    const { data: scheduleRows } = await admin
      .from("interview_schedules")
      .select(
        "id, tenant_id, interviewer_id, direct_job:job_postings!interview_schedules_job_id_fkey(tenant_id), application:job_applications!interview_schedules_application_id_fkey(job:job_postings!job_applications_job_id_fkey(tenant_id))"
      )
      .in("status", ["scheduled", "confirmed", "in_progress"])
      .gte("scheduled_at", phtTodayStartIso);

    const tenantId = profile?.tenant_id ?? null;
    const count = (scheduleRows ?? []).filter((row) => {
      const r = row as {
        tenant_id?: string | null;
        interviewer_id?: string | null;
        direct_job?: { tenant_id?: string | null } | Array<{ tenant_id?: string | null }> | null;
        application?:
          | { job?: { tenant_id?: string | null } | Array<{ tenant_id?: string | null }> | null }
          | Array<{ job?: { tenant_id?: string | null } | Array<{ tenant_id?: string | null }> | null }>
          | null;
      };
      const directJob = Array.isArray(r.direct_job) ? r.direct_job[0] : r.direct_job;
      const app = Array.isArray(r.application) ? r.application[0] : r.application;
      const appJob = Array.isArray(app?.job) ? app?.job[0] : app?.job;
      const rowTenantId = r.tenant_id ?? directJob?.tenant_id ?? appJob?.tenant_id ?? null;
      if (tenantId) {
        return rowTenantId === tenantId;
      }
      return r.interviewer_id === ctx.id;
    }).length;

    initialInterviewsBadge = count > 0 ? String(count) : null;
  }

  return (
    <HrDashboardShell
      userId={ctx.id}
      initialHrRole={initialHrRole}
      initialIsTenantOwner={initialIsTenantOwner}
      initialDisplayName={initialDisplayName}
      initialCompanyName={initialCompanyName}
      initialAvatarUrl={initialAvatarUrl}
      initialInterviewsBadge={initialInterviewsBadge}
    >
      {children}
    </HrDashboardShell>
  );
}
