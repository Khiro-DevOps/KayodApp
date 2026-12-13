import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Dashboard",
};
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Palmtree, Banknote, CheckCircle2, ClipboardCheck, ShieldAlert } from "lucide-react";
import { getNteCountdown } from "@/lib/incident-reports";

import { getEmployeeOnboardingProgress } from "@/app/actions/onboarding-documents";
import { createClient, getCachedEmployee, getCachedProfile, getCachedUser } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import PageContainer from "@/components/ui/page-container";
import { CardHeader } from "@/components/ui/CardHeader";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { PortalHeroBanner, PortalHeroStatTile } from "@/components/pwa/PortalHeroBanner";
import type { LeaveBalance, LeaveRequest, Payslip, TimeLog } from "@/lib/types";
import { LEAVE_STATUS_COLORS, PAYROLL_STATUS_COLORS } from "@/lib/types";

type EmployeePayslip = Payslip & {
  payroll_periods?: {
    period_start: string;
    period_end: string;
    pay_date: string;
    status: string;
  } | null;
};

function formatPeso(amount: number) {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatShortDate(value: string) {
  return new Date(value).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
  });
}

function formatLongDate(value: string) {
  return new Date(value).toLocaleDateString("en-PH", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export default async function EmployeeDashboardPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const showWelcome = resolvedSearchParams.welcome === "1";
  const [supabase, user] = await Promise.all([createClient(), getCachedUser()]);

  if (!user) redirect("/login");

  const admin = getAdminClient();

  const [profile, cachedEmployee] = await Promise.all([
    getCachedProfile(user.id),
    getCachedEmployee(user.id),
  ]);

  const employee =
    cachedEmployee && cachedEmployee.employment_status === "active"
      ? cachedEmployee
      : null;

  if (profile && profile.role !== "employee" && !employee) {
    if (cachedEmployee?.employment_status !== "separated") {
      redirect("/applicant/dashboard");
    }
  }

  if (!employee) {
    const separatedEmp =
      cachedEmployee && cachedEmployee.employment_status === "separated"
        ? { id: cachedEmployee.id, end_date: cachedEmployee.end_date ?? null }
        : null;

    if (separatedEmp) {
      return (
        <PageContainer>
          <div className="mx-auto max-w-2xl px-4 py-8 space-y-4">
            <div className="rounded-3xl bg-[#1C1A4E] p-6 text-white shadow-lg">
              <h1 className="text-xl font-extrabold">Post-Employment Read-Only Portal</h1>
              <p className="mt-1.5 text-sm text-indigo-100">
                Your employment has concluded
                {separatedEmp.end_date ? ` (Effective ${separatedEmp.end_date})` : ""}. Active
                timekeeping and leave filing are disabled, while your Final Pay, Certificate of
                Employment, and historical payslips remain accessible.
              </p>
              <div className="mt-5 flex flex-wrap gap-2.5">
                <Link
                  href="/employee/offboarding"
                  className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-[#1C1A4E]"
                >
                  COE & Final Pay Portal
                </Link>
                <Link
                  href="/employee/payslips"
                  className="rounded-xl border border-white/30 px-4 py-2 text-xs font-bold text-white"
                >
                  Historical Payslips
                </Link>
              </div>
            </div>
          </div>
        </PageContainer>
      );
    }

    return (
      <PageContainer>
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
          <h1 className="text-lg font-semibold">Employee profile unavailable</h1>
          <p className="mt-2 text-sm">
            Your employee profile is not active yet. Please contact HR for assistance.
          </p>
        </div>
      </PageContainer>
    );
  }

  const todayPhtStr = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });
  const currentYear =
    Number.parseInt(todayPhtStr.slice(0, 4), 10) || new Date().getFullYear();
  const [
    ledgerBalanceResult,
    balanceResult,
    payslipResult,
    leaveResult,
    timeLogResult,
    onboardingResult,
    openNteResult,
  ] = await Promise.all([
    admin
      .from("employee_leave_balances")
      .select("id, leave_type, year, entitled_days, used_days, pending_days, eligibility, is_active")
      .eq("employee_id", employee.id)
      .eq("year", currentYear)
      .eq("is_active", true),
    supabase
      .from("leave_balances")
      .select("id, leave_type, year, total_credits, used_credits, remaining, updated_at")
      .eq("employee_id", employee.id)
      .order("year", { ascending: false })
      .returns<LeaveBalance[]>(),
    supabase
      .from("payslips")
      .select(
        "id, employee_id, basic_pay, gross_pay, net_pay, total_deductions, status, created_at, payroll_periods(period_start, period_end, pay_date, status)"
      )
      .eq("employee_id", employee.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("leave_requests")
      .select("id, leave_type, status, start_date, end_date, total_days, filed_at")
      .eq("employee_id", employee.id)
      .order("filed_at", { ascending: false })
      .limit(3)
      .returns<LeaveRequest[]>(),
    supabase
      .from("time_logs")
      .select("id, punch_type, punched_at, total_hours")
      .eq("employee_id", employee.id)
      .order("punched_at", { ascending: false })
      .limit(3)
      .returns<TimeLog[]>(),
    getEmployeeOnboardingProgress(employee.id),
    admin
      .from("incident_reports")
      .select("id, case_number, offense_category, nte_deadline_at")
      .eq("employee_id", employee.id)
      .eq("status", "nte_issued")
      .order("nte_deadline_at", { ascending: true })
      .limit(1)
      .maybeSingle<{
        id: string;
        case_number: string;
        offense_category: string;
        nte_deadline_at: string | null;
      }>(),
  ]);

  const onboardingProgress = onboardingResult.success ? onboardingResult.data ?? null : null;

  const ledgerBalances = (ledgerBalanceResult.data ?? []) as Array<{
    id: string;
    leave_type: string;
    year: number;
    entitled_days: number;
    used_days: number;
    pending_days: number;
    eligibility: string;
  }>;
  const balances = balanceResult.data ?? [];
  const rawLatestPayslip = (payslipResult.data as EmployeePayslip | null) ?? null;
  const recentLeaves = leaveResult.data ?? [];
  const recentTimeLogs = timeLogResult.data ?? [];

  const employeeStartDate =
    typeof employee.start_date === "string" && employee.start_date.trim()
      ? employee.start_date.slice(0, 10)
      : null;
  const isBeforeStartDate = Boolean(employeeStartDate && todayPhtStr < employeeStartDate);

  const hasIssuedPayslip = Boolean(
    !isBeforeStartDate &&
      rawLatestPayslip &&
      rawLatestPayslip.payroll_periods &&
      Number(rawLatestPayslip.net_pay ?? 0) > 0
  );
  const latestPayslip = hasIssuedPayslip ? rawLatestPayslip : null;

  const leaveBreakdown =
    ledgerBalances.length > 0
      ? ledgerBalances.map((row) => ({
          id: row.id,
          label: row.leave_type.replace(/_/g, " "),
          remaining: Math.max(
            0,
            Number(row.entitled_days ?? 0) -
              Number(row.used_days ?? 0) -
              Number(row.pending_days ?? 0)
          ),
        }))
      : balances.map((balance) => ({
          id: balance.id,
          label: balance.leave_type.replace(/_/g, " "),
          remaining: Number(balance.remaining ?? 0),
        }));

  const totalLeaveRemaining = leaveBreakdown.reduce((sum, item) => sum + item.remaining, 0);
  const latestTimeLog = recentTimeLogs[0] ?? null;
  const firstName = profile?.first_name || "there";
  const todayLabel = formatLongDate(new Date().toISOString());

  return (
    <PageContainer>
      <div className="space-y-6 min-w-0">
        <PortalHeroBanner
          eyebrow="Welcome back,"
          title={`Hello, ${firstName}`}
          subtitle={todayLabel}
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
            <PortalHeroStatTile label="Leave Credits" value={`${totalLeaveRemaining}d`} />
            <PortalHeroStatTile label="Recent Logs" value={recentTimeLogs.length} />
            <PortalHeroStatTile
              label="Latest Net Pay"
              value={latestPayslip ? `₱${Number(latestPayslip.net_pay).toLocaleString("en-PH")}` : "—"}
            />
            <PortalHeroStatTile
              label="Last Activity"
              value={latestTimeLog ? latestTimeLog.punch_type.replace(/_/g, " ") : "No logs yet"}
            />
          </div>
        </PortalHeroBanner>

        {openNteResult.data && (() => {
          const openNte = openNteResult.data;
          const countdown = getNteCountdown(openNte.nte_deadline_at);
          return (
            <div className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-amber-950 shadow-sm sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1E1B4B] text-amber-300">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#1E1B4B]">
                    Action Required · Notice to Explain ({openNte.case_number})
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {openNte.offense_category} — {countdown.label}
                  </p>
                </div>
              </div>
              <Link
                href={`/employee/notices?case=${openNte.id}`}
                className="inline-flex shrink-0 items-center justify-center rounded-xl bg-[#1E1B4B] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#2d2b68]"
              >
                Respond Now
              </Link>
            </div>
          );
        })()}

        {showWelcome && (
          <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm font-medium text-emerald-900 shadow-sm">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
            <span>Welcome to the team! Your employee workspace is now active.</span>
          </div>
        )}

        {onboardingProgress && onboardingProgress.totalRequirements > 0 && (
          <SurfaceCard>
            <CardHeader
              icon={
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <ClipboardCheck className="h-5 w-5" />
                </div>
              }
              title="Pre-Employment Requirements"
              subtitle={
                <span className="text-xs font-medium text-slate-600">
                  <strong className="font-semibold text-[#1E1B4B]">
                    {onboardingProgress.approvedCount}/{onboardingProgress.totalRequirements} verified
                  </strong>{" "}
                  ({onboardingProgress.counts.submitted} submitted · {onboardingProgress.counts.pending + onboardingProgress.counts.rejected} remaining)
                </span>
              }
              action={
                <Link
                  href="/employee/onboarding"
                  className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-[#1E1B4B] px-4 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#2A2375] active:scale-[0.98]"
                >
                  {onboardingProgress.approvedCount < onboardingProgress.totalRequirements
                    ? "Complete Checklist"
                    : "View Checklist"}
                </Link>
              }
            />

            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[#e9e5ff]">
              <div
                className="h-full rounded-full bg-[#1E1B4B] transition-all duration-300"
                style={{ width: `${onboardingProgress.completionPercentage}%` }}
              />
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {onboardingProgress.items.slice(0, 4).map((item) => {
                const badge =
                  item.status === "approved"
                    ? { label: "Verified", className: "bg-emerald-50 text-emerald-700 border-emerald-200" }
                    : item.status === "submitted"
                      ? { label: "Submitted", className: "bg-sky-50 text-sky-700 border-sky-200" }
                      : item.status === "rejected"
                        ? { label: "Action Required", className: "bg-red-50 text-red-700 border-red-200" }
                        : { label: "Missing", className: "bg-amber-50 text-amber-700 border-amber-200" };

                return (
                  <div
                    key={item.requirement.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#e6e4f0] bg-[#fbfaff] px-3 py-2.5 min-w-0"
                  >
                    <span className="truncate text-xs sm:text-sm font-medium text-text-primary min-w-0 flex-1">
                      {item.requirement.document_name}
                    </span>
                    <span
                      className={`whitespace-nowrap shrink-0 inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </SurfaceCard>
        )}

        <section className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6 min-w-0 items-start">
          {/* Left Column: Leave Balance + Payslip, then Quick Actions */}
          <div className="lg:col-span-7 space-y-4 lg:space-y-6 min-w-0">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:gap-5 items-stretch min-w-0">
              {/* Leave Balance Card */}
              <SurfaceCard className="h-full flex flex-col justify-between border-t-2 border-t-[#1E1B4B]">
                <div className="space-y-4">
                  <CardHeader
                    icon={
                      <WorkspaceIconBadge tone="indigo" className="h-9 w-9">
                        <Palmtree className="w-4 h-4" />
                      </WorkspaceIconBadge>
                    }
                    title="Leave Balance"
                    subtitle={
                      leaveBreakdown.length > 0
                        ? `${leaveBreakdown.length} active type${leaveBreakdown.length === 1 ? "" : "s"}`
                        : "Annual entitlement"
                    }
                    action={
                      <Link
                        href="/employee/leaves"
                        className="inline-flex items-center whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold text-[#5B5896] transition-colors hover:bg-[#ECEAF9]/70 hover:text-[#1E1B4B]"
                      >
                        View Leaves →
                      </Link>
                    }
                  />

                  <div className="rounded-2xl border border-[#e6e4f0] bg-[#F8F9FC] px-4 py-3.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1E1B4B] tabular-nums">
                        {totalLeaveRemaining}
                        <span className="ml-1.5 text-sm font-semibold text-slate-500">
                          {totalLeaveRemaining === 1 ? "day" : "days"}
                        </span>
                      </p>
                      <span className="whitespace-nowrap shrink-0 inline-flex items-center rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E1B4B]">
                        Available
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Remaining paid leave credits for {currentYear}
                    </p>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap gap-1.5">
                  {leaveBreakdown.length > 0 ? (
                    leaveBreakdown.map((item) => (
                      <span
                        key={item.id}
                        className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-full border border-[#e6e4f0] bg-white px-2.5 py-1 text-xs font-medium text-slate-600"
                      >
                        <span className="capitalize">{item.label}</span>
                        <span className="font-bold text-[#1E1B4B] tabular-nums">{item.remaining}d</span>
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-500">
                      No leave balance record available yet.
                    </span>
                  )}
                </div>
              </SurfaceCard>

              {/* Payslip Card */}
              <SurfaceCard className="h-full flex flex-col justify-between border-t-2 border-t-emerald-500">
                <div className="space-y-4">
                  <CardHeader
                    icon={
                      <WorkspaceIconBadge tone="emerald" className="h-9 w-9">
                        <Banknote className="w-4 h-4" />
                      </WorkspaceIconBadge>
                    }
                    title="Latest Payslip"
                    subtitle={
                      latestPayslip?.payroll_periods
                        ? `${formatShortDate(latestPayslip.payroll_periods.period_start)} – ${formatShortDate(latestPayslip.payroll_periods.period_end)}`
                        : "Payroll statement"
                    }
                    action={
                      <Link
                        href="/employee/payslips"
                        className="inline-flex items-center whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold text-[#5B5896] transition-colors hover:bg-[#ECEAF9]/70 hover:text-[#1E1B4B]"
                      >
                        View Payslips →
                      </Link>
                    }
                  />

                  {latestPayslip?.payroll_periods ? (
                    <div className="rounded-2xl border border-[#e6e4f0] bg-[#F8F9FC] px-4 py-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                            Net Pay
                          </p>
                          <p className="mt-0.5 text-2xl sm:text-3xl font-bold tracking-tight text-[#1E1B4B] tabular-nums">
                            {formatPeso(Number(latestPayslip.net_pay))}
                          </p>
                        </div>
                        <span
                          className={`whitespace-nowrap shrink-0 inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${PAYROLL_STATUS_COLORS[latestPayslip.status]}`}
                        >
                          {latestPayslip.status.replace(/_/g, " ")}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Pay date: <span className="font-semibold text-slate-700">{formatShortDate(latestPayslip.payroll_periods.pay_date)}</span>
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-dashed border-[#e6e4f0] bg-[#F8F9FC] px-4 py-5 text-center space-y-1">
                      <p className="text-sm font-semibold text-[#1E1B4B]">
                        No payslips issued yet
                      </p>
                      <p className="text-xs text-slate-500">
                        Your pay statements will appear here once payroll is processed.
                      </p>
                    </div>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="truncate">
                    {latestPayslip?.payroll_periods
                      ? "Verified payroll record"
                      : isBeforeStartDate && employeeStartDate
                        ? `Starts ${formatShortDate(employeeStartDate)}`
                        : "Awaiting first pay run"}
                  </span>
                  {latestPayslip?.payroll_periods ? (
                    <span className="shrink-0 font-semibold text-emerald-700">Issued</span>
                  ) : null}
                </div>
              </SurfaceCard>
            </div>

            <SurfaceCard>
              <CardHeader
                title="Quick Actions"
                subtitle="Move straight to the most common employee tasks."
              />

              <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <ActionTile href="/employee/leaves/new" icon="event_available" title="File leave" subtitle="Start a request" />
                <ActionTile href="/employee/payslips" icon="payments" title="View payslip" subtitle="My statements" />
                <ActionTile href="/employee/profile" icon="person" title="My profile" subtitle="Update details" />
                <ActionTile
                  href="/employee/schedule"
                  icon="history"
                  title="Time history"
                  subtitle={latestTimeLog ? `${latestTimeLog.punch_type === "in" ? "Clocked in" : "Clocked out"} ${new Date(latestTimeLog.punched_at).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })}` : "Attendance view"}
                />
              </div>
            </SurfaceCard>
          </div>

          {/* Right Column: Recent Activity & Need Help */}
          <div className="lg:col-span-5 space-y-4 lg:space-y-6 min-w-0">
            <SurfaceCard>
              <CardHeader
                title="Recent Activity"
                subtitle="Latest leave requests from your record."
                action={
                  <Link
                    href="/employee/leaves"
                    className="inline-flex items-center whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold text-[#5B5896] transition-colors hover:bg-[#ECEAF9]/70 hover:text-[#1E1B4B]"
                  >
                    View all →
                  </Link>
                }
              />

              <div className="mt-4 space-y-2.5">
                {recentLeaves.length > 0 ? (
                  recentLeaves.map((leave) => (
                    <div
                      key={leave.id}
                      className="flex items-start justify-between gap-3 rounded-2xl border border-[#e6e4f0] bg-[#F8F9FC] px-3.5 py-3 min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-text-primary capitalize">
                          {leave.leave_type.replace("_", " ")} leave
                        </p>
                        <p className="mt-0.5 text-xs text-text-secondary">
                          {formatShortDate(leave.start_date)} to {formatShortDate(leave.end_date)} · {leave.total_days} day{leave.total_days !== 1 ? "s" : ""}
                        </p>
                      </div>
                      <span className={`whitespace-nowrap shrink-0 inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${LEAVE_STATUS_COLORS[leave.status]}`}>
                        {leave.status}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="rounded-2xl border border-dashed border-[#e6e4f0] bg-[#F8F9FC] px-4 py-6 text-center text-xs text-text-secondary">
                    No leave requests yet.
                  </div>
                )}
              </div>
            </SurfaceCard>

            <SurfaceCard>
              <CardHeader
                title="Need Help"
                action={
                  <Link
                    href="/employee/profile"
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#1E1B4B] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2A2375] transition-colors"
                  >
                    Open Profile →
                  </Link>
                }
              />
              <p className="mt-3 text-xs sm:text-sm leading-relaxed text-text-secondary">
                If a leave balance or payslip looks wrong, review the relevant record first and contact HR from your profile if you still need help.
              </p>
            </SurfaceCard>
          </div>
        </section>
      </div>
    </PageContainer>
  );
}

function SurfaceCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <WorkspaceCard variant="glass" className={`p-4 sm:p-5 lg:p-6 min-w-0 ${className}`}>{children}</WorkspaceCard>;
}

function ActionTile({
  href,
  icon,
  title,
  subtitle,
}: {
  href: string;
  icon: string;
  title: string;
  subtitle: string;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col justify-between rounded-3xl border border-[#e6e4f0] bg-[#fbfaff] p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#cfcaf8] hover:bg-white"
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E9E5FF] text-[#2d2b68] transition-transform group-hover:scale-105">
        <span className="material-symbols-outlined text-[22px]">{icon}</span>
      </span>
      <div className="mt-4 space-y-1">
        <p className="text-sm font-semibold text-text-primary">{title}</p>
        <p className="text-xs text-text-secondary">{subtitle}</p>
      </div>
    </Link>
  );
}
