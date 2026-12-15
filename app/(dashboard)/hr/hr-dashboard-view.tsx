"use client";

import Link from "next/link";
import { PageHeroHeader } from "@/components/ui/option-b-surfaces";
import { WorkspaceCard, WorkspaceIconBadge, type WorkspaceIconTone } from "@/components/hr/WorkspaceCard";
import type { HrSubRole } from "@/lib/rbac/permissions";

export type TopCandidateMatch = {
  id: string;
  name: string;
  jobTitle: string;
  avatarUrl: string | null;
  matchScore: number | null;
};

export type PipelineStageCount = {
  key: string;
  label: string;
  count: number;
  tone: WorkspaceIconTone;
};

export type PayrollBlockerItem = {
  id: string;
  kind: "overtime" | "undertime" | "correction";
  employeeName: string;
  dateLabel: string;
  detail: string;
  status: string;
  href: string;
};

export type PayrollRosterItem = {
  id: string;
  name: string;
  role: string;
  workSetupLabel: "Hybrid" | "Onsite" | "WFH";
  monthlyBaseSalary: number;
  periodStatus: "Included in Draft" | "Paid" | "Pending Run";
};

export type PayrollRunSummaryData = {
  periodId: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  status: string;
  payslipCount: number;
  totalGross: number;
  totalNet: number;
};

export type WorkforceHealthMetricItem = {
  percentage: number | null;
  detail: string;
};

export type WorkforceHealthMetrics = {
  scope: { kind: "company" | "department"; label: string };
  overall: number | null;
  trend: Array<{ date: string; value: number }>;
  punctuality: { percentage: number | null; onTime: number; total: number; flagged: number };
  retention: { percentage: number | null; activeHeadcount: number; activeOffboarding: number };
  hiring: { percentage: number | null; accepted: number; issued: number };
  compliance: {
    percentage: number | null;
    openNtes: number;
    overdueNtes: number;
    unresolved: number;
    total: number;
  };
  workModelDistribution?: {
    onsite: number;
    hybrid: number;
    wfh: number;
    remote: number;
  };
  pendingWfhApprovals?: number;
};

function scoreTone(pct: number | null): { text: string; stroke: string; bar: string } {
  if (pct === null) return { text: "text-slate-400", stroke: "#CBD5E1", bar: "bg-slate-300" };
  return { text: "text-[#1E1B4B]", stroke: "#1E1B4B", bar: "bg-[#3730A3]" };
}

function RadialGauge({ value }: { value: number | null }) {
  const radius = 48;
  const circumference = 2 * Math.PI * radius;
  const pct = value ?? 0;
  const tone = scoreTone(value);
  return (
    <div className="relative h-32 w-32 shrink-0">
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90" role="img" aria-label={`Overall index ${value ?? 0} percent`}>
        <circle cx="60" cy="60" r={radius} fill="none" stroke="#E6E4F0" strokeWidth="11" />
        <circle
          cx="60"
          cy="60"
          r={radius}
          fill="none"
          stroke={tone.stroke}
          strokeWidth="11"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - pct / 100)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-bold tabular-nums text-[#1E1B4B]">
          {value !== null ? value : "—"}
          {value !== null ? <span className="text-sm">%</span> : null}
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
          Overall
        </span>
      </div>
    </div>
  );
}

