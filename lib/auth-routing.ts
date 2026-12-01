import { effectiveRole, isHRRole, normalizeRole } from "@/lib/roles";
import type { UserRole } from "@/lib/types";

export const ACTIVE_EMPLOYMENT_STATUSES = [
  "active",
  "probationary",
  "offboarding",
] as const;

export interface EffectivePortalRoleInput {
  profileRole?: string | null;
  authRole?: string | null;
  hasActiveEmployee: boolean;
  hasSeparatedEmployee: boolean;
}

/**
 * Resolves the user's portal role after accounting for separation status.
 * A `separated` employee row is NEVER treated as an active employee portal redirect.
 */
export function resolveEffectivePortalRole(
  input: EffectivePortalRoleInput
): UserRole {
  const baseRole = effectiveRole(input.profileRole, input.authRole);

  if (isHRRole(baseRole)) {
    return baseRole;
  }

  if (input.hasActiveEmployee) {
    return "employee";
  }

  if (normalizeRole(input.profileRole) === "candidate") {
    return "candidate";
  }

  if (input.hasSeparatedEmployee) {
    return "candidate";
  }

  return baseRole;
}

/**
 * Returns true only when the user should be blocked from submitting a job application
 * because they are currently onboarded as an active, probationary, or offboarding employee.
 * Separated employees (`employment_status = 'separated'`) are permitted to re-apply.
 */
export function isBlockedFromJobApplication(params: {
  profileRole?: string | null;
  employeeRows?: Array<{
    employment_status?: string | null;
    status?: string | null;
  }> | null;
}): boolean {
  const rows = params.employeeRows ?? [];
  const hasActiveEmployee = rows.some((row) => {
    const empStatus = String(
      row.employment_status ?? row.status ?? ""
    ).toLowerCase();
    return ACTIVE_EMPLOYMENT_STATUSES.includes(
      empStatus as (typeof ACTIVE_EMPLOYMENT_STATUSES)[number]
    );
  });

  if (hasActiveEmployee) {
    return true;
  }

  const hasSeparatedEmployee = rows.some((row) => {
    const empStatus = String(
      row.employment_status ?? row.status ?? ""
    ).toLowerCase();
    return empStatus === "separated";
  });

  if (hasSeparatedEmployee) {
    return false;
  }

  return params.profileRole === "employee";
}
