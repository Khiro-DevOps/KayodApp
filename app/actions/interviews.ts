"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { getAdminClient } from "@/lib/supabase/admin";
import { notifyJobCreator, sendNotification } from "@/lib/notifications";
import { formatModality } from "@/lib/interview-labels";
import { normalizeMeetingType, type MeetingType } from "@/lib/meeting-type";
import { DEFAULT_DURATION_MINUTES } from "@/lib/interview-schedule-config";
import { getDefaultVideoProvider } from "@/lib/video-provider";
import {
  computeCanonicalJobMatch,
  fetchCachedMatchScoresMap,
  persistBatchCanonicalMatchCache,
  type CachedMatchScoreRow,
  type CanonicalMatchResult,
} from "@/lib/match-scoring";
import type { JobPosting, Resume } from "@/lib/types";
import { isPastConfirmedInterview, isProposalExpired, isSlotInFuture } from "@/lib/interview-guardrails";
import {
  formatPhtConflictDate,
  formatPhtConflictTime,
  formatPhtDate,
  formatPhtTime,
  phtInputToUtcIso,
} from "@/lib/interview-date";
import {
  checkIntervalOverlap,
  extractBusyIntervalsFromRows,
  getNextAvailableSlot as getNextAvailableSlotHelper,
  type NextAvailableSlotResult,
  type ScheduleRow,
} from "@/lib/interview-slots";

export interface TimeSlot {
  slot_id: string;
  start_time: string;
  end_time: string;
  status: "proposed" | "selected" | "declined";
}

export interface ScorecardPayload {
  rating: number; // 1-5
  strengths: string;
  weaknesses: string;
  private_notes: string;
}

export interface CreateInvitePayload {
  application_id: string;
  interviewer_id: string;
  slots: Array<{ start_time: string; end_time: string }>;
  duration_minutes?: number;
  meeting_link?: string;
  meeting_type?: MeetingType | string;
  office_branch_id?: string | null;
  notes?: string;
}

export async function getOfficeBranches(): Promise<{ success: boolean; data?: Array<{ id: string; name: string; address: string | null }>; error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };
  const admin = getAdminClient();
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("tenant_id")
    .eq("id", user.id)
    .single();
  if (profileError || !profile?.tenant_id) {
    return { success: false, error: profileError?.message || "Tenant not found" };
  }
  const { data, error } = await admin
    .from("office_branches")
    .select("id, name, address")
    .eq("tenant_id", profile.tenant_id)
    .order("name");
  return error ? { success: false, error: error.message } : { success: true, data: data ?? [] };
}

export interface ActionResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

/**
 * Server action to get the next available slot for an interviewer.
 */
export async function getNextAvailableSlot(params: {
  interviewerId?: string | null;
  durationMinutes?: number | null;
  fromDate?: string | null;
  daysAhead?: number;
  skipWeekends?: boolean;
  excludeInterviewId?: string | null;
}): Promise<NextAvailableSlotResult> {
  const supabase = await createClient();
  return await getNextAvailableSlotHelper({
    ...params,
    supabaseClient: supabase,
  });
}

/**
 * Helper to check for overlapping interview slots for interviewer or applicant.
 * Uses shared extractBusyIntervalsFromRows and checkIntervalOverlap.
 * Overlap check: start < otherEnd && end > otherStart (touching ends are not overlaps).
 */
async function checkInterviewConflicts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  interviewerId: string,
  applicantId: string,
  excludeApplicationId: string,
  slots: Array<{ start_time: string; end_time: string }>,
  excludeInterviewId?: string | null,
  currentTenantId?: string | null
): Promise<{ conflict: boolean; error?: string }> {
  let query = supabase
    .from("interview_schedules")
    .select("id, application_id, interviewer_id, applicant_id, status, scheduled_at, duration_minutes, proposed_slots, selected_slot, job_postings!interview_schedules_job_id_fkey(title, tenant_id)")
    .neq("application_id", excludeApplicationId)
    .not("status", "in", '("cancelled","completed")');

  if (excludeInterviewId) {
    query = query.neq("id", excludeInterviewId);
  }

  const { data: existingSchedules, error } = await query;

  if (error || !existingSchedules || !Array.isArray(existingSchedules)) return { conflict: false };

  // Filter for matching interviewer or applicant
  const relevantRows = existingSchedules.filter(
    (sched) => sched.interviewer_id === interviewerId || sched.applicant_id === applicantId
  );

  const busyIntervals = extractBusyIntervalsFromRows(relevantRows as unknown as ScheduleRow[]);

  for (const slot of slots) {
    const newStart = new Date(slot.start_time).getTime();
    const newEnd = new Date(slot.end_time).getTime();

    for (const interval of busyIntervals) {
      if (checkIntervalOverlap(newStart, newEnd, interval.start, interval.end)) {
        const isApplicantMatch = interval.row.applicant_id === applicantId;
        const fromTime = formatPhtConflictTime(interval.start);
        const toTime = formatPhtConflictTime(interval.end);
        const onDate = formatPhtConflictDate(interval.start);

        // Calculate next free time for the conflicted person
        let nextFreeText = "";
        try {
          const nextSlot = await getNextAvailableSlotHelper({
            interviewerId: isApplicantMatch ? null : interviewerId,
            applicantId: isApplicantMatch ? applicantId : null,
            fromDate: new Date(interval.end).toISOString(),
            daysAhead: 0,
            skipWeekends: true,
            supabaseClient: supabase,
          });
          if (nextSlot?.start_time) {
            const nextPhtDate = formatPhtDate(nextSlot.start_time);
            const nextPhtTime = formatPhtTime(nextSlot.start_time);
            nextFreeText = ` Next available free time: ${nextPhtDate} at ${nextPhtTime}.`;
          }
        } catch {
          // ignore next slot calculation errors
        }

        // Cross-tenant privacy: check if schedule belongs to another tenant
        const scheduleTenantId = (interval.row.job_postings as { tenant_id?: string } | null)?.tenant_id;
        const isCrossTenant = isApplicantMatch && Boolean(currentTenantId && scheduleTenantId && scheduleTenantId !== currentTenantId);

        if (isCrossTenant) {
          return {
            conflict: true,
            error: `Candidate already has another interview at this time.${nextFreeText ? ` Next free: ${nextFreeText.replace(" Next available free time: ", "").replace(".", "")}.` : ""}`,
          };
        }

        const person = isApplicantMatch ? "Candidate" : "Interviewer";
        const jobTitle = interval.row.job_postings?.title ? ` for "${interval.row.job_postings.title}"` : "";

        return {
          conflict: true,
          error: `Conflict detected: ${person} already has an interview scheduled${jobTitle} from ${fromTime} to ${toTime} on ${onDate}.${nextFreeText}`,
        };
      }
    }
  }

  return { conflict: false };
}

