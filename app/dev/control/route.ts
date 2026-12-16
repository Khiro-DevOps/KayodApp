import { NextRequest, NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { getStatusesForStage, UI_STAGES } from "@/lib/application-stages";
import { devRouteGuard } from "@/lib/dev-guard";
import { getTodayPhtDate } from "@/lib/offboarding-calculations";
import { createClient } from "@/lib/supabase/server";

const STAGES = UI_STAGES.flatMap((s) => getStatusesForStage(s.key));

type Stage = string;

function jsonError(message: string, status = 400) {
  return NextResponse.json(
    {
      success: false,
      error: message,
    },
    { status }
  );
}

function jsonSuccess(
  message: string,
  data: Record<string, unknown> = {}
) {
  return NextResponse.json({
    success: true,
    message,
    ...data,
  });
}

function getAdminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return null;
  }

  return createSupabaseClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

async function cleanupInterviewStateForApplication(
  admin: NonNullable<ReturnType<typeof getAdminClient>>,
  applicationId: string,
  options: { scope: "all" | "technical_only" }
): Promise<number> {
  let query = admin
    .from("interview_schedules")
    .select("id")
    .eq("application_id", applicationId);

  if (options.scope === "technical_only") {
    query = query.eq("interview_type", "technical_interview");
  }

  const { data: schedules } = await query;
  const scheduleIds = (schedules ?? []).map((s) => s.id).filter(Boolean);

  if (scheduleIds.length > 0) {
    try {
      await admin
        .from("interview_proposals")
        .delete()
        .in("interview_schedule_id", scheduleIds);
    } catch {
      // Non-blocking if table/FK differs
    }

    try {
      await admin
        .from("technical_scorecards")
        .delete()
        .in("interview_schedule_id", scheduleIds);
    } catch {
      // Non-blocking
    }
  }

  if (options.scope === "all") {
    try {
      await admin
        .from("technical_scorecards")
        .delete()
        .eq("application_id", applicationId);
    } catch {
      // Non-blocking
    }
  }

  let deleteQuery = admin
    .from("interview_schedules")
    .delete()
    .eq("application_id", applicationId);

  if (options.scope === "technical_only") {
    deleteQuery = deleteQuery.eq("interview_type", "technical_interview");
  }

  await deleteQuery;
  return scheduleIds.length;
}