function TrendSparkline({ data }: { data: Array<{ date: string; value: number }> }) {
  if (data.length < 2) {
    return (
      <p className="text-[11px] text-text-muted">
        Not enough attendance history for a trend yet.
      </p>
    );
  }
  const w = 220;
  const h = 44;
  const pad = 3;
  const points = data.map((d, i) => {
    const x = pad + (i / (data.length - 1)) * (w - pad * 2);
    const y = pad + (1 - d.value / 100) * (h - pad * 2);
    return [x, y] as const;
  });
  const line = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${pad},${h - pad} ${line} ${w - pad},${h - pad}`;
  const last = data[data.length - 1];
  const first = data[0];
  const delta = last.value - first.value;
  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="h-11 w-full" preserveAspectRatio="none" role="img" aria-label="30-day punctuality trend">
        <polygon points={area} fill="#1E1B4B" fillOpacity="0.07" />
        <polyline points={line} fill="none" stroke="#1E1B4B" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={points[points.length - 1][0]} cy={points[points.length - 1][1]} r="2.5" fill="#1E1B4B" />
      </svg>
      <div className="mt-1 flex items-center justify-between text-[10px] font-medium text-text-muted">
        <span>30-day punctuality trend</span>
        <span className={delta >= 0 ? "text-emerald-700" : "text-rose-700"}>
          {delta >= 0 ? "▲" : "▼"} {Math.abs(delta)} pts
        </span>
      </div>
    </div>
  );
}

function HealthMetricRow({
  icon,
  tone,
  label,
  value,
  pct,
  detail,
  flag,
}: {
  icon: string;
  tone: WorkspaceIconTone;
  label: string;
  value: string;
  pct: number | null;
  detail: string;
  flag?: React.ReactNode;
}) {
  const t = scoreTone(pct);
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] px-3.5 py-2.5">
      <WorkspaceIconBadge tone={tone} className="h-8 w-8">
        <span className="material-symbols-outlined text-[17px]">{icon}</span>
      </WorkspaceIconBadge>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-xs font-semibold text-[#1E1B4B]">{label}</p>
          <span className={`shrink-0 whitespace-nowrap text-sm font-bold tabular-nums ${t.text}`}>{value}</span>
        </div>
        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white">
          <div
            className={`h-full rounded-full ${t.bar}`}
            style={{ width: `${pct !== null ? Math.max(3, pct) : 0}%` }}
          />
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <p className="text-[11px] text-text-muted">{detail}</p>
          {flag}
        </div>
      </div>
    </div>
  );
}

type HRDashboardViewProps = {
  hrRole: HrSubRole;
  fullName: string;
  roleLabelText: string;
  totalEmployees: number;
  activeJobs: number;
  pendingLeaves: number;
  interviewsToday: number;
  topCandidates: TopCandidateMatch[];
  recruiterMetrics?: {
    myActiveJobs: number;
    totalApplicants: number;
    interviewsToday: number;
    pendingOffers: number;
  };
  pipelineStages?: PipelineStageCount[];
  payrollMetrics?: {
    activePayrollHeadcount: number;
    pendingTimeBlockers: number;
    draftPendingPayslips: number;
    releasedPayslipsThisMonth: number;
  };
  payrollBlockers?: PayrollBlockerItem[];
  payrollRoster?: PayrollRosterItem[];
  payrollRunSummary?: PayrollRunSummaryData | null;
  workforceHealth?: WorkforceHealthMetrics;
};

function KpiCard({
  icon,
  tone = "indigo",
  label,
  value,
  badge,
}: {
  icon: string;
  tone?: WorkspaceIconTone;
  label: string;
  value: string | number;
  badge?: React.ReactNode;
}) {
  return (
    <WorkspaceCard variant="glass" className="p-4">
      <div className="mb-3 flex items-start justify-between gap-2">
        <WorkspaceIconBadge tone={tone}>
          <span className="material-symbols-outlined text-[20px]">{icon}</span>
        </WorkspaceIconBadge>
        {badge}
      </div>
      <WorkspaceCard variant="inset" className="px-4 py-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
          {label}
        </h3>
        <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">{value}</p>
      </WorkspaceCard>
    </WorkspaceCard>
  );
}

function TopCandidatesSpotlight({
  topCandidates,
  subtitle,
}: {
  topCandidates: TopCandidateMatch[];
  subtitle: string;
}) {
  return (
    <WorkspaceCard variant="midnight" className="p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-200">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            AI Match Spotlight
          </span>
          <h2 className="mt-2 text-lg font-bold text-white">Top Candidates</h2>
          <p className="text-xs text-indigo-200/80">{subtitle}</p>
        </div>
        <Link
          href="/hr/applicants"
          className="shrink-0 text-xs font-semibold text-indigo-200 transition-colors hover:text-white hover:underline"
        >
          View Hub →
        </Link>
      </div>

      <div className="space-y-2.5">
        {topCandidates.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/5 p-5 text-center">
            <p className="text-xs text-indigo-200/80">No applications submitted yet.</p>
          </div>
        ) : (
          topCandidates.map((candidate) => (
            <Link
              key={candidate.id}
              href="/hr/applicants"
              className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.06] p-3 transition-colors hover:border-white/25 hover:bg-white/[0.11]"
            >
              {candidate.avatarUrl ? (
                <img
                  alt={candidate.name}
                  className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-white/20"
                  src={candidate.avatarUrl}
                />
              ) : (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-xs font-bold text-white">
                  {candidate.name.charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-white">{candidate.name}</p>
                <p className="truncate text-xs text-indigo-200/80">{candidate.jobTitle}</p>
              </div>
              <span className="shrink-0 whitespace-nowrap rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                {candidate.matchScore !== null ? `${candidate.matchScore}% Match` : "New"}
              </span>
            </Link>
          ))
        )}
      </div>
    </WorkspaceCard>
  );
}

function QuickActionLink({
  href,
  icon,
  tone = "indigo",
  title,
  description,
}: {
  href: string;
  icon: string;
  tone?: WorkspaceIconTone;
  title: string;
  description: string;
}) {
  return (
    <Link href={href} className="block group">
      <WorkspaceCard
        variant="glass"
        className="flex items-center justify-between p-4 transition-all group-hover:border-[#1E1B4B]/25 group-hover:shadow-md"
      >
        <div className="flex items-center gap-3 min-w-0">
          <WorkspaceIconBadge tone={tone}>
            <span className="material-symbols-outlined text-[20px]">{icon}</span>
          </WorkspaceIconBadge>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[#1E1B4B]">{title}</p>
            <p className="truncate text-xs text-text-muted">{description}</p>
          </div>
        </div>
        <span className="material-symbols-outlined shrink-0 text-[18px] text-text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-[#1E1B4B]">
          arrow_forward
        </span>
      </WorkspaceCard>
    </Link>
  );
}

export default function HRDashboardView({
  hrRole,
  fullName,
  totalEmployees,
  activeJobs,
  pendingLeaves,
  interviewsToday,
  topCandidates,
  recruiterMetrics,
  pipelineStages = [],
  payrollMetrics,
  payrollBlockers = [],
  payrollRoster = [],
  payrollRunSummary,
  workforceHealth,
}: HRDashboardViewProps) {
  // ── Recruiter Dashboard ────────────────────────────────────────────────────
  if (hrRole === "recruiter") {
    const metrics = recruiterMetrics ?? {
      myActiveJobs: activeJobs,
      totalApplicants: 0,
      interviewsToday,
      pendingOffers: 0,
    };
    const maxStageCount = Math.max(1, ...pipelineStages.map((s) => s.count));

    return (
      <div className="space-y-6">
        <PageHeroHeader
          eyebrow="TALENT ACQUISITION"
          title="Recruiter Dashboard"
          subtitle={`Welcome back, ${fullName} • Your active job postings, pipeline velocity, and top-matched candidates`}
          actions={
            <Link
              href="/hr/jobs"
              className="flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#1E1B4B] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-indigo-900"
            >
              <span className="material-symbols-outlined text-[20px]">add</span>
              Post New Job
            </Link>
          }
        />

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            icon="work"
            tone="indigo"
            label="My Active Jobs"
            value={metrics.myActiveJobs.toLocaleString()}
          />
          <KpiCard
            icon="layers"
            tone="violet"
            label="Total Applicants"
            value={metrics.totalApplicants.toLocaleString()}
          />
          <KpiCard
            icon="calendar_today"
            tone="emerald"
            label="Interviews Today"
            value={metrics.interviewsToday.toLocaleString()}
          />
          <KpiCard
            icon="description"
            tone="amber"
            label="Pending Offers"
            value={metrics.pendingOffers.toLocaleString()}
          />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <WorkspaceCard variant="glass" className="flex flex-col p-6 lg:col-span-2">
            <div className="mb-5 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#1E1B4B]">Hiring Pipeline Breakdown</h2>
                <p className="text-xs text-text-muted">
                  Live candidate distribution across your job requisitions
                </p>
              </div>
              <Link
                href="/hr/applicants"
                className="text-xs font-semibold text-[#1E1B4B] hover:underline"
              >
                Open ATS Board →
              </Link>
            </div>

            <div className="space-y-3 flex-1">
              {pipelineStages.map((stage) => {
                const pct = Math.round((stage.count / maxStageCount) * 100);
                return (
                  <WorkspaceCard key={stage.key} variant="inset" className="p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-sm font-semibold text-[#1E1B4B]">{stage.label}</span>
                      <span className="text-sm font-bold text-[#1E1B4B]">
                        {stage.count.toLocaleString()}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-white">
                      <div
                        className="h-full rounded-full bg-[#1E1B4B] transition-all"
                        style={{ width: `${stage.count > 0 ? Math.max(8, pct) : 0}%` }}
                      />
                    </div>
                  </WorkspaceCard>
                );
              })}
            </div>
          </WorkspaceCard>

          <div className="space-y-4">
            <TopCandidatesSpotlight
              topCandidates={topCandidates}
              subtitle="Highest-scoring applicants for your jobs"
            />
            <QuickActionLink
              href="/hr/jobs"
              icon="work"
              tone="indigo"
              title="Manage Jobs"
              description="Edit postings, requirements & visibility"
            />
            <QuickActionLink
              href="/hr/interviews"
              icon="event"
              tone="violet"
              title="Schedule Interviews"
              description="Coordinate panels and interview rooms"
            />
          </div>
        </div>
      </div>
    );
  }

  // ── Payroll Officer Dashboard ──────────────────────────────────────────────
  if (hrRole === "payroll_officer") {
    const pMetrics = payrollMetrics ?? {
      activePayrollHeadcount: totalEmployees,
      pendingTimeBlockers: 0,
      draftPendingPayslips: 0,
      releasedPayslipsThisMonth: 0,
    };

    const blockerBadgeStyles: Record<PayrollBlockerItem["kind"], string> = {
      overtime: "bg-amber-50 text-amber-700 border-amber-200",
      undertime: "bg-violet-50 text-violet-700 border-violet-200",
      correction: "bg-rose-50 text-rose-700 border-rose-200",
    };

    const workSetupBadgeStyles: Record<PayrollRosterItem["workSetupLabel"], string> = {
      Hybrid: "bg-amber-50 text-amber-700 border-amber-200",
      Onsite: "bg-indigo-50 text-[#1E1B4B] border-indigo-200",
      WFH: "bg-violet-50 text-violet-700 border-violet-200",
    };

    const periodStatusBadgeStyles: Record<PayrollRosterItem["periodStatus"], string> = {
      Paid: "bg-emerald-50 text-emerald-700 border-emerald-200",
      "Included in Draft": "bg-amber-50 text-amber-700 border-amber-200",
      "Pending Run": "bg-slate-100 text-slate-600 border-slate-200",
    };

    return (
      <div className="space-y-6">
        <PageHeroHeader
          eyebrow="COMPENSATION & TIME"
          title="Payroll Operations"
          subtitle={`Welcome back, ${fullName} • Cut-off blockers, timekeeping approvals, and payslip batches`}
          actions={
            <Link
              href="/hr/payslips"
              className="flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#1E1B4B] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-indigo-900"
            >
              <span className="material-symbols-outlined text-[20px]">payments</span>
              Manage Payslips
            </Link>
          }
        />

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            icon="group"
            tone="indigo"
            label="Active Payroll Headcount"
            value={pMetrics.activePayrollHeadcount.toLocaleString()}
          />
          <KpiCard
            icon="pending_actions"
            tone={pMetrics.pendingTimeBlockers > 0 ? "amber" : "emerald"}
            label="Pending Time/OT Blockers"
            value={pMetrics.pendingTimeBlockers.toLocaleString()}
            badge={
              pMetrics.pendingTimeBlockers > 0 ? (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-700">
                  Needs Review
                </span>
              ) : undefined
            }
          />
          <KpiCard
            icon="receipt_long"
            tone="violet"
            label="Draft / Pending Payslips"
            value={pMetrics.draftPendingPayslips.toLocaleString()}
          />
          <KpiCard
            icon="check_circle"
            tone="emerald"
            label="Released (This Month)"
            value={pMetrics.releasedPayslipsThisMonth.toLocaleString()}
          />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            {/* Compact Pre-Payroll Cut-Off Blockers Strip */}
            {payrollBlockers.length === 0 ? (
              <WorkspaceCard
                variant="glass"
                className="flex flex-wrap items-center justify-between gap-3 border-emerald-200/80 px-5 py-3.5"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                    <span className="material-symbols-outlined text-[18px]">task_alt</span>
                  </span>
                  <p className="text-xs font-semibold text-[#1E1B4B]">
                    All clear for cut-off —{" "}
                    <span className="font-normal text-text-muted">
                      0 pending overtime, undertime, or attendance correction requests
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs font-semibold shrink-0">
                  <Link href="/hr/attendance" className="text-[#1E1B4B] hover:underline">
                    Attendance →
                  </Link>
                  <Link href="/hr/payslips" className="text-[#1E1B4B] hover:underline">
                    Payslips →
                  </Link>
                </div>
              </WorkspaceCard>
            ) : (
              <WorkspaceCard variant="glass" className="border-amber-200/80 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <WorkspaceIconBadge tone="amber" className="h-8 w-8">
                      <span className="material-symbols-outlined text-[18px]">warning</span>
                    </WorkspaceIconBadge>
                    <div>
                      <h2 className="text-sm font-bold text-[#1E1B4B]">
                        Pre-Payroll Cut-Off Blockers ({payrollBlockers.length})
                      </h2>
                      <p className="text-[11px] text-text-muted">
                        Resolve pending timekeeping requests before generating final payslips
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/hr/attendance"
                    className="text-xs font-semibold text-[#1E1B4B] hover:underline"
                  >
                    Open Attendance Queue →
                  </Link>
                </div>

                <div className="space-y-2">
                  {payrollBlockers.map((item) => (
                    <Link key={item.id} href={item.href} className="block group">
                      <WorkspaceCard
                        variant="inset"
                        className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 transition-colors group-hover:border-[#1E1B4B]/20"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-xs font-semibold text-[#1E1B4B]">
                              {item.employeeName}
                            </p>
                            <span
                              className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize ${blockerBadgeStyles[item.kind]}`}
                            >
                              {item.kind}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-text-muted">
                            {item.dateLabel} • {item.detail}
                          </p>
                        </div>
                        <span className="whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1E1B4B] border border-[#1E1B4B]/10">
                          Resolve →
                        </span>
                      </WorkspaceCard>
                    </Link>
                  ))}
                </div>
              </WorkspaceCard>
            )}

            {/* Main Left Card — Active Payroll Roster & Cut-Off Readiness */}
            <WorkspaceCard variant="glass" className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E1B4B]/[0.06] px-6 py-4">
                <div>
                  <h2 className="text-lg font-bold text-[#1E1B4B]">
                    Active Payroll Roster &amp; Cut-Off Readiness
                  </h2>
                  <p className="text-xs text-text-muted">
                    Payroll-eligible employees, base monthly pay, and current pay-period status
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs font-semibold">
                  <Link href="/hr/employees" className="text-[#1E1B4B] hover:underline">
                    Employees →
                  </Link>
                  <Link href="/hr/payslips" className="text-[#1E1B4B] hover:underline">
                    Payslips →
                  </Link>
                </div>
              </div>

              {payrollRoster.length === 0 ? (
                <div className="p-8 text-center text-xs text-text-muted">
                  No active payroll-eligible employees found.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#1E1B4B]/[0.06] bg-[#F8F9FC] text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                      <tr>
                        <th className="px-6 py-3">Employee</th>
                        <th className="px-4 py-3">Work Setup</th>
                        <th className="px-4 py-3 text-right">Monthly Base</th>
                        <th className="px-6 py-3 text-right">Pay-Period Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E1B4B]/[0.06]">
                      {payrollRoster.map((emp) => (
                        <tr key={emp.id} className="hover:bg-[#F8F9FC]/70 transition-colors">
                          <td className="px-6 py-3.5">
                            <p className="font-semibold text-[#1E1B4B]">{emp.name}</p>
                            <p className="text-[11px] text-text-muted">{emp.role}</p>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${workSetupBadgeStyles[emp.workSetupLabel]}`}
                            >
                              {emp.workSetupLabel}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-[#1E1B4B] whitespace-nowrap">
                            ₱{emp.monthlyBaseSalary.toLocaleString()}
                          </td>
                          <td className="px-6 py-3.5 text-right whitespace-nowrap">
                            <span
                              className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${periodStatusBadgeStyles[emp.periodStatus]}`}
                            >
                              {emp.periodStatus}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </WorkspaceCard>
          </div>

          <div className="space-y-4">
            <WorkspaceCard variant="midnight" className="p-5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-200">
                Latest Batch
              </span>
              <h2 className="mt-2 text-lg font-bold text-white">Payroll Run Summary</h2>
              {payrollRunSummary ? (
                <div className="mt-4 space-y-3">
                  <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-3.5">
                    <p className="text-[11px] uppercase tracking-wider text-indigo-200/80">
                      Pay Period
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-white">
                      {payrollRunSummary.periodStart} — {payrollRunSummary.periodEnd}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-xs text-indigo-200">
                      <span>Pay Date: {payrollRunSummary.payDate}</span>
                      <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                        {payrollRunSummary.status.replace(/_/g, " ")}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-3">
                      <p className="text-[10px] uppercase tracking-wider text-indigo-200/80">
                        Payslips
                      </p>
                      <p className="mt-1 text-lg font-bold text-white">
                        {payrollRunSummary.payslipCount}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-3">
                      <p className="text-[10px] uppercase tracking-wider text-indigo-200/80">
                        Total Net
                      </p>
                      <p className="mt-1 text-lg font-bold text-emerald-300">
                        ₱{Math.round(payrollRunSummary.totalNet).toLocaleString()}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-4 rounded-2xl border border-dashed border-white/15 bg-white/5 p-4 text-xs text-indigo-200/80">
                  No payroll periods created yet.
                </div>
              )}

              <Link
                href="/hr/payslips"
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-[#1E1B4B] transition-colors hover:bg-indigo-50"
              >
                Manage Payslips →
              </Link>
            </WorkspaceCard>

            <QuickActionLink
              href="/hr/employees"
              icon="group"
              tone="indigo"
              title="Employee Compensation"
              description="Review base pay, allowances & tax profiles"
            />
            <QuickActionLink
              href="/hr/attendance"
              icon="fact_check"
              tone="amber"
              title="Attendance Logs"
              description="Audit timecards, OT & undertime logs"
            />
          </div>
        </div>
      </div>
    );
  }

  // ── HR Admin & HR Generalist Dashboard ─────────────────────────────────────
  const isAdmin = hrRole === "hr_admin";
  const wh: WorkforceHealthMetrics = workforceHealth ?? {
    scope: { kind: "company", label: "Company-wide" },
    overall: null,
    trend: [],
    punctuality: { percentage: null, onTime: 0, total: 0, flagged: 0 },
    retention: { percentage: null, activeHeadcount: 0, activeOffboarding: 0 },
    hiring: { percentage: null, accepted: 0, issued: 0 },
    compliance: { percentage: null, openNtes: 0, overdueNtes: 0, unresolved: 0, total: 0 },
    workModelDistribution: { onsite: 0, hybrid: 0, wfh: 0, remote: 0 },
    pendingWfhApprovals: 0,
  };
  const dist = wh.workModelDistribution ?? { onsite: 0, hybrid: 0, wfh: 0, remote: 0 };
  const distTotal = dist.onsite + dist.hybrid + dist.wfh + dist.remote;
  const pendingWfhApprovals = wh.pendingWfhApprovals ?? 0;

  return (
    <div className="space-y-6">
      <PageHeroHeader
        eyebrow={isAdmin ? "WORKFORCE OVERVIEW" : "PEOPLE OPERATIONS"}
        title={isAdmin ? "HR Admin Dashboard" : "HR Generalist Dashboard"}
        subtitle={`Welcome back, ${fullName} • ${
          isAdmin
            ? "Org-wide governance across workforce metrics, compliance, and hiring pipelines"
            : "Daily people operations, leave reviews, scheduling, and candidate coordination"
        }`}
        actions={
          <Link
            href="/hr/jobs"
            className="flex items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#1E1B4B] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-indigo-900"
          >
            <span className="material-symbols-outlined text-[20px]">add</span>
            Post New Job
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          icon="group"
          tone="indigo"
          label="Total Employees"
          value={totalEmployees.toLocaleString()}
        />
        <KpiCard
          icon="work"
          tone="violet"
          label="Active Jobs"
          value={activeJobs.toLocaleString()}
        />
        <KpiCard
          icon="event_busy"
          tone={pendingLeaves > 0 ? "amber" : "indigo"}
          label="Pending Leaves"
          value={pendingLeaves.toLocaleString()}
          badge={
            pendingLeaves > 0 ? (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-700">
                Action Needed
              </span>
            ) : undefined
          }
        />
        <KpiCard
          icon="calendar_today"
          tone="emerald"
          label="Interviews Today"
          value={interviewsToday.toLocaleString()}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 items-start">
        <WorkspaceCard variant="glass" className="flex h-fit flex-col p-6 lg:col-span-2">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-[#1E1B4B]">Workforce Health Index</h2>
              <p className="text-xs text-text-muted">
                Punctuality, retention, hiring velocity, and compliance health
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-bold text-[#1E1B4B]">
              <span className="material-symbols-outlined text-[14px]">
                {wh.scope.kind === "department" ? "apartment" : "public"}
              </span>
              {wh.scope.label}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
            {/* Left: radial gauge + 30-day trend */}
            <div className="flex flex-col items-center justify-between gap-3 rounded-2xl border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] p-4 md:col-span-2">
              <RadialGauge value={wh.overall} />
              <TrendSparkline data={wh.trend} />
            </div>

            {/* Right: 4 high-signal metric rows */}
            <div className="flex flex-col gap-2.5 md:col-span-3">
              <HealthMetricRow
                icon="schedule"
                tone="indigo"
                label="Attendance Punctuality (30d)"
                value={wh.punctuality.percentage !== null ? `${wh.punctuality.percentage}%` : "—"}
                pct={wh.punctuality.percentage}
                detail={
                  wh.punctuality.total > 0
                    ? `${wh.punctuality.onTime} on-time of ${wh.punctuality.total} logs`
                    : "No attendance logs in last 30 days"
                }
                flag={
                  wh.punctuality.flagged > 0 ? (
                    <span className="whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                      {wh.punctuality.flagged} late/overbreak flag{wh.punctuality.flagged === 1 ? "" : "s"}
                    </span>
                  ) : null
                }
              />
              <HealthMetricRow
                icon="verified_user"
                tone="indigo"
                label="Active Retention"
                value={wh.retention.percentage !== null ? `${wh.retention.percentage}%` : "—"}
                pct={wh.retention.percentage}
                detail={`${wh.retention.activeHeadcount} active headcount`}
                flag={
                  <span
                    className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      wh.retention.activeOffboarding > 0
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    {wh.retention.activeOffboarding} active offboarding
                  </span>
                }
              />
              <HealthMetricRow
                icon="handshake"
                tone="violet"
                label="Hiring Velocity"
                value={wh.hiring.percentage !== null ? `${wh.hiring.percentage}%` : "—"}
                pct={wh.hiring.percentage}
                detail={
                  wh.hiring.issued > 0
                    ? `${wh.hiring.accepted} accepted of ${wh.hiring.issued} offers`
                    : "No offers issued yet"
                }
              />
              <HealthMetricRow
                icon="gavel"
                tone="indigo"
                label="Compliance / IR Health"
                value={wh.compliance.percentage !== null ? `${wh.compliance.percentage}%` : "—"}
                pct={wh.compliance.percentage}
                detail={`${wh.compliance.openNtes} open NTE${wh.compliance.openNtes === 1 ? "" : "s"} · ${wh.compliance.unresolved} unresolved IR${wh.compliance.unresolved === 1 ? "" : "s"}`}
                flag={
                  wh.compliance.overdueNtes > 0 ? (
                    <span className="whitespace-nowrap rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                      {wh.compliance.overdueNtes} overdue
                    </span>
                  ) : null
                }
              />
            </div>
          </div>

          {/* Live Workforce Snapshot Footer */}
          <div className="mt-4 space-y-3 border-t border-[#1E1B4B]/[0.08] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#1E1B4B]">
                Live Workforce Snapshot
              </span>
              <span className="text-[11px] font-medium text-text-muted">
                Work Model Distribution ({distTotal} active)
              </span>
            </div>

            {distTotal > 0 ? (
              <div className="space-y-2">
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#F1F0FA]">
                  {[
                    { key: "onsite", count: dist.onsite, color: "bg-[#1E1B4B]" },
                    { key: "hybrid", count: dist.hybrid, color: "bg-[#3730A3]" },
                    { key: "wfh", count: dist.wfh, color: "bg-[#6366F1]" },
                    { key: "remote", count: dist.remote, color: "bg-slate-400" },
                  ]
                    .filter((seg) => seg.count > 0)
                    .map((seg) => (
                      <div
                        key={seg.key}
                        className={`h-full ${seg.color}`}
                        style={{ width: `${(seg.count / distTotal) * 100}%` }}
                      />
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#1E1B4B]" />
                    Onsite <strong className="text-[#1E1B4B] tabular-nums">{dist.onsite}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#3730A3]" />
                    Hybrid <strong className="text-[#1E1B4B] tabular-nums">{dist.hybrid}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#6366F1]" />
                    WFH <strong className="text-[#1E1B4B] tabular-nums">{dist.wfh}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-slate-400" />
                    Remote <strong className="text-[#1E1B4B] tabular-nums">{dist.remote}</strong>
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-text-muted">No active employees to distribute yet.</p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Link
                href="/hr/employees"
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                  pendingWfhApprovals > 0
                    ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                    : "border-[#1E1B4B]/10 bg-[#F8F9FC] text-[#1E1B4B] hover:bg-[#ECEAF9]"
                }`}
              >
                <span className="material-symbols-outlined text-[14px]">location_on</span>
                {pendingWfhApprovals} Pending WFH Approval{pendingWfhApprovals === 1 ? "" : "s"}
              </Link>
              <Link
                href="/hr/offboarding"
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                  wh.retention.activeOffboarding > 0
                    ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                    : "border-[#1E1B4B]/10 bg-[#F8F9FC] text-[#1E1B4B] hover:bg-[#ECEAF9]"
                }`}
              >
                <span className="material-symbols-outlined text-[14px]">exit_to_app</span>
                {wh.retention.activeOffboarding} Active Offboarding
              </Link>
              <Link
                href="/hr/incidents"
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                  wh.compliance.openNtes > 0 || wh.compliance.unresolved > 0
                    ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                    : "border-[#1E1B4B]/10 bg-[#F8F9FC] text-[#1E1B4B] hover:bg-[#ECEAF9]"
                }`}
              >
                <span className="material-symbols-outlined text-[14px]">gavel</span>
                {wh.compliance.openNtes} Open NTE{wh.compliance.openNtes === 1 ? "" : "s"} · {wh.compliance.unresolved} IR{wh.compliance.unresolved === 1 ? "" : "s"}
              </Link>
            </div>
          </div>
        </WorkspaceCard>

        <div className="space-y-4">
          <TopCandidatesSpotlight
            topCandidates={topCandidates}
            subtitle="Highest-scoring candidates across all org jobs"
          />
          <QuickActionLink
            href="/hr/leaves"
            icon="event_repeat"
            tone="amber"
            title="Review Leave Requests"
            description={
              pendingLeaves > 0
                ? `${pendingLeaves} pending request${pendingLeaves === 1 ? "" : "s"} awaiting review`
                : "No pending leave requests"
            }
          />
          <QuickActionLink
            href="/hr/schedules"
            icon="calendar_month"
            tone="indigo"
            title="Manage Team Schedules"
            description="Shifts, hybrid days & live status"
          />
        </div>
      </div>
    </div>
  );
}
