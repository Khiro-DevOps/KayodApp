"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { effectiveRole, isHRRole } from "@/lib/roles";
import { sendNotification } from "@/lib/notifications";
import { formatPhtDate, formatPhtTime, phtInputToUtcIso } from "@/lib/interview-date";
import { getDefaultVideoProvider } from "@/lib/video-provider";
import { getResumeBucketName, getObjectPathFromPublicUrl } from "@/lib/supabase/storage";
import { isSlotInFuture } from "@/lib/interview-guardrails";
import { formatInterviewStatus } from "@/lib/interview-labels";
import {
  computeOverallScore,
  detectSupervisorScheduleConflict,
  getTechnicalRecommendationMeta,
  isScorecardLocked,
  isValidScoreValue,
  type TechnicalRecommendation,
} from "@/lib/technical-interviews";

export interface SupervisorOption {
  userId: string;
  employeeId: string;
  fullName: string;
  jobTitle: string;
  jobLevel: string;
}

export interface ActionResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

async function getAuthenticatedProfile() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const admin = getAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("id, role, tenant_id, first_name, last_name, email")
    .eq("id", user.id)
    .maybeSingle();

  const rawMetadata = (
    (user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}
  ) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;
  const resolvedRole = effectiveRole(profile?.role, authRole);

  return {
    user,
    resolvedRole,
    profile: profile
      ? {
          ...(profile as {
            id: string;
            role: string | null;
            tenant_id: string | null;
            first_name: string | null;
            last_name: string | null;
            email: string | null;
          }),
          role: resolvedRole,
        }
      : {
          id: user.id,
          role: resolvedRole,
          tenant_id: null,
          first_name: null,
          last_name: null,
          email: user.email ?? null,
        },
  };
}

function isHrRole(role: string | null | undefined): boolean {
  return isHRRole(role);
}

function formatPersonName(
  person: { first_name?: string | null; last_name?: string | null; email?: string | null } | null | undefined,
  fallback = "Team Member"
): string {
  if (!person) return fallback;
  const full = `${person.first_name ?? ""} ${person.last_name ?? ""}`.trim();
  return full || person.email || fallback;
}

function revalidateTechnicalInterviewPaths(applicationId?: string) {
  revalidatePath("/hr/applicants");
  revalidatePath("/hr/interviews");
  revalidatePath("/hr", "layout");
  revalidatePath("/employee/team");
  revalidatePath("/applicant/applications");
  revalidatePath("/applicant/interviews");
  if (applicationId) {
    revalidatePath(`/applicant/applications/${applicationId}`);
    revalidatePath(`/hr/applicants/${applicationId}`);
  }
}

async function supersedeStaleTechnicalInterviews(
  admin: ReturnType<typeof getAdminClient>,
  applicationId: string,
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
    .eq("interview_type", "technical_interview")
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

async function runSupervisorConflictCheck(
  admin: ReturnType<typeof getAdminClient>,
  panelistUserId: string,
  scheduledAtIso: string,
  durationMinutes: number,
  excludeInterviewId?: string | null
) {
  const { data: emp } = await admin
    .from("employees")
    .select("id")
    .eq("profile_id", panelistUserId)
    .eq("employment_status", "active")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string }>();

  const [{ data: existingInterviews }, leavesRes, undertimesRes] = await Promise.all([
    admin
      .from("interview_schedules")
      .select("id, scheduled_at, duration_minutes, status")
      .or(`panelist_user_id.eq.${panelistUserId},interviewer_id.eq.${panelistUserId}`)
      .not("scheduled_at", "is", null),
    emp?.id
      ? admin
          .from("leave_requests")
          .select("id, start_date, end_date, leave_type")
          .eq("employee_id", emp.id)
          .eq("status", "approved")
      : Promise.resolve({ data: [] }),
    emp?.id
      ? admin
          .from("undertime_requests")
          .select("id, undertime_date, start_time, end_time, is_half_day")
          .eq("employee_id", emp.id)
          .eq("status", "approved")
      : Promise.resolve({ data: [] }),
  ]);

  return detectSupervisorScheduleConflict({
    candidateStartIso: scheduledAtIso,
    durationMinutes,
    excludeInterviewId,
    existingInterviews: (existingInterviews ?? []) as Array<{
      id: string;
      scheduled_at: string | null;
      duration_minutes?: number | null;
      status?: string | null;
    }>,
    approvedLeaves: (leavesRes.data ?? []) as Array<{
      id: string;
      start_date: string;
      end_date: string;
      leave_type?: string | null;
    }>,
    approvedUndertimes: (undertimesRes.data ?? []) as Array<{
      id: string;
      undertime_date: string;
      start_time?: string | null;
      end_time?: string | null;
      is_half_day?: boolean | null;
    }>,
  });
}

