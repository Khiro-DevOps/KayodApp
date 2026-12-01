"use server";

import { revalidatePath } from "next/cache";
import { getAdminClient } from "@/lib/supabase/admin";
import { canHr } from "@/lib/rbac/permissions";
import { getHrSessionContext } from "@/lib/rbac/server";
import {
  validateSignatureBytes,
  validateSignatureDataUrl,
} from "@/lib/signature-validation";
import {
  DEFAULT_PH_COMPANY_POLICIES,
  DEFAULT_ROLE_CLAUSE_LIBRARY,
  normalizeCompanyPolicies,
  normalizeRoleClauseLibrary,
  type CompanyPoliciesConfig,
  type RolePolicyClauseTag,
} from "@/lib/job-offer-contract-pdf";

const HR_SIGNATURE_BUCKET = "job-offer-contracts";

async function ensureHrSignatureBucket(admin: ReturnType<typeof getAdminClient>) {
  try {
    const { data: bucket } = await admin.storage.getBucket(HR_SIGNATURE_BUCKET);
    if (!bucket) {
      await admin.storage.createBucket(HR_SIGNATURE_BUCKET, {
        public: false,
        fileSizeLimit: 10 * 1024 * 1024,
      });
    }
  } catch {
    // Non-fatal in test/mocked environments
  }
}

export async function getTenantCompanyPoliciesAction(): Promise<{
  success: boolean;
  companyName: string;
  policies: CompanyPoliciesConfig;
  roleClauseLibrary: RolePolicyClauseTag[];
  canEdit: boolean;
  isHrAdmin: boolean;
  canManageHrSignature: boolean;
  hrSignaturePreviewUrl: string | null;
  hrRole: string;
  error?: string;
}> {
  const ctx = await getHrSessionContext();
  if (!ctx) {
    return {
      success: false,
      companyName: "Company",
      policies: DEFAULT_PH_COMPANY_POLICIES,
      roleClauseLibrary: DEFAULT_ROLE_CLAUSE_LIBRARY,
      canEdit: false,
      isHrAdmin: false,
      canManageHrSignature: false,
      hrSignaturePreviewUrl: null,
      hrRole: "recruiter",
      error: "Unauthorized",
    };
  }

  const canManageHrSignature = ctx.hr_role === "hr_admin";
  const isHrAdmin =
    Boolean(ctx.is_tenant_owner) ||
    ctx.hr_role === "hr_admin" ||
    canHr(ctx.hr_role, "settings:manage_roles", ctx.is_tenant_owner);

  const canEdit =
    isHrAdmin ||
    canHr(ctx.hr_role, "offers:approve_and_send", ctx.is_tenant_owner);

  if (!ctx.tenant_id) {
    return {
      success: true,
      companyName: "Company",
      policies: DEFAULT_PH_COMPANY_POLICIES,
      roleClauseLibrary: DEFAULT_ROLE_CLAUSE_LIBRARY,
      canEdit,
      isHrAdmin,
      canManageHrSignature,
      hrSignaturePreviewUrl: null,
      hrRole: ctx.hr_role || "recruiter",
    };
  }

  const admin = getAdminClient();
  const { data: tenant, error } = await admin
    .from("tenants")
    .select(
      "id, name, company_policies, role_clause_library, default_hr_signatory_name, default_hr_signatory_title, default_hr_signatory_signature_path"
    )
    .eq("id", ctx.tenant_id)
    .maybeSingle<{
      id: string;
      name?: string | null;
      company_policies?: unknown;
      role_clause_library?: unknown;
      default_hr_signatory_name?: string | null;
      default_hr_signatory_title?: string | null;
      default_hr_signatory_signature_path?: string | null;
    }>();

  if (error) {
    // Graceful fallback if new columns aren't cached yet
    const { data: fallbackTenant } = await admin
      .from("tenants")
      .select("id, name, company_policies")
      .eq("id", ctx.tenant_id)
      .maybeSingle<{
        id: string;
        name?: string | null;
        company_policies?: unknown;
      }>();

    const policies = normalizeCompanyPolicies(fallbackTenant?.company_policies);
    const rawObj =
      fallbackTenant?.company_policies &&
      typeof fallbackTenant.company_policies === "object"
        ? (fallbackTenant.company_policies as Record<string, unknown>)
        : {};

    return {
      success: true,
      companyName: fallbackTenant?.name?.trim() || "Company",
      policies,
      roleClauseLibrary: normalizeRoleClauseLibrary(rawObj.role_clause_library),
      canEdit,
      isHrAdmin,
      canManageHrSignature,
      hrSignaturePreviewUrl: null,
      hrRole: ctx.hr_role || "recruiter",
    };
  }

  const normalizedPolicies = normalizeCompanyPolicies(tenant?.company_policies);
  if (
    tenant?.default_hr_signatory_name &&
    tenant.default_hr_signatory_name.trim().length > 0
  ) {
    normalizedPolicies.default_hr_signatory_name =
      tenant.default_hr_signatory_name.trim();
  }
  if (
    tenant?.default_hr_signatory_title &&
    tenant.default_hr_signatory_title.trim().length > 0
  ) {
    normalizedPolicies.default_hr_signatory_title =
      tenant.default_hr_signatory_title.trim();
  }
  if (
    tenant?.default_hr_signatory_signature_path &&
    tenant.default_hr_signatory_signature_path.trim().length > 0
  ) {
    normalizedPolicies.default_hr_signatory_signature_path =
      tenant.default_hr_signatory_signature_path.trim();
  }

  let hrSignaturePreviewUrl: string | null = null;
  if (
    canManageHrSignature &&
    normalizedPolicies.default_hr_signatory_signature_path
  ) {
    try {
      const { data: signed } = await admin.storage
        .from(HR_SIGNATURE_BUCKET)
        .createSignedUrl(
          normalizedPolicies.default_hr_signatory_signature_path,
          3600
        );
      hrSignaturePreviewUrl = signed?.signedUrl ?? null;
    } catch {
      hrSignaturePreviewUrl = null;
    }
  }

  const rawCompanyPoliciesObj =
    tenant?.company_policies && typeof tenant.company_policies === "object"
      ? (tenant.company_policies as Record<string, unknown>)
      : {};

  const hasExplicitLibraryArray =
    Array.isArray(tenant?.role_clause_library) ||
    Array.isArray(rawCompanyPoliciesObj.role_clause_library);

  const librarySource = Array.isArray(tenant?.role_clause_library)
    ? tenant.role_clause_library
    : rawCompanyPoliciesObj.role_clause_library;

  return {
    success: true,
    companyName: tenant?.name?.trim() || "Company",
    policies: normalizedPolicies,
    roleClauseLibrary: normalizeRoleClauseLibrary(librarySource, {
      fallbackToDefault: !hasExplicitLibraryArray,
    }),
    canEdit,
    isHrAdmin,
    canManageHrSignature,
    hrSignaturePreviewUrl,
    hrRole: ctx.hr_role || "recruiter",
  };
}

