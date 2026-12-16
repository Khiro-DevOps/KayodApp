"use client";

import { CalendarClock, CheckCircle2, Clock, Video } from "lucide-react";
import { DatePicker } from "@/components/ui/DatePicker";
import { DEFAULT_PAGE_SIZE, Pagination, paginateItems } from "@/components/ui/Pagination";

import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { updateApplicationStatus } from "@/app/(dashboard)/hr/applicants/hr-applications-actions";
import { updateInterviewNotes } from "@/lib/interviews";
import { completeInterview, getInterviewRequirements, getOfficeBranches, type InterviewCompletionOutcome, type OfficeBranchOption, type InterviewRequirementOption } from "../actions";
import { ScheduleInterviewDrawer } from "./ScheduleInterviewDrawer";
import { formatPht, getRoomAccess } from "@/lib/interview-room-access";
import { getPhtDateGroup } from "@/lib/interview-date";
import { isProposalExpired } from "@/lib/interview-guardrails";
import { formatInterviewStatus } from "@/lib/interview-labels";
import { PageHeroHeader } from "@/components/ui/option-b-surfaces";
import { WorkspaceCard } from "@/components/hr/WorkspaceCard";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";
import UnifiedInterviewNotes from "@/components/hr/UnifiedInterviewNotes";

interface ApplicationOption { id: string; candidateName: string; jobTitle: string; }
interface InterviewerOption { id: string; name: string; }
interface HRInterviewItem {
  id: string;
  application_id: string;
  applicant_id?: string | null;
  interviewer_id?: string | null;
  scheduled_at?: string | null;
  duration_minutes: number;
  status: string;
  interview_type?: string | null;
  negotiation_status?: string | null;
  proposed_slots?: unknown;
  proposal_expires_at?: string | null;
  confirmed_slot?: string | null;
  room_name?: string | null;
  meeting_link?: string | null;
  meeting_type?: "online" | "in_person" | "hybrid";
  office_branch_id?: string | null;
  branchName?: string | null;
  branchAddress?: string | null;
  interview_notes?: string | null;
  scorecard?: Record<string, unknown> | null;
  candidateName: string;
  candidateEmail?: string | null;
  candidateAvatarUrl?: string | null;
  candidateSlug: string;
  jobTitle: string;
  interviewerName?: string | null;
  matchScore?: number | null;
  technicalAlignment?: number | null;
  roleFit?: number | null;
  workSetup?: string | null;
  resumeTitle?: string | null;
  resumeUrl?: string | null;
  jobCreatedBy?: string | null;
  ownerName?: string | null;
}

interface HRInterviewClientViewProps {
  schedules: HRInterviewItem[];
  applications: ApplicationOption[];
  interviewers: InterviewerOption[];
  activeJobs?: Array<{ id: string; title: string }>;
  currentUserId?: string;
  initialScope?: "mine" | "all";
}

function formatTime(dateValue?: string | null) {
  if (!dateValue) return "Time to be confirmed";
  return new Date(dateValue).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });
}

function formatDate(dateValue?: string | null) {
  if (!dateValue) return "Needs scheduling";
  return new Date(dateValue).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", weekday: "long", month: "short", day: "numeric" });
}

function isLive(item: HRInterviewItem) {
  if (!item.scheduled_at || item.status === "cancelled" || item.status === "completed") return false;
  const start = new Date(item.scheduled_at).getTime();
  const end = start + item.duration_minutes * 60_000;
  const now = Date.now();
  return now >= start - 15 * 60_000 && now < end;
}

