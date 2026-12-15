"use server";

import { revalidatePath } from "next/cache";
import { getAdminClient } from "@/lib/supabase/admin";
import { canHr } from "@/lib/rbac/permissions";
import { getHrSessionContext } from "@/lib/rbac/server";
import { resolveIsWorkspaceOwner } from "@/lib/workspace-ownership";

type TargetEmployeeCompensationRow = {
  id: string;
  profile_id: string | null;
  reports_to?: string | null;
  base_salary?: number | string | null;
  monthly_allowance?: number | string | null;
  attendance_incentive?: number | string | null;
  pay_frequency?: string | null;
};

async function recordWorkspaceOwnerCompensationAudit(
  admin: ReturnType<typeof getAdminClient>,
  entry: {
    tenantId: string;
    employeeId: string;
    actorProfileId: string;
    actorHrRole: string;
    previousValues: Record<string, unknown>;
    newValues: Record<string, unknown>;
    updatedAt: string;
  }
): Promise<void> {
  const metadata = {
    actor_hr_role: entry.actorHrRole,
    override_reason: "workspace_owner_self_edit",
    recorded_at: entry.updatedAt,
  };

  console.info(
    "[AUDIT] workspace_owner_self_compensation_update",
    JSON.stringify({
      tenant_id: entry.tenantId,
      employee_id: entry.employeeId,
      actor_profile_id: entry.actorProfileId,
      previous_values: entry.previousValues,
      new_values: entry.newValues,
      metadata,
    })
  );

  try {
    const { error } = await admin.from("compensation_audit_logs").insert({
      tenant_id: entry.tenantId,
      employee_id: entry.employeeId,
      actor_profile_id: entry.actorProfileId,
      action: "workspace_owner_self_compensation_update",
      is_self_edit: true,
      previous_values: entry.previousValues,
      new_values: entry.newValues,
      metadata,
      created_at: entry.updatedAt,
    });

    if (error) {
      console.warn(
        "[recordWorkspaceOwnerCompensationAudit] audit table insert skipped:",
        error.message
      );
    }
  } catch (err) {
    console.warn("[recordWorkspaceOwnerCompensationAudit] unexpected error:", err);
  }
}

