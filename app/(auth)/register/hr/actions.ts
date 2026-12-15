"use server";

import crypto from "node:crypto";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  HR_DEFAULT_POSITION_TITLES,
  isHrSubRole,
  type HrSubRole,
} from "@/lib/rbac/permissions";
import { provisionHrEmployeeRecord } from "@/lib/hr-employee-provisioning";
import { type SubscriptionPlan } from "@/lib/subscription-tiers";

export type HrOnboardingPayFrequency = "monthly" | "semi_monthly";

export type HrInviteValidationResult =
  | {
    valid: true;
    inviteId: string;
    tenantId: string;
    tenantName: string;
    invitedEmail: string;
    invitedHrRole: HrSubRole;
    invitedBy: string | null;
    defaultJobTitle: string;
    monthlyBaseSalary: number;
    monthlyAllowance: number;
    perfectAttendanceIncentive: number;
    payFrequency: HrOnboardingPayFrequency;
    expiresAt: string;
  }
  | {
    valid: false;
    error: string;
  };

export type HrOnboardingActionResult = {
  success: boolean;
  error?: string;
  tenantId?: string;
  tenantName?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
};

const EXPIRED_INVITE_MESSAGE =
  "This invite link has expired. Ask your HR Manager for a new link.";

export async function hashInviteToken(rawToken: string): Promise<string> {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

function mapAuthCreateUserError(message: string | undefined): string {
  const normalized = (message ?? "").trim().toLowerCase();
  if (
    normalized.includes("already been registered") ||
    normalized.includes("already registered") ||
    normalized.includes("user already exists") ||
    normalized.includes("duplicate")
  ) {
    return "An account with this email already exists. Please sign in instead.";
  }
  return message || "Unable to create HR account.";
}

const MAX_HR_COMPENSATION = 100_000_000;

function parseInviteAmount(raw: number | string | null | undefined): number {
  const num = Number(raw ?? 0);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : 0;
}

function parseInvitePayFrequency(raw: string | null | undefined): HrOnboardingPayFrequency {
  return (raw ?? "").trim().toLowerCase() === "monthly" ? "monthly" : "semi_monthly";
}

type RawInviteTokenLookup = {
  id: string;
  tenant_id: string;
  invited_email: string;
  invited_by?: string | null;
  invited_hr_role: string | null;
  monthly_base_salary?: number | string | null;
  monthly_allowance?: number | string | null;
  perfect_attendance_incentive?: number | string | null;
  pay_frequency?: string | null;
  expires_at: string;
  accepted_at: string | null;
  tenants?: { name?: string | null } | Array<{ name?: string | null }> | null;
};

export async function validateHrInviteToken(
  rawToken: string | null | undefined
): Promise<HrInviteValidationResult> {
  const trimmed = (rawToken ?? "").trim();
  if (!trimmed) {
    return { valid: false, error: EXPIRED_INVITE_MESSAGE };
  }

  const tokenHash = await hashInviteToken(trimmed);
  const admin = getAdminClient();
  const nowIso = new Date().toISOString();

  let { data: invite, error } = await admin
    .from("tenant_invites")
    .select(
      "id, tenant_id, invited_email, invited_by, invited_hr_role, monthly_base_salary, monthly_allowance, perfect_attendance_incentive, pay_frequency, expires_at, accepted_at, tenants(name)"
    )
    .eq("token_hash", tokenHash)
    .is("accepted_at", null)
    .gt("expires_at", nowIso)
    .maybeSingle<RawInviteTokenLookup>();

  if (
    error &&
    (error.message.includes("monthly_base_salary") ||
      error.message.includes("perfect_attendance_incentive") ||
      error.message.includes("pay_frequency"))
  ) {
    const legacyLookup = await admin
      .from("tenant_invites")
      .select(
        "id, tenant_id, invited_email, invited_by, invited_hr_role, expires_at, accepted_at, tenants(name)"
      )
      .eq("token_hash", tokenHash)
      .is("accepted_at", null)
      .gt("expires_at", nowIso)
      .maybeSingle<RawInviteTokenLookup>();
    invite = legacyLookup.data;
    error = legacyLookup.error;
  }

  if (error || !invite) {
    return { valid: false, error: EXPIRED_INVITE_MESSAGE };
  }

  const tenantObj = Array.isArray(invite.tenants) ? invite.tenants[0] : invite.tenants;
  let tenantName = tenantObj?.name?.trim() || "";

  if (!tenantName) {
    const { data: tenantRow } = await admin
      .from("tenants")
      .select("name")
      .eq("id", invite.tenant_id)
      .maybeSingle<{ name?: string | null }>();
    tenantName = tenantRow?.name?.trim() || "Company";
  }

  const invitedHrRole: HrSubRole = isHrSubRole(invite.invited_hr_role)
    ? invite.invited_hr_role
    : "hr_generalist";

  return {
    valid: true,
    inviteId: invite.id,
    tenantId: invite.tenant_id,
    tenantName,
    invitedEmail: invite.invited_email.trim().toLowerCase(),
    invitedHrRole,
    invitedBy: invite.invited_by ?? null,
    defaultJobTitle: HR_DEFAULT_POSITION_TITLES[invitedHrRole],
    monthlyBaseSalary: parseInviteAmount(invite.monthly_base_salary),
    monthlyAllowance: parseInviteAmount(invite.monthly_allowance),
    perfectAttendanceIncentive: parseInviteAmount(invite.perfect_attendance_incentive),
    payFrequency: parseInvitePayFrequency(invite.pay_frequency),
    expiresAt: invite.expires_at,
  };
}

export async function registerHrWorkspaceAtomic(input: {
  companyName: string;
  industry?: string | null;
  companySize?: string | null;
  address?: string | null;
  firstName: string;
  lastName: string;
  phone?: string | null;
  email: string;
  password: string;
  plan?: string | null;
  logoUrl?: string | null;
  monthlyBaseSalary?: number | null;
  monthlyAllowance?: number | null;
  perfectAttendanceIncentive?: number | null;
  payFrequency?: string | null;
  monthly_base_salary?: number | null;
  monthly_allowance?: number | null;
  perfect_attendance_incentive?: number | null;
  pay_frequency?: string | null;
}): Promise<HrOnboardingActionResult> {
  const companyName = input.companyName.trim().slice(0, 150);
  const firstName = input.firstName.trim().slice(0, 100);
  const lastName = input.lastName.trim().slice(0, 100);
  const email = input.email.trim().toLowerCase();
  const password = input.password;
  const phone = (input.phone ?? "").trim().slice(0, 30);
  const industry = (input.industry ?? "").trim().slice(0, 120) || null;
  const companySize = (input.companySize ?? "").trim().slice(0, 60) || null;
  const address = (input.address ?? "").trim().slice(0, 300) || null;
  // Always start self-serve workspaces on starter tier; paid plans require billing verification
  const plan: SubscriptionPlan = "starter";

  if (!companyName) {
    return { success: false, error: "Company name is required." };
  }
  if (!firstName || !lastName) {
    return { success: false, error: "First name and last name are required." };
  }
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { success: false, error: "A valid work email is required." };
  }
  if (!password || password.length < 8 || password.length > 72) {
    return { success: false, error: "Password must be between 8 and 72 characters." };
  }

  const rawOwnerBase = input.monthlyBaseSalary ?? input.monthly_base_salary;
  const rawOwnerAllowance = input.monthlyAllowance ?? input.monthly_allowance;
  const rawOwnerIncentive =
    input.perfectAttendanceIncentive ?? input.perfect_attendance_incentive;
  const rawOwnerPayFreq = input.payFrequency ?? input.pay_frequency;

  let ownerBaseSalary = 0;
  if (rawOwnerBase !== undefined && rawOwnerBase !== null) {
    const num = Number(rawOwnerBase);
    if (!Number.isFinite(num) || num < 0 || num > MAX_HR_COMPENSATION) {
      return {
        success: false,
        error: "Monthly base salary must be a valid non-negative amount.",
      };
    }
    ownerBaseSalary = Math.round(num * 100) / 100;
  }

  let ownerAllowance = 0;
  if (rawOwnerAllowance !== undefined && rawOwnerAllowance !== null) {
    const num = Number(rawOwnerAllowance);
    if (!Number.isFinite(num) || num < 0 || num > MAX_HR_COMPENSATION) {
      return {
        success: false,
        error: "Monthly allowance must be a valid non-negative amount.",
      };
    }
    ownerAllowance = Math.round(num * 100) / 100;
  }

  let ownerIncentive = 0;
  if (rawOwnerIncentive !== undefined && rawOwnerIncentive !== null) {
    const num = Number(rawOwnerIncentive);
    if (!Number.isFinite(num) || num < 0 || num > MAX_HR_COMPENSATION) {
      return {
        success: false,
        error: "Perfect attendance incentive must be a valid non-negative amount.",
      };
    }
    ownerIncentive = Math.round(num * 100) / 100;
  }

  let ownerPayFrequency: HrOnboardingPayFrequency = "semi_monthly";
  if (rawOwnerPayFreq !== undefined && rawOwnerPayFreq !== null && rawOwnerPayFreq.trim() !== "") {
    const normalized = rawOwnerPayFreq.trim().toLowerCase();
    if (normalized !== "semi_monthly" && normalized !== "monthly") {
      return {
        success: false,
        error: "Invalid pay frequency. Please select Semi-Monthly or Monthly.",
      };
    }
    ownerPayFrequency = normalized;
  }

  const admin = getAdminClient();
  let createdUserId: string | null = null;

  try {
    const { data: authData, error: authError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: `${firstName} ${lastName}`.trim(),
        first_name: firstName,
        last_name: lastName,
        phone,
        role: "hr_manager",
        company_name: companyName,
        tenant_name: companyName,
        industry,
        company_size: companySize,
        address,
        plan,
      },
    });

    if (authError || !authData?.user) {
      return {
        success: false,
        error: mapAuthCreateUserError(authError?.message),
      };
    }

    createdUserId = authData.user.id;

    const { data: tenantId, error: rpcError } = await admin.rpc("create_tenant_for_hr", {
      p_user_id: createdUserId,
      p_email: email,
      p_first_name: firstName,
      p_last_name: lastName,
      p_phone: phone || null,
      p_company_name: companyName,
      p_industry: industry,
      p_company_size: companySize,
      p_address: address,
      p_plan: plan,
      p_logo_url: input.logoUrl ?? null,
    });

    if (rpcError || !tenantId) {
      throw new Error(rpcError?.message || "Failed to initialize company workspace.");
    }

    const resolvedTenantId = String(tenantId);
    const provisionResult = await provisionHrEmployeeRecord({
      admin,
      userId: createdUserId,
      tenantId: resolvedTenantId,
      hrRole: "hr_admin",
      isTenantOwner: true,
      invitedByProfileId: null,
      monthly_base_salary: ownerBaseSalary,
      monthly_allowance: ownerAllowance,
      perfect_attendance_incentive: ownerIncentive,
      pay_frequency: ownerPayFrequency,
    });

    if (!provisionResult.employeeId || provisionResult.error) {
      throw new Error(
        provisionResult.error || "Failed to provision HR owner employee record."
      );
    }

    return {
      success: true,
      tenantId: resolvedTenantId,
      tenantName: companyName,
      email,
      firstName,
      lastName,
    };
  } catch (err) {
    if (createdUserId) {
      try {
        await admin.auth.admin.deleteUser(createdUserId);
      } catch (cleanupErr) {
        console.error("[registerHrWorkspaceAtomic] rollback deleteUser failed:", cleanupErr);
      }
    }
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to complete HR workspace registration.",
    };
  }
}

