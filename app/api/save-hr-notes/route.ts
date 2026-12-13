import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { isHRRole } from "@/lib/roles";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NOTES_LENGTH = 20_000;

export async function POST(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => null)) as {
      interviewId?: unknown;
      notes?: unknown;
    } | null;

    const interviewId = typeof body?.interviewId === "string" ? body.interviewId.trim() : "";
    if (!UUID_RE.test(interviewId)) {
      return Response.json({ error: "Valid interviewId is required" }, { status: 400 });
    }

    const rawNotes = typeof body?.notes === "string" ? body.notes : "";
    if (rawNotes.length > MAX_NOTES_LENGTH) {
      return Response.json(
        { error: `Notes must be at most ${MAX_NOTES_LENGTH} characters` },
        { status: 400 }
      );
    }

    const admin = getAdminClient();

    const [{ data: profile }, { data: schedule, error: scheduleLookupError }] = await Promise.all([
      admin
        .from("profiles")
        .select("role, tenant_id")
        .eq("id", user.id)
        .maybeSingle<{ role?: string | null; tenant_id?: string | null }>(),
      admin
        .from("interview_schedules")
        .select("id, tenant_id, interviewer_id, panelist_user_id, application_id")
        .eq("id", interviewId)
        .maybeSingle<{
          id: string;
          tenant_id?: string | null;
          interviewer_id?: string | null;
          panelist_user_id?: string | null;
          application_id?: string | null;
        }>(),
    ]);

    if (scheduleLookupError || !schedule) {
      return Response.json({ error: "Interview not found" }, { status: 404 });
    }

    let scheduleTenantId = schedule.tenant_id ?? null;
    if (!scheduleTenantId && schedule.application_id) {
      const { data: appRow } = await admin
        .from("job_applications")
        .select("job:job_postings(tenant_id)")
        .eq("id", schedule.application_id)
        .maybeSingle<{
          job?: { tenant_id?: string | null } | Array<{ tenant_id?: string | null }> | null;
        }>();
      const jobObj = Array.isArray(appRow?.job) ? appRow.job[0] : appRow?.job;
      scheduleTenantId = jobObj?.tenant_id ?? null;
    }

    const isAssignedInterviewer =
      schedule.interviewer_id === user.id || schedule.panelist_user_id === user.id;
    const isSameTenantHr =
      isHRRole(profile?.role) &&
      Boolean(profile?.tenant_id && scheduleTenantId && profile.tenant_id === scheduleTenantId);

    if (!isAssignedInterviewer && !isSameTenantHr) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }

    const { error } = await admin
      .from("interview_schedules")
      .update({ interview_notes: rawNotes, updated_at: new Date().toISOString() })
      .eq("id", interviewId);

    if (error) {
      console.error("[save-hr-notes] Update failed:", error.message);
      return Response.json({ error: "Failed to save interview notes" }, { status: 500 });
    }

    return Response.json({ ok: true });
  } catch (err) {
    console.error("[save-hr-notes] Unexpected error:", err);
    return Response.json({ error: "Failed to save interview notes" }, { status: 500 });
  }
}