/**
 * HR Action: Propose 1 to 3 time slots for an applicant interview.
 * Checks interviewer conflict, sets meeting link, updates application status to 'interview'.
 */
export async function createInterviewInvite(
  data: CreateInvitePayload
): Promise<ActionResponse<{ id: string }>> {
  try {
    const { application_id, interviewer_id, slots, meeting_link, office_branch_id } = data;
    const meetingType = normalizeMeetingType(data.meeting_type);

    if (!application_id || !interviewer_id || !slots || slots.length < 1 || slots.length > 3) {
      return { success: false, error: "Please provide valid application, interviewer, and 1 to 3 time slots." };
    }

    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized: User not authenticated." };
    }

    // Verify HR permissions
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, tenant_id")
      .eq("id", user.id)
      .single();

    if (!profile || !["hr_manager", "admin"].includes(profile.role) || !profile.tenant_id) {
      return { success: false, error: "Forbidden: HR permissions required." };
    }

    const admin = getAdminClient();

    // Resolve the canonical application and derive all scheduling ownership from it.
    const { data: jobApp } = await admin
      .from("job_applications")
      .select("id, job_id, applicant_id, tenant_id, job_postings!job_applications_job_id_fkey(tenant_id)")
      .eq("id", application_id)
      .maybeSingle();

    if (!jobApp) {
      return { success: false, error: "Application record not found." };
    }

    const postingTenantObj = Array.isArray(jobApp.job_postings)
      ? jobApp.job_postings[0]
      : jobApp.job_postings;
    const appTenantId =
      (postingTenantObj as { tenant_id?: string | null } | null)?.tenant_id ??
      (jobApp as { tenant_id?: string | null }).tenant_id ??
      null;

    if (!appTenantId || appTenantId !== profile.tenant_id) {
      return { success: false, error: "Forbidden: application belongs to another tenant." };
    }

    // Verify interviewer belongs to the same tenant
    const { data: interviewerProfile } = await admin
      .from("profiles")
      .select("id, tenant_id")
      .eq("id", interviewer_id)
      .maybeSingle<{ id: string; tenant_id?: string | null }>();

    if (!interviewerProfile?.tenant_id || interviewerProfile.tenant_id !== profile.tenant_id) {
      return { success: false, error: "Forbidden: interviewer must belong to your organization." };
    }
    let branchDetails: string | null = null;
    if (meetingType === "in_person" || meetingType === "hybrid") {
      if (!office_branch_id) return { success: false, error: "Office branch required for in-person interviews." };
      const postingObj = Array.isArray(jobApp.job_postings)
        ? jobApp.job_postings[0]
        : jobApp.job_postings;
      const jobTenantId =
        (postingObj as { tenant_id?: string | null } | null)?.tenant_id ??
        profile.tenant_id ??
        null;

      const { data: branch } = await admin
        .from("office_branches")
        .select("id, name, address, tenant_id")
        .eq("id", office_branch_id)
        .maybeSingle();
      if (!branch) {
        return { success: false, error: "Office branch not found." };
      }
      if (jobTenantId && branch.tenant_id && branch.tenant_id !== jobTenantId) {
        return { success: false, error: "Office branch is not in the interview tenant." };
      }
      branchDetails = `${branch.name}${branch.address ? `, ${branch.address}` : ""}`;
    }

    // Check if an active HR interview schedule already exists for this application
    const { data: existingInterview } = await admin
      .from("interview_schedules")
      .select("id, status, negotiation_status, reschedule_count, negotiation_log, reschedule_reason, scheduled_at, proposed_slots")
      .eq("application_id", application_id)
      .eq("interview_type", "hr_interview")
      .not("status", "in", '("superseded","cancelled","completed")')
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingInterview?.status === "completed") {
      return { success: false, error: "Completed interviews cannot be rescheduled." };
    }

    const isCounterProposalAfterChangeRequest = Boolean(
      existingInterview &&
      (existingInterview.status === "counter_proposed_by_applicant" ||
        existingInterview.negotiation_status === "CHANGE_REQUESTED")
    );

    const shouldSupersedeExisting =
      Boolean(existingInterview) &&
      (isCounterProposalAfterChangeRequest ||
        isProposalExpired(existingInterview) ||
        isPastConfirmedInterview(existingInterview));

    const durationMinutes =
      typeof data.duration_minutes === "number" && data.duration_minutes > 0
        ? data.duration_minutes
        : slots[0]?.start_time && slots[0]?.end_time
          ? Math.max(
            15,
            Math.round(
              (new Date(slots[0].end_time).getTime() - new Date(slots[0].start_time).getTime()) /
              60_000
            )
          )
          : DEFAULT_DURATION_MINUTES;

    // Convert local datetime / PHT inputs to UTC ISO
    const normalizedSlots = slots.map((s) => {
      const startIso = phtInputToUtcIso(s.start_time);
      const endIso = s.end_time
        ? phtInputToUtcIso(s.end_time)
        : new Date(new Date(startIso).getTime() + durationMinutes * 60_000).toISOString();
      return {
        start_time: startIso,
        end_time: endIso,
      };
    });

    if (normalizedSlots.some((s) => !isSlotInFuture(s.start_time))) {
      return { success: false, error: "Proposed date and time must be in the future." };
    }

    const postingObj = Array.isArray(jobApp.job_postings)
      ? jobApp.job_postings[0]
      : jobApp.job_postings;
    const resolvedTenantId =
      (postingObj as { tenant_id?: string | null } | null)?.tenant_id ??
      profile.tenant_id ??
      null;

    // Conflict checking for interviewer & candidate (excluding current interview if rescheduling)
    const conflictCheck = await checkInterviewConflicts(
      admin,
      interviewer_id,
      jobApp.applicant_id,
      application_id,
      normalizedSlots,
      existingInterview?.id,
      resolvedTenantId ?? undefined
    );
    if (conflictCheck.conflict) {
      return {
        success: false,
        error: conflictCheck.error || "Conflict detected: Overlapping interview schedule.",
      };
    }

    // Form proposed_slots JSONB array
    const proposedSlots: TimeSlot[] = normalizedSlots.map((s, index) => ({
      slot_id: `slot_${Date.now()}_${index}`,
      start_time: s.start_time,
      end_time: s.end_time,
      status: "proposed",
    }));

    // Generate video room config based on active native WebRTC provider
    const provider = getDefaultVideoProvider();
    const isOnlineOrHybrid = meetingType === "online" || meetingType === "hybrid";
    const roomName = isOnlineOrHybrid ? `kayod-interview-${crypto.randomUUID()}` : null;
    const dynamicMeetingLink = null;
    const videoProvider = isOnlineOrHybrid ? provider : null;

    let invite;
    let isReschedule = Boolean(existingInterview);
    const nowIso = new Date().toISOString();
    const preservedRescheduleCount = isCounterProposalAfterChangeRequest
      ? (existingInterview?.reschedule_count ?? 0)
      : 0;
    const priorLog = Array.isArray(existingInterview?.negotiation_log)
      ? existingInterview.negotiation_log
      : [];
    const nextLogEntry = {
      action: isCounterProposalAfterChangeRequest ? "panel_counter_proposed" : "panel_proposed",
      reason: data.notes?.trim() || null,
      slots: normalizedSlots.map((s) => s.start_time),
      by: user.id,
      at: nowIso,
    };
    const nextNegotiationLog = [...priorLog, nextLogEntry];
    const proposalModality = meetingType === "in_person" ? "ONSITE" : "ONLINE";

    if (existingInterview && !shouldSupersedeExisting) {
      isReschedule = true;
      const rescheduleReason = data.notes?.trim() || existingInterview.reschedule_reason || null;

      await admin
        .from("interview_schedule_proposals")
        .update({ is_active: false })
        .eq("interview_schedule_id", existingInterview.id)
        .eq("is_active", true);

      const { data: updatedInvite, error: updateError } = await admin
        .from("interview_schedules")
        .update({
          tenant_id: resolvedTenantId,
          interviewer_id,
          applicant_id: jobApp.applicant_id,
          proposed_slots: proposedSlots,
          selected_slot: null,
          scheduled_at: null,
          duration_minutes: durationMinutes,
          job_id: jobApp.job_id,
          status: "pending_applicant",
          negotiation_status: "PROPOSED_TO_APPLICANT",
          reminder_sent: false,
          reminder_sent_at: null,
          modality: proposalModality,
          negotiation_log: nextNegotiationLog,
          reschedule_reason: rescheduleReason,
          room_name: roomName,
          meeting_link: dynamicMeetingLink,
          video_provider: videoProvider,
          meeting_type: meetingType,
          office_branch_id: meetingType === "in_person" || meetingType === "hybrid" ? office_branch_id : null,
          updated_at: nowIso,
        })
        .eq("id", existingInterview.id)
        .select()
        .single();

      if (updateError) {
        console.error("update_interview_schedule", updateError);
        return { success: false, error: updateError.message || "Failed to update interview invitation." };
      }
      invite = updatedInvite;

      const { data: latestRound } = await admin
        .from("interview_schedule_proposals")
        .select("round_number")
        .eq("interview_schedule_id", invite.id)
        .order("round_number", { ascending: false })
        .limit(1)
        .maybeSingle<{ round_number: number }>();
      const nextRoundNumber = (latestRound?.round_number ?? 0) + 1;

      const { error: propErr } = await admin.from("interview_schedule_proposals").insert({
        tenant_id: resolvedTenantId,
        interview_schedule_id: invite.id,
        round_number: nextRoundNumber,
        proposed_by: "PANEL",
        actor_user_id: user.id,
        proposed_slots: normalizedSlots.map((s) => s.start_time),
        proposed_modality: proposalModality,
        note: rescheduleReason,
        is_active: true,
      });
      if (propErr) {
        console.error("createInterviewInvite: failed to insert proposal round:", propErr.message);
      }
    } else {
      if (existingInterview) {
        await admin
          .from("interview_schedule_proposals")
          .update({ is_active: false })
          .eq("interview_schedule_id", existingInterview.id)
          .eq("is_active", true);
      }

      // Insert into interview_schedules
      const { data: insertedInvite, error: insertError } = await admin
        .from("interview_schedules")
        .insert({
          tenant_id: resolvedTenantId,
          application_id,
          interviewer_id,
          assigned_by: user.id,
          applicant_id: jobApp.applicant_id,
          proposed_slots: proposedSlots,
          duration_minutes: durationMinutes,
          job_id: jobApp.job_id,
          status: "pending_applicant",
          negotiation_status: "PROPOSED_TO_APPLICANT",
          reminder_sent: false,
          reminder_sent_at: null,
          modality: proposalModality,
          reschedule_count: preservedRescheduleCount,
          requires_recruiter_intervention: preservedRescheduleCount >= 3,
          negotiation_log: nextNegotiationLog,
          reschedule_reason: data.notes?.trim() || null,
          room_name: roomName,
          meeting_link: dynamicMeetingLink,
          video_provider: videoProvider,
          meeting_type: meetingType,
          office_branch_id: meetingType === "in_person" || meetingType === "hybrid" ? office_branch_id : null,
          interview_notes: "",
          scorecard: {},
          interview_type: "hr_interview",
        })
        .select()
        .single();

      if (insertError) {
        console.error("insert_interview_schedule", insertError);
        return { success: false, error: insertError.message || "Failed to create interview invitation." };
      }
      invite = insertedInvite;

      await admin.from("interview_schedule_proposals").insert({
        tenant_id: resolvedTenantId,
        interview_schedule_id: invite.id,
        round_number: 1,
        proposed_by: "PANEL",
        actor_user_id: user.id,
        proposed_slots: normalizedSlots.map((s) => s.start_time),
        proposed_modality: proposalModality,
        note: data.notes?.trim() || null,
        is_active: true,
      });

      await admin
        .from("interview_schedules")
        .update({
          status: "superseded",
          superseded_by_schedule_id: invite.id,
          updated_at: nowIso,
        })
        .eq("application_id", application_id)
        .eq("interview_type", "hr_interview")
        .neq("id", invite.id)
        .in("status", [
          "awaiting_panelist_schedule",
          "pending_applicant",
          "counter_proposed_by_applicant",
          "escalation_required",
          "proposed",
          "pending_selection",
          "reschedule_requested",
          "scheduled",
          "confirmed",
          "rescheduled",
        ]);
    }

    // Insert notification ONLY AFTER DB write succeeds
    const firstSlotPht = `${formatPhtDate(proposedSlots[0].start_time)} at ${formatPhtTime(proposedSlots[0].start_time)} PHT`;
    await sendNotification({
      recipientId: jobApp.applicant_id,
      type: isReschedule ? "interview_rescheduled" : "interview_scheduled",
      portalScope: "applicant",
      title: isCounterProposalAfterChangeRequest
        ? "HR Interview: New Time Proposed"
        : isReschedule
          ? "HR Interview Rescheduled"
          : "HR Interview Proposed",
      body: isCounterProposalAfterChangeRequest
        ? `The hiring team could not accommodate your requested time due to a schedule conflict and proposed new slot(s) starting ${firstSlotPht}. Please review and confirm.`
        : `HR Interview ${isReschedule ? "rescheduled" : "proposed"} for ${firstSlotPht}. Meeting type: ${meetingType === "in_person" ? "In-Person" : meetingType === "hybrid" ? "Hybrid" : "Online"}.${branchDetails ? ` Branch: ${branchDetails}.` : ""}`,
      actionUrl: `/applicant/applications/${application_id}#interview-section`,
      senderId: user.id,
      actionName: "createInterviewInvite",
    });

    // Update only the canonical application table.
    await admin
      .from("job_applications")
      .update({ status: "interview", status_updated_at: nowIso })
      .eq("id", application_id);

    revalidatePath("/hr/applicants");
    revalidatePath(`/applicant/applications/${application_id}`);
    revalidatePath("/hr/interviews");
    revalidatePath("/hr", "layout");
    revalidatePath("/applicant/interviews");

    return { success: true, data: invite };
  } catch (err: unknown) {
    console.error("Unexpected error in createInterviewInvite:", err);
    return { success: false, error: err instanceof Error ? err.message : "An unknown error occurred." };
  }
}

