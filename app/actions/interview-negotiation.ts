"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { sendNotification } from "@/lib/notifications";
import { formatPhtDate, formatPhtTime, phtInputToUtcIso } from "@/lib/interview-date";
import { getDefaultVideoProvider } from "@/lib/video-provider";
import {
  assertNegotiationTransition,
  computeEscalationState,
  normalizeInterviewModality,
  resolveTechnicalModality,
  validateProposalPayload,
  type InterviewModality,
  type InterviewProposalRound,
  type NegotiationStatus,
} from "@/lib/interview-negotiation";
import { detectSupervisorScheduleConflict } from "@/lib/technical-interviews";
import { formatInterviewType, formatModality } from "@/lib/interview-labels";
import { isProposalExpired, isSlotInFuture } from "@/lib/interview-guardrails";

type ActionResult<T = unknown> = {
  success: boolean;
  data?: T;
  error?: string;
};

function isHrRole(role: string | null | undefined): boolean {
  return role === "hr" || role === "hr_manager" || role === "admin";
}

function toUtcIso(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    return phtInputToUtcIso(trimmed);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date/time: ${raw}`);
  }
  return parsed.toISOString();
}

function revalidateNegotiationPaths(applicationId: string) {
  revalidatePath("/hr/applicants");
  revalidatePath("/hr/interviews");
  revalidatePath("/employee/team");
  revalidatePath(`/applicant/applications/${applicationId}`);
  revalidatePath("/applicant/interviews");
}

async function supersedeStaleInterviews(
  admin: ReturnType<typeof getAdminClient>,
  applicationId: string,
  interviewType: string,
  newScheduleId: string
) {
  await admin
    .from("interview_schedules")
    .update({
      status: "superseded",
      superseded_by_schedule_id: newScheduleId,
      updated_at: new Date().toISOString(),
    })
    .eq("application_id", applicationId)
    .eq("interview_type", interviewType)
    .neq("id", newScheduleId)
    .in("status", [
      "awaiting_panelist_schedule",
      "pending_applicant",
      "counter_proposed_by_applicant",
      "escalation_required",
      "proposed",
      "pending_selection",
      "reschedule_requested",
    ]);
}

async function getNextRoundNumber(
  admin: ReturnType<typeof getAdminClient>,
  interviewScheduleId: string
): Promise<number> {
  const { data } = await admin
    .from("interview_schedule_proposals")
    .select("round_number")
    .eq("interview_schedule_id", interviewScheduleId)
    .order("round_number", { ascending: false })
    .limit(1)
    .maybeSingle<{ round_number: number }>();

  return (data?.round_number ?? 0) + 1;
}

export async function getNegotiationHistoryAction(
  interviewScheduleId: string
): Promise<ActionResult<InterviewProposalRound[]>> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const admin = getAdminClient();
  const { data, error } = await admin
    .from("interview_schedule_proposals")
    .select("*")
    .eq("interview_schedule_id", interviewScheduleId)
    .order("round_number", { ascending: true });

  if (error) return { success: false, error: error.message };
  return { success: true, data: (data ?? []) as InterviewProposalRound[] };
}

/**
 * 1. Initialize Technical Interview in PENDING_PROPOSAL with inherited or strict-onsite modality.
 */
export async function initializeTechnicalInterviewAction(params: {
  applicationId: string;
  panelistUserId: string;
  durationMinutes?: number;
  officeBranchId?: string | null;
  notes?: string;
}): Promise<ActionResult<{ interviewId: string; modality: InterviewModality }>> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const admin = getAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .single();

  if (!profile || !isHrRole(profile.role)) {
    return { success: false, error: "Forbidden: HR permissions required." };
  }

  const { data: appRow, error: appErr } = await admin
    .from("job_applications")
    .select(
      "id, job_id, applicant_id, job:job_postings!job_applications_job_id_fkey(id, title, tenant_id, is_strict_onsite)"
    )
    .eq("id", params.applicationId)
    .maybeSingle();

  if (appErr || !appRow) {
    return { success: false, error: appErr?.message ?? "Application not found." };
  }

  const job = Array.isArray(appRow.job) ? appRow.job[0] : appRow.job;
  const isStrictOnsite = Boolean((job as { is_strict_onsite?: boolean } | null)?.is_strict_onsite);
  const tenantId =
    (job as { tenant_id?: string | null } | null)?.tenant_id ?? profile.tenant_id ?? null;

  // Inherit modality from completed/latest Initial HR interview
  const { data: initialHrInterview } = await admin
    .from("interview_schedules")
    .select("modality, meeting_type")
    .eq("application_id", params.applicationId)
    .eq("interview_type", "hr_interview")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ modality?: string | null; meeting_type?: string | null }>();

  const inheritedModality = resolveTechnicalModality({
    initialModality: initialHrInterview?.modality ?? initialHrInterview?.meeting_type ?? null,
    isStrictOnsite,
  });

  const durationMinutes =
    typeof params.durationMinutes === "number" && params.durationMinutes > 0
      ? params.durationMinutes
      : 60;

  await admin
    .from("job_applications")
    .update({ status: "technical_interview", updated_at: new Date().toISOString() })
    .eq("id", params.applicationId);

  const roomName = `kayod-tech-${params.applicationId.slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}`;

  const { data: inserted, error: insertErr } = await admin
    .from("interview_schedules")
    .insert({
      tenant_id: tenantId,
      application_id: params.applicationId,
      job_id: appRow.job_id,
      applicant_id: appRow.applicant_id,
      interviewer_id: params.panelistUserId,
      panelist_user_id: params.panelistUserId,
      assigned_by: user.id,
      interview_type: "technical_interview",
      modality: inheritedModality,
      negotiation_status: "PENDING_PROPOSAL",
      reschedule_count: 0,
      requires_recruiter_intervention: false,
      proposed_slots: [],
      duration_minutes: durationMinutes,
      status: "awaiting_panelist_schedule",
      meeting_type: inheritedModality === "ONSITE" ? "in_person" : "online",
      office_branch_id: inheritedModality === "ONSITE" ? params.officeBranchId ?? null : null,
      video_provider: getDefaultVideoProvider(),
      room_name: roomName,
      interview_notes: params.notes?.trim() ?? "",
    })
    .select("id")
    .single();

  if (insertErr || !inserted) {
    return {
      success: false,
      error: insertErr?.message ?? "Failed to initialize technical interview.",
    };
  }

  await supersedeStaleInterviews(admin, params.applicationId, "technical_interview", inserted.id);

  await sendNotification({
    recipientId: params.panelistUserId,
    senderId: user.id,
    type: "interview_scheduled",
    title: "Technical Interview Assigned",
    body: `Action Required: Propose 1–3 ${formatModality(inheritedModality)} Technical Interview time slots for ${(job as { title?: string } | null)?.title ?? "the role"}.`,
    actionUrl: "/employee/team?tab=interviews",
    actionName: "initializeTechnicalInterviewAction:panelist",
  });

  revalidateNegotiationPaths(params.applicationId);
  return { success: true, data: { interviewId: inserted.id, modality: inheritedModality } };
}

/**
 * 2. Panel (Supervisor or HR) submits 1–3 proposed slots + modality -> PROPOSED_TO_APPLICANT.
 */
export async function submitPanelProposalAction(params: {
  interviewScheduleId: string;
  slots: string[];
  modality?: InterviewModality;
  officeBranchId?: string | null;
  note?: string | null;
}): Promise<ActionResult<{ roundNumber: number; negotiationStatus: NegotiationStatus }>> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const admin = getAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .single();

  const { data: schedule, error: schedErr } = await admin
    .from("interview_schedules")
    .select(
      "id, tenant_id, application_id, job_id, applicant_id, panelist_user_id, interviewer_id, duration_minutes, modality, negotiation_status, status, proposed_slots, proposal_expires_at, scheduled_at, reschedule_count, requires_recruiter_intervention, negotiation_log, interview_type, job:job_postings!interview_schedules_job_id_fkey(title, is_strict_onsite)"
    )
    .eq("id", params.interviewScheduleId)
    .maybeSingle();

  if (schedErr || !schedule) {
    return { success: false, error: schedErr?.message ?? "Interview schedule not found." };
  }

  const isPanelist =
    schedule.panelist_user_id === user.id || schedule.interviewer_id === user.id;
  if (!isPanelist && !isHrRole(profile?.role)) {
    return { success: false, error: "Forbidden: Only the assigned panelist or HR can propose slots." };
  }

  const currentStatus = resolveEffectiveNegotiationStatus(schedule);
  const expired = isProposalExpired(schedule);
  if (!(currentStatus === "PROPOSED_TO_APPLICANT" && expired)) {
    try {
      assertNegotiationTransition(currentStatus, "PROPOSED_TO_APPLICANT");
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "Invalid state transition." };
    }
  }

  const jobObj = Array.isArray(schedule.job) ? schedule.job[0] : schedule.job;
  const isStrictOnsite = Boolean((jobObj as { is_strict_onsite?: boolean } | null)?.is_strict_onsite);
  const targetModality = isStrictOnsite
    ? "ONSITE"
    : normalizeInterviewModality(params.modality ?? schedule.modality);

  let isoSlots: string[];
  try {
    isoSlots = params.slots.map(toUtcIso);
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Invalid slot format." };
  }

  const validation = validateProposalPayload({
    proposedBy: "PANEL",
    slots: isoSlots,
    modality: targetModality,
    isStrictOnsite,
    note: params.note,
  });

  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  const now = new Date();
  if (validation.normalizedSlots.some((slotIso) => !isSlotInFuture(slotIso, now))) {
    return { success: false, error: "Proposed date and time must be in the future." };
  }

  // Conflict check for panelist
  const panelistId = schedule.panelist_user_id || schedule.interviewer_id;
  const durationMinutes = schedule.duration_minutes ?? 60;
  if (panelistId) {
    const { data: existingInterviews } = await admin
      .from("interview_schedules")
      .select("id, scheduled_at, duration_minutes, status")
      .or(`panelist_user_id.eq.${panelistId},interviewer_id.eq.${panelistId}`)
      .not("scheduled_at", "is", null);

    for (const slotIso of validation.normalizedSlots) {
      const conflict = detectSupervisorScheduleConflict({
        candidateStartIso: slotIso,
        durationMinutes,
        excludeInterviewId: schedule.id,
        existingInterviews: (existingInterviews ?? []) as Array<{
          id: string;
          scheduled_at: string | null;
          duration_minutes: number | null;
          status: string | null;
        }>,
        approvedLeaves: [],
        approvedUndertimes: [],
      });
      if (conflict.hasConflict) {
        return {
          success: false,
          error: `${formatPhtDate(slotIso)} ${formatPhtTime(slotIso)}: ${conflict.reason}`,
        };
      }
    }
  }

  // Deactivate prior active proposals
  await admin
    .from("interview_schedule_proposals")
    .update({ is_active: false })
    .eq("interview_schedule_id", schedule.id)
    .eq("is_active", true);

  let targetScheduleId = schedule.id;
  let roundNumber = 1;
  const isCounterProposal = currentStatus === "CHANGE_REQUESTED";
  const nowIso = new Date().toISOString();
  const priorLog = Array.isArray((schedule as { negotiation_log?: unknown }).negotiation_log)
    ? ((schedule as { negotiation_log?: unknown[] }).negotiation_log ?? [])
    : [];
  const nextNegotiationLog = [
    ...priorLog,
    {
      action: isCounterProposal ? "panel_counter_proposed" : "panel_proposed",
      reason: validation.normalizedNote ?? null,
      slots: validation.normalizedSlots,
      by: user.id,
      at: nowIso,
    },
  ];
  const preservedRescheduleCount =
    isCounterProposal && !expired
      ? Number((schedule as { reschedule_count?: number | null }).reschedule_count ?? 0)
      : 0;

  if (expired || isCounterProposal) {
    const isTech = (schedule.interview_type ?? "technical_interview") === "technical_interview";
    const roomName = `${isTech ? "kayod-tech" : "kayod-hr"}-${schedule.application_id.slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}`;
    const { data: replacement, error: repErr } = await admin
      .from("interview_schedules")
      .insert({
        tenant_id: schedule.tenant_id ?? profile?.tenant_id ?? null,
        application_id: schedule.application_id,
        job_id: schedule.job_id,
        applicant_id: schedule.applicant_id,
        interviewer_id: panelistId ?? user.id,
        panelist_user_id: isTech ? (schedule.panelist_user_id ?? panelistId ?? user.id) : null,
        assigned_by: user.id,
        interview_type: schedule.interview_type ?? "technical_interview",
        modality: targetModality,
        negotiation_status: "PROPOSED_TO_APPLICANT",
        reschedule_count: preservedRescheduleCount,
        requires_recruiter_intervention: preservedRescheduleCount >= 3,
        negotiation_log: nextNegotiationLog,
        proposed_slots: [],
        duration_minutes: durationMinutes,
        status: "pending_applicant",
        meeting_type: targetModality === "ONSITE" ? "in_person" : "online",
        office_branch_id:
          targetModality === "ONSITE" && params.officeBranchId ? params.officeBranchId : null,
        video_provider: getDefaultVideoProvider(),
        room_name: roomName,
      })
      .select("id")
      .single();

    if (repErr || !replacement) {
      return { success: false, error: repErr?.message ?? "Failed to create replacement proposal." };
    }

    targetScheduleId = replacement.id;
    await supersedeStaleInterviews(
      admin,
      schedule.application_id,
      schedule.interview_type ?? "technical_interview",
      targetScheduleId
    );
  } else {
    roundNumber = await getNextRoundNumber(admin, schedule.id);
  }

  const { error: propErr } = await admin
    .from("interview_schedule_proposals")
    .insert({
      tenant_id: schedule.tenant_id ?? profile?.tenant_id ?? null,
      interview_schedule_id: targetScheduleId,
      round_number: roundNumber,
      proposed_by: "PANEL",
      actor_user_id: user.id,
      proposed_slots: validation.normalizedSlots,
      proposed_modality: targetModality,
      note: validation.normalizedNote,
      is_active: true,
    });

  if (propErr) {
    return { success: false, error: propErr.message };
  }

  const compatProposedSlots = validation.normalizedSlots.map((startIso, idx) => ({
    slot_id: `round_${roundNumber}_${idx}`,
    start_time: startIso,
    end_time: new Date(new Date(startIso).getTime() + durationMinutes * 60_000).toISOString(),
    status: "proposed",
  }));

  const { error: updErr } = await admin
    .from("interview_schedules")
    .update({
      negotiation_status: "PROPOSED_TO_APPLICANT",
      status: "pending_applicant",
      modality: targetModality,
      meeting_type: targetModality === "ONSITE" ? "in_person" : "online",
      office_branch_id:
        targetModality === "ONSITE" && params.officeBranchId ? params.officeBranchId : null,
      proposed_slots: compatProposedSlots,
      negotiation_log: nextNegotiationLog,
      updated_at: nowIso,
    })
    .eq("id", targetScheduleId);

  if (updErr) {
    return { success: false, error: updErr.message };
  }

  if (schedule.applicant_id) {
    const firstSlot = validation.normalizedSlots[0];
    const interviewLabel = formatInterviewType(schedule.interview_type);
    const phtLabel = `${formatPhtDate(firstSlot)} at ${formatPhtTime(firstSlot)} PHT`;
    await sendNotification({
      recipientId: schedule.applicant_id,
      senderId: user.id,
      type: isCounterProposal ? "interview_rescheduled" : "interview_scheduled",
      title: isCounterProposal
        ? `${interviewLabel}: New Time Proposed`
        : `${interviewLabel} Time Slots Proposed`,
      body: isCounterProposal
        ? `The hiring team could not accommodate your requested time due to a schedule conflict and proposed new slot(s) starting ${phtLabel}. Please review and confirm.`
        : `Please choose a ${formatModality(targetModality)} ${interviewLabel} slot (e.g., ${phtLabel}) or request a change.`,
      actionUrl: `/applicant/applications/${schedule.application_id}#interview-section`,
      actionName: "submitPanelProposalAction:applicant",
    });
  }

  revalidateNegotiationPaths(schedule.application_id);
  return {
    success: true,
    data: { roundNumber, negotiationStatus: "PROPOSED_TO_APPLICANT" },
  };
}

