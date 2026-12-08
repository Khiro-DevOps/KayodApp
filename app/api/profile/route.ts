import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";

function calculateAgeFromBirthdate(value: string): number | null {
  const birthdate = new Date(value);
  if (Number.isNaN(birthdate.getTime())) return null;

  const today = new Date();
  let age = today.getFullYear() - birthdate.getFullYear();
  const monthDiff = today.getMonth() - birthdate.getMonth();
  const dayDiff = today.getDate() - birthdate.getDate();

  if (monthDiff < 0 || (monthDiff === 0 && dayDiff < 0)) {
    age -= 1;
  }

  if (age < 0 || age > 120) return null;
  return age;
}

function normalizeName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function emailLocalPart(email: string | null | undefined): string {
  return (email ?? "").split("@")[0]?.trim() ?? "";
}

function formatHandleAsName(value: string): string {
  return value
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function deriveNamesFromUser(user: {
  email?: string | null;
  user_metadata?: unknown;
  raw_user_meta_data?: unknown;
}): { firstName: string; lastName: string } {
  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const rawMetadata = (user.raw_user_meta_data ?? {}) as Record<string, unknown>;

  const firstName = normalizeName(metadata.first_name ?? rawMetadata.first_name);
  const lastName = normalizeName(metadata.last_name ?? rawMetadata.last_name);

  if (firstName || lastName) {
    return { firstName, lastName };
  }

  const fullName = normalizeName(metadata.full_name ?? rawMetadata.full_name ?? metadata.name ?? rawMetadata.name);
  if (fullName) {
    const [first, ...rest] = fullName.split(/\s+/);
    return {
      firstName: first ?? "",
      lastName: rest.join(" "),
    };
  }

  const fallback = formatHandleAsName(emailLocalPart(user.email));
  return {
    firstName: fallback || "User",
    lastName: "",
  };
}

function getRawUserMetadata(user: unknown): Record<string, unknown> {
  const raw = (user as { raw_user_meta_data?: unknown } | null)?.raw_user_meta_data;
  return (raw ?? {}) as Record<string, unknown>;
}

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const adminClient = getAdminClient();
  const { data, error } = await adminClient
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ error: "Profile not found" }, { status: 404 });
  }

  const profileFirstName = normalizeName(data.first_name);
  const profileLastName = normalizeName(data.last_name);

  if (!profileFirstName && !profileLastName) {
    const { firstName, lastName } = deriveNamesFromUser(user);
    if (firstName || lastName) {
      await adminClient
        .from("profiles")
        .update({ first_name: firstName, last_name: lastName })
        .eq("id", user.id);

      data.first_name = firstName;
      data.last_name = lastName;
    }
  }

  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const rawMetadata = getRawUserMetadata(user);
  const authPhone = normalizeName(
    metadata.phone ?? metadata.phone_number ?? rawMetadata.phone ?? rawMetadata.phone_number
  );

  if (!normalizeName(data.phone) && authPhone) {
    await adminClient
      .from("profiles")
      .update({ phone: authPhone })
      .eq("id", user.id);
    data.phone = authPhone;
  }

  let resolvedTenantId = typeof data.tenant_id === "string" ? data.tenant_id.trim() : "";
  if (!resolvedTenantId) {
    const { data: empRow } = await adminClient
      .from("employees")
      .select("tenant_id")
      .eq("profile_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ tenant_id?: string | null }>();
    resolvedTenantId = empRow?.tenant_id?.trim() || "";
  }

  let companyName: string | null = null;
  if (resolvedTenantId) {
    const { data: tenantRow } = await adminClient
      .from("tenants")
      .select("name")
      .eq("id", resolvedTenantId)
      .maybeSingle<{ name?: string | null }>();
    companyName = tenantRow?.name?.trim() || null;
  }

  return NextResponse.json({ profile: data, company_name: companyName }, { status: 200 });
}

export async function PUT(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json()) as {
    first_name?: string | null;
    last_name?: string | null;
    phone?: string | null;
    date_of_birth?: string | null;
    address?: string | null;
    city?: string | null;
    country?: string | null;
  };

  if (body.date_of_birth) {
    const age = calculateAgeFromBirthdate(body.date_of_birth);
    if (age === null) {
      return NextResponse.json({ error: "Invalid birthdate" }, { status: 400 });
    }
  }

  const payload: Record<string, string | null> = {
    date_of_birth: body.date_of_birth ?? null,
    address: body.address?.trim().slice(0, 300) || null,
    city: body.city?.trim().slice(0, 120) || null,
    country: body.country?.trim().slice(0, 100) || "Philippines",
  };
  if (typeof body.first_name === "string" && body.first_name.trim()) {
    if (body.first_name.trim().length > 100) {
      return NextResponse.json({ error: "First name is too long" }, { status: 400 });
    }
    payload.first_name = body.first_name.trim();
  }
  if (typeof body.last_name === "string" && body.last_name.trim()) {
    if (body.last_name.trim().length > 100) {
      return NextResponse.json({ error: "Last name is too long" }, { status: 400 });
    }
    payload.last_name = body.last_name.trim();
  }
  if (typeof body.phone === "string") {
    if (body.phone.trim().length > 30) {
      return NextResponse.json({ error: "Phone number is too long" }, { status: 400 });
    }
    payload.phone = body.phone.trim() || null;
  }

  const adminClient = getAdminClient();

  const { data: existingProfile, error: existingProfileError } = await adminClient
    .from("profiles")
    .select("id")
    .eq("id", user.id)
    .maybeSingle();

  if (existingProfileError) {
    console.error("[PUT /api/profile] Lookup error:", existingProfileError.message);
    return NextResponse.json({ error: "Failed to load profile" }, { status: 500 });
  }

  if (!existingProfile) {
    const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
    const rawMetadata = getRawUserMetadata(user);

    const { firstName, lastName } = deriveNamesFromUser(user);
    const phoneRaw = metadata.phone ?? rawMetadata.phone ?? "";
    const phone = typeof phoneRaw === "string" ? phoneRaw.trim().slice(0, 30) : "";

    // Never trust client-writable user_metadata.role; default auto-created profiles to candidate
    const { error: insertError } = await adminClient
      .from("profiles")
      .insert({
        id: user.id,
        email: user.email,
        first_name: firstName,
        last_name: lastName,
        role: "candidate",
        phone,
        ...payload,
      });

    if (insertError) {
      console.error("[PUT /api/profile] Insert error:", insertError.message);
      return NextResponse.json({ error: "Failed to create profile" }, { status: 500 });
    }
  }

  const { data, error } = await adminClient
    .from("profiles")
    .update(payload)
    .eq("id", user.id)
    .select("id, role, first_name, last_name, email, phone, avatar_url, date_of_birth, address, city, country, created_at, updated_at")
    .maybeSingle();

  if (error) {
    console.error("[PUT /api/profile] Update error:", error.message);
    return NextResponse.json({ error: "Failed to update profile" }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ error: "Profile update returned no row" }, { status: 500 });
  }

  return NextResponse.json({ profile: data }, { status: 200 });
}