/**
 * Applicant Action: Select 1 of the proposed time slots.
 */
export async function selectInterviewSlot(
  interviewId: string,
  selectedSlotId: string,
  chosenMode?: "online" | "in_person"
): Promise<ActionResponse> {
  try {
    if (!interviewId || !selectedSlotId) {
      return { success: false, error: "Interview ID and Selected Slot ID are required." };
    }

    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized: User not authenticated." };
    }

    // Fetch interview schedule
    const { data: schedule, error: fetchError } = await supabase
      .from("interview_schedules")
      .select("*")
      .eq("id", interviewId)
      .single();

    if (fetchError || !schedule) {
      return { success: false, error: "Interview schedule not found." };
    }

    if (schedule.applicant_id !== user.id) {
      return { success: false, error: "Forbidden: You do not own this interview schedule." };
    }

    if (schedule.status !== "proposed") {
      return { success: false, error: "Interview slot selection is only available for proposed interviews." };
    }

    if (schedule.meeting_type === "hybrid") {
      if (!chosenMode || !["online", "in_person"].includes(chosenMode)) {
        return { success: false, error: "Please select an interview mode (Online or In-Person)." };
      }
    }

    const proposedSlots: TimeSlot[] = schedule.proposed_slots || [];
    const targetSlot = proposedSlots.find((s) => s.slot_id === selectedSlotId);

    if (!targetSlot) {
      return { success: false, error: "Selected time slot not found in proposed options." };
    }

    if (!targetSlot.start_time || !isSlotInFuture(targetSlot.start_time)) {
      return {
        success: false,
        error: "This proposed schedule has expired. Please propose a new date and time.",
      };
    }

    // Update slot statuses
    const updatedSlots: TimeSlot[] = proposedSlots.map((s) => ({
      ...s,
      status: s.slot_id === selectedSlotId ? "selected" : "declined",
    }));

    const finalSelectedSlot: TimeSlot = { ...targetSlot, status: "selected" };
    const slotDuration =
      targetSlot.start_time && targetSlot.end_time
        ? Math.max(
          15,
          Math.round(
            (new Date(targetSlot.end_time).getTime() - new Date(targetSlot.start_time).getTime()) /
            60_000
          )
        )
        : (schedule.duration_minutes || DEFAULT_DURATION_MINUTES);

    const finalMeetingType = chosenMode ?? schedule.meeting_type;
    const updatePayload: Record<string, unknown> = {
      proposed_slots: updatedSlots,
      selected_slot: finalSelectedSlot,
      scheduled_at: finalSelectedSlot.start_time,
      duration_minutes: schedule.duration_minutes || slotDuration,
      status: "scheduled",
      meeting_type: finalMeetingType,
      updated_at: new Date().toISOString(),
    };

    if (finalMeetingType === "in_person") {
      updatePayload.meeting_link = null;
      updatePayload.room_name = null;
    }

    const admin = getAdminClient();
    const { error: updateError } = await admin
      .from("interview_schedules")
      .update(updatePayload)
      .eq("id", interviewId);

    if (updateError) {
      console.error("Error confirming slot:", updateError);
      return { success: false, error: updateError.message || "Failed to confirm slot." };
    }

    const phtLabel = `${formatPhtDate(finalSelectedSlot.start_time)} at ${formatPhtTime(finalSelectedSlot.start_time)} PHT`;
    const modalityLabel = formatModality(finalMeetingType);
    const [{ data: applicantProfile }, { data: jobRow }] = await Promise.all([
      admin.from("profiles").select("first_name, last_name, email").eq("id", user.id).maybeSingle(),
      schedule.job_id
        ? admin.from("job_postings").select("title, created_by").eq("id", schedule.job_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const candidateName = applicantProfile
      ? `${applicantProfile.first_name ?? ""} ${applicantProfile.last_name ?? ""}`.trim() ||
      applicantProfile.email ||
      "Candidate"
      : "Candidate";
    const jobTitle = jobRow?.title?.trim() || "the role";

    if (schedule.interview_type === "technical_interview") {
      const panelistId = schedule.panelist_user_id || schedule.interviewer_id;
      const hrOwnerId = schedule.assigned_by || jobRow?.created_by || null;
      if (panelistId) {
        await sendNotification({
          recipientId: panelistId,
          senderId: user.id,
          type: "interview_scheduled",
          title: "Technical Interview Confirmed",
          body: `${candidateName} accepted the Technical Interview schedule for ${jobTitle} on ${phtLabel} (${modalityLabel}).`,
          actionUrl: "/employee/team?tab=interviews",
          actionName: "selectInterviewSlot:panelist",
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
          actionName: "selectInterviewSlot:hr",
        });
      }
    } else {
      const hrRecipientId = schedule.interviewer_id || schedule.assigned_by || jobRow?.created_by || null;
      if (hrRecipientId) {
        await sendNotification({
          recipientId: hrRecipientId,
          senderId: user.id,
          type: "interview_scheduled",
          title: "HR Interview Confirmed",
          body: `${candidateName} accepted the HR Interview schedule for ${jobTitle} on ${phtLabel} (${modalityLabel}).`,
          actionUrl: "/hr/applicants",
          actionName: "selectInterviewSlot:hrInitial",
        });
      } else if (schedule.job_id) {
        await notifyJobCreator({
          jobId: schedule.job_id,
          type: "interview_scheduled",
          title: "HR Interview Confirmed",
          body: `${candidateName} accepted the HR Interview schedule for ${jobTitle} on ${phtLabel} (${modalityLabel}).`,
          link: "/hr/applicants",
          metadata: { interviewId, applicationId: schedule.application_id },
          senderId: user.id,
        });
      }
    }

    revalidatePath("/applicant/interviews");
    revalidatePath("/hr/interviews");
    revalidatePath("/hr", "layout");

    return { success: true };
  } catch (err: unknown) {
    console.error("Unexpected error in selectInterviewSlot:", err);
    return { success: false, error: err instanceof Error ? err.message : "An unknown error occurred." };
  }
}

/**
 * Applicant Action: Request a reschedule with a reason.
 */
export async function requestReschedule(
  interviewId: string,
  reason: string
): Promise<ActionResponse> {
  try {
    if (!interviewId || !reason || !reason.trim()) {
      return { success: false, error: "Interview ID and a valid reschedule reason are required." };
    }

    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized: User not authenticated." };
    }

    const { data: schedule, error: fetchError } = await supabase
      .from("interview_schedules")
      .select("*")
      .eq("id", interviewId)
      .single();

    if (fetchError || !schedule) {
      return { success: false, error: "Interview schedule not found." };
    }

    if (schedule.applicant_id !== user.id) {
      return { success: false, error: "Forbidden: You do not own this interview schedule." };
    }

    const { error: updateError } = await supabase
      .from("interview_schedules")
      .update({
        status: "rescheduled",
        reschedule_reason: reason.trim(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", interviewId);

    if (updateError) {
      console.error("Error requesting reschedule:", updateError);
      return { success: false, error: updateError.message || "Failed to submit reschedule request." };
    }

    revalidatePath("/applicant/interviews");
    revalidatePath("/hr/interviews");
    revalidatePath("/hr", "layout");

    return { success: true };
  } catch (err: unknown) {
    console.error("Unexpected error in requestReschedule:", err);
    return { success: false, error: err instanceof Error ? err.message : "An unknown error occurred." };
  }
}

/**
 * HR Action: Submit interview ratings and private notes into interviewer_scorecard.
 */
export async function submitScorecard(
  interviewId: string,
  scorecardData: ScorecardPayload
): Promise<ActionResponse> {
  try {
    const { rating, strengths, weaknesses, private_notes } = scorecardData;

    if (!interviewId || rating < 1 || rating > 5) {
      return { success: false, error: "Interview ID and rating (1-5) are required." };
    }

    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized: User not authenticated." };
    }

    // Verify HR status
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    if (!profile || !["hr_manager", "admin"].includes(profile.role)) {
      return { success: false, error: "Forbidden: Only HR users can submit interview scorecards." };
    }

    const scorecardObj = {
      rating,
      strengths: strengths ? strengths.trim() : "",
      weaknesses: weaknesses ? weaknesses.trim() : "",
      private_notes: private_notes ? private_notes.trim() : "",
      submitted_at: new Date().toISOString(),
    };

    const { error: updateError } = await supabase
      .from("interview_schedules")
      .update({
        scorecard: scorecardObj,
        updated_at: new Date().toISOString(),
      })
      .eq("id", interviewId);

    if (updateError) {
      console.error("Error submitting scorecard:", updateError);
      return { success: false, error: updateError.message || "Failed to submit scorecard." };
    }

    revalidatePath("/hr/interviews");
    revalidatePath("/applicant/interviews");

    return { success: true };
  } catch (err: unknown) {
    console.error("Unexpected error in submitScorecard:", err);
    return { success: false, error: err instanceof Error ? err.message : "An unknown error occurred." };
  }
}

export async function cancelInterviewSchedule(interviewId: string): Promise<ActionResponse> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { success: false, error: "Unauthorized" };

    const admin = getAdminClient();
    const [{ data: actorProfile }, { data: interview, error: fetchError }] = await Promise.all([
      admin
        .from("profiles")
        .select("role, tenant_id")
        .eq("id", user.id)
        .maybeSingle<{ role?: string | null; tenant_id?: string | null }>(),
      admin
        .from("interview_schedules")
        .select("id, applicant_id, tenant_id, status")
        .eq("id", interviewId)
        .single<{ id: string; applicant_id?: string | null; tenant_id?: string | null; status?: string | null }>(),
    ]);

    if (fetchError || !interview) {
      return { success: false, error: "Interview schedule not found." };
    }

    const isSameTenantHr =
      ["hr", "hr_manager", "admin"].includes(String(actorProfile?.role ?? "").toLowerCase()) &&
      Boolean(actorProfile?.tenant_id && interview.tenant_id && actorProfile.tenant_id === interview.tenant_id);
    const isOwningApplicant = Boolean(interview.applicant_id && interview.applicant_id === user.id);

    if (!isSameTenantHr && !isOwningApplicant) {
      return { success: false, error: "Forbidden" };
    }

    const { error: updateError } = await admin
      .from("interview_schedules")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("id", interviewId);

    if (updateError) {
      return { success: false, error: updateError.message || "Failed to cancel interview." };
    }

    if (interview.applicant_id) {
      await sendNotification({
        recipientId: interview.applicant_id,
        type: "interview_cancelled",
        portalScope: "applicant",
        title: "Interview Cancelled",
        body: "Your interview schedule has been cancelled by HR.",
        actionUrl: "/applicant/interviews",
        senderId: user.id,
        actionName: "cancelInterview",
      });
    }

    revalidatePath("/hr/interviews");
    revalidatePath("/hr/applicants");
    revalidatePath("/applicant/interviews");
    revalidatePath("/applicant/dashboard");

    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : "Failed to cancel interview." };
  }
}

