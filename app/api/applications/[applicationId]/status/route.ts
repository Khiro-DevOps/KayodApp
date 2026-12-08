import { NextRequest, NextResponse } from "next/server";

import { getHrSessionContext } from "@/lib/rbac/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { sendNotification } from "@/lib/notifications";

const ALLOWED_STATUSES = new Set([
  "applied",
  "reviewing",
  "shortlisted",
  "interview",
  "interviewed",
  "offered",
  "rejected",
  "withdrawn",
]);

export async function PATCH(req: NextRequest, ctx: unknown) {
  try {
    const hrCtx = await getHrSessionContext();
    if (!hrCtx || !hrCtx.tenant_id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => null)) as { status?: unknown } | null;
    const status = typeof body?.status === "string" ? body.status.trim().toLowerCase() : "";

    if (!ALLOWED_STATUSES.has(status)) {
      return NextResponse.json({ error: "Invalid application status" }, { status: 400 });
    }

    const admin = getAdminClient();

    const rawParams = (ctx as { params?: unknown })?.params;
    const params =
      rawParams && typeof (rawParams as Promise<unknown>).then === "function"
        ? await (rawParams as Promise<Record<string, string | undefined>>)
        : ((rawParams as Record<string, string | undefined> | undefined) ?? {});

    const applicationId = params?.applicationId?.trim();
    if (!applicationId) {
      return NextResponse.json({ error: "Missing applicationId" }, { status: 400 });
    }

    const { data: app, error: appError } = await admin
      .from("applications")
      .select("id, candidate_id, job_posting_id, job_postings!inner(created_by, tenant_id, title)")
      .eq("id", applicationId)
      .maybeSingle();

    if (appError) {
      console.error("[PATCH application status] Lookup failed:", appError.message);
      return NextResponse.json({ error: "Failed to load application" }, { status: 500 });
    }

    const posting = Array.isArray(app?.job_postings)
      ? (app?.job_postings[0] as { created_by?: string; tenant_id?: string | null; title?: string | null } | undefined)
      : (app?.job_postings as unknown as { created_by?: string; tenant_id?: string | null; title?: string | null } | null);

    if (!app || !posting?.tenant_id || posting.tenant_id !== hrCtx.tenant_id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { error } = await admin
      .from("applications")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", applicationId);

    if (error) {
      console.error("[PATCH application status] Update failed:", error.message);
      return NextResponse.json({ error: "Failed to update status" }, { status: 500 });
    }

    if (app.candidate_id) {
      const jobTitle = posting?.title || "the position";
      await sendNotification({
        recipientId: app.candidate_id,
        senderId: hrCtx.id,
        type: "application_status_changed",
        portalScope: "applicant",
        title: "Application Stage Updated",
        body: `Your application for ${jobTitle} moved to ${status}.`,
        actionUrl: "/applicant/applications",
        actionName: "patchApplicationStatus",
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[PATCH application status] Unexpected error:", error);
    return NextResponse.json({ error: "Failed to update status" }, { status: 500 });
  }
}
