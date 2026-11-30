import "server-only";

import { getAdminClient } from "@/lib/supabase/admin";
import { canFinalizeSeparationToday } from "@/lib/offboarding-calculations";

/**
 * Automatic Cutoff on/after last_working_day:
 * If the user has an active employee record and an offboarding case in 'final_pay_ready'
 * (or 'clearance_in_progress' with all clearance items cleared) where today (Asia/Manila) >= last_working_day,
 * transitions employees.employment_status = 'separated', end_date = last_working_day,
 * offboarding_cases.status = 'completed', and profiles.role = 'applicant'.
 */
export async function enforceEffectiveSeparationIfDue(
  userId: string
): Promise<boolean> {
  try {
    const admin = getAdminClient();
    const { data: activeEmployee } = await admin
      .from("employees")
      .select("id")
      .eq("profile_id", userId)
      .eq("employment_status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (!activeEmployee) return false;

    const { data: candidateCase } = await admin
      .from("offboarding_cases")
      .select("id, last_working_day, status")
      .eq("employee_id", activeEmployee.id)
      .in("status", ["final_pay_ready", "clearance_in_progress"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string; last_working_day: string; status: string }>();

    if (!candidateCase || !canFinalizeSeparationToday(candidateCase.last_working_day)) {
      return false;
    }

    if (candidateCase.status === "clearance_in_progress") {
      const { data: items } = await admin
        .from("offboarding_clearance_items")
        .select("status")
        .eq("offboarding_case_id", candidateCase.id);
      if (!items || items.length === 0 || items.some((i) => i.status !== "cleared")) {
        return false;
      }
    }

    const nowIso = new Date().toISOString();
    await Promise.all([
      admin
        .from("offboarding_cases")
        .update({ status: "completed", completed_at: nowIso })
        .eq("id", candidateCase.id),
      admin
        .from("employees")
        .update({
          employment_status: "separated",
          end_date: candidateCase.last_working_day,
          updated_at: nowIso,
        })
        .eq("id", activeEmployee.id),
      admin
        .from("profiles")
        .update({ role: "applicant", updated_at: nowIso })
        .eq("id", userId)
        .eq("role", "employee"),
    ]);

    return true;
  } catch (err) {
    console.error("enforceEffectiveSeparationIfDue error:", err);
    return false;
  }
}
