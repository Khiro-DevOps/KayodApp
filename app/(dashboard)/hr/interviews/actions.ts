"use server";

import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { InterviewType } from "@/lib/types";
import { normalizeMeetingType, type MeetingType } from "@/lib/meeting-type";
import { getNextDbStatus, getStageForStatus } from "@/lib/application-stages";
import { sendNotification } from "@/lib/notifications";
import { getDefaultVideoProvider } from "@/lib/video-provider";

export interface OfficeBranchOption {
  id: string;
  name: string;
  address: string | null;
}

export interface InterviewRequirementOption {
  id: string;
  name: string;
  is_required: boolean;
}

export async function getInterviewRequirements(interviewId: string): Promise<{ success: boolean; data?: InterviewRequirementOption[]; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not authenticated" };

  const admin = getAdminClient();
  const [{ data: profile }, { data: interview }] = await Promise.all([
    admin
      .from("profiles")
      .select("role, tenant_id")
      .eq("id", user.id)
      .maybeSingle<{ role?: string | null; tenant_id?: string | null }>(),
    admin
      .from("interview_schedules")
      .select("applicant_id, tenant_id, job_applications!interview_schedules_application_id_fkey(job_id)")
      .eq("id", interviewId)
      .maybeSingle(),
  ]);

  const isSameTenantHr =
    ["hr", "hr_manager", "admin"].includes(String(profile?.role ?? "").toLowerCase()) &&
    Boolean(profile?.tenant_id && interview?.tenant_id && profile.tenant_id === interview.tenant_id);
  const isOwningApplicant = Boolean(interview?.applicant_id && interview.applicant_id === user.id);

  if (!isSameTenantHr && !isOwningApplicant) {
    return { success: false, error: "Forbidden" };
  }

  const application = Array.isArray(interview?.job_applications) ? interview?.job_applications[0] : interview?.job_applications;
  if (!application?.job_id) return { success: false, error: "Application not found" };
  const { data, error } = await admin
    .from("job_required_documents")
    .select("id, name, is_required")
    .eq("job_posting_id", application.job_id)
    .order("created_at", { ascending: true });
  return error ? { success: false, error: "Failed to load requirements" } : { success: true, data: data ?? [] };
}

export async function getOfficeBranches(): Promise<{ success: boolean; data?: OfficeBranchOption[]; error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not authenticated" };
  const { data: profile } = await supabase.from("profiles").select("tenant_id").eq("id", user.id).single();
  if (!profile?.tenant_id) return { success: false, error: "Tenant not found" };
  const { data, error } = await supabase
    .from("office_branches")
    .select("id, name, address")
    .eq("tenant_id", profile.tenant_id)
    .order("name");
  if (error) return { success: false, error: error.message };
  return { success: true, data: data ?? [] };
}

function createWebrtcRoom(applicationId: string) {
  const roomName = `kayod-interview-${applicationId.slice(0, 8)}-${crypto.randomUUID()}`;
  return {
    url: `/hr/interviews/${roomName}/room`,
    name: roomName,
  };
}