export async function updateEmployeeCompensationAction(formData: FormData): Promise<{
  ok: boolean;
  success: boolean;
  warning?: string;
  error?: string;
}> {
  const ctx = await getHrSessionContext();
  if (!ctx) {
    return { ok: false, success: false, error: "Unauthorized" };
  }

  if (
    !canHr(ctx.hr_role, "workforce:manage", ctx.is_tenant_owner) &&
    !canHr(ctx.hr_role, "payroll:manage", ctx.is_tenant_owner)
  ) {
    return { ok: false, success: false, error: "Forbidden: insufficient HR permissions" };
  }

  if (!ctx.tenant_id) {
    return { ok: false, success: false, error: "Forbidden: missing tenant scope" };
  }

  const admin = getAdminClient();

  const employeeId = String(formData.get("employee_id") ?? "").trim();
  const rawSalary = Number(formData.get("base_salary"));
  const rawAllowance = Number(formData.get("monthly_allowance") ?? 0);
  const rawIncentive = Number(formData.get("attendance_incentive") ?? 0);
  const rawFreq = String(formData.get("pay_frequency") ?? "monthly").trim().toLowerCase();
  const payFrequency =
    rawFreq === "semi_monthly" || rawFreq === "weekly" || rawFreq === "bi_weekly"
      ? rawFreq
      : "monthly";

  const MAX_COMPENSATION = 100_000_000;

  if (!employeeId) {
    return { ok: false, success: false, error: "Missing employee ID" };
  }
  if (!Number.isFinite(rawSalary) || rawSalary < 0 || rawSalary > MAX_COMPENSATION) {
    return { ok: false, success: false, error: "Base salary must be a valid non-negative number" };
  }
  if (!Number.isFinite(rawAllowance) || rawAllowance < 0 || rawAllowance > MAX_COMPENSATION) {
    return { ok: false, success: false, error: "Monthly allowance must be a valid non-negative number" };
  }
  if (!Number.isFinite(rawIncentive) || rawIncentive < 0 || rawIncentive > MAX_COMPENSATION) {
    return { ok: false, success: false, error: "Attendance incentive must be a valid non-negative number" };
  }

  let { data: targetEmp, error: fetchErr } = await admin
    .from("employees")
    .select(
      "id, profile_id, reports_to, base_salary, monthly_allowance, attendance_incentive, pay_frequency"
    )
    .eq("id", employeeId)
    .eq("tenant_id", ctx.tenant_id)
    .maybeSingle<TargetEmployeeCompensationRow>();

  if (
    fetchErr &&
    (fetchErr.message.includes("monthly_allowance") ||
      fetchErr.message.includes("attendance_incentive") ||
      fetchErr.message.includes("reports_to"))
  ) {
    const fallbackFetch = await admin
      .from("employees")
      .select("id, profile_id, base_salary, pay_frequency")
      .eq("id", employeeId)
      .eq("tenant_id", ctx.tenant_id)
      .maybeSingle<TargetEmployeeCompensationRow>();
    targetEmp = fallbackFetch.data;
    fetchErr = fallbackFetch.error;
  }

  if (fetchErr) {
    return { ok: false, success: false, error: "Failed to load employee" };
  }
  if (!targetEmp) {
    return { ok: false, success: false, error: "Employee not found" };
  }

  const isOwnRecord = Boolean(targetEmp.profile_id && targetEmp.profile_id === ctx.id);
  let isOwnerSelfEdit = false;

  if (isOwnRecord) {
    const isWorkspaceOwner = await resolveIsWorkspaceOwner(admin, {
      tenantId: ctx.tenant_id,
      profileId: ctx.id,
      hrRole: ctx.hr_role,
      isTenantOwnerFlag: ctx.is_tenant_owner,
      employeeReportsTo: targetEmp.reports_to ?? null,
    });

    if (!isWorkspaceOwner) {
      return {
        ok: false,
        success: false,
        error: "Self-service guardrail: you cannot edit your own compensation or salary.",
      };
    }
    isOwnerSelfEdit = true;
  }

  const nowIso = new Date().toISOString();

  const { error: updateErr } = await admin
    .from("employees")
    .update({
      base_salary: rawSalary,
      pay_frequency: payFrequency,
      monthly_allowance: rawAllowance,
      attendance_incentive: rawIncentive,
      updated_at: nowIso,
    })
    .eq("id", employeeId)
    .eq("tenant_id", ctx.tenant_id);

  let warning: string | undefined;

  if (updateErr) {
    const errMsg = updateErr.message.toLowerCase();
    if (
      errMsg.includes("monthly_allowance") ||
      errMsg.includes("attendance_incentive") ||
      errMsg.includes("pay_frequency") ||
      errMsg.includes("schema cache") ||
      errMsg.includes("check constraint") ||
      errMsg.includes("invalid input value for enum") ||
      errMsg.includes("updated_at")
    ) {
      const { error: fallbackFreqErr } = await admin
        .from("employees")
        .update({
          base_salary: rawSalary,
          pay_frequency: payFrequency,
          updated_at: nowIso,
        })
        .eq("id", employeeId)
        .eq("tenant_id", ctx.tenant_id);

      if (!fallbackFreqErr) {
        warning = "Saved base salary & pay frequency (optional compensation columns skipped)";
      } else {
        const { error: retryErr } = await admin
          .from("employees")
          .update({ base_salary: rawSalary })
          .eq("id", employeeId)
          .eq("tenant_id", ctx.tenant_id);

        if (retryErr) {
          return { ok: false, success: false, error: "Failed to save compensation" };
        }
        warning = "Saved base salary (optional compensation fields skipped)";
      }
    } else {
      return { ok: false, success: false, error: "Failed to save compensation" };
    }
  }

  if (isOwnerSelfEdit) {
    await recordWorkspaceOwnerCompensationAudit(admin, {
      tenantId: ctx.tenant_id,
      employeeId,
      actorProfileId: ctx.id,
      actorHrRole: ctx.hr_role,
      previousValues: {
        base_salary: Number(targetEmp.base_salary ?? 0),
        monthly_allowance: Number(targetEmp.monthly_allowance ?? 0),
        attendance_incentive: Number(targetEmp.attendance_incentive ?? 0),
        pay_frequency: String(targetEmp.pay_frequency ?? "semi_monthly"),
      },
      newValues: {
        base_salary: rawSalary,
        monthly_allowance: rawAllowance,
        attendance_incentive: rawIncentive,
        pay_frequency: payFrequency,
      },
      updatedAt: nowIso,
    });
  }

  revalidatePath(`/hr/employees/${employeeId}`);
  revalidatePath("/hr/employees");
  revalidatePath("/hr/payroll");
  revalidatePath("/hr/payslips");

  return { ok: true, success: true, warning };
}
