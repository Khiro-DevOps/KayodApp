import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isHRRole } from "@/lib/roles";

export interface DirectSupervisorResolution {
  hasSupervisor: boolean;
  supervisorEmployeeId: string | null;
  supervisorProfileId: string | null;
}

/**
 * Resolves whether an employee has an active, non-HR direct supervisor.
 * Routes directly to HR (`hasSupervisor: false`) when:
 * - `reports_to` is null or points to the employee themselves
 * - the referenced supervisor employee is missing or `separated`
 * - the referenced supervisor's profile has an HR/Admin role (approvals belong in `/hr/*`, not `/employee/team`)
 */
export async function resolveDirectSupervisorForRouting(
  admin: SupabaseClient,
  employee: { id: string; reports_to?: string | null }
): Promise<DirectSupervisorResolution> {
  const reportsTo = employee.reports_to?.trim() || null;
  if (!reportsTo || reportsTo === employee.id) {
    return {
      hasSupervisor: false,
      supervisorEmployeeId: null,
      supervisorProfileId: null,
    };
  }

  const { data: supEmp } = await admin
    .from("employees")
    .select("id, profile_id, employment_status, profiles:profiles!profile_id(role)")
    .eq("id", reportsTo)
    .maybeSingle<{
      id: string;
      profile_id: string | null;
      employment_status: string | null;
      profiles?: { role?: string | null } | Array<{ role?: string | null }> | null;
    }>();

  if (!supEmp || supEmp.employment_status === "separated" || !supEmp.profile_id) {
    return {
      hasSupervisor: false,
      supervisorEmployeeId: null,
      supervisorProfileId: null,
    };
  }

  const prof = Array.isArray(supEmp.profiles) ? supEmp.profiles[0] : supEmp.profiles;
  if (isHRRole(prof?.role)) {
    return {
      hasSupervisor: false,
      supervisorEmployeeId: null,
      supervisorProfileId: null,
    };
  }

  return {
    hasSupervisor: true,
    supervisorEmployeeId: supEmp.id,
    supervisorProfileId: supEmp.profile_id,
  };
}