export async function scheduleInterviewProposal(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not authenticated" };

  const rawApplicationId = String(formData.get("application_id") ?? "").trim();
  const scheduledAt = formData.get("scheduled_at") as string;
  const durationMinutes = Number(formData.get("duration_minutes") as string) || 60;
  const notes = String(formData.get("notes") ?? "").trim();
  const meetingType = normalizeMeetingType(formData.get("meeting_type"));
  const officeBranchId = String(formData.get("office_branch_id") ?? "").trim() || null;

  if (!rawApplicationId || !scheduledAt) return { success: false, error: "Missing required fields" };
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) return { success: false, error: "Duration must be positive" };
  if (["in_person", "hybrid"].includes(meetingType) && !officeBranchId) return { success: false, error: "Office branch required for in-person or hybrid interviews." };

  try {
    const { phtInputToUtcIso } = await import("@/lib/interview-date");
    const startIso = phtInputToUtcIso(scheduledAt);
    const endIso = new Date(new Date(startIso).getTime() + durationMinutes * 60_000).toISOString();

    const { createInterviewInvite } = await import("@/app/actions/interviews");
    const result = await createInterviewInvite({
      application_id: rawApplicationId,
      interviewer_id: user.id,
      slots: [{ start_time: startIso, end_time: endIso }],
      duration_minutes: durationMinutes,
      meeting_type: meetingType,
      office_branch_id: ["in_person", "hybrid"].includes(meetingType) ? officeBranchId : null,
      notes,
    });

    if (!result.success) {
      return { success: false, error: result.error || "Failed to schedule interview proposal" };
    }

    revalidatePath("/hr/interviews");
    revalidatePath("/hr/applicants");
    revalidatePath("/hr");

    return { success: true };
  } catch (error) {
    console.error("Error in scheduleInterviewProposal:", error);
    return { success: false, error: error instanceof Error ? error.message : "Failed to schedule interview proposal" };
  }
}

async function verifyHR(supabase: Awaited<ReturnType<typeof createClient>>, userId: string) {
  const { data: profile } = await supabase
    .from("profiles").select("role").eq("id", userId).single();
  return profile && ["hr", "hr_manager", "admin"].includes(profile.role);
}

export async function scheduleInterview(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!await verifyHR(supabase, user.id)) redirect("/hr");

  const applicationId = formData.get("application_id") as string;
  const scheduledAt = formData.get("scheduled_at") as string;
  const durationMinutes = parseInt(formData.get("duration_minutes") as string) || 60;
  const meetingType = normalizeMeetingType(formData.get("meeting_type"));
  const officeBranchId = String(formData.get("office_branch_id") ?? "").trim() || null;

  if (!applicationId || !scheduledAt) redirect("/hr/interviews");
  if (["in_person", "hybrid"].includes(meetingType) && !officeBranchId) redirect("/hr/interviews?error=Office%20branch%20required");

  const { phtInputToUtcIso } = await import("@/lib/interview-date");
  const startIso = phtInputToUtcIso(scheduledAt);
  const endIso = new Date(new Date(startIso).getTime() + durationMinutes * 60_000).toISOString();

  const { createInterviewInvite } = await import("@/app/actions/interviews");
  const result = await createInterviewInvite({
    application_id: applicationId,
    interviewer_id: user.id,
    slots: [{ start_time: startIso, end_time: endIso }],
    duration_minutes: durationMinutes,
    meeting_type: meetingType,
    office_branch_id: ["in_person", "hybrid"].includes(meetingType) ? officeBranchId : null,
  });

  if (!result.success) {
    redirect(`/hr/interviews?error=${encodeURIComponent(result.error || "Failed to schedule interview")}`);
  }

  revalidatePath("/hr/interviews");
  revalidatePath("/hr/applicants");
  revalidatePath("/hr");
  redirect("/hr/interviews");
}

export async function cancelInterview(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!await verifyHR(supabase, user.id)) redirect("/hr");

  const interviewId = formData.get("interview_id") as string;
  if (!interviewId) redirect("/hr/interviews");

  // WebRTC rooms are ephemeral and do not require external deletion.
  await supabase
    .from("interview_schedules")
    .update({ status: "cancelled" })
    .eq("id", interviewId);

  revalidatePath("/hr/interviews");
  redirect("/hr/interviews");
}

export type InterviewCompletionOutcome = "advance" | "reject" | "hold";

