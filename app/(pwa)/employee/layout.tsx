import { redirect } from "next/navigation";

import { getCachedEmployee, getCachedProfile, getCachedUser } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { effectiveRole } from "@/lib/roles";
import { normalizeJobLevel } from "@/lib/workforce-hierarchy";
import { enforceEffectiveSeparationIfDue } from "@/lib/offboarding-server";
import {
  computeEmployeeSidebarBadges,
  EMPTY_EMPLOYEE_SIDEBAR_BADGES,
} from "@/lib/pwa-sidebar-badges";

import PwaShell from "@/components/layout/pwa-shell";

export default async function EmployeeLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await getCachedUser();

  if (!user) {
    redirect("/login");
  }

  // Run separation cutoff check, profile lookup, and employee lookup in parallel
  const [wasSeparatedNow, initialProfile, initialEmployee] = await Promise.all([
    enforceEffectiveSeparationIfDue(user.id),
    getCachedProfile(user.id),
    getCachedEmployee(user.id),
  ]);

  let profile = initialProfile;
  let myEmployee = initialEmployee;
  if (wasSeparatedNow) {
    const admin = getAdminClient();
    const [{ data: freshProfile }, { data: freshEmp }] = await Promise.all([
      admin
        .from("profiles")
        .select("id, role, first_name, last_name, avatar_url, tenant_id")
        .eq("id", user.id)
        .maybeSingle(),
      admin
        .from("employees")
        .select("id, tenant_id, job_level, employment_status")
        .eq("profile_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (freshProfile) {
      profile = { ...(profile ?? ({} as NonNullable<typeof profile>)), ...freshProfile };
    }
    if (freshEmp) {
      myEmployee = { ...(myEmployee ?? ({} as NonNullable<typeof myEmployee>)), ...freshEmp };
    }
  }

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;

  let role = effectiveRole(profile?.role, authRole);
  const isHrUser = role === "hr_manager" || role === "admin";
  const hasActiveTenantEmployee =
    Boolean(myEmployee?.id) &&
    myEmployee?.employment_status === "active" &&
    (!profile?.tenant_id ||
      !myEmployee?.tenant_id ||
      myEmployee.tenant_id === profile.tenant_id);

  if (isHrUser && !hasActiveTenantEmployee) {
    redirect("/hr");
  }

  // Activation safety net: promote applicant/candidate with an active employee record
  if (String(role) === "applicant" || role === "candidate") {
    try {
      if (myEmployee?.employment_status === "active") {
        const admin = getAdminClient();
        await admin
          .from("profiles")
          .update({ role: "employee", updated_at: new Date().toISOString() })
          .eq("id", user.id);
        role = "employee";
      }
    } catch (err) {
      console.error("EmployeeLayout activation safety net error:", err);
    }
  }

  let allowSeparatedReadOnly = false;
  if (role !== "employee" && !(isHrUser && hasActiveTenantEmployee)) {
    if (String(role) === "applicant" || role === "candidate") {
      allowSeparatedReadOnly = myEmployee?.employment_status === "separated";
    }
    if (!allowSeparatedReadOnly) {
      redirect("/applicant/dashboard");
    }
  }

  const first = (profile?.first_name || (typeof user.user_metadata?.first_name === "string" ? user.user_metadata.first_name : "")).trim();
  const last = (profile?.last_name || (typeof user.user_metadata?.last_name === "string" ? user.user_metadata.last_name : "")).trim();
  const displayName =
    [first, last].filter(Boolean).join(" ").trim() ||
    (typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name.trim() : "") ||
    (user.email ?? "Employee").split("@")[0];
  const userInitials = first && last
    ? `${first[0]}${last[0]}`.toUpperCase()
    : first
      ? first.slice(0, 2).toUpperCase()
      : (user.email ?? "U").slice(0, 2).toUpperCase();

  let companyName: string | null = null;
  let showMyTeamNav = false;
  let sidebarBadges = EMPTY_EMPLOYEE_SIDEBAR_BADGES;
  const isSeparated = myEmployee?.employment_status === "separated";
  try {
    const admin = getAdminClient();
    const tenantId = profile?.tenant_id?.trim() || myEmployee?.tenant_id?.trim() || "";

    const isLeadOrAbove =
      !isSeparated && myEmployee?.job_level
        ? normalizeJobLevel(myEmployee.job_level) !== "staff"
        : false;

    const needsTeamCountCheck = !isLeadOrAbove && !isSeparated && Boolean(myEmployee?.id);

    const [tenantRes, reportsRes, interviewsRes] = await Promise.all([
      tenantId
        ? admin
            .from("tenants")
            .select("name")
            .eq("id", tenantId)
            .maybeSingle<{ name?: string | null }>()
        : Promise.resolve({ data: null }),
      needsTeamCountCheck && myEmployee?.id
        ? admin
            .from("employees")
            .select("id", { count: "exact", head: true })
            .eq("reports_to", myEmployee.id)
            .eq("employment_status", "active")
        : Promise.resolve({ count: 0 }),
      needsTeamCountCheck
        ? admin
            .from("interview_schedules")
            .select("id", { count: "exact", head: true })
            .eq("panelist_user_id", user.id)
        : Promise.resolve({ count: 0 }),
    ]);

    companyName = tenantRes.data?.name?.trim() || null;
    showMyTeamNav =
      isLeadOrAbove || (reportsRes.count ?? 0) > 0 || (interviewsRes.count ?? 0) > 0;

    sidebarBadges = await computeEmployeeSidebarBadges({
      client: admin,
      userId: user.id,
      employeeId: myEmployee?.id,
      tenantId,
      showMyTeamNav,
      isSeparated: isSeparated || allowSeparatedReadOnly,
    });
  } catch {
    companyName = null;
    showMyTeamNav = false;
    sidebarBadges = EMPTY_EMPLOYEE_SIDEBAR_BADGES;
  }

  const navItems = isSeparated || allowSeparatedReadOnly
    ? [
        { label: "Offboarding", href: "/employee/offboarding", icon: "exit_to_app" },
        { label: "Payslips", href: "/employee/payslips", icon: "payments" },
        { label: "Applicant Home", href: "/applicant/dashboard", icon: "home" },
      ]
    : [
        { label: "Home", href: "/employee/dashboard", icon: "home" },
        { label: "Schedule", href: "/employee/schedule", icon: "calendar_today", badge: sidebarBadges.schedule ?? undefined },
        { label: "Leaves", href: "/employee/leaves", icon: "event_note", badge: sidebarBadges.leaves ?? undefined },
        ...(showMyTeamNav
          ? [{ label: "My Team", href: "/employee/team", icon: "groups", badge: sidebarBadges.team ?? undefined }]
          : []),
        { label: "Payslips", href: "/employee/payslips", icon: "payments" },
        { label: "Profile", href: "/employee/profile", icon: "person" },
      ];

  return (
    <PwaShell
      variant="employee"
      userId={user.id}
      userInitials={userInitials}
      initialDisplayName={displayName}
      initialAvatarUrl={profile?.avatar_url ?? null}
      initialCompanyName={companyName}
      canSwitchToHr={isHrUser && hasActiveTenantEmployee}
      config={{
        label: "Employee Portal",
        navItems,
        bottomBadges: {
          onboarding: sidebarBadges.onboarding,
          notices: sidebarBadges.notices,
        },
      }}
    >
      {children}
    </PwaShell>
  );
}