/**
 * Lists Supervisors / Team Leads in the HR user's tenant for Technical Interview assignment.
 */
export async function getTenantSupervisorsAction(): Promise<ActionResult<SupervisorOption[]>> {
  const auth = await getAuthenticatedProfile();
  if (!auth || !isHrRole(auth.profile?.role)) {
    return { success: false, error: "Unauthorized" };
  }

  const admin = getAdminClient();
  let query = admin
    .from("employees")
    .select(
      "id, profile_id, job_title, job_level, reports_to, profile:profiles!profile_id(first_name, last_name, email)"
    )
    .eq("employment_status", "active");

  if (auth.profile?.tenant_id) {
    query = query.eq("tenant_id", auth.profile.tenant_id);
  }

  const { data: employees, error } = await query;
  if (error) {
    return { success: false, error: error.message };
  }

  const rows = (employees ?? []) as Array<{
    id: string;
    profile_id: string | null;
    job_title: string | null;
    job_level: string | null;
    reports_to: string | null;
    profile:
      | { first_name?: string | null; last_name?: string | null; email?: string | null }
      | Array<{ first_name?: string | null; last_name?: string | null; email?: string | null }>
      | null;
  }>;

  const managerIds = new Set(rows.map((r) => r.reports_to).filter((v): v is string => Boolean(v)));

  const leadershipRows = rows.filter((r) => {
    const lvl = String(r.job_level ?? "").toLowerCase();
    return (
      Boolean(r.profile_id) &&
      (["supervisor", "manager", "executive", "team_lead", "lead"].includes(lvl) ||
        managerIds.has(r.id))
    );
  });

  const finalRows =
    leadershipRows.length > 0
      ? leadershipRows
      : rows.filter((r) => Boolean(r.profile_id));

  const options: SupervisorOption[] = finalRows
    .map((r) => {
      const prof = Array.isArray(r.profile) ? r.profile[0] : r.profile;
      return {
        userId: String(r.profile_id),
        employeeId: r.id,
        fullName: formatPersonName(prof, "Supervisor"),
        jobTitle: r.job_title ?? "Team Lead",
        jobLevel: r.job_level ?? "supervisor",
      };
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  return { success: true, data: options };
}

/**
 * HR / Recruiter assigns a candidate to Technical Interview (Mode A: HR-scheduled or Mode B: Supervisor self-schedule).
 */
export async function assignTechnicalInterviewAction(params: {
  applicationId: string;
  panelistUserId: string;
  scheduleMode?: "supervisor_self_schedule" | "hr_scheduled";
  scheduledAt?: string | null; // PHT datetime-local or ISO
  durationMinutes?: number;
  meetingType?: "online" | "in_person" | "hybrid";
  officeBranchId?: string | null;
  notes?: string;
}): Promise<ActionResult<{ interviewId: string; status: string }>> {
  const auth = await getAuthenticatedProfile();
  if (!auth || !isHrRole(auth.profile?.role)) {
    return { success: false, error: "Unauthorized: HR permission required." };
  }

  const applicationId = params.applicationId?.trim();
  const panelistUserId = params.panelistUserId?.trim();
  const scheduleMode = params.scheduleMode ?? "supervisor_self_schedule";
  const durationMinutes =
    typeof params.durationMinutes === "number" && params.durationMinutes > 0
      ? params.durationMinutes
      : 60;

  if (!applicationId || !panelistUserId) {
    return { success: false, error: "Application and Supervisor are required." };
  }

  const admin = getAdminClient();

  const { data: appRow, error: appErr } = await admin
    .from("job_applications")
    .select(
      "id, job_id, applicant_id, status, applicant:profiles!job_applications_applicant_id_fkey(first_name, last_name, email), job:job_postings!job_applications_job_id_fkey(id, title, tenant_id, created_by)"
    )
    .eq("id", applicationId)
    .maybeSingle();

  if (appErr || !appRow) {
    return { success: false, error: appErr?.message ?? "Application not found." };
  }

  const applicant = Array.isArray(appRow.applicant) ? appRow.applicant[0] : appRow.applicant;
  const job = Array.isArray(appRow.job) ? appRow.job[0] : appRow.job;
  const candidateName = formatPersonName(applicant, "Candidate");
  const jobTitle = job?.title ?? "the role";

  let scheduledAtIso: string | null = null;
  let initialStatus: "awaiting_panelist_schedule" | "scheduled" = "awaiting_panelist_schedule";

  if (scheduleMode === "hr_scheduled") {
    if (!params.scheduledAt?.trim()) {
      return { success: false, error: "Please select a date and time for Mode A scheduling." };
    }
    try {
      scheduledAtIso = phtInputToUtcIso(params.scheduledAt.trim());
    } catch {
      return { success: false, error: "Invalid scheduled date/time format." };
    }

    if (!isSlotInFuture(scheduledAtIso)) {
      return { success: false, error: "Proposed date and time must be in the future." };
    }

    const conflict = await runSupervisorConflictCheck(
      admin,
      panelistUserId,
      scheduledAtIso,
      durationMinutes
    );
    if (conflict.hasConflict) {
      return { success: false, error: conflict.reason ?? "Supervisor has a schedule conflict." };
    }

    initialStatus = "scheduled";
  }

  // Move job_applications.status to 'technical_interview'
  const { error: updateAppErr } = await admin
    .from("job_applications")
    .update({
      status: "technical_interview",
      updated_at: new Date().toISOString(),
    })
    .eq("id", applicationId);

  if (updateAppErr) {
    return { success: false, error: `Failed to update stage: ${updateAppErr.message}` };
  }

  const roomName = `kayod-tech-${applicationId.slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}`;

  const meetingType = params.meetingType ?? "online";
  const officeBranchId =
    ["in_person", "hybrid"].includes(meetingType) && params.officeBranchId
      ? params.officeBranchId
      : null;

  const proposedSlots = scheduledAtIso
    ? [
        {
          slot_id: `slot_${Date.now()}_0`,
          start_time: scheduledAtIso,
          end_time: new Date(new Date(scheduledAtIso).getTime() + durationMinutes * 60_000).toISOString(),
          status: "selected",
        },
      ]
    : [];

  const { data: inserted, error: insertErr } = await admin
    .from("interview_schedules")
    .insert({
      tenant_id: job?.tenant_id ?? auth.profile.tenant_id ?? null,
      application_id: applicationId,
      job_id: appRow.job_id,
      applicant_id: appRow.applicant_id,
      interviewer_id: panelistUserId,
      panelist_user_id: panelistUserId,
      assigned_by: auth.user.id,
      interview_type: "technical_interview",
      proposed_slots: proposedSlots,
      scheduled_at: scheduledAtIso,
      duration_minutes: durationMinutes,
      status: initialStatus,
      meeting_type: meetingType,
      office_branch_id: officeBranchId,
      video_provider: getDefaultVideoProvider(),
      room_name: roomName,
      interview_notes: params.notes?.trim() ?? "",
    })
    .select("id")
    .single();

  if (insertErr || !inserted) {
    return { success: false, error: insertErr?.message ?? "Failed to create technical interview." };
  }

  const roomLink = `/hr/interviews/${inserted.id}/room`;
  await admin
    .from("interview_schedules")
    .update({ meeting_link: roomLink })
    .eq("id", inserted.id);

  await supersedeStaleTechnicalInterviews(admin, applicationId, inserted.id);

  if (initialStatus === "scheduled" && scheduledAtIso) {
    const phtLabel = `${formatPhtDate(scheduledAtIso)} at ${formatPhtTime(scheduledAtIso)} PHT`;
    await Promise.all([
      sendNotification({
        recipientId: panelistUserId,
        senderId: auth.user.id,
        type: "interview_scheduled",
        title: `Technical Interview Assigned: ${candidateName}`,
        body: `You are assigned to interview ${candidateName} for ${jobTitle} on ${phtLabel}.`,
        actionUrl: "/employee/team?tab=interviews",
        actionName: "assignTechnicalInterviewAction:supervisor",
      }),
      sendNotification({
        recipientId: appRow.applicant_id,
        senderId: auth.user.id,
        type: "interview_scheduled",
        title: `Technical Interview Scheduled: ${jobTitle}`,
        body: `Your Technical Interview for ${jobTitle} is scheduled for ${phtLabel}.`,
        actionUrl: `/applicant/applications/${applicationId}#interview-section`,
        actionName: "assignTechnicalInterviewAction:applicant",
      }),
    ]);
  } else {
    await Promise.all([
      sendNotification({
        recipientId: panelistUserId,
        senderId: auth.user.id,
        type: "interview_scheduled",
        title: "Action Required: Schedule Technical Interview",
        body: `Action Required: Schedule your Technical Interview with ${candidateName} for ${jobTitle}.`,
        actionUrl: "/employee/team?tab=interviews",
        actionName: "assignTechnicalInterviewAction:supervisorSelfSchedule",
      }),
      sendNotification({
        recipientId: appRow.applicant_id,
        senderId: auth.user.id,
        type: "application_status_changed",
        title: `Advanced to Technical Interview: ${jobTitle}`,
        body: `Great news! Your application for ${jobTitle} moved to Technical Interview. Our engineering/hiring lead is confirming your slot.`,
        actionUrl: `/applicant/applications/${applicationId}#interview-section`,
        actionName: "assignTechnicalInterviewAction:applicantPending",
      }),
    ]);
  }

  revalidateTechnicalInterviewPaths(applicationId);
  return { success: true, data: { interviewId: inserted.id, status: initialStatus } };
}

/**
 * HR / Recruiter override to reassign panelist or directly set/override scheduled_at.
 */
export async function reassignOrOverrideTechnicalInterviewAction(params: {
  interviewId: string;
  panelistUserId?: string;
  scheduledAt?: string | null;
  durationMinutes?: number;
  meetingType?: "online" | "in_person" | "hybrid";
  officeBranchId?: string | null;
}): Promise<ActionResult> {
  const auth = await getAuthenticatedProfile();
  if (!auth || !isHrRole(auth.profile?.role)) {
    return { success: false, error: "Unauthorized: HR permission required." };
  }

  const admin = getAdminClient();
  const { data: existing, error: fetchErr } = await admin
    .from("interview_schedules")
    .select(
      "id, application_id, applicant_id, panelist_user_id, scheduled_at, duration_minutes, status, room_name, application:job_applications!interview_schedules_application_id_fkey(applicant:profiles!job_applications_applicant_id_fkey(first_name, last_name, email), job:job_postings!job_applications_job_id_fkey(title))"
    )
    .eq("id", params.interviewId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return { success: false, error: fetchErr?.message ?? "Technical interview not found." };
  }

  const nextPanelist = params.panelistUserId?.trim() || existing.panelist_user_id;
  if (!nextPanelist) {
    return { success: false, error: "Panelist Supervisor is required." };
  }

  const duration =
    typeof params.durationMinutes === "number" && params.durationMinutes > 0
      ? params.durationMinutes
      : existing.duration_minutes || 60;

  let nextScheduledAt = existing.scheduled_at;
  let nextStatus = existing.status;

  if (params.scheduledAt && params.scheduledAt.trim()) {
    try {
      nextScheduledAt = phtInputToUtcIso(params.scheduledAt.trim());
    } catch {
      return { success: false, error: "Invalid scheduled date/time format." };
    }
    if (!isSlotInFuture(nextScheduledAt)) {
      return { success: false, error: "Proposed date and time must be in the future." };
    }
    const conflict = await runSupervisorConflictCheck(
      admin,
      nextPanelist,
      nextScheduledAt,
      duration,
      existing.id
    );
    if (conflict.hasConflict) {
      return { success: false, error: conflict.reason ?? "Supervisor has a schedule conflict." };
    }
    nextStatus = "scheduled";
  }

  const roomLink = `/hr/interviews/${existing.id}/room`;
  const nextMeetingType = params.meetingType ?? "online";
  const nextOfficeBranchId =
    ["in_person", "hybrid"].includes(nextMeetingType) && params.officeBranchId
      ? params.officeBranchId
      : null;

  const { error: updErr } = await admin
    .from("interview_schedules")
    .update({
      panelist_user_id: nextPanelist,
      interviewer_id: nextPanelist,
      scheduled_at: nextScheduledAt,
      duration_minutes: duration,
      status: nextStatus,
      negotiation_status: nextStatus === "scheduled" ? "CONFIRMED" : "PENDING_PROPOSAL",
      reminder_sent: false,
      reminder_sent_at: null,
      meeting_type: nextMeetingType,
      office_branch_id: nextOfficeBranchId,
      meeting_link: roomLink,
      updated_at: new Date().toISOString(),
    })
    .eq("id", existing.id);

  if (updErr) {
    return { success: false, error: updErr.message };
  }

  await admin
    .from("interview_schedule_proposals")
    .update({ is_active: false })
    .eq("interview_schedule_id", existing.id)
    .eq("is_active", true);

  await supersedeStaleTechnicalInterviews(admin, existing.application_id, existing.id);

  const appNested = Array.isArray(existing.application) ? existing.application[0] : existing.application;
  const applicant = Array.isArray(appNested?.applicant) ? appNested.applicant[0] : appNested?.applicant;
  const job = Array.isArray(appNested?.job) ? appNested.job[0] : appNested?.job;
  const candidateName = formatPersonName(applicant, "Candidate");
  const jobTitle = job?.title ?? "the position";

  if (nextScheduledAt && nextStatus === "scheduled") {
    const phtLabel = `${formatPhtDate(nextScheduledAt)} at ${formatPhtTime(nextScheduledAt)} PHT`;
    await Promise.all([
      sendNotification({
        recipientId: nextPanelist,
        senderId: auth.user.id,
        type: "interview_rescheduled",
        title: `Technical Interview Updated: ${candidateName}`,
        body: `Your Technical Interview with ${candidateName} for ${jobTitle} is set for ${phtLabel}.`,
        actionUrl: "/employee/team?tab=interviews",
        actionName: "reassignOrOverrideTechnicalInterviewAction:supervisor",
      }),
      sendNotification({
        recipientId: existing.applicant_id,
        senderId: auth.user.id,
        type: "interview_rescheduled",
        title: `Technical Interview Schedule Confirmed: ${jobTitle}`,
        body: `Your Technical Interview for ${jobTitle} is scheduled for ${phtLabel}.`,
        actionUrl: `/applicant/applications/${existing.application_id}#interview-section`,
        actionName: "reassignOrOverrideTechnicalInterviewAction:applicant",
      }),
    ]);
  } else {
    await sendNotification({
      recipientId: nextPanelist,
      senderId: auth.user.id,
      type: "interview_scheduled",
      title: "Action Required: Schedule Technical Interview",
      body: `Action Required: Schedule your Technical Interview with ${candidateName} for ${jobTitle}.`,
      actionUrl: "/employee/team?tab=interviews",
      actionName: "reassignOrOverrideTechnicalInterviewAction:reassigned",
    });
  }

  revalidateTechnicalInterviewPaths(existing.application_id);
  return { success: true };
}

/**
 * Mode B (Supervisor Self-Schedule): Supervisor picks a conflict-free time slot.
 */
export async function confirmSupervisorInterviewSlotAction(params: {
  interviewId: string;
  scheduledAt: string; // PHT datetime-local or ISO
  durationMinutes?: number;
}): Promise<ActionResult<{ scheduledAt: string }>> {
  const auth = await getAuthenticatedProfile();
  if (!auth) {
    return { success: false, error: "Unauthorized." };
  }

  if (!params.interviewId || !params.scheduledAt?.trim()) {
    return { success: false, error: "Please choose a valid date and time." };
  }

  let scheduledAtIso: string;
  try {
    scheduledAtIso = phtInputToUtcIso(params.scheduledAt.trim());
  } catch {
    return { success: false, error: "Invalid date/time format." };
  }

  if (!isSlotInFuture(scheduledAtIso)) {
    return { success: false, error: "Proposed date and time must be in the future." };
  }

  const admin = getAdminClient();
  const { data: schedule, error: fetchErr } = await admin
    .from("interview_schedules")
    .select(
      "id, application_id, applicant_id, panelist_user_id, assigned_by, duration_minutes, status, room_name, application:job_applications!interview_schedules_application_id_fkey(applicant:profiles!job_applications_applicant_id_fkey(first_name, last_name, email), job:job_postings!job_applications_job_id_fkey(title, created_by))"
    )
    .eq("id", params.interviewId)
    .maybeSingle();

  if (fetchErr || !schedule) {
    return { success: false, error: fetchErr?.message ?? "Interview record not found." };
  }

  if (schedule.panelist_user_id !== auth.user.id) {
    return { success: false, error: "Forbidden: You are not the assigned panelist." };
  }

  if (!["awaiting_panelist_schedule", "scheduled", "rescheduled"].includes(schedule.status)) {
    return {
      success: false,
      error: `Cannot schedule an interview with status "${formatInterviewStatus(schedule.status)}".`,
    };
  }

  const duration =
    typeof params.durationMinutes === "number" && params.durationMinutes > 0
      ? params.durationMinutes
      : schedule.duration_minutes || 60;

  const conflict = await runSupervisorConflictCheck(
    admin,
    auth.user.id,
    scheduledAtIso,
    duration,
    schedule.id
  );
  if (conflict.hasConflict) {
    return { success: false, error: conflict.reason ?? "Schedule conflict detected." };
  }

  const roomLink = `/hr/interviews/${schedule.id}/room`;
  const roomName =
    schedule.room_name ||
    `kayod-tech-${schedule.application_id.slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}`;

  const { error: updErr } = await admin
    .from("interview_schedules")
    .update({
      scheduled_at: scheduledAtIso,
      duration_minutes: duration,
      status: "scheduled",
      room_name: roomName,
      meeting_link: roomLink,
      updated_at: new Date().toISOString(),
    })
    .eq("id", schedule.id);

  if (updErr) {
    return { success: false, error: updErr.message };
  }

  await supersedeStaleTechnicalInterviews(admin, schedule.application_id, schedule.id);

  const appNested = Array.isArray(schedule.application) ? schedule.application[0] : schedule.application;
  const applicant = Array.isArray(appNested?.applicant) ? appNested.applicant[0] : appNested?.applicant;
  const job = Array.isArray(appNested?.job) ? appNested.job[0] : appNested?.job;
  const candidateName = formatPersonName(applicant, "Candidate");
  const supervisorName = formatPersonName(auth.profile, "Supervisor");
  const jobTitle = job?.title ?? "the role";
  const recruiterId = schedule.assigned_by || job?.created_by || null;
  const phtLabel = `${formatPhtDate(scheduledAtIso)} at ${formatPhtTime(scheduledAtIso)} PHT`;

  const notifyPromises: Array<Promise<unknown>> = [
    sendNotification({
      recipientId: schedule.applicant_id,
      senderId: auth.user.id,
      type: "interview_scheduled",
      title: `Technical Interview Scheduled: ${jobTitle}`,
      body: `Your Technical Interview with ${supervisorName} for ${jobTitle} is confirmed for ${phtLabel}.`,
      actionUrl: `/applicant/applications/${schedule.application_id}`,
      actionName: "confirmSupervisorInterviewSlotAction:applicant",
    }),
  ];

  if (recruiterId) {
    notifyPromises.push(
      sendNotification({
        recipientId: recruiterId,
        senderId: auth.user.id,
        type: "interview_scheduled",
        title: `Technical Slot Confirmed: ${candidateName}`,
        body: `${supervisorName} scheduled the Technical Interview with ${candidateName} (${jobTitle}) for ${phtLabel}.`,
        actionUrl: "/hr/applicants",
        actionName: "confirmSupervisorInterviewSlotAction:recruiter",
      })
    );
  }

  await Promise.all(notifyPromises);
  revalidateTechnicalInterviewPaths(schedule.application_id);
  return { success: true, data: { scheduledAt: scheduledAtIso } };
}

/**
 * Scoped Resume Access for an assigned Supervisor panelist.
 * Verifies EXISTS assignment in interview_schedules before minting a short-lived signed URL.
 */
export async function getScopedCandidateResumeUrlAction(
  applicationId: string
): Promise<
  ActionResult<{
    signedUrl: string | null;
    contentText: string | null;
    title: string;
  }>
> {
  const auth = await getAuthenticatedProfile();
  if (!auth) {
    return { success: false, error: "Unauthorized." };
  }

  if (!applicationId) {
    return { success: false, error: "Application ID is required." };
  }

  const admin = getAdminClient();
  const isHr = isHrRole(auth.profile?.role);

  if (!isHr) {
    const { data: assignment } = await admin
      .from("interview_schedules")
      .select("id")
      .eq("application_id", applicationId)
      .eq("panelist_user_id", auth.user.id)
      .limit(1)
      .maybeSingle();

    if (!assignment) {
      return {
        success: false,
        error: "Forbidden: You are not assigned to interview this candidate.",
      };
    }
  }

  const { data: appRow, error: appErr } = await admin
    .from("job_applications")
    .select("id, resume:resumes!job_applications_resume_id_fkey(id, title, pdf_url, content_text)")
    .eq("id", applicationId)
    .maybeSingle();

  if (appErr || !appRow) {
    return { success: false, error: appErr?.message ?? "Resume not found." };
  }

  const resume = Array.isArray(appRow.resume) ? appRow.resume[0] : appRow.resume;
  if (!resume) {
    return { success: false, error: "No resume attached to this application." };
  }

  let signedUrl: string | null = null;
  if (resume.pdf_url) {
    const bucketName = getResumeBucketName();
    const objectPath = getObjectPathFromPublicUrl(resume.pdf_url, bucketName);
    if (objectPath) {
      const { data: signedData } = await admin.storage
        .from(bucketName)
        .createSignedUrl(objectPath, 300);
      signedUrl = signedData?.signedUrl ?? resume.pdf_url;
    } else {
      signedUrl = resume.pdf_url;
    }
  }

  return {
    success: true,
    data: {
      signedUrl,
      contentText: resume.content_text ?? null,
      title: resume.title ?? "Candidate Resume",
    },
  };
}

/**
 * Supervisor submits 1–5 Technical Scorecard.
 * Gatekeeper Rule: marks interview_schedules.status = 'completed' and notifies HR/Recruiter,
 * but NEVER changes job_applications.status.
 */
export async function submitTechnicalScorecardAction(params: {
  interviewScheduleId: string;
  technical_depth: number;
  problem_solving: number;
  communication: number;
  role_fit: number;
  recommendation: TechnicalRecommendation;
  evaluation_notes: string;
}): Promise<ActionResult<{ overallScore: number }>> {
  const auth = await getAuthenticatedProfile();
  if (!auth) {
    return { success: false, error: "Unauthorized." };
  }

  const scores = {
    technical_depth: Number(params.technical_depth),
    problem_solving: Number(params.problem_solving),
    communication: Number(params.communication),
    role_fit: Number(params.role_fit),
  };

  if (
    !isValidScoreValue(scores.technical_depth) ||
    !isValidScoreValue(scores.problem_solving) ||
    !isValidScoreValue(scores.communication) ||
    !isValidScoreValue(scores.role_fit)
  ) {
    return { success: false, error: "All 4 rubric dimensions must be scored from 1 to 5." };
  }

  if (!["strong_hire", "hire", "hold", "no_hire"].includes(params.recommendation)) {
    return { success: false, error: "Please select a valid recommendation." };
  }

  const notes = params.evaluation_notes?.trim();
  if (!notes) {
    return { success: false, error: "Evaluation notes are required." };
  }

  const admin = getAdminClient();
  const { data: schedule, error: fetchErr } = await admin
    .from("interview_schedules")
    .select(
      "id, application_id, panelist_user_id, assigned_by, application:job_applications!interview_schedules_application_id_fkey(id, status, applicant:profiles!job_applications_applicant_id_fkey(first_name, last_name, email), job:job_postings!job_applications_job_id_fkey(title, created_by))"
    )
    .eq("id", params.interviewScheduleId)
    .maybeSingle();

  if (fetchErr || !schedule) {
    return { success: false, error: fetchErr?.message ?? "Technical interview not found." };
  }

  if (schedule.panelist_user_id !== auth.user.id) {
    return { success: false, error: "Forbidden: Only the assigned panelist can submit this scorecard." };
  }

  const appNested = Array.isArray(schedule.application) ? schedule.application[0] : schedule.application;
  if (!appNested || isScorecardLocked(appNested.status)) {
    return {
      success: false,
      error: "Scorecard is locked because the candidate is no longer in the Technical Interview stage.",
    };
  }

  const { error: upsertErr } = await admin
    .from("technical_scorecards")
    .upsert(
      {
        interview_schedule_id: schedule.id,
        application_id: schedule.application_id,
        evaluator_user_id: auth.user.id,
        technical_depth: scores.technical_depth,
        problem_solving: scores.problem_solving,
        communication: scores.communication,
        role_fit: scores.role_fit,
        recommendation: params.recommendation,
        evaluation_notes: notes,
        submitted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "interview_schedule_id" }
    );

  if (upsertErr) {
    return { success: false, error: upsertErr.message };
  }

  // Mark interview completed (Gatekeeper Rule: DO NOT mutate job_applications.status!)
  await admin
    .from("interview_schedules")
    .update({ status: "completed", updated_at: new Date().toISOString() })
    .eq("id", schedule.id);

  const overallScore = computeOverallScore(scores);
  const recLabel = getTechnicalRecommendationMeta(params.recommendation).label;
  const supervisorName = formatPersonName(auth.profile, "Supervisor");
  const applicant = Array.isArray(appNested.applicant) ? appNested.applicant[0] : appNested.applicant;
  const job = Array.isArray(appNested.job) ? appNested.job[0] : appNested.job;
  const candidateName = formatPersonName(applicant, "Candidate");
  const recruiterId = schedule.assigned_by || job?.created_by || null;

  if (recruiterId) {
    await sendNotification({
      recipientId: recruiterId,
      senderId: auth.user.id,
      type: "general",
      title: `Technical Scorecard Ready: ${candidateName}`,
      body: `Technical Interview completed by ${supervisorName} for ${candidateName} — ${recLabel} (${overallScore.toFixed(1)}/5). Review scorecard to advance stage.`,
      actionUrl: "/hr/applicants",
      actionName: "submitTechnicalScorecardAction:recruiter",
    });
  }

  revalidateTechnicalInterviewPaths(schedule.application_id);
  return { success: true, data: { overallScore } };
}