export function HRInterviewClientView({
  schedules,
  applications,
  interviewers,
  activeJobs = [],
  currentUserId,
  initialScope = "mine",
}: HRInterviewClientViewProps) {
  const router = useRouter();
  const [scope, setScope] = useState<"mine" | "all">(initialScope);
  const [selectedId, setSelectedId] = useState(schedules[0]?.id ?? "");
  const [notes, setNotes] = useState(schedules[0]?.interview_notes ?? "");
  const [notesState, setNotesState] = useState<"saved" | "saving" | "error">("saved");
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [isResumeOpen, setIsResumeOpen] = useState(false);
  const [resumeStatus, setResumeStatus] = useState<"idle" | "loading" | "available" | "unavailable">("idle");
  const [isCompleteOpen, setIsCompleteOpen] = useState(false);
  const [completionOutcome, setCompletionOutcome] = useState<InterviewCompletionOutcome>("advance");
  const [completionNotes, setCompletionNotes] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [completionError, setCompletionError] = useState<string | null>(null);
  const [completionBranchId, setCompletionBranchId] = useState("");
  const [branches, setBranches] = useState<OfficeBranchOption[]>([]);
  const [requirements, setRequirements] = useState<InterviewRequirementOption[]>([]);
  const [selectedRequirementIds, setSelectedRequirementIds] = useState<string[]>([]);
  const [sendRequirements, setSendRequirements] = useState(false);
  const [requirementsDeadline, setRequirementsDeadline] = useState("");
  const [requirementsNote, setRequirementsNote] = useState("");
  const [completionWarning, setCompletionWarning] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [filter, setFilter] = useState<"upcoming" | "history">("upcoming");
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const isHistory = (item: HRInterviewItem) => {
    const statusKey = String(item.status ?? "").trim().toLowerCase();
    if (["superseded", "completed", "cancelled", "no_show"].includes(statusKey)) {
      return true;
    }
    if (statusKey === "in_progress") {
      return false;
    }
    if (isProposalExpired({ ...item, proposed_slots: Array.isArray(item.proposed_slots) ? item.proposed_slots : null })) {
      return true;
    }
    return false;
  };
  function handleScopeChange(nextScope: "mine" | "all") {
    setScope(nextScope);
    setCurrentPage(1);
    router.replace(`/hr/interviews?scope=${nextScope}`, { scroll: false });
  }

  const getUpcomingBucket = (dateValue?: string | null) => {
    if (!dateValue) return { bucket: 3, time: 0 };
    const d = new Date(dateValue);
    if (Number.isNaN(d.getTime())) return { bucket: 3, time: 0 };
    const phtDate = d.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    const todayPht = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    if (phtDate === todayPht) return { bucket: 0, time: d.getTime() }; // Today first
    if (phtDate > todayPht) return { bucket: 1, time: d.getTime() }; // Future ascending
    return { bucket: 2, time: d.getTime() }; // Overdue unconfirmed underneath
  };

  const visibleSchedules = schedules
    .filter((item) => {
      if (scope === "all" || !currentUserId) return true;
      return item.jobCreatedBy === currentUserId || item.interviewer_id === currentUserId;
    })
    .filter((item) => (filter === "history" ? isHistory(item) : !isHistory(item)))
    .filter((item) => `${item.candidateName} ${item.jobTitle}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      if (filter === "history") {
        return new Date(b.scheduled_at ?? 0).getTime() - new Date(a.scheduled_at ?? 0).getTime();
      }
      const ba = getUpcomingBucket(a.scheduled_at);
      const bb = getUpcomingBucket(b.scheduled_at);
      if (ba.bucket !== bb.bucket) return ba.bucket - bb.bucket;
      if (ba.bucket === 2) return bb.time - ba.time; // Most recent overdue first
      return ba.time - bb.time;
    });
  const selected = visibleSchedules.find((item) => item.id === selectedId) ?? visibleSchedules[0] ?? null;

  useEffect(() => {
    void getOfficeBranches().then((result) => { if (result.success) setBranches(result.data ?? []); });
  }, []);

  useEffect(() => {
    if (!isResumeOpen && !isCompleteOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsResumeOpen(false);
        if (!isPending) setIsCompleteOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isResumeOpen, isCompleteOpen, isPending]);

  useEffect(() => {
    if (!isResumeOpen || !selected?.resumeUrl) return;

    let cancelled = false;
    const resumeUrl = selected.resumeUrl;
    const checkResume = async () => {
      setResumeStatus("loading");
      try {
        const res = await fetch(resumeUrl, { method: "HEAD" });
        if (!cancelled) {
          setResumeStatus(res.ok ? "available" : "unavailable");
        }
      } catch {
        if (!cancelled) {
          setResumeStatus("unavailable");
        }
      }
    };

    void checkResume();
    return () => {
      cancelled = true;
    };
  }, [isResumeOpen, selected?.resumeUrl]);

  useEffect(() => {
    if (!isCompleteOpen || !selected) return;
    void getInterviewRequirements(selected.id).then((result) => {
      if (result.success) {
        setRequirements(result.data ?? []);
        setSelectedRequirementIds((result.data ?? []).filter((item) => item.is_required).map((item) => item.id));
      }
    });
  }, [isCompleteOpen, selected?.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setNotes(selected?.interview_notes ?? "");
      setNotesState("saved");
    });
    return () => window.clearTimeout(timer);
  }, [selected?.id, selected?.interview_notes]);

  useEffect(() => {
    if (!selected || notes === (selected.interview_notes ?? "")) return;
    const timer = window.setTimeout(() => {
      setNotesState("saving");
      startTransition(async () => {
        const result = await updateInterviewNotes(selected.id, notes);
        setNotesState(result.success ? "saved" : "error");
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [notes, selected]);

  const updateStatus = (status: "rejected") => {
    if (!selected) return;
    const formData = new FormData();
    formData.set("application_id", selected.application_id);
    formData.set("status", status);
    startTransition(async () => { await updateApplicationStatus(formData); });
  };

  const submitCompletion = () => {
    if (!selected) return;
    setCompletionError(null);
    setCompletionWarning(null);
    startTransition(async () => {
      const result = await completeInterview({
        interviewId: selected.id,
        outcome: completionOutcome,
        notes: completionNotes,
        rejectionReason,
        meetingType: selected.meeting_type ?? "online",
        officeBranchId: selected.meeting_type === "in_person" || selected.meeting_type === "hybrid" ? (completionBranchId || selected.office_branch_id || null) : null,
        sendRequirements,
        requirementIds: selectedRequirementIds,
        deadline: requirementsDeadline || null,
        note: requirementsNote,
      });
      if (!result.success) {
        setCompletionError(result.error ?? "Could not complete interview");
        return;
      }
      setCompletionWarning(result.warning ?? null);
      setIsCompleteOpen(false);
      setCompletionNotes("");
      setRejectionReason("");
      setCompletionBranchId("");
      router.refresh();
    });
  };

  const roomPath = selected ? `/hr/interviews/${selected.id}/room` : "#";
  const paginatedSchedules = paginateItems(visibleSchedules, currentPage, DEFAULT_PAGE_SIZE);
  const agenda = paginatedSchedules.reduce<Record<string, HRInterviewItem[]>>((groups, item) => {
    const key = getPhtDateGroup(item.scheduled_at);
    groups[key] = [...(groups[key] ?? []), item];
    return groups;
  }, {});

  return (
    <div className="min-h-full w-full min-w-0 px-0 py-0 text-text-main">
      <div className="w-full min-w-0 space-y-5">
        <PageHeroHeader
          eyebrow="Recruitment Workspace"
          title="Daily interview agenda"
          subtitle="Manage scheduled candidate interviews, live rooms, and scorecards"
          actions={
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-indigo-100/80 bg-white/75 p-1.5 shadow-[0_8px_30px_rgb(30,27,75,0.04)] backdrop-blur-md">
              <div className="inline-flex rounded-xl border border-slate-200/80 bg-white p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => handleScopeChange("mine")}
                  className={`rounded-lg px-3 py-1.5 transition-colors ${scope === "mine" ? "bg-[#1E1B4B] text-white" : "text-text-muted hover:text-[#1E1B4B]"}`}
                >
                  My Jobs
                </button>
                <button
                  type="button"
                  onClick={() => handleScopeChange("all")}
                  className={`rounded-lg px-3 py-1.5 transition-colors ${scope === "all" ? "bg-[#1E1B4B] text-white" : "text-text-muted hover:text-[#1E1B4B]"}`}
                >
                  All Company
                </button>
              </div>
              <div className="inline-flex rounded-xl border border-slate-200/80 bg-white p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => { setFilter("upcoming"); setCurrentPage(1); }}
                  className={`rounded-lg px-3 py-1.5 transition-colors ${filter === "upcoming" ? "bg-[#1E1B4B] text-white" : "text-text-muted hover:text-[#1E1B4B]"}`}
                >
                  Upcoming
                </button>
                <button
                  type="button"
                  onClick={() => { setFilter("history"); setCurrentPage(1); }}
                  className={`rounded-lg px-3 py-1.5 transition-colors ${filter === "history" ? "bg-[#1E1B4B] text-white" : "text-text-muted hover:text-[#1E1B4B]"}`}
                >
                  History
                </button>
              </div>
              <input
                value={search}
                onChange={(event) => { setSearch(event.target.value); setCurrentPage(1); }}
                placeholder="Search candidate or job"
                className="rounded-xl border border-indigo-100 bg-white px-3 py-2 text-xs outline-none focus:border-[#1E1B4B]"
              />
              <button
                type="button"
                onClick={() => setIsInviteOpen(true)}
                className="rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-900"
              >
                + Schedule interview
              </button>
            </div>
          }
        />

        <div className="grid items-start min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)]">
          <WorkspaceCard variant="glass" className="flex min-w-0 flex-col overflow-hidden p-3.5 xl:max-h-[calc(100vh-14.5rem)]">
            <div className="flex shrink-0 items-center justify-between px-2 pb-3"><h2 className="text-xs font-bold uppercase tracking-[0.14em] text-text-muted">{filter === "history" ? "History" : "Upcoming"}</h2><span className="rounded-full bg-[#ECEAF9] px-2 py-0.5 text-[10px] font-bold text-[#1E1B4B]">{visibleSchedules.length}</span></div>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-0.5 modern-scrollbar">
              {Object.entries(agenda).map(([date, items]) => <section key={date}><h3 className="px-2 pb-2 text-[11px] font-semibold text-slate-400">{date}</h3><div className="space-y-2">{items.map((item) => <button key={item.id} type="button" onClick={() => setSelectedId(item.id)} className={`w-full rounded-2xl border p-3 text-left transition-colors ${selected?.id === item.id ? "border-[#1E1B4B]/40 bg-[#ECEAF9]/70" : "border-[#1E1B4B]/[0.06] bg-[#F8F9FC] hover:border-[#1E1B4B]/30"}`}><div className="flex items-start justify-between gap-2"><span className="truncate text-xs font-bold text-[#1E1B4B]">{item.candidateName}</span>{isLive(item) && <span className="flex shrink-0 items-center gap-1 text-[9px] font-bold uppercase text-rose-600"><span className="h-1.5 w-1.5 rounded-full bg-rose-500" />Live</span>}</div><p className="mt-1 truncate text-[11px] text-slate-500">{item.jobTitle}</p><div className="mt-1.5 flex flex-wrap items-center justify-between gap-1"><span className="text-[10px] font-semibold text-slate-400">{formatTime(item.scheduled_at)} - {item.scheduled_at ? formatTime(new Date(new Date(item.scheduled_at).getTime() + item.duration_minutes * 60_000).toISOString()) : ""}</span><span className="rounded-md border border-indigo-100 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#1E1B4B]">Owner: {item.ownerName || "HR Team"}</span></div></button>)}</div></section>)}
              {visibleSchedules.length === 0 && <p className="px-2 py-10 text-center text-xs text-text-muted">No interviews in this view.</p>}
            </div>
            {visibleSchedules.length > DEFAULT_PAGE_SIZE && (
              <div className="mt-3 shrink-0 border-t border-[#1E1B4B]/[0.06] pt-3">
                <Pagination
                  currentPage={currentPage}
                  totalItems={visibleSchedules.length}
                  pageSize={DEFAULT_PAGE_SIZE}
                  onPageChange={setCurrentPage}
                  itemLabel="interviews"
                />
              </div>
            )}
          </WorkspaceCard>

          <WorkspaceCard variant="glass" className="min-w-0 p-5 sm:p-6">
            {selected ? <div className="flex flex-col">
              <div className="flex flex-col justify-between gap-3 border-b border-[#1E1B4B]/[0.07] pb-4 sm:flex-row sm:items-start"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className={`h-2 w-2 rounded-full ${isLive(selected) ? "bg-rose-500" : "bg-amber-400"}`} /><span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">{isLive(selected) ? "Live session" : formatInterviewStatus(selected.status, isProposalExpired({ ...selected, proposed_slots: Array.isArray(selected.proposed_slots) ? selected.proposed_slots : null }), selected.interview_type)}</span><span className="rounded-full bg-[#EDE9F9] px-2 py-0.5 text-[10px] font-semibold text-[#1E1B4B]">{selected.meeting_type === "in_person" ? `In-Person · ${selected.branchName ?? "Office"}` : selected.meeting_type === "hybrid" ? "Both (applicant chooses)" : "Online"}</span><span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-[#1E1B4B]">Owner: {selected.ownerName || "HR Team"}</span></div><h2 className="mt-2 text-xl font-bold text-[#1E1B4B]">{selected.jobTitle}</h2><p className="mt-1 text-sm text-slate-500">{selected.candidateName} · {formatDate(selected.scheduled_at)} · {formatTime(selected.scheduled_at)}</p></div><span className="shrink-0 whitespace-nowrap self-start rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">{selected.duration_minutes} min</span></div>
              <div className="my-5 flex flex-col items-center justify-center rounded-2xl border border-[#1E1B4B]/[0.07] bg-[#F8F9FC] px-6 py-7 text-center">
                {(() => {
                  const access = getRoomAccess(selected);
                  if (access.state === "open" && selected.meeting_type !== "in_person") {
                    return (
                      <>
                        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EDE9F9] text-[#1E1B4B]">
                          <Video className="h-5 w-5" />
                        </div>
                        <h3 className="text-base font-bold text-[#1E1B4B]">Ready to begin?</h3>
                        <p className="mt-1 text-xs text-slate-500">Launch the Kayod video room when the candidate is ready to join.</p>
                        <a href={roomPath} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-indigo-900">
                          <Video className="h-3.5 w-3.5" />
                          <span>{selected.status === "in_progress" ? "Join / Re-enter Room" : "Join interview room"}</span>
                        </a>
                      </>
                    );
                  }
                  if (access.state === "too_early") {
                    return (
                      <>
                        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EDE9F9] text-[#1E1B4B]">
                          <Clock className="h-5 w-5" />
                        </div>
                        <h3 className="text-base font-bold text-[#1E1B4B]">Room not open yet</h3>
                        <p className="mt-1 text-xs text-slate-500">Opens at {formatPht(access.opensAt)} PHT.</p>
                        <button type="button" disabled className="mt-4 rounded-xl bg-slate-200/80 px-4 py-2 text-xs font-semibold text-slate-500">Launch unavailable</button>
                      </>
                    );
                  }
                  return (
                    <>
                      <div className={`mb-3 flex h-12 w-12 items-center justify-center rounded-2xl ${selected.status === "completed" ? "bg-emerald-50 text-emerald-600" : "bg-amber-50 text-amber-600"}`}>
                        {selected.status === "completed" ? <CheckCircle2 className="h-5 w-5" /> : <CalendarClock className="h-5 w-5" />}
                      </div>
                      <h3 className="text-base font-bold text-[#1E1B4B]">{selected.status === "completed" ? "Interview completed" : "Interview time has ended"}</h3>
                      <p className="mt-1 text-xs text-slate-500">{selected.status === "completed" ? "This interview is closed." : "Awaiting HR review."}</p>
                    </>
                  );
                })()}
              </div>
              <div className="border-t border-[#1E1B4B]/[0.07] pt-4">
                <UnifiedInterviewNotes
                  interviewId={selected.id}
                  value={notes}
                  onChange={setNotes}
                  status={notesState}
                  rows={4}
                  interviewType={selected.interview_type === "technical_interview" ? "technical_interview" : "hr_interview"}
                  candidateName={selected.candidateName}
                  jobTitle={selected.jobTitle}
                  placeholder="Type or dictate structured interview notes..."
                />
              </div>
              <div className="mt-4 flex justify-end gap-2"><button type="button" disabled={isPending} onClick={() => updateStatus("rejected")} className="rounded-xl border border-rose-200 bg-rose-50 px-5 py-2 text-sm font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50">Reject</button>{selected.status !== "completed" && <button type="button" onClick={() => { setCompletionNotes(notes); setIsCompleteOpen(true); }} className="rounded-xl border border-indigo-200 bg-[#EDE9F9] px-5 py-2 text-sm font-bold text-[#1E1B4B] hover:bg-indigo-100">Confirm Interview Completed</button>}</div>
            </div> : <div className="flex items-center justify-center py-16 text-sm text-slate-500">Select an interview from the agenda.</div>}
          </WorkspaceCard>

          <WorkspaceCard variant="midnight" className="p-5">
            {selected ? <div className="space-y-4"><div><p className="text-[11px] font-bold uppercase tracking-[0.14em] text-indigo-200/80">Candidate summary</p><h2 className="mt-2 text-lg font-bold text-white">{selected.candidateName}</h2><p className="text-xs text-indigo-200/80">{selected.candidateEmail || "Walk-in / External"}</p></div><div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4"><div className="mb-3 flex items-center justify-between"><span className="text-xs font-semibold text-indigo-200">Match score</span><span className="rounded-full bg-white/10 px-2.5 py-0.5 text-sm font-bold text-emerald-300">{selected.matchScore == null ? "Unscored" : `${selected.matchScore}%`}</span></div><div className="h-2 rounded-full bg-white/10"><div className="h-2 rounded-full bg-emerald-400" style={{ width: `${Math.min(100, Math.max(0, selected.matchScore ?? 0))}%` }} /></div><div className="mt-4 space-y-2 text-xs text-indigo-200/80"><div className="flex justify-between"><span>Technical alignment</span><b className="text-white">{selected.technicalAlignment == null ? "—" : `${selected.technicalAlignment}%`}</b></div><div className="flex justify-between"><span>Role fit</span><b className="text-white">{selected.roleFit == null ? "—" : `${selected.roleFit}%`}</b></div></div></div><div className="rounded-2xl border border-white/10 bg-white/[0.06] p-3.5"><p className="text-[10px] font-bold uppercase tracking-[0.12em] text-indigo-200/80">Work setup</p><p className="mt-1 text-sm font-bold text-white">{selected.workSetup || "Not specified"}</p></div><div className="rounded-2xl border border-white/10 bg-white/[0.06] p-3.5"><p className="text-xs font-bold text-white">Resume</p><p className="mt-1 truncate text-[11px] text-indigo-200/80">{selected.resumeTitle || (selected.resumeUrl ? "Candidate resume PDF" : "No resume uploaded")}</p><button type="button" disabled={!selected.resumeUrl} onClick={() => setIsResumeOpen(true)} className="mt-3 w-full rounded-xl bg-white px-3 py-2 text-xs font-semibold text-[#1E1B4B] hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-40">Open PDF Viewer</button></div></div> : <div className="py-12 text-center text-sm text-indigo-200/80">Candidate details appear here.</div>}
          </WorkspaceCard>
        </div>
      </div>
      <ScheduleInterviewDrawer isOpen={isInviteOpen} onClose={() => setIsInviteOpen(false)} applications={applications} interviewers={interviewers} activeJobs={activeJobs} />
      {isResumeOpen && selected && typeof document !== "undefined"
        ? createPortal(
            <div onClick={() => setIsResumeOpen(false)} className="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
              <div onClick={(e) => e.stopPropagation()} className="flex h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
                <div className="flex items-center justify-between border-b p-4">
                  <h2 className="font-bold text-[#1E1B4B]">{selected.candidateName} resume</h2>
                  <button type="button" onClick={() => setIsResumeOpen(false)} className="text-sm font-bold text-slate-500 hover:text-slate-700">Close</button>
                </div>
                {!selected.resumeUrl ? (
                  <div className="flex flex-1 items-center justify-center p-6">
                    <div className="max-w-md rounded-2xl border border-amber-200 bg-amber-50/70 p-6 text-center">
                      <h3 className="text-sm font-semibold text-[#1E1B4B]">Resume PDF Unavailable</h3>
                      <p className="mt-1 text-xs text-slate-600">
                        This candidate has no uploaded resume file or the PDF could not be found in storage.
                      </p>
                    </div>
                  </div>
                ) : resumeStatus === "loading" ? (
                  <div className="flex flex-1 items-center justify-center text-sm text-slate-600">
                    Loading resume preview...
                  </div>
                ) : resumeStatus === "available" ? (
                  <iframe title="Candidate resume" src={selected.resumeUrl} className="min-h-0 flex-1" />
                ) : (
                  <div className="flex flex-1 items-center justify-center p-6">
                    <div className="max-w-md rounded-2xl border border-amber-200 bg-amber-50/70 p-6 text-center">
                      <h3 className="text-sm font-semibold text-[#1E1B4B]">Resume PDF Unavailable</h3>
                      <p className="mt-1 text-xs text-slate-600">
                        This candidate has no uploaded resume file or the PDF could not be found in storage.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
      {completionWarning && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{completionWarning}</p>}
      {isCompleteOpen && selected && typeof document !== "undefined"
        ? createPortal(
            <div onClick={() => { if (!isPending) setIsCompleteOpen(false); }} className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"><div onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl max-h-[calc(100vh-2rem)] flex flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl"><h2 className="text-lg font-bold text-[#1E1B4B]">Complete Interview</h2><div className="mt-4 flex-1 overflow-y-auto space-y-3 pr-1 modern-scrollbar"><p className="text-sm text-slate-600">Meeting type: <b>{selected.meeting_type === "in_person" ? "In-Person" : "Online"}</b></p><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sendRequirements} onChange={(event) => setSendRequirements(event.target.checked)} />Send requirements online to the applicant</label>{sendRequirements && <div className="space-y-2 rounded-lg border border-border p-3"><p className="text-xs font-semibold">Requested documents</p>{requirements.map((requirement) => <label key={requirement.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedRequirementIds.includes(requirement.id)} onChange={(event) => setSelectedRequirementIds((current) => event.target.checked ? [...current, requirement.id] : current.filter((id) => id !== requirement.id))} />{requirement.name}{requirement.is_required ? " (required)" : ""}</label>)}<DatePicker value={requirementsDeadline} onChange={setRequirementsDeadline} placeholder="Requirements deadline" /><textarea value={requirementsNote} onChange={(event) => setRequirementsNote(event.target.value)} placeholder="Note for applicant (optional)" className="min-h-16 w-full rounded-lg border border-border p-2 text-sm" /></div>}{selected.meeting_type === "in_person" && <WorkspaceSelect value={completionBranchId || selected.office_branch_id || ""} onChange={setCompletionBranchId} placeholder="Select office branch" options={branches.map((branch) => ({ value: branch.id, label: branch.name, description: branch.address }))} />}{([["advance", selected.interview_type === "technical_interview" ? "Advance to Offer & Contract" : "Advance to Technical Stage"], ["reject", "Reject"], ["hold", "Keep in Interview stage"]] as const).map(([value, label]) => <label key={value} className="flex items-center gap-3 text-sm"><input type="radio" name="completion-outcome" checked={completionOutcome === value} onChange={() => setCompletionOutcome(value)} />{label}</label>)}<UnifiedInterviewNotes interviewId={selected.id} value={completionNotes} onChange={setCompletionNotes} compact interviewType={selected.interview_type === "technical_interview" ? "technical_interview" : "hr_interview"} candidateName={selected.candidateName} jobTitle={selected.jobTitle} placeholder="Review or edit interview notes before completing..." />{completionOutcome === "reject" && <textarea value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} placeholder="Rejection reason (required)" className="min-h-20 w-full rounded-lg border border-border bg-surface p-3 text-sm outline-none focus:border-violet-400" />}{completionError && <p className="text-sm text-rose-600">{completionError}</p>}</div><div className="mt-5 flex shrink-0 justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" onClick={() => setIsCompleteOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm">Cancel</button><button type="button" disabled={isPending} onClick={submitCompletion} className="rounded-xl bg-[#1E1B4B] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{isPending ? "Saving..." : "Complete Interview"}</button></div></div></div>,
            document.body,
          )
        : null}
    </div>
  );
}