export async function getNextAvailableInterviewSlot(options: {
  applicationId?: string;
  interviewerId?: string;
  applicantId?: string;
  durationMinutes?: number;
  fromDate?: string;
  daysAhead?: number;
  excludeInterviewId?: string;
} = {}): Promise<NextAvailableSlotResult> {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new Error("Unauthorized: User not authenticated.");
  }

  // Verify HR role (hr, hr_manager, admin)
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .single();

  const hrRoles = ["hr", "hr_manager", "admin"];
  if (!profile || !hrRoles.includes(profile.role)) {
    throw new Error("Forbidden: HR permissions required.");
  }

  const admin = getAdminClient();
  let applicantId = options.applicantId;

  // If applicationId provided, verify it belongs to HR user's tenant
  if (options.applicationId) {
    const { data: jobApp } = await admin
      .from("job_applications")
      .select("id, applicant_id, job_postings!job_applications_job_id_fkey(tenant_id)")
      .eq("id", options.applicationId)
      .maybeSingle();

    if (!jobApp) {
      throw new Error("Application record not found.");
    }

    const jobTenantId = (jobApp.job_postings as { tenant_id?: string } | null)?.tenant_id;
    if (jobTenantId && profile.tenant_id && jobTenantId !== profile.tenant_id) {
      throw new Error("Forbidden: Application does not belong to your organization.");
    }

    if (!applicantId) {
      applicantId = jobApp.applicant_id;
    }
  }

  const { getNextAvailableSlot } = await import("@/lib/interview-slots");
  return getNextAvailableSlot({
    ...options,
    applicantId,
    supabaseClient: admin,
  });
}

