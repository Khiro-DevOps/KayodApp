"use client";

import { useState, useTransition } from "react";
import { Crown, Loader2, Shield, Users } from "lucide-react";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";
import {
  updateHrMemberRoleAction,
  type HrTeamMember,
} from "@/app/(hr)/hr/profile/invite-actions";
import {
  HR_ROLE_LABELS,
  HR_SUB_ROLES,
  resolveEffectiveHrRole,
  type HrSubRole,
} from "@/lib/rbac/permissions";

type HrTeamMembersCardProps = {
  initialMembers: HrTeamMember[];
  currentUserId: string;
  canManageRoles: boolean;
};

export default function HrTeamMembersCard({
  initialMembers,
  currentUserId,
  canManageRoles,
}: HrTeamMembersCardProps) {
  const [members, setMembers] = useState<HrTeamMember[]>(initialMembers);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function handleRoleChange(member: HrTeamMember, nextRole: HrSubRole) {
    if (member.hr_role === nextRole) return;

    setError(null);
    setStatusMessage(null);
    setUpdatingId(member.id);

    startTransition(async () => {
      const res = await updateHrMemberRoleAction(member.id, nextRole);
      setUpdatingId(null);

      if (!res.success || !res.member) {
        setError(res.error || "Failed to update team member role.");
        return;
      }

      setMembers((prev) =>
        prev.map((item) => (item.id === res.member!.id ? res.member! : item))
      );
      const memberName =
        [res.member.first_name, res.member.last_name].filter(Boolean).join(" ") ||
        res.member.email ||
        "Team member";
      setStatusMessage(
        `Updated ${memberName} to ${HR_ROLE_LABELS[res.member.hr_role]}.`
      );
    });
  }

  return (
    <WorkspaceCard variant="glass" className="space-y-4 p-6">
      <div className="flex items-start justify-between gap-4 border-b border-[#1E1B4B]/[0.08] pb-4">
        <div className="flex items-center gap-3">
          <WorkspaceIconBadge tone="emerald">
            <Users className="h-4 w-4" />
          </WorkspaceIconBadge>
          <div>
            <h2 className="text-base font-bold text-[#1E1B4B]">HR Team Members</h2>
            <p className="text-xs text-[#5B5896]">
              {canManageRoles
                ? "Manage workspace roles for active HR teammates. Workspace owners retain HR Admin access."
                : "Active HR teammates and their assigned workspace roles."}
            </p>
          </div>
        </div>
        <span className="rounded-full bg-[#F8F9FC] px-3 py-1 text-xs font-semibold text-[#1E1B4B] border border-[#1E1B4B]/10 whitespace-nowrap shrink-0">
          {members.length} {members.length === 1 ? "member" : "members"}
        </span>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          {error}
        </div>
      ) : null}

      {statusMessage ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {statusMessage}
        </div>
      ) : null}

      {members.length === 0 ? (
        <WorkspaceCard variant="inset" className="border-dashed px-3 py-4 text-center text-xs text-[#5B5896]">
          No active HR team members found.
        </WorkspaceCard>
      ) : (
        <WorkspaceCard variant="inset" className="divide-y divide-[#1E1B4B]/[0.06] overflow-hidden">
          {members.map((member) => {
            const effectiveRole = resolveEffectiveHrRole(
              member.hr_role,
              member.is_tenant_owner
            );
            const fullName =
              [member.first_name, member.last_name].filter(Boolean).join(" ") ||
              member.email ||
              "HR Member";
            const isSelf = member.id === currentUserId;
            const isLockedOwner = member.is_tenant_owner;
            const isUpdating = updatingId === member.id;

            return (
              <div
                key={member.id}
                className="flex flex-col gap-2.5 px-4 py-3.5 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-semibold text-[#1E1B4B]">
                      {fullName}
                    </p>
                    {isSelf ? (
                      <span className="rounded-full bg-[#ECEAF9] px-2 py-0.5 text-[10px] font-semibold text-[#1E1B4B]">
                        You
                      </span>
                    ) : null}
                    {member.is_tenant_owner ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        <Crown className="h-3 w-3" />
                        Owner
                      </span>
                    ) : null}
                  </div>
                  {member.email ? (
                    <p className="truncate text-xs text-[#5B5896]">{member.email}</p>
                  ) : null}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {canManageRoles && !isLockedOwner ? (
                    <div className="flex items-center gap-2">
                      {isUpdating ? (
                        <Loader2 className="h-4 w-4 animate-spin text-[#1E1B4B]" />
                      ) : null}
                      <WorkspaceSelect
                        ariaLabel={`Workspace role for ${fullName}`}
                        value={effectiveRole}
                        disabled={isUpdating}
                        onChange={(val) => handleRoleChange(member, val as HrSubRole)}
                        options={HR_SUB_ROLES.map((roleKey) => ({
                          value: roleKey,
                          label: HR_ROLE_LABELS[roleKey],
                        }))}
                        className="w-44"
                        triggerClassName="py-1.5 text-xs"
                      />
                    </div>
                  ) : (
                    <span
                      title={
                        isLockedOwner
                          ? "Workspace owner must remain HR Admin"
                          : undefined
                      }
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#ECEAF9] px-3 py-1 text-xs font-semibold text-[#1E1B4B]"
                    >
                      <Shield className="h-3 w-3" />
                      {HR_ROLE_LABELS[effectiveRole]}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </WorkspaceCard>
      )}
    </WorkspaceCard>
  );
}
