import "server-only";

import type { getAdminClient } from "@/lib/supabase/admin";
import {
  HR_DEFAULT_DEPARTMENT_NAME,
  HR_DEFAULT_JOB_LEVELS,
  HR_DEFAULT_POSITION_TITLES,
  type HrSubRole,
} from "@/lib/rbac/permissions";

const DEFAULT_HR_WORK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const DEFAULT_HR_SHIFT_START = "09:00";
const DEFAULT_HR_SHIFT_END = "18:00";

function getTodayPhtIso(): string {
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });
}

function getCurrentManilaWeekStart(): string {
  const todayIso = getTodayPhtIso();
  const [y, m, d] = todayIso.split("-").map(Number);
  const utcDate = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const day = utcDate.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  utcDate.setUTCDate(utcDate.getUTCDate() + diffToMonday);
  return utcDate.toISOString().slice(0, 10);
}

async function resolveHumanResourcesDepartmentId(
  admin: ReturnType<typeof getAdminClient>,
  tenantId: string
): Promise<string | null> {
  try {
    const { data: existingDept } = await admin
      .from("departments")
      .select("id")
      .ilike("name", HR_DEFAULT_DEPARTMENT_NAME)
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (existingDept?.id) {
      return existingDept.id;
    }

    const { data: insertedWithTenant, error: insertTenantErr } = await admin
      .from("departments")
      .insert({
        name: HR_DEFAULT_DEPARTMENT_NAME,
        description: "Human Resources and People Operations",
        tenant_id: tenantId,
      })
      .select("id")
      .maybeSingle<{ id: string }>();

    if (!insertTenantErr && insertedWithTenant?.id) {
      return insertedWithTenant.id;
    }

    const { data: insertedPlain } = await admin
      .from("departments")
      .insert({
        name: HR_DEFAULT_DEPARTMENT_NAME,
        description: "Human Resources and People Operations",
      })
      .select("id")
      .maybeSingle<{ id: string }>();

    if (insertedPlain?.id) {
      return insertedPlain.id;
    }

    // Re-read in case of a concurrent insert on unique(name)
    const { data: refetched } = await admin
      .from("departments")
      .select("id")
      .ilike("name", HR_DEFAULT_DEPARTMENT_NAME)
      .limit(1)
      .maybeSingle<{ id: string }>();

    return refetched?.id ?? null;
  } catch (err) {
    console.warn("[provisionHrEmployeeRecord] department resolution failed:", err);
    return null;
  }
}

async function resolveReportsToEmployeeId(
  admin: ReturnType<typeof getAdminClient>,
  params: {
    tenantId: string;
    userId: string;
    isTenantOwner: boolean;
    invitedByProfileId?: string | null;
  }
): Promise<string | null> {
  if (params.isTenantOwner) {
    return null;
  }

  try {
    // 1. Prefer the inviting HR Admin's active employee record in this tenant
    if (params.invitedByProfileId && params.invitedByProfileId !== params.userId) {
      const { data: inviterEmp } = await admin
        .from("employees")
        .select("id")
        .eq("profile_id", params.invitedByProfileId)
        .eq("tenant_id", params.tenantId)
        .eq("employment_status", "active")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle<{ id: string }>();

      if (inviterEmp?.id) {
        return inviterEmp.id;
      }
    }

    // 2. Fall back to the tenant's primary HR Admin (owner first, then earliest hr_admin)
    const { data: hrProfiles } = await admin
      .from("profiles")
      .select("id, hr_role, is_tenant_owner, created_at")
      .eq("tenant_id", params.tenantId)
      .in("role", ["hr_manager", "admin", "hr"])
      .order("is_tenant_owner", { ascending: false })
      .order("created_at", { ascending: true });

    const candidateProfileIds = (
      (hrProfiles ?? []) as Array<{
        id: string;
        hr_role?: string | null;
        is_tenant_owner?: boolean | null;
      }>
    )
      .filter((p) => p.id !== params.userId)
      .sort((a, b) => {
        const aOwner = a.is_tenant_owner ? 1 : 0;
        const bOwner = b.is_tenant_owner ? 1 : 0;
        if (aOwner !== bOwner) return bOwner - aOwner;
        const aAdmin = (a.hr_role ?? "hr_admin") === "hr_admin" ? 1 : 0;
        const bAdmin = (b.hr_role ?? "hr_admin") === "hr_admin" ? 1 : 0;
        return bAdmin - aAdmin;
      })
      .map((p) => p.id);

    for (const profileId of candidateProfileIds) {
      const { data: adminEmp } = await admin
        .from("employees")
        .select("id")
        .eq("profile_id", profileId)
        .eq("tenant_id", params.tenantId)
        .eq("employment_status", "active")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle<{ id: string }>();

      if (adminEmp?.id) {
        return adminEmp.id;
      }
    }

    return null;
  } catch (err) {
    console.warn("[provisionHrEmployeeRecord] reports_to resolution failed:", err);
    return null;
  }
}

