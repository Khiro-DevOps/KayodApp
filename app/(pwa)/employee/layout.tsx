import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { effectiveRole } from "@/lib/roles";
import { normalizeJobLevel } from "@/lib/workforce-hierarchy";
import { enforceEffectiveSeparationIfDue } from "@/lib/offboarding-server";
import type { Profile } from "@/lib/types";

import PwaShell from "@/components/layout/pwa-shell";

export default async function EmployeeLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return <>{children}</>;
  }

  // Automatic Cutoff on/after last_working_day
  await enforceEffectiveSeparationIfDue(user.id);

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, first_name, last_name, avatar_url, tenant_id")
    .eq("id", user.id)
    .maybeSingle<Pick<Profile, "role" | "first_name" | "last_name" | "avatar_url" | "tenant_id">>();

  let role = effectiveRole(profile?.role, authRole);

  if (role === "hr_manager" || role === "admin") {
    redirect("/hr");
  }

  // Activation safety net: promote applicant/candidate with an active employee record
  if (String(role) === "applicant" || role === "candidate") {
    try {
      const admin = getAdminClient();
      const { data: activeEmployee } = await admin
        .from("employees")
        .select("id")
        .eq("profile_id", user.id)
        .eq("employment_status", "active")
        .maybeSingle();

      if (activeEmployee) {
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
  if (role !== "employee") {
    if (String(role) === "applicant" || role === "candidate") {
      const admin = getAdminClient();
      const { data: separatedEmp } = await admin
        .from("employees")
        .select("id")
        .eq("profile_id", user.id)
        .eq("employment_status", "separated")
        .limit(1)
        .maybeSingle();
      allowSeparatedReadOnly = Boolean(separatedEmp);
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
  let isSeparated = false;
  try {
    const admin = getAdminClient();
    let tenantId = profile?.tenant_id?.trim() || "";

    const { data: myEmployee } = await admin
      .from("employees")
      .select("id, tenant_id, job_level, employment_status")
      .eq("profile_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{
        id: string;
        tenant_id?: string | null;
        job_level?: string | null;
        employment_status?: string | null;
      }>();

    isSeparated = myEmployee?.employment_status === "separated";

    if (!tenantId) {
      tenantId = myEmployee?.tenant_id?.trim() || "";
    }

    const isLeadOrAbove =
      !isSeparated && myEmployee?.job_level
        ? normalizeJobLevel(myEmployee.job_level) !== "staff"
        : false;

    if (isLeadOrAbove) {
      showMyTeamNav = true;
    } else if (!isSeparated && myEmployee?.id) {
      const [{ count: reportsCount }, { count: interviewsCount }] = await Promise.all([
        admin
          .from("employees")
          .select("id", { count: "exact", head: true })
          .eq("reports_to", myEmployee.id)
          .eq("employment_status", "active"),
        admin
          .from("interview_schedules")
          .select("id", { count: "exact", head: true })
          .eq("panelist_user_id", user.id),
      ]);
      showMyTeamNav = (reportsCount ?? 0) > 0 || (interviewsCount ?? 0) > 0;
    }

    if (tenantId) {
      const { data: tenantRow } = await admin
        .from("tenants")
        .select("name")
        .eq("id", tenantId)
        .maybeSingle<{ name?: string | null }>();
      companyName = tenantRow?.name?.trim() || null;
    }
  } catch {
    companyName = null;
    showMyTeamNav = false;
  }

  const navItems = isSeparated || allowSeparatedReadOnly
    ? [
        { label: "Offboarding", href: "/employee/offboarding", icon: "exit_to_app" },
        { label: "Payslips", href: "/employee/payslips", icon: "payments" },
        { label: "Applicant Home", href: "/applicant/dashboard", icon: "home" },
      ]
    : [
        { label: "Home", href: "/employee/dashboard", icon: "home" },
        { label: "Schedule", href: "/employee/schedule", icon: "calendar_today" },
        { label: "Leaves", href: "/employee/leaves", icon: "event_note" },
        ...(showMyTeamNav
          ? [{ label: "My Team", href: "/employee/team", icon: "groups" }]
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
      config={{
        label: "Employee Portal",
        navItems,
      }}
    >
      {children}
    </PwaShell>
  );
}