export async function completeInterview(input: {
  interviewId: string;
  outcome: InterviewCompletionOutcome;
  notes?: string;
  rejectionReason?: string;
  meetingType?: MeetingType;
  officeBranchId?: string | null;
  sendRequirements?: boolean;
  requirementIds?: string[];
  deadline?: string | null;
  note?: string | null;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) return { success: false, error: "Unauthorized" };
  if (!await verifyHR(supabase, user.id)) return { success: false, error: "Unauthorized" };
  if (!input.interviewId || !["advance", "reject", "hold"].includes(input.outcome)) {
    return { success: false, error: "Invalid completion input" };
  }
  if (input.outcome === "reject" && !input.rejectionReason?.trim()) {
    return { success: false, error: "Rejection reason is required" };
  }

  const admin = getAdminClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("tenant_id")
    .eq("id", user.id)
    .single();

  const { data: interview, error: interviewError } = await admin
    .from("interview_schedules")
    .select("id, application_id, interviewer_id, status, meeting_type, office_branch_id, interview_notes, updated_at, job_applications!interview_schedules_application_id_fkey(id, job_id, applicant_id, status, rejection_reason, job_postings!job_applications_job_id_fkey(tenant_id, created_by, title))")
    .eq("id", input.interviewId)
    .single();

  if (interviewError || !interview) {
    return { success: false, error: "Interview not found" };
  }

  const application = Array.isArray(interview.job_applications)
    ? interview.job_applications[0]
    : interview.job_applications;
  const jobPosting = application?.job_postings as { tenant_id?: string | null; created_by?: string | null; title?: string } | null;
  const tenantId = jobPosting?.tenant_id ?? null;
  const isSameTenant = Boolean(profile?.tenant_id && tenantId && profile.tenant_id === tenantId);
  const isCreatorOrInterviewer = jobPosting?.created_by === user.id || interview.interviewer_id === user.id;

  if (!interview.application_id || !application || (!isSameTenant && !isCreatorOrInterviewer)) {
    return { success: false, error: "Unauthorized" };
  }

  const branchTenantId = tenantId ?? profile?.tenant_id ?? null;
  const meetingType = normalizeMeetingType(input.meetingType ?? interview.meeting_type);
  const officeBranchId = input.officeBranchId ?? interview.office_branch_id ?? null;
  if (["in_person", "hybrid"].includes(meetingType)) {
    if (!officeBranchId) return { success: false, error: "Office branch required for in-person interview" };
    if (!branchTenantId) return { success: false, error: "Tenant not found for office branch" };
    const { data: branch } = await admin
      .from("office_branches")
      .select("id")
      .eq("id", officeBranchId)
      .eq("tenant_id", branchTenantId)
      .maybeSingle();
    if (!branch) return { success: false, error: "Office branch is not in the interview tenant" };
  }

  if (interview.status === "completed") {
    return { success: true };
  }

  const completedAt = new Date().toISOString();
  const interviewUpdate: Record<string, unknown> = {
    status: "completed",
    confirmed_at: completedAt,
    ended_at: completedAt,
    updated_at: completedAt,
    interview_notes: input.notes?.trim() || interview.interview_notes || "",
    meeting_type: meetingType,
    office_branch_id: ["in_person", "hybrid"].includes(meetingType) ? officeBranchId : null,
  };

  let { data: completedInterview, error: updateInterviewError } = await admin
    .from("interview_schedules")
    .update(interviewUpdate)
    .eq("id", input.interviewId)
    .neq("status", "completed")
    .select("id")
    .maybeSingle();

  if (updateInterviewError && /confirmed_at|ended_at/i.test(updateInterviewError.message)) {
    const fallbackRes = await admin
      .from("interview_schedules")
      .update({
        status: "completed",
        updated_at: completedAt,
        interview_notes: input.notes?.trim() || interview.interview_notes || "",
        meeting_type: meetingType,
        office_branch_id: ["in_person", "hybrid"].includes(meetingType) ? officeBranchId : null,
      })
      .eq("id", input.interviewId)
      .neq("status", "completed")
      .select("id")
      .maybeSingle();
    completedInterview = fallbackRes.data;
    updateInterviewError = fallbackRes.error;
  }

  if (updateInterviewError) {
    return { success: false, error: updateInterviewError.message };
  }
  if (!completedInterview) {
    return { success: true };
  }

  let requirementsWarning: string | undefined;
  if (input.sendRequirements) {
    const targetApplicationId = interview.application_id;
    const requirementIds = Array.from(new Set(input.requirementIds ?? []));
    const { data: requirements } = await admin
      .from("job_required_documents")
      .select("id")
      .eq("job_posting_id", application.job_id)
      .in("id", requirementIds);
    if (!requirements || requirements.length !== requirementIds.length) {
      requirementsWarning = "Interview completed, but one or more document requirements were invalid.";
    } else {
      const { error: appUpdateError } = await admin
        .from("job_applications")
        .update({
          status: "pre_employment",
          doc_deadline: input.deadline || null,
          doc_submission_note: input.note?.trim() || null,
          updated_at: completedAt,
        })
        .eq("id", targetApplicationId);
      if (!appUpdateError) {
        const { error: requestError } = await admin
          .from("applicant_documents")
          .upsert(requirementIds.map((documentId) => ({
            application_id: targetApplicationId,
            applicant_id: application.applicant_id,
            document_id: documentId,
            file_url: null,
            submitted_at: null,
            hr_verified: false,
          })), { onConflict: "application_id,document_id", ignoreDuplicates: true });
        if (requestError) requirementsWarning = `Interview completed, but document requests failed: ${requestError.message}`;
        else await sendNotification({
          supabase: admin,
          recipientId: application.applicant_id,
          type: "document_request",
          title: "Pre-hire documents requested",
          body: "Please submit your requested pre-hire documents.",
          actionUrl: `/apply/applications/${targetApplicationId}/documents`,
          senderId: user.id,
        });
      } else {
        requirementsWarning = `Interview completed, but document requests failed: ${appUpdateError.message}`;
      }
    }
  }

  const currentStage = getStageForStatus(application.status);
  const nextStatus = input.outcome === "advance"
    ? currentStage === "technical_interview"
      ? getNextDbStatus("technical_interview")
      : getNextDbStatus("hr_interview")
    : input.outcome === "reject"
      ? "rejected"
      : application.status;
  const applicationUpdate: Record<string, string | null> = {};
  if (input.outcome !== "hold" && nextStatus) {
    applicationUpdate.status = nextStatus;
  }
  if (input.outcome === "reject") {
    applicationUpdate.rejection_reason = input.rejectionReason!.trim();
  }

  if (Object.keys(applicationUpdate).length > 0) {
    const { error: updateApplicationError } = await admin
      .from("job_applications")
      .update(applicationUpdate)
      .eq("id", application.id)
      .eq("status", application.status);

    if (updateApplicationError) {
      await admin
        .from("interview_schedules")
        .update({
          status: interview.status,
          updated_at: interview.updated_at,
          interview_notes: interview.interview_notes,
        })
        .eq("id", input.interviewId);
      return { success: false, error: updateApplicationError.message };
    }
  }

  const advancedStageLabel =
    nextStatus === "technical_interview" ? "Technical Stage" : "Offer & Contract";

  await sendNotification({
    supabase: admin,
    recipientId: application.applicant_id,
    type: "application_status_changed",
    title: input.outcome === "reject" ? "Application Update" : "Interview Completed",
    body: input.outcome === "advance"
      ? `Your interview for ${(application.job_postings as { title?: string } | null)?.title ?? "the position"} is complete. Your application advanced to ${advancedStageLabel}.`
      : input.outcome === "reject"
        ? `Your application for ${(application.job_postings as { title?: string } | null)?.title ?? "the position"} was not advanced after the interview.`
        : "Your interview is complete and remains in the Interview stage.",
    actionUrl: "/applicant/applications",
    senderId: user.id,
  });

  revalidatePath("/hr/interviews");
  revalidatePath("/hr/applicants");
  revalidatePath("/hr", "layout");
  revalidatePath("/applicant/interviews");
  revalidatePath("/applicant/applications");

  return { success: true, warning: requirementsWarning };
}

