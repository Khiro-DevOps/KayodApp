import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Interview Room",
};
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import InterviewRoom from "@/app/(dashboard)/hr/interviews/[id]/room/interview-room";
import { formatPht, getRoomAccess } from "@/lib/interview-room-access";
import { isPastConfirmedInterview } from "@/lib/interview-guardrails";
import type { TechnicalScorecardRecord } from "@/lib/technical-interviews";
import { parseAiInterviewMinutes } from "@/lib/interview-minutes";

function SupervisorRoomUnavailable({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-gradient-to-br from-[#F7F6FC] via-[#EFEBF9] to-[#E6E2F8] px-4 py-10">
      <div className="mx-auto w-full max-w-md space-y-4 rounded-3xl border border-slate-200/80 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold text-[#1C1A4E]">{title}</h1>
        <p className="text-sm text-slate-600">{message}</p>
        <Link
          href="/employee/team?tab=interviews"
          className="inline-flex items-center justify-center rounded-xl bg-[#1C1A4E] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#15133D]"
        >
          Back to Team Hub
        </Link>
      </div>
    </div>
  );
}

export default async function SupervisorTechnicalInterviewRoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const admin = getAdminClient();
  const { data: schedule } = await admin
    .from("interview_schedules")
    .select(
      `
      id,
      application_id,
      room_name,
      interview_type,
      panelist_user_id,
      interviewer_id,
      scheduled_at,
      duration_minutes,
      status,
      meeting_type,
      interview_notes,
      ai_minutes,
      ai_transcript,
      application:job_applications!interview_schedules_application_id_fkey (
        status,
        applicant:profiles!job_applications_applicant_id_fkey (
          first_name,
          last_name,
          email
        ),
        job:job_postings!job_applications_job_id_fkey (
          title
        )
      )
    `
    )
    .eq("id", id)
    .maybeSingle();

  if (
    !schedule ||
    schedule.interview_type !== "technical_interview" ||
    (schedule.panelist_user_id !== user.id && schedule.interviewer_id !== user.id)
  ) {
    return (
      <SupervisorRoomUnavailable
        title="Interview room unavailable"
        message="This technical interview does not exist or is not assigned to you."
      />
    );
  }

  if (schedule.meeting_type === "in_person") {
    redirect("/employee/team?tab=interviews");
  }

  if (
    ["completed", "cancelled", "no_show"].includes(schedule.status) ||
    isPastConfirmedInterview(schedule)
  ) {
    return (
      <SupervisorRoomUnavailable
        title="This interview session has ended"
        message="This technical interview has passed or been completed. You can submit or review the 1–5 Technical Scorecard from your Team Hub."
      />
    );
  }

  if (!["scheduled", "confirmed", "rescheduled", "in_progress"].includes(schedule.status) || !schedule.scheduled_at) {
    return (
      <SupervisorRoomUnavailable
        title="Interview not confirmed yet"
        message="This technical interview does not have a confirmed schedule yet."
      />
    );
  }

  const access = getRoomAccess(schedule);
  if (access.state !== "open") {
    return (
      <SupervisorRoomUnavailable
        title={
          access.state === "too_early"
            ? "Interview room opens soon"
            : "This interview session has ended"
        }
        message={
          access.state === "too_early"
            ? `Opens at ${formatPht(access.opensAt)} PHT (10 minutes before the interview).`
            : "This interview session has ended."
        }
      />
    );
  }

  const appObj = Array.isArray(schedule.application)
    ? schedule.application[0]
    : schedule.application;
  const applicantObj = Array.isArray(appObj?.applicant)
    ? appObj?.applicant[0]
    : appObj?.applicant;
  const jobObj = Array.isArray((appObj as { job?: unknown } | null)?.job)
    ? ((appObj as { job?: Array<{ title?: string | null }> }).job?.[0] ?? null)
    : ((appObj as { job?: { title?: string | null } | null } | null)?.job ?? null);
  const candidateName = applicantObj
    ? `${applicantObj.first_name ?? ""} ${applicantObj.last_name ?? ""}`.trim() ||
      applicantObj.email ||
      "Candidate"
    : "Candidate";
  const jobTitle = jobObj?.title ?? null;

  const { data: scorecardRow } = await admin
    .from("technical_scorecards")
    .select("*")
    .eq("interview_schedule_id", schedule.id)
    .maybeSingle<TechnicalScorecardRecord>();

  return (
    <InterviewRoom
      roomId={schedule.room_name ?? schedule.id}
      interviewId={schedule.id}
      interviewType="technical_interview"
      applicationId={schedule.application_id}
      initialHrNotes={schedule.interview_notes ?? null}
      initialAiMinutes={parseAiInterviewMinutes(schedule.ai_minutes)}
      initialAiTranscript={typeof schedule.ai_transcript === "string" ? schedule.ai_transcript : null}
      candidateName={candidateName}
      jobTitle={jobTitle}
      isHR={false}
      isSupervisorTechnical={true}
      backUrl="/employee/team?tab=interviews"
      initialScorecard={scorecardRow ?? null}
      applicationStatus={(appObj as { status?: string } | null)?.status ?? "technical_interview"}
      closesAt={access.closesAt?.toISOString() ?? null}
    />
  );
}
