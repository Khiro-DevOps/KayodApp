import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Interview Room",
};
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import InterviewRoom from "./interview-room";
import { formatPht, getRoomAccess } from "@/lib/interview-room-access";
import { parseAiInterviewMinutes, type AiInterviewMinutes } from "@/lib/interview-minutes";

function RoomEndedView({ backHref, message }: { backHref: string; message: string }) {
  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-[#F7F5F0] px-4 py-10">
      <div className="mx-auto w-full max-w-md space-y-4 rounded-3xl border border-slate-200/80 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold text-[#1C1A4E]">This interview session has ended</h1>
        <p className="text-sm text-slate-600">{message}</p>
        <a
          href={backHref}
          className="inline-flex items-center justify-center rounded-xl bg-[#1C1A4E] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#15133D]"
        >
          Back to Applicants
        </a>
      </div>
    </div>
  );
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const [{ data: profile }, { data: schedule }] = await Promise.all([
    supabase.from("profiles").select("role").eq("id", user.id).single(),
    supabase
      .from("interview_schedules")
      .select("id, room_name, interview_notes, interview_type, applicant_id, interviewer_id, panelist_user_id, scheduled_at, duration_minutes, status, meeting_type")
      .eq("id", id)
      .maybeSingle(),
  ]);

  if (!profile) {
    notFound();
  }

  if (schedule) {
    if (schedule.meeting_type === "in_person") redirect("/hr/interviews");
    const isHR = ["hr", "hr_manager", "admin"].includes(String(profile.role));
    const isPanelist = schedule.panelist_user_id === user.id;
    const isAuthorized = isHR || schedule.interviewer_id === user.id || isPanelist || schedule.applicant_id === user.id;
    if (!isAuthorized) notFound();
    if (["completed", "cancelled", "no_show", "superseded"].includes(schedule.status)) {
      return (
        <RoomEndedView
          backHref="/hr/applicants"
          message="This interview session has ended or been completed."
        />
      );
    }
    if (!["scheduled", "confirmed", "rescheduled", "in_progress"].includes(schedule.status)) notFound();
    const access = getRoomAccess(schedule);
    if (access.state === "closed" || access.state === "ended") {
      return (
        <RoomEndedView
          backHref="/hr/applicants"
          message="This interview session has ended."
        />
      );
    }
    if (access.state !== "open") redirect(`/hr/interviews?message=${encodeURIComponent(`Opens at ${formatPht(access.opensAt)} PHT`)}`);

    let candidateName: string | null = null;
    let jobTitle: string | null = null;
    let initialRating: "poor" | "avg" | "excel" | null = null;
    let initialAiMinutes: AiInterviewMinutes | null = null;
    let initialAiTranscript: string | null = null;
    const isInterviewer = isHR || schedule.interviewer_id === user.id || isPanelist;
    if (isInterviewer) {
      const admin = getAdminClient();
      const { data: detail } = await admin
        .from("interview_schedules")
        .select("scorecard, ai_minutes, ai_transcript, applicant:profiles!interview_schedules_applicant_id_fkey(first_name, last_name, email), application:job_applications!interview_schedules_application_id_fkey(applicant:profiles!job_applications_applicant_id_fkey(first_name, last_name, email), job:job_postings!job_applications_job_id_fkey(title))")
        .eq("id", schedule.id)
        .maybeSingle();

      const app = Array.isArray(detail?.application) ? detail?.application[0] : detail?.application;
      const appApplicant = Array.isArray(app?.applicant) ? app?.applicant[0] : app?.applicant;
      const appJob = Array.isArray(app?.job) ? app?.job[0] : app?.job;
      const directApplicant = Array.isArray(detail?.applicant) ? detail?.applicant[0] : detail?.applicant;
      const person = appApplicant ?? directApplicant;
      if (person) {
        candidateName = `${person.first_name ?? ""} ${person.last_name ?? ""}`.trim() || person.email || null;
      }
      if (appJob?.title) {
        jobTitle = appJob.title;
      }
      const rawRating = (detail?.scorecard as Record<string, unknown> | null)?.rating;
      if (rawRating === "poor" || rawRating === "avg" || rawRating === "excel") {
        initialRating = rawRating;
      }
      initialAiMinutes = parseAiInterviewMinutes(detail?.ai_minutes);
      initialAiTranscript = typeof detail?.ai_transcript === "string" ? detail.ai_transcript : null;
    }

    let upcomingNextInterview: { id: string; candidateName: string; scheduledAt: string } | null = null;
    if (isHR) {
      const admin = getAdminClient();
      const tenMinsAheadIso = new Date(Date.now() + 10 * 60_000).toISOString();
      const { data: nextRow } = await admin
        .from("interview_schedules")
        .select("id, scheduled_at, applicant:profiles!interview_schedules_applicant_id_fkey(first_name, last_name, email)")
        .neq("id", schedule.id)
        .eq("interviewer_id", user.id)
        .in("status", ["scheduled", "confirmed", "rescheduled", "in_progress"])
        .lte("scheduled_at", tenMinsAheadIso)
        .order("scheduled_at", { ascending: true })
        .limit(1)
        .maybeSingle();

      if (nextRow?.id && nextRow.scheduled_at) {
        const nextApp = Array.isArray(nextRow.applicant) ? nextRow.applicant[0] : nextRow.applicant;
        const nextName =
          `${nextApp?.first_name ?? ""} ${nextApp?.last_name ?? ""}`.trim() ||
          nextApp?.email ||
          "Next Candidate";
        upcomingNextInterview = {
          id: nextRow.id,
          candidateName: nextName,
          scheduledAt: nextRow.scheduled_at,
        };
      }
    }

    const scheduledEndAt = schedule.scheduled_at
      ? new Date(
          new Date(schedule.scheduled_at).getTime() + (schedule.duration_minutes ?? 45) * 60_000
        ).toISOString()
      : null;

    return (
      <InterviewRoom
        roomId={schedule.room_name ?? schedule.id}
        interviewId={schedule.id}
        interviewType={schedule.interview_type === "technical_interview" ? "technical_interview" : "hr_interview"}
        initialHrNotes={schedule.interview_notes}
        initialRating={initialRating}
        initialAiMinutes={initialAiMinutes}
        initialAiTranscript={initialAiTranscript}
        candidateName={candidateName}
        jobTitle={jobTitle}
        isHR={isHR}
        closesAt={access.closesAt?.toISOString() ?? null}
        scheduledEndAt={scheduledEndAt}
        upcomingNextInterview={upcomingNextInterview}
      />
    );
  }

  notFound();
}