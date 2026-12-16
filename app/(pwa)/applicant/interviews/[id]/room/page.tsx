import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import InterviewRoom from "@/app/(dashboard)/hr/interviews/[id]/room/interview-room";
import { formatPht, getRoomAccess } from "@/lib/interview-room-access";

function RoomUnavailable({ message }: { message: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-gradient-to-br from-[#F7F6FC] via-[#EFEBF9] to-[#E6E2F8] px-4 py-10">
      <div className="mx-auto w-full max-w-md space-y-4 rounded-3xl border border-slate-200/80 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold text-[#1C1A4E]">Interview room unavailable</h1>
        <p className="text-sm text-slate-600">{message}</p>
        <Link
          href="/applicant/applications"
          className="inline-flex items-center justify-center rounded-xl bg-[#1C1A4E] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#15133D]"
        >
          Back to My Applications
        </Link>
      </div>
    </div>
  );
}

export default async function ApplicantInterviewRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: schedule } = await supabase
    .from("interview_schedules")
    .select("id, applicant_id, interviewer_id, panelist_user_id, interview_type, room_name, scheduled_at, duration_minutes, status, interview_notes, meeting_type")
    .eq("id", id)
    .eq("applicant_id", user.id)
    .maybeSingle();

  if (!schedule) return <RoomUnavailable message="This interview does not exist or is not assigned to your account." />;
  if (schedule.meeting_type === "in_person") redirect("/applicant/interviews");
  if (["completed", "cancelled", "no_show", "superseded"].includes(schedule.status)) {
    return <RoomUnavailable message="This interview session has ended." />;
  }
  if (!["scheduled", "confirmed", "rescheduled", "in_progress"].includes(schedule.status)) return <RoomUnavailable message="This interview is not currently scheduled." />;
  if (!schedule.scheduled_at) return <RoomUnavailable message="The interview time has not been confirmed yet." />;

  const access = getRoomAccess(schedule);
  if (access.state !== "open") return <RoomUnavailable message={access.state === "too_early" ? `Opens at ${formatPht(access.opensAt)} PHT` : "This interview session has ended."} />;

  const isTechnical = schedule.interview_type === "technical_interview";
  const conductorId = isTechnical
    ? schedule.panelist_user_id ?? schedule.interviewer_id
    : schedule.interviewer_id;

  let remotePeerName: string | null = null;
  let remotePeerPosition: string | null = isTechnical ? "Technical Lead" : "HR Recruiter";

  if (conductorId) {
    const admin = getAdminClient();
    const [{ data: conductorProfile }, { data: conductorEmployee }] = await Promise.all([
      admin
        .from("profiles")
        .select("first_name, last_name, email")
        .eq("id", conductorId)
        .maybeSingle(),
      admin
        .from("employees")
        .select("job_title")
        .eq("profile_id", conductorId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (conductorProfile) {
      const fullName = `${conductorProfile.first_name ?? ""} ${conductorProfile.last_name ?? ""}`.trim();
      remotePeerName = fullName || conductorProfile.email || null;
    }
    if (conductorEmployee?.job_title?.trim()) {
      remotePeerPosition = conductorEmployee.job_title.trim();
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
      applicationId={undefined}
      initialHrNotes={null}
      remotePeerName={remotePeerName}
      remotePeerPosition={remotePeerPosition}
      isHR={false}
      closesAt={access.closesAt?.toISOString() ?? null}
      scheduledEndAt={scheduledEndAt}
    />
  );
}