/**
 * Fetches HR & technical interview schedules + panelist names for the given application IDs
 * on /hr/applicants, scoped to the authenticated HR user's tenant.
 */
export async function getApplicationInterviewsForHub(applicationIds: string[]) {
  if (!applicationIds.length) {
    return { success: true as const, schedules: [], panelistNames: {} as Record<string, string> };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { success: false as const, error: "Unauthorized", schedules: [], panelistNames: {} as Record<string, string> };
  }

  const admin = getAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .single();

  const hrRoles = ["hr", "hr_manager", "admin"];
  if (!profile || !hrRoles.includes(profile.role)) {
    return { success: false as const, error: "Forbidden", schedules: [], panelistNames: {} as Record<string, string> };
  }

  const { data, error } = await admin
    .from("interview_schedules")
    .select(
      "id, application_id, status, interview_type, panelist_user_id, scheduled_at, duration_minutes, meeting_type, meeting_link, proposed_slots, selected_slot, interview_notes, scorecard, ai_minutes, ai_transcript, modality, negotiation_status, reschedule_count, requires_recruiter_intervention, confirmed_slot, office_branches(name, address), job_postings!interview_schedules_job_id_fkey(tenant_id, is_strict_onsite)"
    )
    .in("application_id", applicationIds)
    .order("created_at", { ascending: false });

  if (error || !data) {
    return {
      success: false as const,
      error: error?.message ?? "Failed to load interviews",
      schedules: [],
      panelistNames: {} as Record<string, string>,
    };
  }

  const tenantScoped = data.filter((row: Record<string, unknown>) => {
    if (!profile.tenant_id) return false;
    const jp = Array.isArray(row.job_postings) ? row.job_postings[0] : row.job_postings;
    const jobTenantId = (jp as { tenant_id?: string | null } | null)?.tenant_id ?? null;
    return Boolean(jobTenantId && jobTenantId === profile.tenant_id);
  });

  const panelistIds = Array.from(
    new Set(
      tenantScoped
        .map((r: Record<string, unknown>) => r.panelist_user_id)
        .filter((v): v is string => typeof v === "string" && v.length > 0)
    )
  );

  const panelistNames: Record<string, string> = {};
  if (panelistIds.length > 0) {
    const { data: profs } = await admin
      .from("profiles")
      .select("id, first_name, last_name, email")
      .in("id", panelistIds);
    for (const p of (profs ?? []) as Array<{ id: string; first_name?: string | null; last_name?: string | null; email?: string | null }>) {
      panelistNames[p.id] = `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || p.email || "Supervisor";
    }
  }

  return {
    success: true as const,
    schedules: tenantScoped,
    panelistNames,
  };
}

/**
 * Fetches authenticated applicant's dashboard counts and upcoming interviews
 * safely via admin client scoped to auth.uid() to avoid RLS recursion cycles.
 */
export async function getApplicantDashboardData() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { success: false as const, error: "Unauthorized" };
  }

  const admin = getAdminClient();
  const [applicationsResult, interviewsResult, resumesResult, latestResumeResult, openJobsResult, profileResult] = await Promise.all([
    admin
      .from("job_applications")
      .select("id, status")
      .eq("applicant_id", user.id),
    admin
      .from("interview_schedules")
      .select("id, application_id, interview_type, status, negotiation_status, scheduled_at, confirmed_slot, updated_at, duration_minutes, meeting_type, meeting_link, proposed_slots, selected_slot, proposal_expires_at, job:job_postings(title)")
      .eq("applicant_id", user.id)
      .in("status", [
        "pending_applicant",
        "awaiting_panelist_schedule",
        "counter_proposed_by_applicant",
        "proposed",
        "pending_selection",
        "scheduled",
        "rescheduled",
        "confirmed",
        "completed",
      ])
      .order("created_at", { ascending: false }),
    admin
      .from("resumes")
      .select("id", { count: "exact", head: true })
      .eq("candidate_id", user.id)
      .is("deleted_at", null),
    admin
      .from("resumes")
      .select("*")
      .eq("candidate_id", user.id)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<Resume>(),
    admin
      .from("job_postings")
      .select("*, tenant:tenants(name)")
      .eq("is_published", true)
      .order("created_at", { ascending: false })
      .limit(20),
    admin
      .from("profiles")
      .select("city_id, province_id, work_setup, city")
      .eq("id", user.id)
      .maybeSingle<{ city_id?: string | null; province_id?: string | null; work_setup?: string | null; city?: string | null }>(),
  ]);

  const activeApplicationsCount = (
    (applicationsResult.data ?? []) as Array<{ id: string; status?: string | null }>
  ).filter(
    (app) =>
      !["hired", "withdrawn", "rejected", "declined", "cancelled", "draft"].includes(
        String(app.status ?? "").toLowerCase()
      )
  ).length;

  const latestResume = latestResumeResult.data ?? null;
  const candidateProfile = profileResult.data ?? null;
  const openJobs = (openJobsResult.data ?? []) as JobPosting[];
  const cachedScoresMap: Map<string, CachedMatchScoreRow> =
    latestResume && openJobs.length > 0
      ? await fetchCachedMatchScoresMap(
        user.id,
        openJobs.map((j) => j.id)
      )
      : new Map<string, CachedMatchScoreRow>();
  const uncachedMatches: Array<{ jobId: string; result: CanonicalMatchResult }> = [];

  const topMatches = latestResume
    ? openJobs
      .map((job) => {
        const cached = cachedScoresMap.get(job.id);
        let matchScore: number;
        if (cached) {
          matchScore = cached.score_total;
        } else {
          const match = computeCanonicalJobMatch({
            resume: latestResume,
            job,
            jobEmbedding: job.embedding,
            resumeEmbedding: latestResume.embedding,
            candidate: {
              city_id: candidateProfile?.city_id ?? null,
              province_id: candidateProfile?.province_id ?? null,
              preferred_work_setup: candidateProfile?.work_setup ?? null,
              location: candidateProfile?.city ?? null,
            },
          });
          matchScore = match.score;
          uncachedMatches.push({ jobId: job.id, result: match });
        }
        const tenantRel = Array.isArray(job.tenant) ? job.tenant[0] : job.tenant;
        return {
          id: job.id,
          title: job.title,
          companyName: tenantRel?.name?.trim() || job.companyName?.trim() || "Company",
          location: job.location ?? null,
          workSetup: job.work_setup ?? null,
          matchScore,
        };
      })
      .sort((a, b) => b.matchScore - a.matchScore)
      .slice(0, 3)
    : [];

  if (uncachedMatches.length > 0) {
    void persistBatchCanonicalMatchCache(user.id, uncachedMatches);
  }

  return {
    success: true as const,
    activeApplicationsCount,
    interviews: interviewsResult.data ?? [],
    resumesCount: resumesResult.count ?? 0,
    topMatches,
  };
}

export interface CreateWalkInInterviewPayload {
  full_name: string;
  email?: string;
  phone?: string;
  job_id: string;
  interview_stage: "hr_interview" | "technical_interview";
  modality: "in_person" | "online";
  office_branch_id?: string | null;
  interviewer_id: string;
  date: string; // YYYY-MM-DD (PHT)
  start_time: string; // HH:mm (PHT)
  end_time: string; // HH:mm (PHT)
  notes?: string;
}

export async function createWalkInInterviewSchedule(
  payload: CreateWalkInInterviewPayload
): Promise<ActionResponse<{ id: string; applicationId: string }>> {
  try {
    const fullName = payload.full_name.trim();
    const email = (payload.email ?? "").trim().toLowerCase();
    const phone = (payload.phone ?? "").trim();
    const jobId = payload.job_id.trim();
    const interviewerId = payload.interviewer_id.trim();

    if (!fullName || !jobId || !interviewerId || !payload.date || !payload.start_time || !payload.end_time) {
      return {
        success: false,
        error: "Please fill in candidate name, job posting, interviewer, date, and start/end times.",
      };
    }

    if (!email && !phone) {
      return {
        success: false,
        error: "Please provide at least an email address or phone number for the walk-in candidate.",
      };
    }

    const startIso = phtInputToUtcIso(`${payload.date}T${payload.start_time}`);
    const endIso = phtInputToUtcIso(`${payload.date}T${payload.end_time}`);
    const durationMinutes = Math.round(
      (new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000
    );

    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
      return {
        success: false,
        error: "End time must be after start time.",
      };
    }

    if (!isSlotInFuture(startIso)) {
      return {
        success: false,
        error: "Interview date and time must be in the future.",
      };
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Unauthorized: User not authenticated." };
    }

    const { data: hrProfile } = await supabase
      .from("profiles")
      .select("role, tenant_id")
      .eq("id", user.id)
      .maybeSingle<{ role: string | null; tenant_id: string | null }>();

    if (!hrProfile || !["hr", "hr_manager", "admin"].includes(hrProfile.role ?? "")) {
      return { success: false, error: "Forbidden: HR permissions required." };
    }

    const admin = getAdminClient();

    const { data: jobRow } = await admin
      .from("job_postings")
      .select("id, title, tenant_id")
      .eq("id", jobId)
      .maybeSingle<{ id: string; title: string | null; tenant_id: string | null }>();

    if (!jobRow) {
      return { success: false, error: "Selected job posting was not found." };
    }

    const resolvedTenantId = jobRow.tenant_id ?? hrProfile.tenant_id ?? null;

    // Cross-modality time-slot conflict check across ALL active interviews (Online, In-Person, Walk-In)
    const conflictCheck = await checkInterviewConflicts(
      admin,
      interviewerId,
      "00000000-0000-0000-0000-000000000000",
      "00000000-0000-0000-0000-000000000000",
      [{ start_time: startIso, end_time: endIso }],
      undefined,
      resolvedTenantId ?? undefined
    );

    if (conflictCheck.conflict) {
      return {
        success: false,
        error:
          conflictCheck.error ||
          "Conflict detected: Interviewer already has an overlapping interview at this time.",
      };
    }

    const walkInContact = [email, phone].filter(Boolean).join(" · ");
    const dbStage =
      payload.interview_stage === "technical_interview" ? "technical" : "initial";
    const isOnline = payload.modality === "online";
    const provider = getDefaultVideoProvider();
    const roomName = isOnline ? `kayod-interview-${crypto.randomUUID()}` : null;
    const meetingLink = null;

    const { data: newSchedule, error: scheduleInsertErr } = await admin
      .from("interview_schedules")
      .insert({
        application_id: null,
        applicant_id: null,
        job_id: jobId,
        is_walk_in: true,
        walk_in_candidate_name: fullName,
        walk_in_contact: walkInContact || null,
        interview_stage: dbStage,
        interviewer_id: interviewerId,
        panelist_user_id:
          payload.interview_stage === "technical_interview" ? interviewerId : null,
        interview_type: payload.interview_stage,
        meeting_type: payload.modality,
        modality: payload.modality,
        office_branch_id: !isOnline ? payload.office_branch_id || null : null,
        scheduled_at: startIso,
        confirmed_slot: startIso,
        duration_minutes: durationMinutes,
        status: "confirmed",
        negotiation_status: "CONFIRMED",
        room_name: roomName,
        meeting_link: meetingLink,
        video_provider: isOnline ? provider : null,
        interview_notes: payload.notes?.trim() || "Walk-In / External Candidate interview.",
      })
      .select("id")
      .single<{ id: string }>();

    if (scheduleInsertErr || !newSchedule?.id) {
      return {
        success: false,
        error: scheduleInsertErr?.message || "Failed to create walk-in interview schedule.",
      };
    }

    revalidatePath("/hr/interviews");

    return {
      success: true,
      data: { id: newSchedule.id, applicationId: "" },
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Failed to schedule walk-in interview.",
    };
  }
}