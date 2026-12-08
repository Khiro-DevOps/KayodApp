import { NextResponse } from "next/server";
import { computeAndStoreMatchScore } from "@/lib/compute-match-score";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { isHRRole } from "@/lib/roles";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    application_id?: unknown;
    force?: unknown;
  };
  const applicationId =
    typeof body.application_id === "string" ? body.application_id.trim() : "";
  const forceRecompute = body.force === true;

  if (!UUID_RE.test(applicationId)) {
    return NextResponse.json({ error: "Valid application_id is required" }, { status: 400 });
  }

  const admin = getAdminClient();
  const [{ data: profile }, { data: appRow }] = await Promise.all([
    admin
      .from("profiles")
      .select("role, tenant_id")
      .eq("id", user.id)
      .maybeSingle<{ role?: string | null; tenant_id?: string | null }>(),
    admin
      .from("job_applications")
      .select("id, applicant_id, tenant_id")
      .eq("id", applicationId)
      .maybeSingle<{ id: string; applicant_id?: string | null; tenant_id?: string | null }>(),
  ]);

  if (!appRow) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }

  const isOwner = appRow.applicant_id === user.id;
  const isSameTenantHr =
    isHRRole(profile?.role) &&
    Boolean(profile?.tenant_id && appRow.tenant_id && profile.tenant_id === appRow.tenant_id);

  if (!isOwner && !isSameTenantHr) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const result = await computeAndStoreMatchScore(applicationId, forceRecompute);
  if (!result.success) {
    return NextResponse.json(
      { error: "Failed to compute match score" },
      { status: result.status ?? 500 }
    );
  }

  return NextResponse.json(result, { status: 200 });
}