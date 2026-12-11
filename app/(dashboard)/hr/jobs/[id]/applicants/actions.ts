"use server";

import { createClient } from "@/lib/supabase/server";
import type { InterviewType } from "@/lib/types";
import { normalizeMeetingType } from "@/lib/meeting-type";

export async function getOfficeBranches() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, data: [] };
  const { data: profile } = await supabase.from("profiles").select("tenant_id").eq("id", user.id).single();
  if (!profile?.tenant_id) return { success: false, data: [] };
  const { data, error } = await supabase.from("office_branches").select("id, name, address").eq("tenant_id", profile.tenant_id).order("name");
  return { success: !error, data: data ?? [] };
}

export async function scheduleInterviewProposal(formData: FormData) {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { success: false, error: "Not authenticated" };
  }

  const { data: actor } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  if (!actor || !["hr", "hr_manager", "admin"].includes(String(actor.role))) {
    return { success: false, error: "HR permissions required" };
  }

  const rawApplicationId = String(
    formData.get("application_id") ??
    formData.get("applicant_id") ??
    formData.get("candidate_id") ??
    ""
  ).trim();
  const jobId = String(formData.get("job_id") ?? "").trim();
  const scheduledAt = formData.get("scheduled_at") as string;
  const durationMinutes = Number(formData.get("duration_minutes") as string) || 60;
  const rawModes = formData
    .getAll("available_modes")
    .map((value) => String(value))
    .filter((value): value is InterviewType => value === "online" || value === "in_person");
  const offeredModes = Array.from(new Set(rawModes));
  const meetingType = normalizeMeetingType(formData.get("meeting_type"));
  const officeBranchId = String(formData.get("office_branch_id") ?? "").trim() || null;

  if (!rawApplicationId || !jobId || !scheduledAt) {
    return { success: false, error: "Missing required fields" };
  }

  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) {
    return { success: false, error: "Duration must be a positive number of minutes" };
  }

  if (offeredModes.length === 0) {
    return { success: false, error: "Please choose at least one interview availability option" };
  }

  if (["in_person", "hybrid"].includes(meetingType) && !officeBranchId) {
    return { success: false, error: "Office branch is required for in-person or hybrid interviews" };
  }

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
    });

    if (!result.success) {
      return { success: false, error: result.error || "Failed to schedule interview proposal" };
    }

    return {
      success: true,
      interviewId: result.data?.id,
    };
  } catch (error) {
    console.error("Interview scheduling error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to schedule interview",
    };
  }
}
