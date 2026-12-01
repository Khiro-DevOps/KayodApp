"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { getApplicantDashboardData } from "@/app/actions/interviews";
import { formatPhtDate, formatPhtTime } from "@/lib/interview-date";
import { isPastConfirmedInterview, isProposalExpired } from "@/lib/interview-guardrails";
import { formatInterviewStatus, formatInterviewType, formatModality } from "@/lib/interview-labels";
import JoinInterviewButton from "@/components/interviews/JoinInterviewButton";
import PwaHeroBanner from "@/components/pwa/PwaHeroBanner";


type DashboardIdentity = {
  userId: string;
};

type CandidateStats = {
  applications: number;
  interviews: number;
  nextInterviewLabel: string;
  resumes: number;
};

const initialStats: CandidateStats = {
  applications: 0,
  interviews: 0,
  nextInterviewLabel: "—",
  resumes: 0,
};

function getPhtDateKey(dateValue: string | Date | null | undefined): string | null {
  if (!dateValue) return null;
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export interface DashboardInterviewRow {
  id: string;
  applicationId: string;
  interviewType: string;
  jobTitle: string;
  status: string;
  negotiationStatus: string | null;
  scheduledAt: string | null;
  confirmedSlot: string | null;
  updatedAt: string | null;
  durationMinutes: number | null;
  meetingType: string | null;
  meetingLink: string | null;
  selectedSlot: any;
  proposedSlots: any;
  proposalExpiresAt: string | null;
}

export default function ApplicantDashboardView({
  identity,
  displayName,
  hasSeparatedEmployee = false,
}: {
  identity: DashboardIdentity;
  displayName: string;
  hasSeparatedEmployee?: boolean;
}) {
  const [stats, setStats] = useState<CandidateStats>(initialStats);
  const [upcomingInterviews, setUpcomingInterviews] = useState<DashboardInterviewRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    const supabase = createClient();

    const loadDashboard = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const dashRes = await getApplicantDashboardData();

        if (!isMounted) return;
        if (!dashRes.success) {
          setError(dashRes.error ?? "Unable to load applicant dashboard data.");
          return;
        }

        const rawInterviews = (dashRes.interviews ?? []) as any[];

        const mapped: DashboardInterviewRow[] = rawInterviews.map((row) => {
          const job = Array.isArray(row.job) ? row.job[0] : row.job;
          return {
            id: row.id,
            applicationId: row.application_id,
            interviewType: row.interview_type ?? "hr_interview",
            jobTitle: job?.title ?? "Interview Position",
            status: row.status,
            negotiationStatus: row.negotiation_status ?? null,
            scheduledAt: row.confirmed_slot ?? row.scheduled_at,
            confirmedSlot: row.confirmed_slot ?? null,
            updatedAt: row.updated_at ?? null,
            durationMinutes: row.duration_minutes,
            meetingType: row.meeting_type,
            meetingLink: row.meeting_link,
            selectedSlot: row.selected_slot,
            proposedSlots: row.proposed_slots,
            proposalExpiresAt: row.proposal_expires_at ?? null,
          };
        });

        const todayPhtKey = getPhtDateKey(new Date());
        const proposalStatuses = new Set([
          "pending_applicant",
          "awaiting_panelist_schedule",
          "counter_proposed_by_applicant",
          "proposed",
          "pending_selection",
        ]);
        const confirmedStatuses = new Set(["scheduled", "rescheduled", "confirmed"]);

        const activeUpcoming = mapped.filter((item) => {
          const statusKey = String(item.status ?? "").toLowerCase();
          if (statusKey === "superseded" || statusKey === "cancelled" || statusKey === "no_show") {
            return false;
          }

          if (proposalStatuses.has(statusKey)) {
            return !isProposalExpired({
              status: item.status,
              negotiation_status: item.negotiationStatus,
              scheduled_at: item.scheduledAt,
              proposal_expires_at: item.proposalExpiresAt,
              proposed_slots: item.proposedSlots,
            });
          }

          if (statusKey === "completed") {
            const itemDateKey = getPhtDateKey(item.confirmedSlot ?? item.scheduledAt ?? item.updatedAt);
            return Boolean(todayPhtKey && itemDateKey === todayPhtKey);
          }

          if (confirmedStatuses.has(statusKey)) {
            if (!isPastConfirmedInterview({ status: item.status, scheduled_at: item.scheduledAt })) {
              return true;
            }
            const itemDateKey = getPhtDateKey(item.confirmedSlot ?? item.scheduledAt);
            return Boolean(todayPhtKey && itemDateKey === todayPhtKey);
          }

          return false;
        });

        // Sort: upcoming confirmed first, then proposals, then same-day completed
        activeUpcoming.sort((a, b) => {
          const aCompleted = a.status === "completed" ? 1 : 0;
          const bCompleted = b.status === "completed" ? 1 : 0;
          if (aCompleted !== bCompleted) return aCompleted - bCompleted;
          const aTime = a.scheduledAt ? new Date(a.scheduledAt).getTime() : Infinity;
          const bTime = b.scheduledAt ? new Date(b.scheduledAt).getTime() : Infinity;
          return aTime - bTime;
        });

        const proposedCount = activeUpcoming.filter((i) =>
          proposalStatuses.has(String(i.status ?? "").toLowerCase())
        ).length;

        const nearestConfirmed = activeUpcoming.find(
          (i) =>
            confirmedStatuses.has(String(i.status ?? "").toLowerCase()) &&
            i.scheduledAt &&
            !isPastConfirmedInterview({ status: i.status, scheduled_at: i.scheduledAt })
        );
        const nextInterviewLabel = nearestConfirmed?.scheduledAt
          ? `${formatPhtDate(nearestConfirmed.scheduledAt)} · ${formatPhtTime(nearestConfirmed.scheduledAt)}`
          : "—";

        setStats({
          applications: dashRes.activeApplicationsCount,
          interviews: proposedCount,
          nextInterviewLabel,
          resumes: dashRes.resumesCount,
        });

        setUpcomingInterviews(activeUpcoming.slice(0, 6));
      } catch {
        if (isMounted) {
          setError("Unable to load applicant dashboard data.");
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    void loadDashboard();

    return () => {
      isMounted = false;
    };
  }, [identity.userId]);

  return (
    <div className="space-y-6">
      {error ? (
        <div className="mx-auto max-w-[1440px] px-4 pt-4 sm:px-6 lg:px-10">
          <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        </div>
      ) : null}

      <PwaHeroBanner
        eyebrow="Hello,"
        title={displayName}
        subtitle="Find your next opportunity"
      >
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
          <StatCardVision title="Applications" value={stats.applications} />
          <StatCardVision title="Interview pending" value={stats.interviews} />
          <StatCardVision title="Next Interview" value={stats.nextInterviewLabel} />
          <StatCardVision title="Resumes" value={stats.resumes} />
        </div>
      </PwaHeroBanner>

      {/* --- SHARED MAIN CONTENT AREA --- */}
      <div className="mx-auto w-full max-w-[1440px] space-y-6 px-4 sm:px-6 lg:px-10">
        {hasSeparatedEmployee && (
          <div className="flex flex-col gap-3 rounded-3xl border border-indigo-200/80 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5 shadow-xs">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#1C1A4E]">
                Past Employment &amp; Separation Records
              </p>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                Access your Certificate of Employment (COE), Final Pay Statement, and historical payslips in read-only mode.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                href="/employee/offboarding"
                className="rounded-xl bg-[#1C1A4E] px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-950 transition-colors"
              >
                COE &amp; Final Pay
              </Link>
              <Link
                href="/employee/payslips"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-[#1C1A4E] hover:bg-slate-100 transition-colors"
              >
                Historical Payslips
              </Link>
            </div>
          </div>
        )}
        <section className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
          <div className="rounded-[28px] border border-[#E0D9FC] bg-white p-5 shadow-[0_12px_28px_rgba(46,37,102,0.08)] space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6b688d]">Upcoming Interviews</p>
                <h2 className="mt-1 font-[family-name:var(--font-poppins)] text-[20px] font-semibold text-on-background">
                  Scheduled & Proposed Calls
                </h2>
              </div>
              <Link
                href="/applicant/interviews"
                className="text-xs font-semibold text-primary hover:underline"
              >
                View all →
              </Link>
            </div>

            {upcomingInterviews.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#E0D9FC] bg-[#FCFBFF] p-6 text-center text-sm text-outline">
                No upcoming interviews right now.
              </div>
            ) : (
              <div className="space-y-3">
                {upcomingInterviews.map((item) => {
                  const statusKey = String(item.status ?? "").toLowerCase();
                  const isProposal = [
                    "pending_applicant",
                    "awaiting_panelist_schedule",
                    "counter_proposed_by_applicant",
                    "proposed",
                    "pending_selection",
                  ].includes(statusKey);
                  const isCompleted =
                    statusKey === "completed" ||
                    isPastConfirmedInterview({ status: item.status, scheduled_at: item.scheduledAt });
                  const typeLabel = formatInterviewType(item.interviewType);
                  const modeLabel = formatModality(item.meetingType);
                  const statusLabel = isCompleted
                    ? "Completed"
                    : formatInterviewStatus(item.status, false, item.interviewType);
                  const detailHref = item.applicationId
                    ? `/applicant/applications/${encodeURIComponent(item.applicationId)}#interview-section`
                    : "/applicant/interviews";

                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-[#E0D9FC] bg-[#FCFBFF] p-4 space-y-3 transition-colors hover:border-primary/40"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            <span className="rounded-full bg-[#EDE9F9] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">
                              {typeLabel}
                            </span>
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                                isCompleted
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                  : isProposal
                                  ? "border-amber-200 bg-amber-50 text-amber-800"
                                  : "border-indigo-200 bg-indigo-50 text-[#1C1A4E]"
                              }`}
                            >
                              {statusLabel}
                            </span>
                          </div>
                          <Link
                            href={detailHref}
                            className="block truncate text-base font-semibold text-on-background hover:text-primary hover:underline"
                          >
                            {item.jobTitle}
                          </Link>
                          {isProposal ? (
                            <p className="text-xs font-medium text-amber-700 mt-0.5">
                              {statusKey === "awaiting_panelist_schedule"
                                ? "Panelist is finalizing a time slot"
                                : "Action Required · Review proposed time slots"}
                            </p>
                          ) : item.scheduledAt ? (
                            <p className="text-xs text-outline mt-0.5">
                              {formatPhtDate(item.scheduledAt)} at {formatPhtTime(item.scheduledAt)} PHT
                            </p>
                          ) : null}
                        </div>

                        <span className="shrink-0 rounded-full border border-[#E0D9FC] bg-[#F8F6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#5B5784]">
                          {modeLabel}
                        </span>
                      </div>

                      <div className="flex items-center justify-between border-t border-[#E0D9FC]/60 pt-3">
                        <span className="text-xs font-medium text-text-muted">
                          {isCompleted
                            ? "Completed today"
                            : isProposal
                            ? "Tap to view or respond"
                            : `Duration: ${item.durationMinutes || 60} mins`}
                        </span>

                        {isCompleted ? (
                          <Link
                            href={detailHref}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#1C1A4E] hover:bg-slate-50"
                          >
                            <span>View Details</span>
                          </Link>
                        ) : isProposal ? (
                          <Link
                            href={detailHref}
                            className="inline-flex items-center gap-1 rounded-xl bg-[#1C1A4E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#15133D] transition-colors shadow-xs"
                          >
                            <span>Review Proposal</span>
                            <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
                          </Link>
                        ) : (
                          <JoinInterviewButton
                            interviewId={item.id}
                            meetingLink={item.meetingLink}
                            scheduledAt={item.scheduledAt}
                            durationMinutes={item.durationMinutes}
                            status={item.status}
                            meetingType={item.meetingType}
                            selectedSlot={item.selectedSlot}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div className="rounded-[28px] border border-card-border bg-white p-5 shadow-[0_12px_28px_rgba(46,37,102,0.08)]">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6b688d]">Need a shortcut</p>
                  <h2 className="mt-2 font-[family-name:var(--font-poppins)] text-[20px] font-semibold text-on-background">
                    Interviews live inside Applications
                  </h2>
                  <p className="mt-1 text-sm text-outline">
                    Open the applications hub to review your scheduled interview details and the latest status updates.
                  </p>
                </div>
              </div>

              <Link
                href="/applicant/applications"
                className="mt-4 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary/90"
              >
                Open Applications
                <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
              </Link>
            </div>

            <div className="rounded-[28px] border border-card-border bg-white p-5 shadow-[0_12px_28px_rgba(46,37,102,0.08)]">
              <ActivityCard stats={stats} upcomingCount={upcomingInterviews.length} />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function StatCardVision({
  title,
  value,
}: {
  title: string;
  value: number | string;
}) {
  const isText = typeof value === "string";
  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm text-[#1F195E] flex flex-col justify-between">
      <p
        className={`font-bold text-[#4C3A96] mb-2 ${
          isText ? "text-base sm:text-lg leading-snug" : "text-[32px] leading-none"
        }`}
      >
        {value}
      </p>
      <p className="text-sm font-semibold text-[#1F195E]">{title}</p>
    </div>
  );
}

function InfoChip({
  icon,
  label,
  value,
}: {
  icon: string;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-[#E0D9FC] bg-[#FCFBFF] px-4 py-3">
      <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#F0ECFF] text-primary">
        <span className="material-symbols-outlined text-[20px]">{icon}</span>
      </span>
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#6b688d]">{label}</p>
        <p className="text-sm font-semibold text-on-background">{value}</p>
      </div>
    </div>
  );
}

function ActivityCard({
  stats,
  upcomingCount,
}: {
  stats: CandidateStats;
  upcomingCount: number;
}) {
  return (
    <div>
      <div className="mb-5 flex items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6b688d]">Application Journey</p>
          <p className="mt-1 text-sm text-outline">A compact view of where you stand right now.</p>
        </div>
        <span className="rounded-full border border-[#E0D9FC] bg-[#F8F6FF] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#5B5784]">
          Overview
        </span>
      </div>

      <div className="space-y-3">
        <JourneyRow
          href="/applicant/applications"
          label="Applications"
          value={`${stats.applications} active`}
          icon="description"
        />
        <JourneyRow
          href="/applicant/interviews"
          label="Interviews"
          value={`${stats.interviews} pending`}
          icon="event"
        />
        <JourneyRow
          href="/applicant/interviews?tab=upcoming"
          label="Upcoming calls"
          value={`${upcomingCount} scheduled`}
          icon="schedule"
        />
        <JourneyRow
          href="/applicant/resume"
          label="Resume"
          value="Ready to submit"
          icon="upload_file"
        />
      </div>
    </div>
  );
}

function JourneyRow({
  href,
  label,
  value,
  icon,
}: {
  href: string;
  label: string;
  value: string;
  icon: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center justify-between gap-4 rounded-2xl border border-[#E0D9FC] bg-[#FCFBFF] px-4 py-3 cursor-pointer hover:border-purple-300 hover:bg-purple-50/30 transition"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#F0ECFF] text-primary">
          <span className="material-symbols-outlined text-[20px]">{icon}</span>
        </span>
        <div>
          <p className="text-sm font-semibold text-on-background">{label}</p>
          <p className="text-xs text-outline">{value}</p>
        </div>
      </div>
      <span className="material-symbols-outlined text-[18px] text-[#5B5784]">arrow_forward</span>
    </Link>
  );
}