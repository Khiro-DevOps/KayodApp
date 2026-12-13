import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { getObjectPathFromPublicUrl, getResumeBucketName } from "@/lib/supabase/storage";
import { effectiveRole, isHRRole } from "@/lib/roles";
import { stampKayodPdfWatermark } from "@/lib/kayod-resume-pdf";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ resumeId: string }> }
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
    const { data: resume, error } = await admin
      .from("resumes")
      .select("id, candidate_id, title, pdf_url, input_data, generated_content, gemini_model")
      .eq("id", resumeId)
      .maybeSingle();

    if (error || !resume) {
      return NextResponse.json({ error: "Resume not found" }, { status: 404 });
    }

    // Verify access: candidate owner or same-tenant HR role
    if (resume.candidate_id !== user.id) {
      const { data: profile } = await admin
        .from("profiles")
        .select("role, tenant_id")
        .eq("id", user.id)
        .maybeSingle<{ role: string | null; tenant_id: string | null }>();

      if (!isHRRole(effectiveRole(profile?.role, user.user_metadata?.role as string | undefined)) || !profile?.tenant_id) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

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
    }

    if (!resume.pdf_url) {
      return NextResponse.json({ error: "No PDF file associated with this resume" }, { status: 404 });
    }

    const bucketName = getResumeBucketName();
    const rawPath = resume.pdf_url.trim();
    let objectPath = getObjectPathFromPublicUrl(rawPath, bucketName);
    if (!objectPath) {
      const storageMatch = rawPath.match(
        new RegExp(`/storage/v1/object/(?:public|sign|authenticated)/${bucketName}/([^?]+)`)
      );
      if (storageMatch?.[1]) {
        objectPath = decodeURIComponent(storageMatch[1]);
      } else if (!rawPath.startsWith("http://") && !rawPath.startsWith("https://")) {
        objectPath = rawPath.replace(/^\/+/, "");
      }
    }
    if (!objectPath) {
      return NextResponse.json({ error: "Invalid resume storage path" }, { status: 400 });
    }

    const { data: fileBlob, error: downloadError } = await admin.storage
      .from(bucketName)
      .download(objectPath);

    if (downloadError || !fileBlob) {
      const errMsg = downloadError?.message ?? "Resume PDF not found in storage";
      const isNotFound = /not\s*found|404|no\s*such/i.test(errMsg);
      return NextResponse.json(
        { error: errMsg },
        { status: isNotFound || !fileBlob ? 404 : 500 }
      );
    }

    const rawBytes = new Uint8Array(await fileBlob.arrayBuffer());
    if (rawBytes.length === 0) {
      return NextResponse.json({ error: "Resume PDF file is empty" }, { status: 404 });
    }

    const inputData = (resume.input_data ?? {}) as Record<string, unknown>;
    const generatedContent = (resume.generated_content ?? {}) as Record<string, unknown>;
    const isStaticUpload =
      inputData.source === "static_upload" ||
      (!resume.gemini_model && Object.keys(generatedContent).length === 0);

    // Stamp download-only watermark + bottom-right signature on Kayod-formatted resumes
    const finalBytes = isStaticUpload
      ? rawBytes
      : await stampKayodPdfWatermark(rawBytes);

    const safeFileName = (resume.title || "kayod-resume")
      .replace(/[^a-z0-9\-_ ]+/gi, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 80) || "kayod-resume";

    const isInline = req.nextUrl.searchParams.get("inline") === "1";
    const disposition = isInline ? "inline" : "attachment";

    return new NextResponse(Buffer.from(finalBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${safeFileName}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("Error in resume download route:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to download resume" },
      { status: 500 }
    );
  }
}