export async function saveTenantCompanyPoliciesAction(
  input: Partial<CompanyPoliciesConfig>
): Promise<{
  success: boolean;
  policies?: CompanyPoliciesConfig;
  error?: string;
}> {
  const ctx = await getHrSessionContext();
  if (!ctx || !ctx.tenant_id) {
    return {
      success: false,
      error: "Unauthorized: HR workspace session required.",
    };
  }

  const canEdit =
    canHr(ctx.hr_role, "settings:manage_roles", ctx.is_tenant_owner) ||
    canHr(ctx.hr_role, "offers:approve_and_send", ctx.is_tenant_owner);

  if (!canEdit) {
    return {
      success: false,
      error:
        "Forbidden: Only HR Admins or HR Generalists can update organization-wide company policies.",
    };
  }

  const normalized = normalizeCompanyPolicies(input);
  const nowIso = new Date().toISOString();
  const payload: CompanyPoliciesConfig = {
    ...normalized,
    updated_at: nowIso,
    updated_by: ctx.id,
  };

  const admin = getAdminClient();

  const { data: existingTenant } = await admin
    .from("tenants")
    .select("company_policies, default_hr_signatory_signature_path")
    .eq("id", ctx.tenant_id)
    .maybeSingle<{
      company_policies?: Record<string, unknown> | null;
      default_hr_signatory_signature_path?: string | null;
    }>();

  const preservedSignaturePath =
    normalized.default_hr_signatory_signature_path ??
    existingTenant?.default_hr_signatory_signature_path ??
    (typeof existingTenant?.company_policies?.default_hr_signatory_signature_path ===
    "string"
      ? existingTenant.company_policies.default_hr_signatory_signature_path
      : null);

  const payloadWithSignature: CompanyPoliciesConfig = {
    ...payload,
    default_hr_signatory_signature_path: preservedSignaturePath,
  };

  // Attempt saving both company_policies jsonb and top-level default_hr_signatory_* columns
  const { error: fullError } = await admin
    .from("tenants")
    .update({
      company_policies: payloadWithSignature,
      default_hr_signatory_name: payloadWithSignature.default_hr_signatory_name,
      default_hr_signatory_title: payloadWithSignature.default_hr_signatory_title,
    })
    .eq("id", ctx.tenant_id);

  if (fullError) {
    // Fallback to company_policies jsonb only if top-level columns don't exist yet
    const { error } = await admin
      .from("tenants")
      .update({
        company_policies: payloadWithSignature,
      })
      .eq("id", ctx.tenant_id);

    if (error) {
      return {
        success: false,
        error: `Failed to save company policies: ${error.message}`,
      };
    }
  }

  revalidatePath("/hr/policies");
  revalidatePath("/hr/settings");
  revalidatePath("/hr/settings/branches");
  revalidatePath("/hr/profile");
  revalidatePath("/hr/jobs");
  revalidatePath("/hr/offers");

  return {
    success: true,
    policies: payloadWithSignature,
  };
}

