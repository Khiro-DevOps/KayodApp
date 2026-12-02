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
  retention: WorkforceHealthMetricItem;
  punctuality: WorkforceHealthMetricItem;
  leaveStability: WorkforceHealthMetricItem;
  offerAcceptance: WorkforceHealthMetricItem;
};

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
  const healthMetrics = [
    {
      key: "retention",
      label: "Active Retention Rate",
      icon: "verified_user",
      tone: "indigo" as WorkspaceIconTone,
      barClass: "bg-[#1E1B4B]",
      data: workforceHealth?.retention ?? { percentage: null, detail: "No employee records yet" },
    },
    {
      key: "punctuality",
      label: "Attendance Punctuality (30d)",
      icon: "schedule",
      tone: "emerald" as WorkspaceIconTone,
      barClass: "bg-emerald-500",
      data: workforceHealth?.punctuality ?? { percentage: null, detail: "No attendance logs yet" },
    },
    {
      key: "leaveStability",
      label: "Schedule & Leave Stability",
      icon: "event_available",
      tone: "violet" as WorkspaceIconTone,
      barClass: "bg-indigo-500",
      data: workforceHealth?.leaveStability ?? { percentage: null, detail: "No leave records yet" },
    },
    {
      key: "offerAcceptance",
      label: "Offer Acceptance Velocity",
      icon: "handshake",
      tone: "amber" as WorkspaceIconTone,
      barClass: "bg-amber-500",
      data: workforceHealth?.offerAcceptance ?? { percentage: null, detail: "No offers issued yet" },
    },
  ];

  const availablePcts = healthMetrics
    .map((m) => m.data.percentage)
    .filter((v): v is number => v !== null);
  const compositeScore =
    availablePcts.length > 0
      ? Math.round(availablePcts.reduce((sum, v) => sum + v, 0) / availablePcts.length)
      : null;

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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <WorkspaceCard variant="glass" className="flex flex-col p-6 lg:col-span-2">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-[#1E1B4B]">Workforce Health Index</h2>
              <p className="text-xs text-text-muted">
                Live operational telemetry from retention, attendance, leave stability, and offer acceptance
              </p>
            </div>
            {compositeScore !== null ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 whitespace-nowrap">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                {compositeScore}% Overall Index
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 flex-1">
            {healthMetrics.map((metric) => {
              const pct = metric.data.percentage;
              return (
                <WorkspaceCard key={metric.key} variant="inset" className="flex flex-col justify-between p-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <WorkspaceIconBadge tone={metric.tone} className="h-9 w-9">
                          <span className="material-symbols-outlined text-[18px]">{metric.icon}</span>
                        </WorkspaceIconBadge>
                        <p className="text-xs font-semibold text-[#1E1B4B] truncate">
                          {metric.label}
                        </p>
                      </div>
                      <span className="text-lg font-bold tabular-nums text-[#1E1B4B] shrink-0">
                        {pct !== null ? `${pct}%` : "—"}
                      </span>
                    </div>

                    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white border border-[#1E1B4B]/[0.06]">
                      <div
                        className={`h-full rounded-full transition-all ${metric.barClass}`}
                        style={{ width: `${pct !== null ? Math.max(4, pct) : 0}%` }}
                      />
                    </div>
                  </div>

                  <p className="mt-2.5 text-[11px] text-text-muted">{metric.data.detail}</p>
                </WorkspaceCard>
              );
            })}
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