function resolveEffectiveNegotiationStatus(schedule: {
  status?: string | null;
  negotiation_status?: string | null;
}): NegotiationStatus {
  const rawSchedStatus = String(schedule.status ?? "").toLowerCase();
  if (
    !schedule.negotiation_status ||
    (schedule.negotiation_status === "PENDING_PROPOSAL" &&
      ["proposed", "pending_selection", "pending_applicant"].includes(rawSchedStatus))
  ) {
    return "PROPOSED_TO_APPLICANT";
  }
  return schedule.negotiation_status as NegotiationStatus;
}

/**
 * 3. Accept a slot from the active proposal (Applicant accepting Panel OR Panel/HR accepting Applicant).
 */
export async function acceptProposalSlotAction(params: {
  interviewScheduleId: string;
  selectedSlot: string;
}): Promise<ActionResult<{ confirmedSlot: string; meetingLink: string | null }>> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const admin = getAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  const { data: schedule, error: schedErr } = await admin
    .from("interview_schedules")
    .select(
      "id, application_id, applicant_id, panelist_user_id, interviewer_id, assigned_by, interview_type, duration_minutes, status, negotiation_status, proposed_slots, modality, job:job_postings!interview_schedules_job_id_fkey(title, created_by, is_strict_onsite)"
    )
    .eq("id", params.interviewScheduleId)
    .maybeSingle();

  if (schedErr || !schedule) {
    return { success: false, error: schedErr?.message ?? "Interview schedule not found." };
  }

  const currentStatus = resolveEffectiveNegotiationStatus(schedule);
  try {
    assertNegotiationTransition(currentStatus, "CONFIRMED");
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Invalid state transition." };
  }

  const { data: dbActiveProposal } = await admin
    .from("interview_schedule_proposals")
    .select("*")
    .eq("interview_schedule_id", schedule.id)
    .eq("is_active", true)
    .order("round_number", { ascending: false })
    .limit(1)
    .maybeSingle<InterviewProposalRound>();

  const legacySlots = Array.isArray(schedule.proposed_slots)
    ? (schedule.proposed_slots as Array<string | { start_time?: string | null }>)
        .map((item) => (typeof item === "string" ? item : item?.start_time ?? ""))
        .filter((s): s is string => Boolean(s))
    : [];

  const activeProposal: Pick<InterviewProposalRound, "proposed_by" | "proposed_slots" | "proposed_modality"> | null =
    dbActiveProposal ??
    (legacySlots.length > 0
      ? {
          proposed_by: "PANEL",
          proposed_slots: legacySlots,
          proposed_modality: (String(schedule.modality ?? "ONLINE").toUpperCase() === "ONSITE"
            ? "ONSITE"
            : "ONLINE") as InterviewModality,
        }
      : null);

  if (!activeProposal) {
    return { success: false, error: "No active proposal round found to accept." };
  }

  const isApplicant = schedule.applicant_id === user.id;
  const isPanelOrHr =
    schedule.panelist_user_id === user.id ||
    schedule.interviewer_id === user.id ||
    isHrRole(profile?.role);

  if (activeProposal.proposed_by === "PANEL" && !isApplicant && !isHrRole(profile?.role)) {
    return { success: false, error: "Forbidden: Only the applicant or HR can accept panel slots." };
  }
  if (activeProposal.proposed_by === "APPLICANT" && !isPanelOrHr) {
    return { success: false, error: "Forbidden: Only the panelist or HR can accept counter-proposals." };
  }

  let selectedIso: string;
  try {
    selectedIso = toUtcIso(params.selectedSlot);
  } catch {
    return { success: false, error: "Invalid selected slot." };
  }

  const matchedSlot = (activeProposal.proposed_slots ?? []).find(
    (s) => new Date(s).getTime() === new Date(selectedIso).getTime()
  );
  if (!matchedSlot) {
    return { success: false, error: "Selected slot is not in the active proposal's options." };
  }

  const normalizedConfirmedIso = new Date(matchedSlot).toISOString();
  if (!isSlotInFuture(normalizedConfirmedIso)) {
    return {
      success: false,
      error: "This proposed schedule has expired. Please propose a new date and time.",
    };
  }
  const jobObj = Array.isArray(schedule.job) ? schedule.job[0] : schedule.job;
  const isStrictOnsite = Boolean((jobObj as { is_strict_onsite?: boolean } | null)?.is_strict_onsite);
  const finalModality: InterviewModality = isStrictOnsite
    ? "ONSITE"
    : normalizeInterviewModality(activeProposal.proposed_modality);
  const meetingLink =
    finalModality === "ONLINE" ? `/hr/interviews/${schedule.id}/room` : null;

  if (dbActiveProposal?.id) {
    await admin
      .from("interview_schedule_proposals")
      .update({ accepted_slot: normalizedConfirmedIso, is_active: false })
      .eq("id", dbActiveProposal.id);
  }

  const durationMinutes = schedule.duration_minutes ?? 60;
  const { error: updErr } = await admin
    .from("interview_schedules")
    .update({
      negotiation_status: "CONFIRMED",
      status: "scheduled",
      reminder_sent: false,
      reminder_sent_at: null,
      confirmed_slot: normalizedConfirmedIso,
      scheduled_at: normalizedConfirmedIso,
      modality: finalModality,
      meeting_type: finalModality === "ONSITE" ? "in_person" : "online",
      meeting_link: meetingLink,
      selected_slot: {
        slot_id: `confirmed_${dbActiveProposal?.round_number ?? 1}`,
        start_time: normalizedConfirmedIso,
        end_time: new Date(
          new Date(normalizedConfirmedIso).getTime() + durationMinutes * 60_000
        ).toISOString(),
        status: "selected",
      },
      updated_at: new Date().toISOString(),
    })
    .eq("id", schedule.id);

  if (updErr) {
    return { success: false, error: updErr.message };
  }

  const phtLabel = `${formatPhtDate(normalizedConfirmedIso)} at ${formatPhtTime(normalizedConfirmedIso)} PHT`;
  const jobTitle = (jobObj as { title?: string | null } | null)?.title?.trim() || "the role";
  const jobCreatorId = (jobObj as { created_by?: string | null } | null)?.created_by ?? null;
  const modalityLabel = formatModality(finalModality);

  if (isApplicant) {
    const { data: applicantProfile } = await admin
      .from("profiles")
      .select("first_name, last_name, email")
      .eq("id", user.id)
      .maybeSingle();
    const candidateName = applicantProfile
      ? `${applicantProfile.first_name ?? ""} ${applicantProfile.last_name ?? ""}`.trim() ||
        applicantProfile.email ||
        "Candidate"
      : "Candidate";

    if (schedule.interview_type === "technical_interview") {
      const panelistId = schedule.panelist_user_id || schedule.interviewer_id;
      const hrOwnerId = schedule.assigned_by || jobCreatorId;

      if (panelistId) {
        await sendNotification({
          recipientId: panelistId,
          senderId: user.id,
          type: "interview_scheduled",
          title: "Technical Interview Confirmed",
          body: `${candidateName} accepted the Technical Interview schedule for ${jobTitle} on ${phtLabel} (${modalityLabel}).`,
          actionUrl: "/employee/team?tab=interviews",
          actionName: "acceptProposalSlotAction:panelist",
        });
      }
      if (hrOwnerId && hrOwnerId !== panelistId) {
        await sendNotification({
          recipientId: hrOwnerId,
          senderId: user.id,
          type: "interview_scheduled",
          title: "Technical Interview Confirmed",
          body: `${candidateName} accepted the Technical Interview schedule for ${jobTitle} on ${phtLabel} (${modalityLabel}).`,
          actionUrl: "/hr/applicants",
          actionName: "acceptProposalSlotAction:hr",
        });
      }
    } else {
      const hrRecipientId = schedule.interviewer_id || schedule.assigned_by || jobCreatorId;
      if (hrRecipientId) {
        await sendNotification({
          recipientId: hrRecipientId,
          senderId: user.id,
          type: "interview_scheduled",
          title: "HR Interview Confirmed",
          body: `${candidateName} accepted the HR Interview schedule for ${jobTitle} on ${phtLabel} (${modalityLabel}).`,
          actionUrl: "/hr/applicants",
          actionName: "acceptProposalSlotAction:hrInitial",
        });
      }
    }
  } else if (schedule.applicant_id) {
    const interviewLabel = formatInterviewType(schedule.interview_type);
    await sendNotification({
      recipientId: schedule.applicant_id,
      senderId: user.id,
      type: "interview_scheduled",
      title: `${interviewLabel} Confirmed`,
      body: `Confirmed for ${phtLabel} (${modalityLabel}).`,
      actionUrl: `/applicant/applications/${schedule.application_id}#interview-section`,
      actionName: "acceptProposalSlotAction:applicant",
    });
  }

  revalidateNegotiationPaths(schedule.application_id);
  return {
    success: true,
    data: { confirmedSlot: normalizedConfirmedIso, meetingLink },
  };
}