async function resolveDefaultWorkLocationId(
  admin: ReturnType<typeof getAdminClient>,
  tenantId: string
): Promise<string | null> {
  try {
    const { data: defaultWorkLoc } = await admin
      .from("work_locations")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("is_default", true)
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (defaultWorkLoc?.id) {
      return defaultWorkLoc.id;
    }

    const { data: anyWorkLoc } = await admin
      .from("work_locations")
      .select("id")
      .eq("tenant_id", tenantId)
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (anyWorkLoc?.id) {
      return anyWorkLoc.id;
    }

    const { data: branch } = await admin
      .from("office_branches")
      .select("id, tenant_id, name, address, latitude, longitude, radius_meters, is_primary")
      .eq("tenant_id", tenantId)
      .order("is_primary", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle<{
        id: string;
        tenant_id: string | null;
        name: string;
        address: string | null;
        latitude: number | null;
        longitude: number | null;
        radius_meters: number | null;
        is_primary: boolean | null;
      }>();

    if (!branch?.id) {
      return null;
    }

    // Mirror office_branches row into work_locations so employees_work_location_id_fkey is satisfied
    const { error: mirrorErr } = await admin.from("work_locations").upsert(
      {
        id: branch.id,
        tenant_id: branch.tenant_id ?? tenantId,
        name: branch.name,
        address: branch.address,
        latitude: Number(branch.latitude ?? 14.5995),
        longitude: Number(branch.longitude ?? 120.9842),
        radius_meters: branch.radius_meters ?? 200,
        is_default: false,
      },
      { onConflict: "id" }
    );

    if (mirrorErr) {
      console.warn("[provisionHrEmployeeRecord] mirror to work_locations failed:", mirrorErr.message);
      return null;
    }

    return branch.id;
  } catch (err) {
    console.warn("[provisionHrEmployeeRecord] branch resolution failed:", err);
    return null;
  }
}

export type HrProvisionCompensationFields = {
  monthly_base_salary?: number | null;
  monthly_allowance?: number | null;
  perfect_attendance_incentive?: number | null;
  pay_frequency?: string | null;
};

function sanitizeNonNegativeCompensation(value: number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100) / 100;
}

function normalizeHrPayFrequency(
  value: string | null | undefined
): "monthly" | "semi_monthly" | "weekly" | "bi_weekly" {
  const normalized = (value ?? "").trim().toLowerCase();
  if (
    normalized === "monthly" ||
    normalized === "semi_monthly" ||
    normalized === "weekly" ||
    normalized === "bi_weekly"
  ) {
    return normalized;
  }
  return "semi_monthly";
}

