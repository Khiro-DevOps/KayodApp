import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Profile",
};
import { redirect } from "next/navigation";
import type { Profile } from "@/lib/types";
import { effectiveRole, isHRRole } from "@/lib/roles";
import { canHr, HR_ROLE_LABELS, resolveEffectiveHrRole } from "@/lib/rbac/permissions";
import NotificationPreferencesCard from "@/components/profile/NotificationPreferencesCard";
import TeamHrInvitesCard from "@/components/hr/TeamHrInvitesCard";
import HrTeamMembersCard from "@/components/hr/HrTeamMembersCard";
import HrProfileOverviewCard from "./hr-profile-overview-card";
import {
  listHrTeamMembersAction,
  listPendingHrInvitesAction,
} from "./invite-actions";

function calculateAge(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  const birth = new Date(dateStr);
  if (Number.isNaN(birth.getTime())) return "";
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age -= 1;
  }
  return age >= 0 && age <= 120 ? String(age) : "";
}

export default async function HRProfilePage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;

  const { data: profile } = await supabase
    .from("profiles")
    .select("*, tenants(name)")
    .eq("id", user.id)
    .maybeSingle<Profile & { hr_role?: string | null; is_tenant_owner?: boolean | null; tenants?: { name?: string | null } | null }>();

  const effective = effectiveRole(profile?.role, authRole);
  if (!isHRRole(effective)) {
    redirect("/dashboard");
  }

  const isTenantOwner = Boolean(profile?.is_tenant_owner);
  const effectiveHrRole = resolveEffectiveHrRole(profile?.hr_role, isTenantOwner);
  const canManageRoles = canHr(profile?.hr_role, "settings:manage_roles", isTenantOwner);
  const canViewSettings = canHr(profile?.hr_role, "settings:view", isTenantOwner);

  const [pendingInvitesResult, teamMembersResult] = await Promise.all([
    canManageRoles ? listPendingHrInvitesAction() : Promise.resolve(null),
    canViewSettings ? listHrTeamMembersAction() : Promise.resolve(null),
  ]);
  const pendingInvites = pendingInvitesResult?.invites ?? [];
  const teamMembers = teamMembersResult?.members ?? [];

  const displayName =
    [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") ||
    profile?.email ||
    user.email ||
    "HR Manager";
  const displayEmail = profile?.email || user.email || "";
  const displayPhone = profile?.phone || "No phone provided";
  const companyName = profile?.tenants?.name?.trim() || "Company";

  return (
    <div className="space-y-6">
      <div className="border-b border-[#1E1B4B]/[0.08] pb-5">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#5B5896]">
          ACCOUNT SETTINGS
        </p>
        <h1 className="mt-1 text-2xl sm:text-[26px] font-bold tracking-tight text-[#1E1B4B]">
          HR Account Profile
        </h1>
        <p className="mt-1 text-sm text-[#5B5896]">
          Manage your account identity, HR workspace team, and notification preferences.
        </p>
      </div>

      {/* Combined HR Identity, Personal Details & Log Out Card */}
      <HrProfileOverviewCard
        displayName={displayName}
        displayEmail={displayEmail}
        displayPhone={displayPhone}
        roleLabel={HR_ROLE_LABELS[effectiveHrRole]}
        companyName={companyName}
        dateOfBirth={profile?.date_of_birth ?? null}
        age={calculateAge(profile?.date_of_birth)}
        address={profile?.address ?? null}
        city={profile?.city ?? null}
        country={profile?.country ?? "Philippines"}
      />

      {/* Team & HR Invites (HR Admin / Workspace Owner) */}
      {canManageRoles ? (
        <TeamHrInvitesCard initialInvites={pendingInvites} />
      ) : null}

      {/* HR Team Members (HR Admin editable, HR Generalist read-only) */}
      {canViewSettings ? (
        <HrTeamMembersCard
          initialMembers={teamMembers}
          currentUserId={user.id}
          canManageRoles={canManageRoles}
        />
      ) : null}

      {/* Notification Preferences */}
      <NotificationPreferencesCard
        initialEmail={profile?.email_notifications ?? true}
        initialPush={profile?.push_notifications ?? true}
      />
    </div>
  );
}