export async function uploadHrSignatorySignatureAction(
  formData: FormData
): Promise<{
  success: boolean;
  signaturePath?: string;
  previewUrl?: string | null;
  error?: string;
}> {
  const ctx = await getHrSessionContext();
  if (!ctx || !ctx.tenant_id) {
    return {
      success: false,
      error: "Unauthorized: HR workspace session required.",
    };
  }

  if (ctx.hr_role !== "hr_admin") {
    return {
      success: false,
      error:
        "Forbidden: Only an active HR Admin (hr_role = 'hr_admin') can upload or manage the HR Signatory signature.",
    };
  }

  const file = formData.get("file");
  const dataUrl = formData.get("dataUrl");

  let bytes: Uint8Array | null = null;
  let contentType = "image/png";

  if (file instanceof File && file.size > 0) {
    if (file.size > 2 * 1024 * 1024) {
      return {
        success: false,
        error: "Signature image must be 2 MB or smaller.",
      };
    }
    const allowed = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
    if (!allowed.includes(file.type)) {
      return {
        success: false,
        error: "Please upload a PNG, JPG, or WebP signature image.",
      };
    }
    contentType = file.type === "image/jpg" ? "image/jpeg" : file.type;
    bytes = new Uint8Array(await file.arrayBuffer());
    const fileSigCheck = validateSignatureBytes(bytes, contentType, {
      allowImageVariants: true,
    });
    if (!fileSigCheck.valid) {
      return {
        success: false,
        error: fileSigCheck.error ?? "Invalid signature image.",
      };
    }
  } else if (typeof dataUrl === "string" && dataUrl.trim().length > 0) {
    const urlSigCheck = validateSignatureDataUrl(dataUrl, {
      allowImageVariants: true,
    });
    if (!urlSigCheck.valid) {
      return {
        success: false,
        error: urlSigCheck.error ?? "Invalid signature image format.",
      };
    }
    const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(
      dataUrl.trim()
    );
    if (!match) {
      return {
        success: false,
        error: "Invalid signature image format.",
      };
    }
    contentType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
    bytes = new Uint8Array(Buffer.from(match[2], "base64"));
  }

  if (!bytes || bytes.length === 0) {
    return {
      success: false,
      error: "Please select an image file or draw a signature first.",
    };
  }

  const admin = getAdminClient();
  await ensureHrSignatureBucket(admin);

  const storagePath = `${ctx.tenant_id}/hr-signatory-signature.png`;
  const { error: uploadErr } = await admin.storage
    .from(HR_SIGNATURE_BUCKET)
    .upload(storagePath, bytes, {
      contentType,
      upsert: true,
    });

  if (uploadErr) {
    return {
      success: false,
      error: `Failed to upload HR signature: ${uploadErr.message}`,
    };
  }

  const { data: existingTenant } = await admin
    .from("tenants")
    .select("company_policies")
    .eq("id", ctx.tenant_id)
    .maybeSingle<{ company_policies?: Record<string, unknown> | null }>();

  const mergedPolicies = {
    ...(existingTenant?.company_policies &&
    typeof existingTenant.company_policies === "object"
      ? existingTenant.company_policies
      : DEFAULT_PH_COMPANY_POLICIES),
    default_hr_signatory_signature_path: storagePath,
  };

  const { error: updateErr } = await admin
    .from("tenants")
    .update({
      default_hr_signatory_signature_path: storagePath,
      company_policies: mergedPolicies,
    })
    .eq("id", ctx.tenant_id);

  if (updateErr) {
    const { error: fallbackErr } = await admin
      .from("tenants")
      .update({ company_policies: mergedPolicies })
      .eq("id", ctx.tenant_id);
    if (fallbackErr) {
      return {
        success: false,
        error: `Failed to persist signature path: ${fallbackErr.message}`,
      };
    }
  }

  let previewUrl: string | null = null;
  try {
    const { data: signed } = await admin.storage
      .from(HR_SIGNATURE_BUCKET)
      .createSignedUrl(storagePath, 3600);
    previewUrl = signed?.signedUrl ?? null;
  } catch {
    previewUrl = null;
  }

  revalidatePath("/hr/policies");
  revalidatePath("/hr/offers");

  return {
    success: true,
    signaturePath: storagePath,
    previewUrl,
  };
}