export async function provisionHrEmployeeRecord(
  params: {
    admin: ReturnType<typeof getAdminClient>;
    userId: string;
    tenantId: string;
    hrRole: HrSubRole;
    isTenantOwner?: boolean;
    invitedByProfileId?: string | null;
  } & HrProvisionCompensationFields
): Promise<{ employeeId: string | null; error?: string }> {
  const { admin, userId, tenantId, hrRole } = params;
  const isTenantOwner = Boolean(params.isTenantOwner);

  try {
    const [departmentId, reportsToId, workLocationId] = await Promise.all([
      resolveHumanResourcesDepartmentId(admin, tenantId),
      resolveReportsToEmployeeId(admin, {
        tenantId,
        userId,
        isTenantOwner,
        invitedByProfileId: params.invitedByProfileId,
      }),
      resolveDefaultWorkLocationId(admin, tenantId),
    ]);

    const nowIso = new Date().toISOString();
    const startDate = getTodayPhtIso();
    const jobTitle = HR_DEFAULT_POSITION_TITLES[hrRole];
    const jobLevel = isTenantOwner ? "manager" : HR_DEFAULT_JOB_LEVELS[hrRole];

    const resolvedBaseSalary = sanitizeNonNegativeCompensation(params.monthly_base_salary);
    const resolvedAllowance = sanitizeNonNegativeCompensation(params.monthly_allowance);
    const resolvedIncentive = sanitizeNonNegativeCompensation(
      params.perfect_attendance_incentive
    );
    const resolvedPayFrequency = normalizeHrPayFrequency(params.pay_frequency);

    const employeePayload: Record<string, unknown> = {
      profile_id: userId,
      tenant_id: tenantId,
      department_id: departmentId,
      reports_to: reportsToId,
      job_level: jobLevel,
      job_title: jobTitle,
      employment_type: "full_time",
      employment_status: "active",
      start_date: startDate,
      salary: resolvedBaseSalary,
      base_salary: resolvedBaseSalary,
      monthly_allowance: resolvedAllowance,
      attendance_incentive: resolvedIncentive,
      pay_frequency: resolvedPayFrequency,
      currency: "PHP",
      work_mode: "onsite",
      work_location_id: workLocationId,
      work_days: DEFAULT_HR_WORK_DAYS,
      shift_start: DEFAULT_HR_SHIFT_START,
      shift_end: DEFAULT_HR_SHIFT_END,
      updated_at: nowIso,
    };

    let currentPayload: Record<string, unknown> = { ...employeePayload };
    let upserted: { id: string } | null = null;
    let upsertErr: { message: string } | null = null;

    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await admin
        .from("employees")
        .upsert(currentPayload, { onConflict: "profile_id" })
        .select("id")
        .maybeSingle<{ id: string }>();

      upserted = res.data;
      upsertErr = res.error;
      if (!upsertErr) break;

      const msg = upsertErr.message.toLowerCase();
      let modified = false;

      if (msg.includes("monthly_allowance") || msg.includes("attendance_incentive")) {
        const { monthly_allowance: _ma, attendance_incentive: _ai, ...rest } = currentPayload;
        void _ma;
        void _ai;
        currentPayload = rest;
        modified = true;
      } else if (msg.includes("work_location_id") && currentPayload.work_location_id !== null) {
        currentPayload = { ...currentPayload, work_location_id: null };
        modified = true;
      } else if (msg.includes("department_id") && currentPayload.department_id !== null) {
        currentPayload = { ...currentPayload, department_id: null };
        modified = true;
      } else if (msg.includes("reports_to") && currentPayload.reports_to !== null) {
        currentPayload = { ...currentPayload, reports_to: null };
        modified = true;
      }

      if (!modified) break;
    }

    if (upsertErr) {
      console.warn("[provisionHrEmployeeRecord] employees upsert error:", upsertErr.message);
      return { employeeId: null, error: upsertErr.message };
    }

    const employeeId = upserted?.id ?? null;

    if (employeeId) {
      // Best-effort seed current week schedule so the HR user can immediately clock in
      try {
        await admin.from("schedules").upsert(
          {
            employee_id: employeeId,
            week_start: getCurrentManilaWeekStart(),
            shift_start: DEFAULT_HR_SHIFT_START,
            shift_end: DEFAULT_HR_SHIFT_END,
            work_days: DEFAULT_HR_WORK_DAYS,
            location: "office",
            notes: `${HR_DEFAULT_DEPARTMENT_NAME} — Default Schedule`,
            is_published: true,
            created_by: params.invitedByProfileId ?? userId,
            updated_at: nowIso,
          },
          { onConflict: "employee_id,week_start" }
        );
      } catch (schedErr) {
        console.warn("[provisionHrEmployeeRecord] schedule seed skipped:", schedErr);
      }
    }

    return { employeeId };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to provision HR employee record";
    console.warn("[provisionHrEmployeeRecord] unexpected error:", message);
    return { employeeId: null, error: message };
  }
}
