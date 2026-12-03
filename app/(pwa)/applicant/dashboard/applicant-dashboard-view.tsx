"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Briefcase, Building2, Calendar, FileText, Sparkles } from "lucide-react";
import { getApplicantDashboardData } from "@/app/actions/interviews";
import { formatPhtDate, formatPhtTime } from "@/lib/interview-date";
import { isPastConfirmedInterview, isProposalExpired } from "@/lib/interview-guardrails";
import { formatInterviewStatus, formatInterviewType, formatModality } from "@/lib/interview-labels";
import JoinInterviewButton from "@/components/interviews/JoinInterviewButton";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { PortalHeroBanner, PortalHeroStatTile } from "@/components/pwa/PortalHeroBanner";
import { MatchScorePill } from "@/components/ui/match-score-pill";

type DashboardIdentity = {
  userId: string;
};

type CandidateStats = {
  applications: number;
  interviews: number;
  nextInterviewLabel: string;
  resumes: number;
};

type TopMatchItem = {
  id: string;
  title: string;
  companyName: string;
  location: string | null;
  workSetup: string | null;
  matchScore: number;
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
  const [topMatches, setTopMatches] = useState<TopMatchItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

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
        setTopMatches(dashRes.topMatches ?? []);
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
    <div className="space-y-6 min-w-0">
      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      ) : null}

      {/* Midnight Indigo Welcome Hero (Flush Mobile Canopy + Rounded Desktop Card) */}
      <PortalHeroBanner
        eyebrow="Hello,"
        title={displayName}
        subtitle="Find your next opportunity"
      >
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
          <PortalHeroStatTile label="Applications" value={stats.applications} />
          <PortalHeroStatTile label="Interview pending" value={stats.interviews} />
          <PortalHeroStatTile label="Next Interview" value={stats.nextInterviewLabel} />
          <PortalHeroStatTile label="Resumes" value={stats.resumes} />
        </div>
      </PortalHeroBanner>

      {hasSeparatedEmployee && (
        <WorkspaceCard variant="glass" className="p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#1E1B4B]">
              Past Employment &amp; Separation Records
            </p>
            <p className="text-xs sm:text-sm text-[#5B5896] mt-0.5">
              Access your Certificate of Employment (COE), Final Pay Statement, and historical payslips in read-only mode.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link
              href="/employee/offboarding"
              className="rounded-xl bg-[#1E1B4B] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#2a2666] transition-colors"
            >
              COE &amp; Final Pay
            </Link>
            <Link
              href="/employee/payslips"
              className="rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3.5 py-2 text-xs font-bold text-[#1E1B4B] hover:bg-white transition-colors"
            >
              Historical Payslips
            </Link>
          </div>
        </WorkspaceCard>
      )}

      {/* Main 2-Column Content Grid */}
      <section className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr] items-start min-w-0">
        {/* Left Column: Scheduled & Proposed Calls + Top AI Job Matches */}
        <div className="space-y-6 min-w-0">
          <WorkspaceCard variant="glass" className="p-4 sm:p-6 space-y-4 min-w-0 overflow-hidden">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <WorkspaceIconBadge tone="indigo">
                  <Calendar className="h-5 w-5" />
                </WorkspaceIconBadge>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#5B5896]">
                    Upcoming Interviews
                  </p>
                  <h2 className="text-lg font-bold text-[#1E1B4B]">
                    Scheduled &amp; Proposed Calls
                  </h2>
                </div>
              </div>
              <Link
                href="/applicant/interviews"
                className="text-xs font-semibold text-[#4F46E5] hover:underline shrink-0"
              >
                View all →
              </Link>
            </div>

            {isLoading ? (
              <WorkspaceCard variant="inset" className="p-6 text-center text-sm text-[#5B5896]">
                Loading interviews...
              </WorkspaceCard>
            ) : upcomingInterviews.length === 0 ? (
              <WorkspaceCard variant="inset" className="p-6 text-center text-sm text-[#5B5896]">
                No upcoming interviews right now.
              </WorkspaceCard>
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
                    <WorkspaceCard
                      key={item.id}
                      variant="inset"
                      className="p-4 space-y-3 transition-colors hover:border-[#1E1B4B]/20"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            <span className="rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1E1B4B]">
                              {typeLabel}
                            </span>
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                                isCompleted
                                  ? "border-indigo-200 bg-[#ECEAF9] text-[#1E1B4B]"
                                  : isProposal
                                  ? "border-amber-200 bg-amber-50 text-amber-800"
                                  : "border-indigo-200 bg-indigo-50 text-[#1E1B4B]"
                              }`}
                            >
                              {statusLabel}
                            </span>
                          </div>
                          <Link
                            href={detailHref}
                            className="block truncate text-base font-semibold text-[#1E1B4B] hover:text-[#4F46E5] hover:underline"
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
                            <p className="text-xs text-[#5B5896] mt-0.5">
                              {formatPhtDate(item.scheduledAt)} at {formatPhtTime(item.scheduledAt)} PHT
                            </p>
                          ) : null}
                        </div>

                        <span className="shrink-0 rounded-full border border-[#1E1B4B]/10 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#5B5896]">
                          {modeLabel}
                        </span>
                      </div>

                      <div className="flex items-center justify-between border-t border-[#1E1B4B]/[0.06] pt-3">
                        <span className="text-xs font-medium text-[#5B5896]">
                          {isCompleted
                            ? "Completed today"
                            : isProposal
                            ? "Tap to view or respond"
                            : `Duration: ${item.durationMinutes || 60} mins`}
                        </span>

                        {isCompleted ? (
                          <Link
                            href={detailHref}
                            className="inline-flex items-center gap-1 rounded-xl border border-[#1E1B4B]/12 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] hover:bg-[#F5F6FB]"
                          >
                            <span>View Details</span>
                          </Link>
                        ) : isProposal ? (
                          <Link
                            href={detailHref}
                            className="inline-flex items-center gap-1 rounded-xl bg-[#1E1B4B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
                          >
                            <span>Review Proposal</span>
                            <ArrowRight className="h-3.5 w-3.5" />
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
                    </WorkspaceCard>
                  );
                })}
              </div>
            )}
          </WorkspaceCard>

          {/* Top AI Job Matches Preview Card */}
          <WorkspaceCard variant="glass" className="p-4 sm:p-6 space-y-4 min-w-0 overflow-hidden">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <WorkspaceIconBadge tone="violet">
                  <Sparkles className="h-5 w-5" />
                </WorkspaceIconBadge>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#5B5896]">
                    AI Recommendations
                  </p>
                  <h2 className="text-lg font-bold text-[#1E1B4B]">
                    Top AI Job Matches
                  </h2>
                </div>
              </div>
              <Link
                href="/applicant/jobs"
                className="text-xs font-semibold text-[#4F46E5] hover:underline shrink-0"
              >
                Browse all →
              </Link>
            </div>

            {stats.resumes === 0 ? (
              <WorkspaceCard variant="inset" className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-bold text-[#1E1B4B]">
                    Unlock Personalized AI Match Scores
                  </p>
                  <p className="text-xs text-[#5B5896]">
                    Upload or create your resume to unlock AI match scores and see top roles tailored to your skills.
                  </p>
                </div>
                <Link
                  href="/applicant/resume"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
                >
                  <span>Create or Upload Resume</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </WorkspaceCard>
            ) : topMatches.length === 0 ? (
              <WorkspaceCard variant="inset" className="p-6 text-center text-sm text-[#5B5896]">
                No open job matches found right now. Check back soon!
              </WorkspaceCard>
            ) : (
              <div className="space-y-2.5">
                {topMatches.map((job) => (
                  <Link
                    key={job.id}
                    href={`/applicant/jobs?jobId=${encodeURIComponent(job.id)}`}
                    className="block rounded-[16px] border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] p-4 transition-all hover:bg-white hover:border-[#1E1B4B]/20"
                  >
                    <div className="flex items-start justify-between gap-3 min-w-0">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-[#1E1B4B]">
                          {job.title}
                        </p>
                        <p className="mt-1 flex items-center gap-1.5 text-xs text-[#5B5896] min-w-0">
                          <Building2 className="h-3.5 w-3.5 shrink-0 text-[#1E1B4B]" />
                          <span className="truncate font-medium">{job.companyName}</span>
                          {job.location ? <span className="truncate">• {job.location}</span> : null}
                        </p>
                      </div>
                      <div className="shrink-0">
                        <MatchScorePill score={job.matchScore} />
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </WorkspaceCard>
        </div>

        {/* Right Column: Shortcut + Application Journey */}
        <div className="space-y-6 min-w-0">
          <WorkspaceCard variant="glass" className="p-4 sm:p-6 min-w-0 overflow-hidden">
            <div className="flex items-start gap-3">
              <WorkspaceIconBadge tone="indigo">
                <Briefcase className="h-5 w-5" />
              </WorkspaceIconBadge>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#5B5896]">
                  Need a shortcut
                </p>
                <h2 className="mt-1 text-lg font-bold text-[#1E1B4B]">
                  Interviews live inside Applications
                </h2>
                <p className="mt-1 text-sm text-[#5B5896]">
                  Open the applications hub to review your scheduled interview details and the latest status updates.
                </p>
              </div>
            </div>

            <Link
              href="/applicant/applications"
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#1E1B4B] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2a2666]"
            >
              <span>Open Applications</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </WorkspaceCard>

          <WorkspaceCard variant="glass" className="p-5 sm:p-6">
            <ActivityCard stats={stats} upcomingCount={upcomingInterviews.length} />
          </WorkspaceCard>
        </div>
      </section>
    </div>
  );
}

function HeroStatTile({
  title,
  value,
}: {
  title: string;
  value: number | string;
}) {
  const isText = typeof value === "string";
  return (
    <div className="rounded-2xl bg-white/[0.08] border border-white/12 p-4 text-white flex flex-col justify-between backdrop-blur-sm">
      <p
        className={`font-bold text-white mb-1.5 ${
          isText ? "text-sm sm:text-base leading-snug" : "text-2xl sm:text-[30px] leading-none"
        }`}
      >
        {value}
      </p>
      <p className="text-xs font-medium text-indigo-200">{title}</p>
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
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#5B5896]">
            Application Journey
          </p>
          <p className="mt-1 text-sm text-[#5B5896]">
            A compact view of where you stand right now.
          </p>
        </div>
        <span className="rounded-full border border-[#1E1B4B]/10 bg-[#ECEAF9] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#1E1B4B]">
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
          value={stats.resumes > 0 ? "Ready to submit" : "Upload or create"}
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
      className="flex items-center justify-between gap-4 rounded-[16px] border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] px-4 py-3 cursor-pointer hover:border-[#1E1B4B]/20 hover:bg-white transition"
    >
      <div className="flex items-center gap-3 min-w-0">
        <WorkspaceIconBadge tone="indigo">
          <span className="material-symbols-outlined text-[20px]">{icon}</span>
        </WorkspaceIconBadge>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#1E1B4B] truncate">{label}</p>
          <p className="text-xs text-[#5B5896] truncate">{value}</p>
        </div>
      </div>
      <ArrowRight className="h-4 w-4 text-[#5B5896]" />
    </Link>
  );
}
