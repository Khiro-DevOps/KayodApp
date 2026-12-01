import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireHrPermission } from "@/lib/rbac/server";
import PageContainer from "@/components/ui/page-container";
import BranchManager from "./branch-manager";
import type { OfficeBranch } from "@/lib/types";
import { canHr } from "@/lib/rbac/permissions";
import { PageHeroHeader } from "@/components/ui/option-b-surfaces";
import TeamHrInvitesCard from "@/components/hr/TeamHrInvitesCard";
import HrTeamMembersCard from "@/components/hr/HrTeamMembersCard";
import HrSettingsTabsClient, {
  type HrSettingsTabKey,
} from "@/components/hr/HrSettingsTabsClient";
import {
  listHrTeamMembersAction,
  listPendingHrInvitesAction,
} from "@/app/(hr)/hr/profile/invite-actions";

export default async function BranchesSettingsPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  const resolvedParams = searchParams ? await searchParams : {};
  const rawTab = resolvedParams?.tab;

  if (
    rawTab === "company_policies" ||
    rawTab === "policies" ||
    rawTab === "clauses"
  ) {
    redirect("/hr/policies");
  }

  const ctx = await requireHrPermission("settings:view");
  const supabase = await createClient();
  const initialTab: HrSettingsTabKey =
    rawTab === "team" ? "team" : "branches";

  const canManageRoles = canHr(
    ctx.hr_role,
    "settings:manage_roles",
    ctx.is_tenant_owner
  );
  const [pendingInvitesResult, teamMembersResult] = await Promise.all([
    canManageRoles ? listPendingHrInvitesAction() : Promise.resolve(null),
    listHrTeamMembersAction(),
  ]);
  const pendingInvites = pendingInvitesResult?.invites ?? [];
  const teamMembers = teamMembersResult.members ?? [];

  let branchesQuery = supabase
    .from("office_branches")
    .select("*")
    .order("created_at", { ascending: false });
  if (ctx.tenant_id) {
    branchesQuery = branchesQuery.eq("tenant_id", ctx.tenant_id);
  }
  const { data: branches } = await branchesQuery.returns<OfficeBranch[]>();

  return (
    <PageContainer>
      <div className="space-y-6">
        <PageHeroHeader
          eyebrow="Workspace Settings"
          title="Office Branches & HR Team"
          subtitle="Manage designated office branches with geofence coordinates and HR team access."
        />
        <HrSettingsTabsClient
          initialTab={initialTab}
          branchesSlot={<BranchManager initialBranches={branches || []} />}
          teamSlot={
            <div className="space-y-6">
              {canManageRoles ? (
                <TeamHrInvitesCard initialInvites={pendingInvites} />
              ) : null}
              <HrTeamMembersCard
                initialMembers={teamMembers}
                currentUserId={ctx.id}
                canManageRoles={canManageRoles}
              />
            </div>
          }
        />
      </div>
    </PageContainer>
  );
}
