import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { SlotBookingCard, type InterviewScheduleItem } from "./_components/SlotBookingCard";
import ApplicantNegotiationCard, {
  type ApplicantNegotiationSchedule,
} from "@/components/interviews/ApplicantNegotiationCard";
import type {
  InterviewModality,
  InterviewProposalRound,
  NegotiationStatus,
} from "@/lib/interview-negotiation";
import { getRoomAccess } from "@/lib/interview-room-access";
import { getPhtDateGroup } from "@/lib/interview-date";
import { isPastConfirmedInterview, isProposalExpired } from "@/lib/interview-guardrails";

export default async function ApplicantInterviewsPage({ searchParams }: { searchParams?: Promise<{ view?: string; tab?: string; q?: string }> }) {
  const params = await searchParams;
  const view = params?.view === "history" || params?.tab === "history" ? "history" : "upcoming";
  const query = params?.q?.trim().toLowerCase() ?? "";
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const admin = getAdminClient();

  // Query interview_schedules joined with job_applications, job_postings, and interviewer profile
  const primaryRes = await admin
    .from("interview_schedules")
    .select(`
      id,
      application_id,
      interviewer_id,
      applicant_id,
      proposed_slots,
      selected_slot,
      scheduled_at,
      duration_minutes,
      status,
      interview_type,
      modality,
      negotiation_status,
      reschedule_count,
      requires_recruiter_intervention,
      confirmed_slot,
      reschedule_reason,
      meeting_link,
      meeting_type,
      office_branch:office_branches ( name, address ),
      job_applications (
        id,
        job_postings (
          title,
          is_strict_onsite
        )
      ),
      interviewer:profiles!interview_schedules_interviewer_id_fkey (
        first_name,
        last_name
      )
    `)
    .eq("applicant_id", user.id)
    .order("created_at", { ascending: false });

  let schedulesData = primaryRes.data as any[] | null;
  let error = primaryRes.error;

  if (error) {
    const fallbackRes = await admin
      .from("interview_schedules")
      .select(`
        id,
        application_id,
        interviewer_id,
        applicant_id,
        proposed_slots,
        selected_slot,
        scheduled_at,
        duration_minutes,
        status,
        interview_type,
        reschedule_reason,
        meeting_link,
        meeting_type,
        office_branch:office_branches ( name, address ),
        job_applications (
          id,
          job_postings (
            title
          )
        ),
        interviewer:profiles!interview_schedules_interviewer_id_fkey (
          first_name,
          last_name
        )
      `)
      .eq("applicant_id", user.id)
      .order("created_at", { ascending: false });
    schedulesData = fallbackRes.data as any[] | null;
    error = fallbackRes.error;
  }

  if (error) {
    console.error("Error fetching applicant interview schedules:", error.message ?? error);
  }

  const rawSchedules = schedulesData || [];
  const techScheduleIds = rawSchedules
    .filter((s: any) => s.interview_type === "technical_interview")
    .map((s: any) => String(s.id));

  const proposalsByScheduleId = new Map<string, InterviewProposalRound[]>();
  if (techScheduleIds.length > 0) {
    const { data: proposalRows } = await admin
      .from("interview_schedule_proposals")
      .select("*")
      .in("interview_schedule_id", techScheduleIds)
      .order("round_number", { ascending: true });
    for (const row of (proposalRows ?? []) as InterviewProposalRound[]) {
      const list = proposalsByScheduleId.get(row.interview_schedule_id) ?? [];
      list.push(row);
      proposalsByScheduleId.set(row.interview_schedule_id, list);
    }
  }

  const technicalNegotiations: ApplicantNegotiationSchedule[] = rawSchedules
    .filter(
      (s: any) =>
        s.interview_type === "technical_interview" &&
        s.status !== "cancelled" &&
        s.status !== "completed" &&
        s.status !== "superseded" &&
        (s.negotiation_status === "PROPOSED_TO_APPLICANT" ||
          s.negotiation_status === "CHANGE_REQUESTED" ||
          (proposalsByScheduleId.get(String(s.id)) ?? []).length > 0)
    )
    .map((s: any) => ({
      id: String(s.id),
      interviewType: "technical_interview",
      modality: (String(s.modality ?? "ONLINE").toUpperCase() === "ONSITE" ? "ONSITE" : "ONLINE") as InterviewModality,
      negotiationStatus: (s.negotiation_status ?? "PENDING_PROPOSAL") as NegotiationStatus,
      rescheduleCount: typeof s.reschedule_count === "number" ? s.reschedule_count : 0,
      requiresRecruiterIntervention: Boolean(s.requires_recruiter_intervention),
      confirmedSlot: (s.confirmed_slot as string | null) ?? null,
      scheduledAt: (s.scheduled_at as string | null) ?? null,
      meetingLink: (s.meeting_link as string | null) ?? null,
      durationMinutes: typeof s.duration_minutes === "number" ? s.duration_minutes : 60,
      isStrictOnsite: Boolean(s.job_applications?.job_postings?.is_strict_onsite),
      proposals: proposalsByScheduleId.get(String(s.id)) ?? [],
    }));

  const techNegIds = new Set(technicalNegotiations.map((t) => t.id));
  const hrSchedulesRaw = rawSchedules.filter((s: any) => !techNegIds.has(String(s.id)));

  const formattedSchedules: InterviewScheduleItem[] = hrSchedulesRaw.map((item: any) => {
    const interviewerName = item.interviewer
      ? `${item.interviewer.first_name || ""} ${item.interviewer.last_name || ""}`.trim()
      : null;
    const jobTitle = item.job_applications?.job_postings?.title || "Interview";

    return {
      id: item.id,
      application_id: item.application_id,
      interviewer_id: item.interviewer_id,
      applicant_id: item.applicant_id,
      proposed_slots: item.proposed_slots || [],
      selected_slot: item.selected_slot,
      scheduled_at: item.scheduled_at,
      duration_minutes: item.duration_minutes || 60,
      status: item.status,
      interview_type: item.interview_type ?? "hr_interview",
      reschedule_reason: item.reschedule_reason,
      meeting_link: item.meeting_link,
      meeting_type: item.meeting_type ?? "online",
      branchName: item.office_branch?.name ?? null,
      branchAddress: item.office_branch?.address ?? null,
      jobTitle,
      interviewerName,
    };
  });

  const isHistory = (s: InterviewScheduleItem) =>
    ["completed", "cancelled", "no_show", "superseded"].includes(s.status) ||
    getRoomAccess(s).state === "ended" ||
    isPastConfirmedInterview(s);

  const isTechNegHistory = (t: ApplicantNegotiationSchedule) =>
    t.negotiationStatus === "CANCELLED" ||
    (t.negotiationStatus === "CONFIRMED" &&
      isPastConfirmedInterview({
        status: "confirmed",
        negotiation_status: t.negotiationStatus,
        scheduled_at: t.confirmedSlot ?? t.scheduledAt,
      }));

  const activeTechNegotiations = technicalNegotiations.filter((t) => !isTechNegHistory(t));
  const pastTechNegotiations = technicalNegotiations.filter((t) => isTechNegHistory(t));

  const upcomingCount =
    formattedSchedules.filter((s) => !isHistory(s)).length +
    activeTechNegotiations.length;
  const pendingSelectionCount =
    formattedSchedules.filter((s) => ["proposed", "pending_selection"].includes(s.status)).length +
    activeTechNegotiations.filter((t) => t.negotiationStatus === "PROPOSED_TO_APPLICANT").length;
  const completedCount =
    formattedSchedules.filter((s) => isHistory(s)).length +
    pastTechNegotiations.length;

  const filteredSchedules = formattedSchedules.filter((s) => `${s.jobTitle} ${s.interviewerName ?? ""}`.toLowerCase().includes(query));
  const visibleSchedules = filteredSchedules.filter((s) => view === "history" ? isHistory(s) : !isHistory(s));

  const actionRequiredSchedules =
    view === "upcoming"
      ? visibleSchedules.filter(
          (s) =>
            ["proposed", "pending_selection", "reschedule_requested"].includes(s.status) ||
            isProposalExpired(s)
        )
      : [];
  const actionRequiredIds = new Set(actionRequiredSchedules.map((s) => s.id));
  const confirmedOrOtherSchedules =
    view === "upcoming"
      ? visibleSchedules.filter((s) => !actionRequiredIds.has(s.id))
      : visibleSchedules;

  const actionRequiredTech =
    view === "upcoming"
      ? activeTechNegotiations.filter((t) => t.negotiationStatus !== "CONFIRMED")
      : [];
  const confirmedTech =
    view === "upcoming"
      ? activeTechNegotiations.filter((t) => t.negotiationStatus === "CONFIRMED")
      : pastTechNegotiations;

  const groupedSchedules = confirmedOrOtherSchedules.reduce<Record<string, InterviewScheduleItem[]>>((groups, item) => {
    const key = getPhtDateGroup(item.scheduled_at ?? item.selected_slot?.start_time ?? item.proposed_slots?.[0]?.start_time);
    groups[key] = [...(groups[key] ?? []), item];
    return groups;
  }, {});

  return (
    <div className="w-full max-w-6xl min-w-0 flex flex-col mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Top Header */}
      <div className="flex flex-col gap-5">
        <div className="flex items-start justify-between gap-3 rounded-3xl bg-[#1C1A4E] p-5 sm:p-6 text-white shadow-sm">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-200">
              Interview Management
            </p>
            <h1 className="mt-1 text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Your Interview Schedule
            </h1>
          </div>
          <Link
            href="/applicant/dashboard"
            className="rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 transition-colors shrink-0"
          >
            Back
          </Link>
        </div>

        {/* Compact KPI Summary Strip */}
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Upcoming</p>
            <p className="mt-1 text-xl sm:text-2xl font-bold text-slate-900">{upcomingCount}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Pending Selection</p>
            <p className="mt-1 text-xl sm:text-2xl font-bold text-[#1F195E]">{pendingSelectionCount}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Completed</p>
            <p className="mt-1 text-xl sm:text-2xl font-bold text-slate-900">{completedCount}</p>
          </div>
        </div>

        {/* Unified Single-Row Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xs">
          <div className="inline-flex items-center rounded-xl bg-slate-100 p-1 self-start">
            <Link
              href="/applicant/interviews?view=upcoming"
              className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
                view === "upcoming"
                  ? "bg-[#1F195E] text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Upcoming ({upcomingCount})
            </Link>
            <Link
              href="/applicant/interviews?view=history"
              className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors ${
                view === "history"
                  ? "bg-[#1F195E] text-white shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              History ({completedCount})
            </Link>
          </div>
          <form className="flex w-full sm:w-72 min-w-0 gap-2" action="/applicant/interviews">
            <input name="view" type="hidden" value={view} />
            <input
              name="q"
              defaultValue={params?.q ?? ""}
              placeholder="Search role or interviewer..."
              className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-purple-500/20"
            />
          </form>
        </div>
      </div>

      {/* Invites / Upcoming Section */}
      <div className="space-y-6">
        {view === "upcoming" && (actionRequiredTech.length > 0 || actionRequiredSchedules.length > 0) ? (
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#1C1A4E]">
              Action Required / Proposals ({actionRequiredTech.length + actionRequiredSchedules.length})
            </h2>
            {actionRequiredTech.length > 0 ? (
              <ApplicantNegotiationCard schedules={actionRequiredTech} />
            ) : null}
            {actionRequiredSchedules.length > 0 ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {actionRequiredSchedules.map((interview) => (
                  <SlotBookingCard key={interview.id} interview={interview} />
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {view === "upcoming" && confirmedTech.length > 0 ? (
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Confirmed Technical Interviews ({confirmedTech.length})
            </h2>
            <ApplicantNegotiationCard schedules={confirmedTech} />
          </section>
        ) : null}

        {view === "history" && confirmedTech.length > 0 ? (
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Past Technical Interviews ({confirmedTech.length})
            </h2>
            <ApplicantNegotiationCard schedules={confirmedTech} />
          </section>
        ) : null}

        {visibleSchedules.length === 0 && (view === "history" ? confirmedTech.length === 0 : activeTechNegotiations.length === 0) ? (
          <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-8 sm:p-10 text-center shadow-xs space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-[#1C1A4E]">
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
            </div>
            <p className="text-base font-semibold text-slate-900">
              {view === "history" ? "No Past Interviews" : "No Pending Invites"}
            </p>
            <p className="text-sm text-slate-600">
              {view === "history"
                ? "Completed or cancelled interviews will appear here."
                : "You don't have any active interview invitations or upcoming calls right now."}
            </p>
          </div>
        ) : confirmedOrOtherSchedules.length > 0 ? (
          <div className="space-y-6">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              {view === "history"
                ? `Past / Completed (${confirmedOrOtherSchedules.length})`
                : `Confirmed Upcoming (${confirmedOrOtherSchedules.length})`}
            </h2>
            {Object.entries(groupedSchedules).map(([group, interviews]) => (
              <section key={group} className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">{group}</h3>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {interviews.map((interview) => (
                    <SlotBookingCard key={interview.id} interview={interview} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
