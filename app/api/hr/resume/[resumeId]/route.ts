import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { isHRRole } from "@/lib/roles";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ resumeId: string }> },
) {
  try {
    const { resumeId } = await context.params;
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = getAdminClient();
    const { data: profile } = await admin
      .from("profiles")
      .select("role, tenant_id")
      .eq("id", user.id)
      .maybeSingle<{ role: string | null; tenant_id: string | null }>();

    if (!isHRRole(profile?.role) || !profile?.tenant_id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { data: resume, error } = await admin
      .from("resumes")
      .select(
        "id, candidate_id, title, pdf_url, content_text, generated_content, input_data, created_at, updated_at",
      )
      .eq("id", resumeId)
      .maybeSingle();

    if (error) {
      console.error("[hr/resume] Lookup failed:", error.message);
      return NextResponse.json({ error: "Failed to load resume" }, { status: 500 });
    }

    if (!resume) {
      return NextResponse.json({ error: "Resume record not found." }, { status: 404 });
    }

    // Verify candidate has an application to a job in the caller's tenant
    const { data: tenantApp } = await admin
      .from("job_applications")
      .select("id")
      .eq("applicant_id", resume.candidate_id)
      .eq("tenant_id", profile.tenant_id)
      .limit(1)
      .maybeSingle();

    if (!tenantApp) {
      const { data: legacyApp } = await admin
        .from("applications")
        .select("id, job_postings!inner(tenant_id)")
        .eq("candidate_id", resume.candidate_id)
        .eq("job_postings.tenant_id", profile.tenant_id)
        .limit(1)
        .maybeSingle();

      if (!legacyApp) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    let signedPdfUrl: string | null = null;
    if (resume.pdf_url) {
      const match = resume.pdf_url.match(/\/resumes\/(.+)$/);
      const rawPath = match ? match[1] : null;
      if (rawPath) {
        const cleanPath = decodeURIComponent(rawPath.split("?")[0]);
        const storagePath = cleanPath.startsWith("/") ? cleanPath.substring(1) : cleanPath;
        const { data: signed } = await admin.storage
          .from("resumes")
          .createSignedUrl(storagePath, 3600);
        if (signed?.signedUrl) {
          signedPdfUrl = signed.signedUrl;
        }
      }
    }

    return NextResponse.json({ resume, signedPdfUrl });
  } catch (err) {
    console.error("[hr/resume] Unexpected error:", err);
    return NextResponse.json(
      { error: "Failed to load resume" },
      { status: 500 },
    );
  }
}