export async function endInterviewFromRoom(input: {
  interviewId: string;
  notes?: string;
  rating?: "poor" | "avg" | "excel" | null;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };
  if (!await verifyHR(supabase, user.id)) return { success: false, error: "Unauthorized" };
  if (!input.interviewId) return { success: false, error: "Interview ID is required" };

  const admin = getAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("tenant_id")
    .eq("id", user.id)
    .single();

  const { data: interview, error: interviewError } = await admin
    .from("interview_schedules")
    .select("id, application_id, applicant_id, interviewer_id, status, interview_notes, scorecard, job_applications!interview_schedules_application_id_fkey(id, applicant_id, status, job_postings!job_applications_job_id_fkey(tenant_id, created_by, title))")
    .eq("id", input.interviewId)
    .maybeSingle();

  if (interviewError || !interview) {
    return { success: false, error: "Interview not found" };
  }

  const application = Array.isArray(interview.job_applications)
    ? interview.job_applications[0]
    : interview.job_applications;
  const jobPosting = application?.job_postings as { tenant_id?: string | null; created_by?: string | null; title?: string } | null;
  const tenantId = jobPosting?.tenant_id ?? null;
  const isSameTenant = Boolean(profile?.tenant_id && tenantId && profile.tenant_id === tenantId);
  const isCreatorOrInterviewer = jobPosting?.created_by === user.id || interview.interviewer_id === user.id;

  if (!isSameTenant && !isCreatorOrInterviewer) {
    return { success: false, error: "Unauthorized" };
  }

  const existingScorecard =
    interview.scorecard && typeof interview.scorecard === "object" && !Array.isArray(interview.scorecard)
      ? (interview.scorecard as Record<string, unknown>)
      : {};
  const nextScorecard = input.rating
    ? { ...existingScorecard, rating: input.rating }
    : existingScorecard;

  const nowIso = new Date().toISOString();
  let { error: updateError } = await admin
    .from("interview_schedules")
    .update({
      status: "completed",
      confirmed_at: nowIso,
      ended_at: nowIso,
      interview_notes: input.notes ?? interview.interview_notes ?? "",
      scorecard: nextScorecard,
      updated_at: nowIso,
    })
    .eq("id", input.interviewId);

  if (updateError && /confirmed_at|ended_at/i.test(updateError.message)) {
    const fallbackRes = await admin
      .from("interview_schedules")
      .update({
        status: "completed",
        interview_notes: input.notes ?? interview.interview_notes ?? "",
        scorecard: nextScorecard,
        updated_at: nowIso,
      })
      .eq("id", input.interviewId);
    updateError = fallbackRes.error;
  }

  if (updateError) {
    return { success: false, error: updateError.message };
  }

  const preInterviewedStatuses = [
    "applied",
    "draft",
    "submitted",
    "screening",
    "under_review",
    "shortlisted",
    "interview",
    "interviewing",
    "interview_scheduled",
  ];
  if (application?.id && preInterviewedStatuses.includes(String(application.status ?? "").toLowerCase())) {
    await admin
      .from("job_applications")
      .update({ status: "interviewed" })
      .eq("id", application.id);
  }

  const recipientId = application?.applicant_id ?? interview.applicant_id;
  if (recipientId && interview.status !== "completed") {
    const jobTitle = (application?.job_postings as { title?: string } | null)?.title ?? "the position";
    await sendNotification({
      supabase: admin,
      recipientId,
      type: "application_status_changed",
      title: "Interview Completed",
      body: `Your interview for ${jobTitle} has concluded. HR will review your application and follow up with next steps.`,
      actionUrl: "/applicant/interviews",
      senderId: user.id,
    });
  }

  revalidatePath("/hr/interviews");
  revalidatePath("/hr/applicants");
  revalidatePath("/hr", "layout");
  revalidatePath("/applicant/interviews");
  revalidatePath("/applicant/applications");

  return { success: true };
}

