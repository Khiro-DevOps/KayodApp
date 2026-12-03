import { NextRequest, NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { sendNotification } from "@/lib/notifications";

export async function PATCH(req: NextRequest, ctx: any) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const status = body?.status;

    if (!status) {
      return NextResponse.json({ error: "Missing status" }, { status: 400 });
    }

    const admin = getAdminClient();

    const rawParams = ctx?.params;
    const params = rawParams && typeof rawParams.then === "function" ? await rawParams : rawParams ?? {};

    const { data: app, error: appError } = await admin
      .from("applications")
      .select("id, candidate_id, job_posting_id, job_postings!inner(created_by, title)")
      .eq("id", params.applicationId)
      .maybeSingle();

    if (appError) {
      return NextResponse.json({ error: appError.message }, { status: 500 });
    }

    const posting = Array.isArray(app?.job_postings)
      ? (app?.job_postings[0] as { created_by?: string; title?: string | null } | undefined)
      : (app?.job_postings as unknown as { created_by?: string; title?: string | null } | null);
    const createdBy = posting?.created_by;
    if (!app || createdBy !== user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { error } = await admin
      .from("applications")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", params.applicationId);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (app.candidate_id) {
      const jobTitle = posting?.title || "the position";
      await sendNotification({
        recipientId: app.candidate_id,
        senderId: user.id,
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
    const message = error instanceof Error ? error.message : "Failed to update status";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