export async function POST(request: NextRequest) {
  const guard = await devRouteGuard();
  if (guard) return guard;

  if (process.env.NODE_ENV === "production") {
    return jsonError(
      "Developer control endpoints are only available in development mode.",
      404
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return jsonError("Authentication required.", 401);
  }

  const admin = getAdminClient();

  if (!admin) {
    return jsonError(
      "Supabase admin configuration is missing.",
      500
    );
  }

  let body: {
    action?: string;
    applicationId?: string;
    stage?: Stage;
    subStage?: "default" | "proposal" | "confirmed";
    employee_id?: string;
    user_id?: string;
    email?: string;
    delete_offboarding_cases?: boolean;
  };

  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must contain valid JSON.");
  }

  if (body.action === "reset_employee_active") {
    const employeeId = body.employee_id?.trim() || null;
    let targetUserId = body.user_id?.trim() || null;
    const email = body.email?.trim() || null;

    if (!employeeId && !targetUserId && email) {
      const { data: prof } = await admin
        .from("profiles")
        .select("id")
        .eq("email", email)
        .maybeSingle<{ id: string }>();
      targetUserId = prof?.id ?? null;
    }

    if (!employeeId && !targetUserId) {
      targetUserId = user.id;
    }

    let empQuery = admin
      .from("employees")
      .select("id, profile_id, employment_status")
      .order("created_at", { ascending: false })
      .limit(1);

    if (employeeId) {
      empQuery = empQuery.eq("id", employeeId);
    } else if (targetUserId) {
      empQuery = empQuery.eq("profile_id", targetUserId);
    }

    let { data: empRow, error: empFetchErr } = await empQuery.maybeSingle<{
      id: string;
      profile_id: string;
      employment_status: string | null;
    }>();

    if (!empRow && employeeId) {
      const { data: byProfile } = await admin
        .from("employees")
        .select("id, profile_id, employment_status")
        .eq("profile_id", employeeId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle<{
          id: string;
          profile_id: string;
          employment_status: string | null;
        }>();
      if (byProfile) empRow = byProfile;
    }

    if (empFetchErr || !empRow) {
      return jsonError(empFetchErr?.message ?? "Employee record not found.", 404);
    }

    const { error: empUpdateErr } = await admin
      .from("employees")
      .update({
        employment_status: "active",
        end_date: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", empRow.id);

    if (empUpdateErr) {
      return jsonError(empUpdateErr.message, 500);
    }

    if (empRow.profile_id) {
      await admin
        .from("profiles")
        .update({
          role: "employee",
          updated_at: new Date().toISOString(),
        })
        .eq("id", empRow.profile_id)
        .in("role", ["applicant", "candidate", "employee"]);
    }

    if (body.delete_offboarding_cases) {
      const { error: delErr } = await admin
        .from("offboarding_cases")
        .delete()
        .eq("employee_id", empRow.id);
      if (delErr) {
        return jsonError(delErr.message, 500);
      }
    } else {
      const { error: cancelErr } = await admin
        .from("offboarding_cases")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("employee_id", empRow.id)
        .neq("status", "cancelled");
      if (cancelErr) {
        return jsonError(cancelErr.message, 500);
      }
    }

    return jsonSuccess(
      `Employee ${empRow.id} reset from "${empRow.employment_status ?? "unknown"}" to "active" (profile role restored to "employee").`,
      {
        employee_id: empRow.id,
        previous_status: empRow.employment_status,
        employment_status: "active",
        deleted_offboarding_cases: Boolean(body.delete_offboarding_cases),
      }
    );
  }

  if (body.action === "simulate_offboarding_lwd") {
    const employeeId = body.employee_id?.trim() || null;
    let targetUserId = body.user_id?.trim() || null;
    const email = body.email?.trim() || null;

    if (!employeeId && !targetUserId && email) {
      const { data: prof } = await admin
        .from("profiles")
        .select("id")
        .eq("email", email)
        .maybeSingle<{ id: string }>();
      targetUserId = prof?.id ?? null;
    }

    if (!employeeId && !targetUserId) {
      targetUserId = user.id;
    }

    let empQuery = admin
      .from("employees")
      .select("id")
      .order("created_at", { ascending: false })
      .limit(1);

    if (employeeId) {
      empQuery = empQuery.eq("id", employeeId);
    } else if (targetUserId) {
      empQuery = empQuery.eq("profile_id", targetUserId);
    }

    let { data: empRow } = await empQuery.maybeSingle<{ id: string }>();
    if (!empRow && employeeId) {
      const { data: byProfile } = await admin
        .from("employees")
        .select("id")
        .eq("profile_id", employeeId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle<{ id: string }>();
      if (byProfile) empRow = byProfile;
    }

    if (!empRow) {
      return jsonError("Employee record not found.", 404);
    }

    const todayPht = getTodayPhtDate();
    const { data: activeCase } = await admin
      .from("offboarding_cases")
      .select("id")
      .eq("employee_id", empRow.id)
      .not("status", "in", '("completed","cancelled")')
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();

    if (!activeCase) {
      return jsonError("No active offboarding case found for this employee.", 404);
    }

    const { error: lwdErr } = await admin
      .from("offboarding_cases")
      .update({
        last_working_day: todayPht,
        updated_at: new Date().toISOString(),
      })
      .eq("id", activeCase.id);

    if (lwdErr) {
      return jsonError(lwdErr.message, 500);
    }

    return jsonSuccess(
      `Offboarding case ${activeCase.id} last_working_day set to today (${todayPht}).`,
      { case_id: activeCase.id, last_working_day: todayPht }
    );
  }

  if (
    body.action !== "update_stage" &&
    body.action !== "set_technical_interview_stage" &&
    body.action !== "reset_interview_state"
  ) {
    return jsonError(
      "This endpoint only supports update_stage, set_technical_interview_stage, reset_interview_state, reset_employee_active, and simulate_offboarding_lwd actions."
    );
  }

  const applicationId = body.applicationId?.trim();

  if (body.action === "reset_interview_state") {
    if (!applicationId) {
      return jsonError("applicationId is required.");
    }
    const { data: existing, error: fetchErr } = await admin
      .from("job_applications")
      .select("id, status")
      .eq("id", applicationId)
      .maybeSingle();

    if (fetchErr) return jsonError(fetchErr.message, 500);
    if (!existing) return jsonError(`No application was found with ID ${applicationId}.`, 404);

    const deletedCount = await cleanupInterviewStateForApplication(admin, applicationId, {
      scope: "all",
    });

    if (["interview_scheduled", "interviewed"].includes(String(existing.status ?? "").toLowerCase())) {
      await admin
        .from("job_applications")
        .update({
          status: "hr_interview",
          updated_at: new Date().toISOString(),
        })
        .eq("id", applicationId);
    }

    return jsonSuccess(
      `Cleared ${deletedCount} interview schedule(s) and proposals for application ${applicationId}.`,
      { applicationId, deletedCount }
    );
  }

  const stage =
    body.action === "set_technical_interview_stage"
      ? "technical_interview"
      : body.stage;

  if (!applicationId) {
    return jsonError("applicationId is required.");
  }

  if (!stage || !STAGES.includes(stage)) {
    return jsonError(
      `Invalid stage. Allowed stages: ${STAGES.join(", ")}.`
    );
  }

  const { data: existingApp, error: existingError } = await admin
    .from("job_applications")
    .select(
      "id, status, applicant_id, job_id, job:job_postings!job_applications_job_id_fkey(tenant_id, is_strict_onsite)"
    )
    .eq("id", applicationId)
    .maybeSingle();

  if (existingError) {
    return jsonError(existingError.message, 500);
  }

  if (!existingApp) {
    return jsonError(
      `No application was found with ID ${applicationId}.`,
      404
    );
  }

  const normalizedTargetStage = String(stage).toLowerCase();
  const wasHired = ["hired", "hire_confirmed"].includes(
    String(existingApp.status ?? "").toLowerCase()
  );
  const isPreHireStage = !["hired", "hire_confirmed"].includes(normalizedTargetStage);
  const shouldResetOfferChain = [
    "new_screening",
    "new",
    "applied",
    "draft",
    "submitted",
    "screening",
    "under_review",
    "shortlisted",
    "hr_interview",
    "interview",
    "interviewing",
    "interview_scheduled",
    "interviewed",
    "technical_interview",
    "offer",
  ].includes(normalizedTargetStage);

  const nowIso = new Date().toISOString();

  // When moving back to 'offer' (default) or any pre-offer stage, clean up existing
  // offer/contract rows so the UI no longer derives 'Offer Sent' / 'Signed' from stale records.
  if (shouldResetOfferChain) {
    if (wasHired && existingApp.applicant_id) {
      await admin
        .from("employees")
        .delete()
        .or(`application_id.eq.${applicationId},profile_id.eq.${existingApp.applicant_id}`);
    } else {
      await admin.from("employees").delete().eq("application_id", applicationId);
    }

    try {
      await admin
        .from("job_offer_negotiations")
        .delete()
        .eq("application_id", applicationId);
    } catch {
      // Non-blocking cleanup
    }

    await admin
      .from("signed_documents")
      .delete()
      .eq("application_id", applicationId);

    await admin
      .from("job_offers")
      .delete()
      .eq("application_id", applicationId);
  }

  const updatePayload: {
    status: Stage;
    contract_offer_id?: null;
    rejection_reason?: null;
    doc_deadline?: null;
    doc_submission_note?: null;
    updated_at?: string;
  } = {
    status: stage,
    updated_at: nowIso,
  };

  if (shouldResetOfferChain || (wasHired && isPreHireStage)) {
    updatePayload.contract_offer_id = null;
  }

  const isRollbackToEarlyStage = [
    "new_screening",
    "new",
    "applied",
    "draft",
    "submitted",
    "screening",
    "under_review",
    "shortlisted",
  ].includes(normalizedTargetStage);

  if (isRollbackToEarlyStage) {
    updatePayload.rejection_reason = null;
    updatePayload.doc_deadline = null;
    updatePayload.doc_submission_note = null;
  }

  const { data, error } = await admin
    .from("job_applications")
    .update(updatePayload)
    .eq("id", applicationId)
    .select("id, status")
    .maybeSingle();

  if (error) {
    return jsonError(error.message, 500);
  }

  if (!data) {
    return jsonError(
      `No application was found with ID ${applicationId}.`,
      404
    );
  }

  if (wasHired && isPreHireStage && existingApp.applicant_id) {
    await admin
      .from("profiles")
      .update({
        role: "candidate",
        updated_at: nowIso,
      })
      .eq("id", existingApp.applicant_id)
      .eq("role", "employee");
  }

  // When rolling back to hr_interview or new_screening, supersede any non-completed
  // technical_interview schedules so leftover technical rows do not orphan or hijack UI.
  const isRollbackBeforeTechnical = [
    "new_screening",
    "new",
    "applied",
    "draft",
    "submitted",
    "screening",
    "under_review",
    "shortlisted",
    "hr_interview",
    "interview",
    "interviewing",
    "interview_scheduled",
    "interviewed",
  ].includes(normalizedTargetStage);

  if (body.action === "update_stage" && isRollbackToEarlyStage) {
    await cleanupInterviewStateForApplication(admin, applicationId, {
      scope: "all",
    });
  } else if (body.action === "update_stage" && isRollbackBeforeTechnical) {
    await cleanupInterviewStateForApplication(admin, applicationId, {
      scope: "technical_only",
    });
  }

  if (body.action === "set_technical_interview_stage") {
    const subStage = body.subStage ?? "default";
    if (!["default", "proposal", "confirmed"].includes(subStage)) {
      return jsonError("Invalid subStage. Allowed: default, proposal, confirmed.");
    }

    const { data: existingTechRows } = await admin
      .from("interview_schedules")
      .select("id, panelist_user_id, interviewer_id, duration_minutes")
      .eq("application_id", applicationId)
      .eq("interview_type", "technical_interview")
      .order("created_at", { ascending: false });

    const existingTechIds = (existingTechRows ?? []).map((r) => r.id);

    if (existingTechIds.length > 0) {
      await admin
        .from("technical_scorecards")
        .delete()
        .in("interview_schedule_id", existingTechIds);
    }

    if (subStage === "default") {
      if (existingTechIds.length > 0) {
        await admin
          .from("interview_schedule_proposals")
          .delete()
          .in("interview_schedule_id", existingTechIds);

        await admin
          .from("interview_schedules")
          .delete()
          .in("id", existingTechIds);
      }

      return jsonSuccess(
        "Technical Interview reset to default (assigned TL, date, and time cleared).",
        {
          application: data,
          subStage: "default",
        }
      );
    }

    const jobObj = Array.isArray(existingApp.job)
      ? existingApp.job[0]
      : existingApp.job;
    const tenantId = (jobObj as { tenant_id?: string | null } | null)?.tenant_id ?? null;
    const isStrictOnsite = Boolean(
      (jobObj as { is_strict_onsite?: boolean } | null)?.is_strict_onsite
    );
    const modality = isStrictOnsite ? "ONSITE" : "ONLINE";

    let panelistUserId =
      existingTechRows?.[0]?.panelist_user_id ??
      existingTechRows?.[0]?.interviewer_id ??
      null;

    if (!panelistUserId && tenantId) {
      const { data: empRows } = await admin
        .from("employees")
        .select("profile_id, job_level")
        .eq("tenant_id", tenantId)
        .eq("employment_status", "active")
        .not("profile_id", "is", null);

      const preferred = (empRows ?? []).find((e) =>
        ["supervisor", "manager", "executive", "team_lead", "lead"].includes(
          String(e.job_level ?? "").toLowerCase()
        )
      );
      panelistUserId = preferred?.profile_id ?? empRows?.[0]?.profile_id ?? null;
    }

    if (!panelistUserId) {
      panelistUserId = user.id;
    }

    const durationMinutes = existingTechRows?.[0]?.duration_minutes ?? 60;
    const tomorrowBase = new Date(Date.now() + 24 * 60 * 60 * 1000);
    tomorrowBase.setUTCHours(2, 0, 0, 0); // 10:00 AM PHT
    const slot1Iso = tomorrowBase.toISOString();
    const slot1EndIso = new Date(
      tomorrowBase.getTime() + durationMinutes * 60_000
    ).toISOString();
    const slot2Date = new Date(tomorrowBase.getTime() + 4 * 60 * 60 * 1000); // 2:00 PM PHT
    const slot2Iso = slot2Date.toISOString();
    const slot2EndIso = new Date(
      slot2Date.getTime() + durationMinutes * 60_000
    ).toISOString();

    let scheduleId = existingTechRows?.[0]?.id ?? null;

    if (!scheduleId) {
      const roomName = `kayod-tech-${applicationId.slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}`;
      const { data: insertedSched, error: insErr } = await admin
        .from("interview_schedules")
        .insert({
          tenant_id: tenantId,
          application_id: applicationId,
          job_id: existingApp.job_id,
          applicant_id: existingApp.applicant_id,
          interviewer_id: panelistUserId,
          panelist_user_id: panelistUserId,
          assigned_by: user.id,
          interview_type: "technical_interview",
          modality,
          duration_minutes: durationMinutes,
          status: subStage === "confirmed" ? "scheduled" : "proposed",
          negotiation_status:
            subStage === "confirmed" ? "CONFIRMED" : "PROPOSED_TO_APPLICANT",
          meeting_type: isStrictOnsite ? "in_person" : "online",
          room_name: roomName,
          proposed_slots: [],
        })
        .select("id")
        .single();

      if (insErr || !insertedSched) {
        return jsonError(
          insErr?.message ?? "Failed to create technical interview schedule.",
          500
        );
      }
      scheduleId = insertedSched.id;
    }

    if (subStage === "proposal") {
      await admin
        .from("interview_schedule_proposals")
        .delete()
        .eq("interview_schedule_id", scheduleId);

      await admin.from("interview_schedule_proposals").insert({
        tenant_id: tenantId,
        interview_schedule_id: scheduleId,
        round_number: 1,
        proposed_by: "PANEL",
        actor_user_id: panelistUserId,
        proposed_slots: [slot1Iso, slot2Iso],
        proposed_modality: modality,
        note: "DevTools seeded proposal",
        is_active: true,
      });

      await admin
        .from("interview_schedules")
        .update({
          panelist_user_id: panelistUserId,
          interviewer_id: panelistUserId,
          modality,
          negotiation_status: "PROPOSED_TO_APPLICANT",
          status: "proposed",
          scheduled_at: null,
          confirmed_slot: null,
          selected_slot: null,
          reschedule_count: 0,
          requires_recruiter_intervention: false,
          proposed_slots: [
            {
              slot_id: "round_1_0",
              start_time: slot1Iso,
              end_time: slot1EndIso,
              status: "proposed",
            },
            {
              slot_id: "round_1_1",
              start_time: slot2Iso,
              end_time: slot2EndIso,
              status: "proposed",
            },
          ],
          updated_at: nowIso,
        })
        .eq("id", scheduleId);

      return jsonSuccess(
        "Technical Interview set to Proposal (awaiting applicant confirmation).",
        {
          application: data,
          subStage: "proposal",
        }
      );
    }

    // subStage === "confirmed"
    await admin
      .from("interview_schedule_proposals")
      .update({ is_active: false, accepted_slot: slot1Iso })
      .eq("interview_schedule_id", scheduleId)
      .eq("is_active", true);

    const meetingLink = isStrictOnsite
      ? null
      : `/hr/interviews/${scheduleId}/room`;

    await admin
      .from("interview_schedules")
      .update({
        panelist_user_id: panelistUserId,
        interviewer_id: panelistUserId,
        modality,
        negotiation_status: "CONFIRMED",
        status: "scheduled",
        scheduled_at: slot1Iso,
        confirmed_slot: slot1Iso,
        meeting_type: isStrictOnsite ? "in_person" : "online",
        meeting_link: meetingLink,
        reschedule_count: 0,
        requires_recruiter_intervention: false,
        selected_slot: {
          slot_id: "confirmed_1",
          start_time: slot1Iso,
          end_time: slot1EndIso,
          status: "selected",
        },
        proposed_slots: [
          {
            slot_id: "confirmed_1",
            start_time: slot1Iso,
            end_time: slot1EndIso,
            status: "selected",
          },
        ],
        updated_at: nowIso,
      })
      .eq("id", scheduleId);

    return jsonSuccess("Technical Interview set to Confirmed Interview.", {
      application: data,
      subStage: "confirmed",
    });
  }

  return jsonSuccess(
    `Application stage updated to ${stage}.`,
    {
      application: data,
    }
  );
}