/**
 * Marks an interview as `in_progress` and records `actual_started_at` (if unset)
 * when a participant enters the room, without mutating `scheduled_at` or `duration_minutes`.
 */
export async function markInterviewInProgress(interviewId: string) {
  if (!interviewId) return { success: false, error: "Interview ID is required" };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const admin = getAdminClient();
  const { data: interview } = await admin
    .from("interview_schedules")
    .select("id, status, applicant_id, interviewer_id, panelist_user_id")
    .eq("id", interviewId)
    .maybeSingle();

  if (!interview) return { success: false, error: "Interview not found" };
  if (["completed", "cancelled", "no_show", "superseded"].includes(interview.status)) {
    return { success: false, error: "Interview is already closed" };
  }

  const nowIso = new Date().toISOString();
  const { error } = await admin
    .from("interview_schedules")
    .update({
      status: "in_progress",
      actual_started_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", interviewId)
    .in("status", ["scheduled", "confirmed", "rescheduled", "in_progress"]);

  if (error && /actual_started_at|chk_interview_schedules_status/i.test(error.message)) {
    await admin
      .from("interview_schedules")
      .update({ updated_at: nowIso })
      .eq("id", interviewId);
  }

  revalidatePath("/hr/interviews");
  revalidatePath("/hr/applicants");
  revalidatePath("/applicant/interviews");
  return { success: true };
}

/**
 * Records `ended_at = now()` on call hang-up/disconnect while keeping
 * `status = 'in_progress'` so the room remains open until HR explicitly confirms completion.
 */
export async function recordInterviewCallHangup(interviewId: string) {
  if (!interviewId) return { success: false, error: "Interview ID is required" };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Unauthorized" };

  const admin = getAdminClient();
  const { data: interview } = await admin
    .from("interview_schedules")
    .select("id, status")
    .eq("id", interviewId)
    .maybeSingle();

  if (!interview || ["completed", "cancelled", "no_show", "superseded"].includes(interview.status)) {
    return { success: true };
  }

  const nowIso = new Date().toISOString();
  const { error } = await admin
    .from("interview_schedules")
    .update({
      status: "in_progress",
      ended_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", interviewId)
    .neq("status", "completed")
    .neq("status", "cancelled");

  if (error && /ended_at|chk_interview_schedules_status/i.test(error.message)) {
    await admin
      .from("interview_schedules")
      .update({ updated_at: nowIso })
      .eq("id", interviewId);
  }

  revalidatePath("/hr/interviews");
  revalidatePath("/hr/applicants");
  revalidatePath("/applicant/interviews");
  return { success: true };
}

/** @deprecated Use completeInterview with an explicit outcome. */
export async function confirmInterviewDone(interviewId: string) {
  return completeInterview({ interviewId, outcome: "hold" });
}

export async function updateInterviewPreference(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const interviewId = formData.get("interview_id") as string;
  const interviewType = normalizeMeetingType(formData.get("interview_type"));

  if (!interviewId || !interviewType) redirect("/hr/interviews");

  const { data: interview } = await supabase
    .from("interview_schedules")
    .select("id, applicant_id, meeting_type, office_branch_id")
    .eq("id", interviewId)
    .single();

  if (!interview) redirect("/hr/interviews");

  if (interview.applicant_id !== user.id) redirect("/hr/interviews");

  const provider = getDefaultVideoProvider();
  const isOnlineOrHybrid = interviewType === "online" || interviewType === "hybrid";
  const videoRoomName = isOnlineOrHybrid ? `interview-${interviewId}` : null;
  const videoRoomUrl = null;
  const videoProvider = isOnlineOrHybrid ? provider : null;

  const { error } = await supabase
    .from("interview_schedules")
    .update({
      meeting_link: videoRoomUrl,
      room_name: videoRoomName,
      video_provider: videoProvider,
      meeting_type: interview.meeting_type,
      office_branch_id: interview.office_branch_id,
    })
    .eq("id", interviewId);

  if (error) redirect(`/hr/interviews?error=${encodeURIComponent(error.message)}`);

  revalidatePath("/hr/interviews");
  redirect("/hr/interviews");
}