"use server";

import { redirect } from "next/navigation";
import { extractText } from "unpdf";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { getResumeBucketName } from "@/lib/supabase/storage";
import { isSubscriptionPlan, type SubscriptionPlan } from "@/lib/subscription-tiers";
import { effectiveRole, isHRRole } from "@/lib/roles";
import { getDefaultHrLandingPath } from "@/lib/rbac/permissions";
import { resolveUserRoutingContext } from "@/lib/offboarding-server";
import { safeNext } from "@/lib/safe-redirect";
import { acceptHrInviteAtomic, registerHrWorkspaceAtomic } from "@/app/(auth)/register/hr/actions";
import { emailSchema, loginFormSchema, signupPasswordSchema } from "@/lib/validation/schemas";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

function mapLoginErrorMessage(message: string): string {
  const normalized = message.trim().toLowerCase();
  if (normalized.includes("email not confirmed") || normalized.includes("not confirmed")) {
    return "Please confirm your email address before logging in.";
  }
  return "Wrong email or password.";
}

export async function login(
  _prevState: { error: string | null; success: boolean },
  formData: FormData
): Promise<{ error: string | null; success: boolean }> {
  const rawEmail = typeof formData.get("email") === "string" ? (formData.get("email") as string) : "";
  const rawPassword = typeof formData.get("password") === "string" ? (formData.get("password") as string) : "";
  const next = (formData.get("next") as string | null) ?? null;

  const parsed = loginFormSchema.safeParse({ email: rawEmail, password: rawPassword });
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Please enter a valid email and password.",
      success: false,
    };
  }

  const { email, password } = parsed.data;
  const ip = await getClientIp();
  const rl = await checkRateLimit({
    scope: "auth:login",
    identifier: `${ip}:${email}`,
    limit: 10,
    windowSeconds: 900,
  });
  if (!rl.allowed) {
    return {
      error: `Too many login attempts. Please try again in ${Math.ceil(rl.retryAfterSeconds / 60)} minute(s).`,
      success: false,
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    return {
      error: mapLoginErrorMessage(error?.message ?? ""),
      success: false,
    };
  }

  const rawMetadata = ((data.user as { raw_user_meta_data?: Record<string, unknown> })
    .raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (data.user.user_metadata?.role ?? rawMetadata.role) as string | undefined;

  const routing = await resolveUserRoutingContext(data.user.id, authRole);
  if (isHRRole(routing.role) && (!next || !next.trim())) {
    redirect(getDefaultHrLandingPath(routing.hrRole, routing.isTenantOwner));
  }
  redirect(safeNext(next, routing.role));
}

function getStringField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

async function saveOptionalRegistrationResume(
  userId: string,
  fullName: string,
  resumeFile: File
): Promise<void> {
  const MAX_RESUME_BYTES = 5 * 1024 * 1024;
  if (resumeFile.size <= 0 || resumeFile.size > MAX_RESUME_BYTES) {
    return;
  }
  const lowerName = resumeFile.name.toLowerCase();
  const isPdf = resumeFile.type === "application/pdf" || lowerName.endsWith(".pdf");
  const isTxt = resumeFile.type === "text/plain" || lowerName.endsWith(".txt");
  if (!isPdf && !isTxt) {
    return;
  }

  const adminClient = getAdminClient();
  const bucket = getResumeBucketName();
  const safeName = resumeFile.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "resume.pdf";
  const storagePath = `${userId}/${Date.now()}_${safeName}`;
  const arrayBuffer = await resumeFile.arrayBuffer();
  const uploadBuffer = Buffer.from(arrayBuffer);
  const bytes = new Uint8Array(uploadBuffer);

  if (isPdf && (bytes.length < 4 || uploadBuffer.subarray(0, 4).toString("ascii") !== "%PDF")) {
    return;
  }

  let extractedText = "";
  try {
    if (isPdf) {
      const { text } = await extractText(bytes.slice(), { mergePages: true });
      extractedText = text ?? "";
    } else if (isTxt) {
      extractedText = new TextDecoder().decode(uploadBuffer);
    }
  } catch (extractErr) {
    console.warn("[register] resume text extraction warning:", extractErr);
  }

  let publicUrl: string | null = null;
  try {
    const { error: uploadError } = await adminClient.storage
      .from(bucket)
      .upload(storagePath, uploadBuffer, {
        contentType: isPdf ? "application/pdf" : "text/plain",
        upsert: false,
      });

    if (!uploadError) {
      const { data } = adminClient.storage.from(bucket).getPublicUrl(storagePath);
      publicUrl = data.publicUrl || null;
    } else {
      console.warn("[register] resume storage upload warning:", uploadError.message);
    }
  } catch (storageErr) {
    console.warn("[register] resume storage exception:", storageErr);
  }

  const { error: dbError } = await adminClient.from("resumes").insert({
    candidate_id: userId,
    title: fullName ? `${fullName} - Resume` : safeName,
    input_data: {
      source: "registration_upload",
      file_name: resumeFile.name,
    },
    generated_content: {},
    content_text: extractedText.trim().slice(0, 50000) || null,
    pdf_url: publicUrl,
    is_primary: true,
  });

  if (dbError) {
    console.warn("[register] resume insert warning:", dbError.message);
  }
}

export async function register(
  _prevState: { error: string | null; success: boolean },
  formData: FormData
): Promise<{ error: string | null; success: boolean }> {
  const supabase = await createClient();

  const ip = await getClientIp();
  const rl = await checkRateLimit({
    scope: "auth:register",
    identifier: ip,
    limit: 10,
    windowSeconds: 3600,
  });
  if (!rl.allowed) {
    return { error: "Too many registration attempts. Please try again later.", success: false };
  }

  const emailParsed = emailSchema.safeParse(getStringField(formData, "email"));
  if (!emailParsed.success) {
    return { error: emailParsed.error.issues[0]?.message ?? "Please enter a valid email address.", success: false };
  }
  const email = emailParsed.data;

  const rawPassword = typeof formData.get("password") === "string" ? (formData.get("password") as string) : "";
  const passwordParsed = signupPasswordSchema.safeParse(rawPassword);
  if (!passwordParsed.success) {
    return { error: passwordParsed.error.issues[0]?.message ?? "Password must be 8 to 72 characters.", success: false };
  }
  const password = passwordParsed.data;

  // Explicitly whitelist self-registration role — never allow arbitrary role injection
  const rawRole = getStringField(formData, "role").toLowerCase();
  const role = rawRole === "hr_manager" ? "hr_manager" : "candidate";

  const firstName = getStringField(formData, "first_name").slice(0, 100);
  const lastName = getStringField(formData, "last_name").slice(0, 100);
  const phone = getStringField(formData, "phone").slice(0, 30);
  const dob = getStringField(formData, "date_of_birth").slice(0, 20);
  const age = getStringField(formData, "age").slice(0, 5);
  const gender = getStringField(formData, "gender").slice(0, 40) || null;
  const civilStatus = getStringField(formData, "civil_status").slice(0, 40) || null;
  const address = getStringField(formData, "address").slice(0, 300);
  const city = getStringField(formData, "city").slice(0, 120);
  const country = getStringField(formData, "country").slice(0, 100) || "Philippines";
  const provinceId = getStringField(formData, "province_id").slice(0, 64) || null;
  const cityId = getStringField(formData, "city_id").slice(0, 64) || null;
  const workSetup = getStringField(formData, "work_setup").slice(0, 40) || null;
  const privacyConsent = getStringField(formData, "privacy_consent");
  const privacyConsentVersion = getStringField(formData, "privacy_consent_version").slice(0, 32) || "v1.0";
  const privacyConsentedAt =
    getStringField(formData, "privacy_consented_at").slice(0, 40) || new Date().toISOString();
  const tenantName = (getStringField(formData, "tenant_name") || getStringField(formData, "companyName")).slice(0, 150);
  const industry = getStringField(formData, "industry").slice(0, 120) || null;
  const companySize = (getStringField(formData, "company_size") || getStringField(formData, "companySize")).slice(0, 60) || null;
  const next = getStringField(formData, "next") || null;
  const resumeFile = formData.get("resume_file");

  if (!firstName || !lastName) {
    return { error: "First name and last name are required.", success: false };
  }

  if (role === "candidate" && dob) {
    const dobDate = new Date(dob);
    if (!Number.isNaN(dobDate.getTime())) {
      const today = new Date();
      let calcAge = today.getFullYear() - dobDate.getFullYear();
      const m = today.getMonth() - dobDate.getMonth();
      if (m < 0 || (m === 0 && today.getDate() < dobDate.getDate())) {
        calcAge--;
      }
      if (calcAge < 18) {
        return { error: "Applicants must be at least 18 years old.", success: false };
      }
    }
  }

  if (role === "candidate" && privacyConsent !== "on" && privacyConsent !== "true") {
    return { error: "Please accept the Privacy Notice to create an account.", success: false };
  }

  // Always provision self-serve signups on starter tier; paid upgrades require verified billing
  const plan: SubscriptionPlan = "starter";
  const inviteToken = getStringField(formData, "invite_token") || getStringField(formData, "invite");
  const safeRedirectTarget = safeNext(next, role);

  if (role === "hr_manager") {
    if (inviteToken) {
      const inviteRes = await acceptHrInviteAtomic({
        inviteToken,
        firstName,
        lastName,
        phone,
        dateOfBirth: dob || null,
        address: address || null,
        city: city || null,
        country: country || "Philippines",
        password,
      });
      if (!inviteRes.success) {
        return { error: inviteRes.error || "Unable to accept HR invite.", success: false };
      }
      await supabase.auth.signInWithPassword({
        email: inviteRes.email || email,
        password,
      });
      redirect(safeRedirectTarget);
    }

    if (!tenantName) {
      return { error: "Company name is required.", success: false };
    }

    const resolvedAddress = [address, city, country].filter(Boolean).join(", ") || address || null;
    const hrRes = await registerHrWorkspaceAtomic({
      companyName: tenantName,
      industry,
      companySize,
      address: resolvedAddress,
      firstName,
      lastName,
      phone,
      email,
      password,
      plan,
    });

    if (!hrRes.success) {
      return { error: hrRes.error || "Failed to create HR workspace.", success: false };
    }

    await supabase.auth.signInWithPassword({ email, password });
    redirect(safeRedirectTarget);
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  const emailRedirectTo = appUrl
    ? `${appUrl}/auth/callback?next=${encodeURIComponent(safeRedirectTarget)}`
    : undefined;

  const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
    email,
    password,
    options: {
      ...(emailRedirectTo ? { emailRedirectTo } : {}),
      data: {
        first_name: firstName,
        last_name: lastName,
        phone,
        role,
        date_of_birth: dob || null,
        age: age || null,
        gender,
        civil_status: civilStatus,
        address: address || null,
        city: city || null,
        country,
        work_setup: workSetup,
        province_id: provinceId,
        city_id: cityId,
        tenant_id: null,
        privacy_consent_version: privacyConsentVersion,
        privacy_consented_at: privacyConsentedAt,
      },
    },
  });

  if (signUpError) {
    return { error: signUpError.message, success: false };
  }

  if (signUpData.user && resumeFile instanceof File && resumeFile.size > 0) {
    try {
      await saveOptionalRegistrationResume(
        signUpData.user.id,
        `${firstName} ${lastName}`.trim(),
        resumeFile
      );
    } catch (err) {
      console.warn("[register] optional resume save failed:", err);
    }
  }

  redirect(safeRedirectTarget);
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