export async function removeHrSignatorySignatureAction(): Promise<{
  success: boolean;
  error?: string;
}> {
  const ctx = await getHrSessionContext();
  if (!ctx || !ctx.tenant_id) {
    return {
      success: false,
      error: "Unauthorized: HR workspace session required.",
    };
  }

  if (ctx.hr_role !== "hr_admin") {
    return {
      success: false,
      error:
        "Forbidden: Only an active HR Admin (hr_role = 'hr_admin') can remove the HR Signatory signature.",
    };
  }

  const admin = getAdminClient();
  const { data: existingTenant } = await admin
    .from("tenants")
    .select("company_policies, default_hr_signatory_signature_path")
    .eq("id", ctx.tenant_id)
    .maybeSingle<{
      company_policies?: Record<string, unknown> | null;
      default_hr_signatory_signature_path?: string | null;
    }>();

  const existingPath =
    existingTenant?.default_hr_signatory_signature_path ||
    `${ctx.tenant_id}/hr-signatory-signature.png`;

  try {
    await admin.storage.from(HR_SIGNATURE_BUCKET).remove([existingPath]);
  } catch {
    // Non-fatal if already removed
  }

  const mergedPolicies = {
    ...(existingTenant?.company_policies &&
    typeof existingTenant.company_policies === "object"
      ? existingTenant.company_policies
      : DEFAULT_PH_COMPANY_POLICIES),
    default_hr_signatory_signature_path: null,
  };

  const { error: updateErr } = await admin
    .from("tenants")
    .update({
      default_hr_signatory_signature_path: null,
      company_policies: mergedPolicies,
    })
    .eq("id", ctx.tenant_id);

  if (updateErr) {
    await admin
      .from("tenants")
      .update({ company_policies: mergedPolicies })
      .eq("id", ctx.tenant_id);
  }

  revalidatePath("/hr/policies");
  revalidatePath("/hr/offers");

  return { success: true };
}

export async function saveRoleClauseLibraryAction(
  clauses: RolePolicyClauseTag[]
): Promise<{
  success: boolean;
  roleClauseLibrary?: RolePolicyClauseTag[];
  error?: string;
}> {
  const ctx = await getHrSessionContext();
  if (!ctx || !ctx.tenant_id) {
    return {
      success: false,
      error: "Unauthorized: HR workspace session required.",
    };
  }

  const isHrAdmin =
    Boolean(ctx.is_tenant_owner) ||
    ctx.hr_role === "hr_admin" ||
    canHr(ctx.hr_role, "settings:manage_roles", ctx.is_tenant_owner);

  if (!isHrAdmin) {
    return {
      success: false,
      error:
        "Forbidden: Only HR Admins can manage the Role Clause Library (Tier 2 Policy Tags).",
    };
  }

  const normalizedLibrary = normalizeRoleClauseLibrary(clauses);
  const admin = getAdminClient();

  const { error: colErr } = await admin
    .from("tenants")
    .update({
      role_clause_library: normalizedLibrary,
    })
    .eq("id", ctx.tenant_id);

  if (colErr) {
    // Fallback: store inside company_policies jsonb if role_clause_library column isn't migrated yet
    const { data: existingTenant } = await admin
      .from("tenants")
      .select("company_policies")
      .eq("id", ctx.tenant_id)
      .maybeSingle<{ company_policies?: Record<string, unknown> | null }>();

    const mergedCompanyPolicies = {
      ...(existingTenant?.company_policies &&
      typeof existingTenant.company_policies === "object"
        ? existingTenant.company_policies
        : DEFAULT_PH_COMPANY_POLICIES),
      role_clause_library: normalizedLibrary,
    };

    const { error: fallbackErr } = await admin
      .from("tenants")
      .update({
        company_policies: mergedCompanyPolicies,
      })
      .eq("id", ctx.tenant_id);

    if (fallbackErr) {
      return {
        success: false,
        error: `Failed to save Role Clause Library: ${fallbackErr.message}`,
      };
    }
  }

  revalidatePath("/hr/policies");
  revalidatePath("/hr/jobs");
  revalidatePath("/hr/offers");

  return {
    success: true,
    roleClauseLibrary: normalizedLibrary,
  };
}