/**
 * 4. Applicant requests a schedule change with 1–3 preferred windows + required note.
 * Increments reschedule_count and flags requires_recruiter_intervention when >= 3.
 */
export async function requestScheduleChangeAction(params: {
  interviewScheduleId: string;
  slots: string[];
  modality?: InterviewModality;
  note: string;
}): Promise<
  ActionResult<{
    roundNumber: number;
    rescheduleCount: number;
    requiresRecruiterIntervention: boolean;
  }>
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const admin = getAdminClient();
  const { data: schedule, error: schedErr } = await admin
    .from("interview_schedules")
    .select(
      "id, tenant_id, application_id, job_id, applicant_id, panelist_user_id, interviewer_id, assigned_by, duration_minutes, modality, negotiation_status, status, proposed_slots, proposal_expires_at, scheduled_at, reschedule_count, interview_type, job:job_postings!interview_schedules_job_id_fkey(title, is_strict_onsite)"
    )
    .eq("id", params.interviewScheduleId)
    .maybeSingle();

  if (schedErr || !schedule) {
    return { success: false, error: schedErr?.message ?? "Interview schedule not found." };
  }

  if (schedule.applicant_id !== user.id) {
    return { success: false, error: "Forbidden: Only the applicant can request a schedule change." };
  }

  const currentStatus = resolveEffectiveNegotiationStatus(schedule);
  const expired = isProposalExpired(schedule);
  if (!(currentStatus === "CHANGE_REQUESTED" && expired)) {
    try {
      assertNegotiationTransition(currentStatus, "CHANGE_REQUESTED");
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "Invalid state transition." };
    }
  }

  const jobObj = Array.isArray(schedule.job) ? schedule.job[0] : schedule.job;
  const isStrictOnsite = Boolean((jobObj as { is_strict_onsite?: boolean } | null)?.is_strict_onsite);
  const requestedModality = isStrictOnsite
    ? "ONSITE"
    : normalizeInterviewModality(params.modality ?? schedule.modality);

  let isoSlots: string[];
  try {
    isoSlots = params.slots.map(toUtcIso);
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : "Invalid slot format." };
  }

  const validation = validateProposalPayload({
    proposedBy: "APPLICANT",
    slots: isoSlots,
    modality: requestedModality,
    isStrictOnsite,
    note: params.note,
  });

  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  const now = new Date();
  if (validation.normalizedSlots.some((slotIso) => !isSlotInFuture(slotIso, now))) {
    return { success: false, error: "Proposed date and time must be in the future." };
  }

  await admin
    .from("interview_schedule_proposals")
    .update({ is_active: false })
    .eq("interview_schedule_id", schedule.id)
    .eq("is_active", true);

  const roundNumber = await getNextRoundNumber(admin, schedule.id);
  const currentRescheduleCount = schedule.reschedule_count ?? 0;
  const escalation = expired
    ? {
        rescheduleCount: currentRescheduleCount,
        requiresRecruiterIntervention: currentRescheduleCount >= 3,
      }
    : computeEscalationState(currentRescheduleCount);

  const { error: propErr } = await admin
    .from("interview_schedule_proposals")
    .insert({
      tenant_id: schedule.tenant_id ?? null,
      interview_schedule_id: schedule.id,
      round_number: roundNumber,
      proposed_by: "APPLICANT",
      actor_user_id: user.id,
      proposed_slots: validation.normalizedSlots,
      proposed_modality: requestedModality,
      note: validation.normalizedNote,
      is_active: true,
    });

  if (propErr) {
    return { success: false, error: propErr.message };
  }

  const durationMinutes = schedule.duration_minutes ?? 60;
  const compatProposedSlots = validation.normalizedSlots.map((startIso, idx) => ({
    slot_id: `round_${roundNumber}_${idx}`,
    start_time: startIso,
    end_time: new Date(new Date(startIso).getTime() + durationMinutes * 60_000).toISOString(),
    status: "proposed",
  }));

  const { error: updErr } = await admin
    .from("interview_schedules")
    .update({
      status: "counter_proposed_by_applicant",
      negotiation_status: "CHANGE_REQUESTED",
      reschedule_count: escalation.rescheduleCount,
      requires_recruiter_intervention: escalation.requiresRecruiterIntervention,
      proposed_slots: compatProposedSlots,
      updated_at: new Date().toISOString(),
    })
    .eq("id", schedule.id);

  if (updErr) {
    return { success: false, error: updErr.message };
  }

  const isTechnical = schedule.interview_type === "technical_interview";
  const panelistId = isTechnical
    ? schedule.panelist_user_id || schedule.interviewer_id
    : schedule.interviewer_id || schedule.assigned_by;
  const hrBoardUrl = schedule.job_id
    ? `/hr/applicants?job=${encodeURIComponent(schedule.job_id)}&scope=all`
    : "/hr/applicants?scope=all";
  if (panelistId) {
    await sendNotification({
      recipientId: panelistId,
      senderId: user.id,
      type: "interview_rescheduled",
      title: "Candidate Requested Schedule Change",
      body: `Candidate proposed ${validation.normalizedSlots.length} alternative slot(s). Note: ${validation.normalizedNote}`,
      actionUrl: isTechnical ? "/employee/team?tab=interviews" : hrBoardUrl,
      actionName: "requestScheduleChangeAction:panelist",
    });
  }

  if (escalation.requiresRecruiterIntervention && schedule.assigned_by) {
    const interviewLabel = formatInterviewType(schedule.interview_type);
    await sendNotification({
      recipientId: schedule.assigned_by,
      senderId: user.id,
      type: "general",
      title: `Recruiter Intervention Needed: ${interviewLabel} Reschedule`,
      body: `${interviewLabel} reached ${escalation.rescheduleCount} reschedule rounds and requires HR coordination.`,
      actionUrl: "/hr/applicants",
      actionName: "requestScheduleChangeAction:escalation",
    });
  }

  revalidateNegotiationPaths(schedule.application_id);
  return {
    success: true,
    data: {
      roundNumber,
      rescheduleCount: escalation.rescheduleCount,
      requiresRecruiterIntervention: escalation.requiresRecruiterIntervention,
    },
  };
}
