import type { Metadata } from "next";
import { createClient, getCachedEmployee, getCachedProfile, getCachedUser } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Leaves",
};
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import PageContainer from "@/components/ui/page-container";
import type { LeaveRequest, LeaveBalance } from "@/lib/types";
import { LEAVE_STATUS_COLORS } from "@/lib/types";
import Link from "next/link";
import { reviewLeaveRequest, cancelLeaveRequest } from "./actions";
import { SolidSurfaceCard } from "@/components/ui/option-b-surfaces";
import { PortalHeroBanner, PortalHeroStatTile } from "@/components/pwa/PortalHeroBanner";
import { resolveEmployeeSourceOfTruth } from "@/lib/work-arrangement";
import { formatLeaveTypeDisplayLabel } from "@/lib/leave-policy";
import EmployeeLeavesView from "./_components/EmployeeLeavesView";
import { fetchTenantHolidays } from "@/lib/attendance/tenant-holidays-server";
import type { TenantHolidayRecord } from "@/lib/attendance/holiday-resolver";

interface Props {
  searchParams: Promise<{ error?: string; success?: string }>;
}

export default async function LeavesPage({ searchParams }: Props) {
  const [supabase, user, params] = await Promise.all([
    createClient(),
    getCachedUser(),
    searchParams,
  ]);
  if (!user) redirect("/login");

  const [profile, employee] = await Promise.all([
    getCachedProfile(user.id),
    getCachedEmployee(user.id),
  ]);

  const isHRProfile = profile?.role === "hr_manager" || profile?.role === "admin";
  // In the Employee Portal, an HR user with an active employee record uses employee self-service.
  const isHR = isHRProfile && employee?.employment_status !== "active";

  const error = params.error ?? null;
  const success = params.success ?? null;

  let leaveRequests: LeaveRequest[] = [];
  let balances: LeaveBalance[] = [];
  let hasSupervisor = false;
  let ledgerBalances: Array<{
    id: string;
    leave_type: string;
    year: number;
    entitled_days: number;
    used_days: number;
    pending_days: number;
    eligibility: string;
  }> = [];
  let customHolidays: TenantHolidayRecord[] = [];

  if (isHR) {
    const { data } = await supabase
      .from("leave_requests")
      .select("*, employees(id, job_title, profiles(first_name, last_name))")
      .order("filed_at", { ascending: false });
    leaveRequests = (data as LeaveRequest[]) ?? [];
  } else {
    const admin = getAdminClient();
    if (!employee) redirect("/applicant/dashboard");
    hasSupervisor = Boolean(employee.reports_to);

    const currentYear = new Date().getFullYear();
    const [{ data: leaves }, { data: ledger }, { data: bal }, fetchedCustomHolidays] = await Promise.all([
      admin
        .from("leave_requests")
        .select("id, employee_id, leave_type, start_date, end_date, total_days, is_half_day, half_day_period, reason, status, filed_at, reviewed_by, reviewed_at, hr_remarks, review_notes, supervisor_notes, attachment_url, updated_at")
        .eq("employee_id", employee.id)
        .order("filed_at", { ascending: false }),
      admin
        .from("employee_leave_balances")
        .select("id, leave_type, year, entitled_days, used_days, pending_days, eligibility")
        .eq("employee_id", employee.id)
        .eq("year", currentYear)
        .eq("is_active", true),
      supabase
        .from("leave_balances")
        .select("id, employee_id, leave_type, year, total_credits, used_credits, remaining, updated_at")
        .eq("employee_id", employee.id)
        .eq("year", currentYear),
      fetchTenantHolidays(employee.tenant_id, admin),
    ]);
    leaveRequests = (leaves as LeaveRequest[]) ?? [];
    ledgerBalances = (ledger ?? []) as typeof ledgerBalances;
    balances = (bal as LeaveBalance[]) ?? [];
    customHolidays = fetchedCustomHolidays;
  }

  const isPendingStatus = (status: string) =>
    ["pending", "pending_supervisor", "pending_hr"].includes(status);

  const pending = leaveRequests.filter((l) => isPendingStatus(String(l.status)));
  const approved = leaveRequests.filter((l) => l.status === "approved");

  const ledgerAvailable = (row: (typeof ledgerBalances)[number]) =>
    Math.max(
      0,
      Number(row.entitled_days ?? 0) -
      Number(row.used_days ?? 0) -
      Number(row.pending_days ?? 0)
    );

  const totalLeaveCredits =
    ledgerBalances.length > 0
      ? ledgerBalances.reduce((sum, b) => sum + ledgerAvailable(b), 0)
      : balances.reduce((sum, b) => sum + (b.remaining ?? 0), 0);

  const vlRow = ledgerBalances.find((b) => b.leave_type === "VL");
  const slRow = ledgerBalances.find((b) => b.leave_type === "SL");
  const silRow = ledgerBalances.find((b) => b.leave_type === "SIL");

  const vlRemaining = vlRow
    ? ledgerAvailable(vlRow)
    : (balances.find((b) => String(b.leave_type).toLowerCase() === "vacation")?.remaining ?? 0);
  const slRemaining = slRow
    ? ledgerAvailable(slRow)
    : (balances.find((b) => String(b.leave_type).toLowerCase() === "sick")?.remaining ?? 0);
  const silRemaining = silRow ? ledgerAvailable(silRow) : 0;

  return (
    <PageContainer>
      <div className="space-y-6 min-w-0">
        <PortalHeroBanner
          title="Leave Requests"
          subtitle="Track your leave balances and request time off"
          keepBadgeRightOnMobile
          actions={
            !isHR ? (
              <Link
                href="/employee/leaves/new"
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-xl bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#1E1B4B] transition-colors hover:bg-indigo-50"
              >
                <span className="material-symbols-outlined text-[16px]">add</span>
                Request Leave
              </Link>
            ) : undefined
          }
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
            <PortalHeroStatTile
              label="Leave Credits"
              value={`${totalLeaveCredits}d`}
              sublabel={
                silRow && !vlRow && !slRow
                  ? `SIL ${silRemaining}d`
                  : `VL ${vlRemaining}d · SL ${slRemaining}d`
              }
            />
            <PortalHeroStatTile
              label="Pending Requests"
              value={pending.length}
              sublabel="Awaiting HR"
            />
            <PortalHeroStatTile
              label="Approved Requests"
              value={approved.length}
              sublabel="Confirmed"
              className="col-span-2 sm:col-span-1"
            />
          </div>
        </PortalHeroBanner>

        <div className="space-y-5 min-w-0">

          {/* ── Toast banners ── */}
          {error && (
            <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
              <span className="material-symbols-outlined mt-0.5 shrink-0 text-[18px] text-red-500">error</span>
              <p className="text-sm text-red-700">{decodeURIComponent(error)}</p>
            </div>
          )}
          {success && (
            <div className="flex items-start gap-3 rounded-2xl border border-green-200 bg-green-50 px-4 py-3">
              <span className="material-symbols-outlined mt-0.5 shrink-0 text-[18px] text-green-500">check_circle</span>
              <p className="text-sm text-green-700">{decodeURIComponent(success)}</p>
            </div>
          )}

          {/* ── HR: pending banner ── */}
          {isHR && pending.length > 0 && (
            <div className="flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-amber-600">pending_actions</span>
                <p className="text-sm font-medium text-amber-800">
                  {pending.length} request{pending.length > 1 ? "s" : ""} awaiting approval
                </p>
              </div>
              <span className="rounded-full bg-amber-200 px-2.5 py-1 text-xs font-bold text-amber-800">
                {pending.length}
              </span>
            </div>
          )}

          {/* ── Leave list ── */}
          {!isHR ? (
            <EmployeeLeavesView
              leaveRequests={leaveRequests}
              credits={{
                vlRemaining,
                slRemaining,
                silRemaining,
                hasVl: Boolean(vlRow),
                hasSl: Boolean(slRow),
                hasSil: Boolean(silRow),
              }}
              hasSupervisor={hasSupervisor}
              todayPhtIso={new Date().toLocaleDateString("en-CA", {
                timeZone: "Asia/Manila",
              })}
              customHolidays={customHolidays}
            />
          ) : (
            <div className="space-y-3">
              {leaveRequests.length === 0 ? (
                <SolidSurfaceCard className="border-dashed p-8 text-center">
                  <span className="material-symbols-outlined mb-2 text-[32px] text-text-secondary opacity-40">
                    event_note
                  </span>
                  <p className="text-sm font-medium text-[#1E1B4B]">No leave requests yet</p>
                </SolidSurfaceCard>
              ) : (
                leaveRequests.map((leave) => (
                  <LeaveCard key={leave.id} leave={leave} isHR={isHR} />
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </PageContainer>
  );
}

function LeaveCard({ leave, isHR }: { leave: LeaveRequest; isHR: boolean }) {
  const emp = leave.employees as unknown as {
    profiles?: { first_name: string; last_name: string };
    job_title?: string;
  };
  const name = emp?.profiles ? `${emp.profiles.first_name} ${emp.profiles.last_name}` : null;

  const fmt = (d: string) =>
    new Date(d).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });

  return (
    <div className="rounded-2xl border border-[#e6e4f0] bg-white shadow-[0_2px_8px_rgba(39,36,84,0.04)]">
      {/* Top section */}
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {isHR && name && (
              <p className="truncate text-sm font-semibold text-text-primary">{name}</p>
            )}
            {isHR && emp?.job_title && (
              <p className="text-xs text-text-secondary">
                {resolveEmployeeSourceOfTruth({ employee: { job_title: emp.job_title } }).position}
              </p>
            )}
            <p className={`text-sm font-semibold ${isHR ? "mt-1 text-text-secondary" : "text-text-primary"}`}>
              {formatLeaveTypeDisplayLabel(leave.leave_type)}
            </p>
            <p className="mt-0.5 text-xs text-text-secondary">
              {fmt(leave.start_date)} – {fmt(leave.end_date)}
              <span className="mx-1">·</span>
              {leave.total_days} day{leave.total_days !== 1 ? "s" : ""}
            </p>
          </div>
          <span className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] whitespace-normal break-words leading-normal max-w-[50%] text-center ${LEAVE_STATUS_COLORS[leave.status] ?? "bg-amber-100 text-amber-800"}`}>
            {String(leave.status).replace(/_/g, " ")}
          </span>
        </div>

        {/* Reason */}
        {leave.reason && (
          <p className="mt-3 rounded-xl bg-[#f7f6fc] px-3 py-2 text-xs text-text-secondary">
            {leave.reason}
          </p>
        )}

        {/* HR remarks */}
        {leave.hr_remarks && (
          <p className="mt-2 border-l-2 border-[#e6e4f0] pl-3 text-xs italic text-text-secondary">
            HR: {leave.hr_remarks}
          </p>
        )}
      </div>

      {/* HR approve/reject actions */}
      {isHR && ["pending", "pending_hr", "pending_supervisor"].includes(String(leave.status)) && (
        <div className="border-t border-[#e6e4f0] px-4 py-3">
          <form action={reviewLeaveRequest} className="flex gap-2">
            <input type="hidden" name="leave_id" value={leave.id} />
            <input
              type="text"
              name="hr_remarks"
              placeholder="Remarks (optional)"
              className="min-w-0 flex-1 rounded-xl border border-[#e6e4f0] bg-[#f7f6fc] px-3 py-2 text-xs outline-none transition-colors focus:border-primary focus:bg-white"
            />
            <button
              type="submit"
              name="action"
              value="approved"
              className="rounded-xl bg-green-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-green-600"
            >
              Approve
            </button>
            <button
              type="submit"
              name="action"
              value="rejected"
              className="rounded-xl bg-red-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-600"
            >
              Reject
            </button>
          </form>
        </div>
      )}

      {/* Employee cancel button */}
      {!isHR && ["pending", "pending_supervisor", "pending_hr"].includes(String(leave.status)) && (
        <div className="border-t border-[#e6e4f0] px-4 py-3">
          <form action={cancelLeaveRequest}>
            <input type="hidden" name="leave_id" value={leave.id} />
            <button
              type="submit"
              className="w-full rounded-xl border border-[#e6e4f0] py-2 text-xs font-medium text-text-secondary transition-colors hover:bg-[#f7f6fc]"
            >
              Cancel request
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