export async function acceptHrInviteAtomic(input: {
  inviteToken: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
  dateOfBirth?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  password: string;
}): Promise<HrOnboardingActionResult> {
  const rawToken = input.inviteToken.trim();
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const fullName = `${firstName} ${lastName}`.trim();
  const phone = (input.phone ?? "").trim();
  const dateOfBirth = (input.dateOfBirth ?? "").trim() || null;
  const address = (input.address ?? "").trim() || null;
  const city = (input.city ?? "").trim() || null;
  const country = (input.country ?? "").trim() || "Philippines";
  const password = input.password;

  if (!rawToken) {
    return { success: false, error: EXPIRED_INVITE_MESSAGE };
  }
  if (!firstName || !lastName) {
    return { success: false, error: "First name and last name are required." };
  }
  if (!password || password.length < 8) {
    return { success: false, error: "Password must be at least 8 characters." };
  }

  const validation = await validateHrInviteToken(rawToken);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  const tokenHash = await hashInviteToken(rawToken);
  const admin = getAdminClient();
  let createdUserId: string | null = null;

  try {
    const { data: authData, error: authError } = await admin.auth.admin.createUser({
      email: validation.invitedEmail,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        first_name: firstName,
        last_name: lastName,
        phone,
        date_of_birth: dateOfBirth,
        address,
        city,
        country,
        role: "hr_manager",
        hr_role: validation.invitedHrRole,
        tenant_id: validation.tenantId,
        company_name: validation.tenantName,
        tenant_name: validation.tenantName,
      },
    });

    if (authError || !authData?.user) {
      return {
        success: false,
        error: mapAuthCreateUserError(authError?.message),
      };
    }

    createdUserId = authData.user.id;

    const { data: tenantId, error: rpcError } = await admin.rpc("accept_hr_invite", {
      p_user_id: createdUserId,
      p_token_hash: tokenHash,
      p_email: validation.invitedEmail,
      p_first_name: firstName,
      p_last_name: lastName,
      p_phone: phone || null,
    });

    if (rpcError || !tenantId) {
      throw new Error(rpcError?.message || EXPIRED_INVITE_MESSAGE);
    }

    const resolvedTenantId = String(tenantId);
    const nowIso = new Date().toISOString();
    const profilePayload: Record<string, unknown> = {
      id: createdUserId,
      email: validation.invitedEmail,
      tenant_id: resolvedTenantId,
      role: "hr_manager",
      hr_role: validation.invitedHrRole,
      first_name: firstName,
      last_name: lastName,
      full_name: fullName,
      phone: phone || null,
      date_of_birth: dateOfBirth,
      address,
      city,
      country,
      updated_at: nowIso,
    };

    const { error: profileUpsertErr } = await admin
      .from("profiles")
      .upsert(profilePayload, { onConflict: "id" });

    if (profileUpsertErr && profileUpsertErr.message?.includes("full_name")) {
      const { full_name: _fn, ...withoutFullName } = profilePayload;
      void _fn;
      await admin
        .from("profiles")
        .upsert(withoutFullName, { onConflict: "id" });
    }

    const provisionResult = await provisionHrEmployeeRecord({
      admin,
      userId: createdUserId,
      tenantId: resolvedTenantId,
      hrRole: validation.invitedHrRole,
      isTenantOwner: false,
      invitedByProfileId: validation.invitedBy,
      monthly_base_salary: validation.monthlyBaseSalary,
      monthly_allowance: validation.monthlyAllowance,
      perfect_attendance_incentive: validation.perfectAttendanceIncentive,
      pay_frequency: validation.payFrequency,
    });

    if (!provisionResult.employeeId || provisionResult.error) {
      throw new Error(
        provisionResult.error || "Failed to provision HR employee record."
      );
    }

    return {
      success: true,
      tenantId: resolvedTenantId,
      tenantName: validation.tenantName,
      email: validation.invitedEmail,
      firstName,
      lastName,
    };
  } catch (err) {
    if (createdUserId) {
      try {
        await admin
          .from("tenant_invites")
          .update({ accepted_at: null })
          .eq("id", validation.inviteId)
          .eq("tenant_id", validation.tenantId);
      } catch (inviteRollbackErr) {
        console.error(
          "[acceptHrInviteAtomic] rollback tenant_invites failed:",
          inviteRollbackErr
        );
      }
      try {
        await admin.auth.admin.deleteUser(createdUserId);
      } catch (cleanupErr) {
        console.error("[acceptHrInviteAtomic] rollback deleteUser failed:", cleanupErr);
      }
    }
    return {
      success: false,
      error: err instanceof Error ? err.message : EXPIRED_INVITE_MESSAGE,
    };
  }
}
