import type { Metadata } from "next";
import { getAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "Leaves",
};
import { reviewLeaveRequest } from "@/app/(pwa)/employee/leaves/actions";
import { requireHrPermission } from "@/lib/rbac/server";
import { getJobPostingPositionsByProfileIds } from "@/lib/employee-position-server";
import { resolveEmployeeSourceOfTruth } from "@/lib/work-arrangement";
import { formatLeaveTypeDisplayLabel, toDbLeaveTypeEnum } from "@/lib/leave-policy";
import { PageHeroHeader } from "@/components/ui/option-b-surfaces";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";

type LeaveRequestWithEmployee = {
  id: string;
  employee_id: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  total_days: number;
  reason: string | null;
  status: "pending" | "pending_supervisor" | "pending_hr" | "approved" | "rejected" | "cancelled";
  hr_remarks: string | null;
  supervisor_remarks?: string | null;
  supervisor_action_at?: string | null;
  requires_document_verification?: boolean | null;
  filed_at?: string;
  created_at?: string;
  employees: {
    profile_id?: string | null;
    job_title: string | null;
    profiles: {
      first_name: string | null;
      last_name: string | null;
      avatar_url: string | null;
    } | null;
  } | null;
};

const LEAVE_TYPE_BADGES: Record<string, string> = {
  vacation:    "bg-primary-light text-primary-dark border-primary/20",
  sick:        "bg-error-bg text-error border-error/20",
  sil:         "bg-indigo-50 text-indigo-700 border-indigo-200",
  emergency:   "bg-warning-bg text-warning border-warning/20",
  maternity:   "bg-primary-light text-primary-dark border-primary/20",
  paternity:   "bg-primary-light text-primary-dark border-primary/20",
  solo_parent: "bg-purple-50 text-purple-700 border-purple-200",
  vawc:        "bg-rose-50 text-rose-700 border-rose-200",
  magna_carta: "bg-purple-50 text-purple-700 border-purple-200",
  unpaid:      "bg-surface-bg text-text-muted border-border",
};

export default async function HRLeavesPage({
  searchParams,
}: {
  searchParams?: Promise<{ error?: string }>;
}) {
  const resolvedParams = searchParams ? await searchParams : {};
  const actionError = resolvedParams?.error ?? null;
  const ctx = await requireHrPermission("leaves:view");

  const admin = getAdminClient();
  const { data: initialRequests, error: requestsError } = await admin
    .from("leave_requests")
    .select("*")
    .order("filed_at", { ascending: false });

  let requests = initialRequests;
  if (requestsError) {
    const fallback = await admin.from("leave_requests").select("*");
    requests = fallback.data;
  }

  const rawRequests = (requests ?? []) as Array<
    Omit<LeaveRequestWithEmployee, "employees"> & { employee_id: string }
  >;

  const empIds = Array.from(
    new Set(rawRequests.map((r) => r.employee_id).filter(Boolean))
  );

  const empMap = new Map<
    string,
    { id: string; profile_id: string | null; job_title: string | null }
  >();
  if (empIds.length > 0) {
    const { data: empRows } = await admin
      .from("employees")
      .select("id, profile_id, job_title")
      .in("id", empIds);
    for (const emp of empRows ?? []) {
      empMap.set(emp.id, emp);
    }
  }

  const profileIds = Array.from(
    new Set(
      Array.from(empMap.values())
        .map((e) => e.profile_id)
        .filter((pid): pid is string => Boolean(pid))
    )
  );

  const profileMap = new Map<
    string,
    { id: string; first_name: string | null; last_name: string | null; avatar_url: string | null }
  >();
  const jobPostingByProfileId = await getJobPostingPositionsByProfileIds(profileIds);
  if (profileIds.length > 0) {
    const { data: profRows } = await admin
      .from("profiles")
      .select("id, first_name, last_name, avatar_url")
      .in("id", profileIds);
    for (const prof of profRows ?? []) {
      profileMap.set(prof.id, prof);
    }
  }

  const leaveRequests: LeaveRequestWithEmployee[] = rawRequests.map((r) => {
    const emp = empMap.get(r.employee_id);
    const prof = emp?.profile_id ? profileMap.get(emp.profile_id) ?? null : null;
    const linkedJob = emp?.profile_id ? jobPostingByProfileId[emp.profile_id] : undefined;
    const resolvedPos = resolveEmployeeSourceOfTruth({
      employee: { job_title: emp?.job_title },
      offer: linkedJob ? { job_title: linkedJob.offerTitle } : null,
      jobPosting: linkedJob ? { title: linkedJob.title } : null,
    }).position;
    const normalizedStatus = String(r.status ?? "pending").toLowerCase() as LeaveRequestWithEmployee["status"];
    return {
      ...r,
      status: normalizedStatus,
      employees: emp
        ? {
            profile_id: emp.profile_id ?? null,
            job_title: resolvedPos,
            profiles: prof
              ? {
                  first_name: prof.first_name ?? null,
                  last_name: prof.last_name ?? null,
                  avatar_url: prof.avatar_url ?? null,
                }
              : null,
          }
        : null,
    };
  });

  const pendingRequests = leaveRequests.filter((r) =>
    ["pending", "pending_hr", "pending_supervisor"].includes(
      String(r.status ?? "pending").toLowerCase()
    )
  );
  const historyRequests = leaveRequests.filter(
    (r) =>
      !["pending", "pending_hr", "pending_supervisor"].includes(
        String(r.status ?? "pending").toLowerCase()
      )
  );
  const reviewedRequests = historyRequests;

  const approvedCount = leaveRequests.filter(
    (r) => String(r.status ?? "").toLowerCase() === "approved"
  ).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeroHeader
        eyebrow="Time Off"
        title="Leave Requests"
        subtitle="Review and manage employee leave applications"
      />

      {actionError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {actionError}
        </div>
      )}

      {/* Metrics Overview */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone={pendingRequests.length > 0 ? "amber" : "indigo"}>
              <span className="material-symbols-outlined text-[20px]">pending_actions</span>
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Pending Approval
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {pendingRequests.length}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="emerald">
              <span className="material-symbols-outlined text-[20px]">check_circle</span>
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Approved Leaves
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {approvedCount}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="indigo">
              <span className="material-symbols-outlined text-[20px]">event_note</span>
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Total Processed
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {leaveRequests.length}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>
      </div>

      {/* Pending Requests Section */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[#1E1B4B] flex items-center gap-2">
          Pending Requests
          {pendingRequests.length > 0 && (
            <span className="rounded-full bg-warning-bg text-warning text-xs px-2.5 py-0.5 font-medium border border-warning/20">
              {pendingRequests.length}
            </span>
          )}
        </h2>

        {pendingRequests.length === 0 ? (
          <WorkspaceCard variant="glass" className="border-dashed p-6 text-center">
            <p className="text-sm text-text-muted">No pending leave requests to review.</p>
          </WorkspaceCard>
        ) : (
          <div className="space-y-3">
            {pendingRequests.map((req) => {
              const empName = req.employees?.profiles
                ? `${req.employees.profiles.first_name ?? ""} ${req.employees.profiles.last_name ?? ""}`.trim()
                : "Employee";

              return (
                <WorkspaceCard key={req.id} variant="glass" className="space-y-4 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-full bg-[#ECEAF9] text-[#1E1B4B] flex items-center justify-center font-bold text-sm">
                        {empName.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <p className="font-semibold text-text-main">{empName}</p>
                        <p className="text-xs text-text-muted">{req.employees?.job_title ?? "Employee"}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wider ${LEAVE_TYPE_BADGES[toDbLeaveTypeEnum(req.leave_type)] ?? "bg-surface-bg text-text-muted border-border"}`}>
                        {formatLeaveTypeDisplayLabel(req.leave_type)}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                          req.status === "pending_supervisor"
                            ? "border-amber-200 bg-amber-50 text-amber-700"
                            : "border-indigo-200 bg-indigo-50 text-indigo-700"
                        }`}
                      >
                        {req.status === "pending_supervisor"
                          ? "Awaiting Supervisor"
                          : "Ready for HR Final Approval"}
                      </span>
                      {req.requires_document_verification && (
                        <span className="rounded-full border border-purple-200 bg-purple-50 px-2.5 py-1 text-[11px] font-semibold text-purple-700">
                          Doc Verification Required
                        </span>
                      )}
                    </div>
                  </div>

                  <WorkspaceCard variant="inset" className="grid grid-cols-2 md:grid-cols-3 gap-3 p-3.5 text-xs">
                    <div>
                      <p className="text-text-muted">Start Date</p>
                      <p className="font-medium text-text-main mt-0.5">
                        {new Date(req.start_date).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}
                      </p>
                    </div>
                    <div>
                      <p className="text-text-muted">End Date</p>
                      <p className="font-medium text-text-main mt-0.5">
                        {new Date(req.end_date).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}
                      </p>
                    </div>
                    <div>
                      <p className="text-text-muted">Duration</p>
                      <p className="font-medium text-text-main mt-0.5">
                        {req.total_days} {req.total_days === 1 ? "day" : "days"}
                      </p>
                    </div>
                  </WorkspaceCard>

                  {req.reason && (
                    <WorkspaceCard variant="inset" className="text-xs text-text-muted p-3.5">
                      <p className="font-medium text-text-main mb-0.5">Reason:</p>
                      <p className="italic">{req.reason}</p>
                    </WorkspaceCard>
                  )}

                  {/* Decision Action Form */}
                  <div className="pt-2 border-t border-[#1E1B4B]/[0.06] flex flex-wrap items-center justify-between gap-3">
                    {req.employees?.profile_id === ctx.id ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 w-full">
                        <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5">
                          Self-service guardrail: another authorized HR reviewer must approve or reject your leave request.
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled
                            className="rounded-xl bg-success/40 px-4 py-1.5 text-xs font-semibold text-white cursor-not-allowed"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled
                            className="rounded-xl bg-error/40 px-4 py-1.5 text-xs font-semibold text-white cursor-not-allowed"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ) : (
                      <form action={reviewLeaveRequest} className="flex items-center gap-2 w-full sm:w-auto">
                        <input type="hidden" name="leave_id" value={req.id} />
                        <input
                          type="text"
                          name="hr_remarks"
                          placeholder="Optional remarks..."
                          className="rounded-xl border border-[#1E1B4B]/10 px-3 py-1.5 text-xs outline-none focus:border-[#1E1B4B] flex-1 sm:w-64 bg-white text-text-main"
                        />
                        <button
                          type="submit"
                          name="action"
                          value="approved"
                          className="rounded-xl bg-success px-4 py-1.5 text-xs font-semibold text-white hover:bg-success/90 transition-colors shadow-xs"
                        >
                          Approve
                        </button>
                        <button
                          type="submit"
                          name="action"
                          value="rejected"
                          className="rounded-xl bg-error px-4 py-1.5 text-xs font-semibold text-white hover:bg-error/90 transition-colors shadow-xs"
                        >
                          Reject
                        </button>
                      </form>
                    )}
                  </div>
                </WorkspaceCard>
              );
            })}
          </div>
        )}
      </section>

      {/* Reviewed Requests History Section */}
      <section className="space-y-3 pt-2">
        <h2 className="text-sm font-semibold text-[#1E1B4B]">Leave History</h2>

        {reviewedRequests.length === 0 ? (
          <WorkspaceCard variant="glass" className="border-dashed p-6 text-center">
            <p className="text-sm text-text-muted">No leave history recorded yet.</p>
          </WorkspaceCard>
        ) : (
          <WorkspaceCard variant="glass" className="divide-y divide-[#1E1B4B]/[0.06] overflow-hidden">
            {reviewedRequests.map((req) => {
              const empName = req.employees?.profiles
                ? `${req.employees.profiles.first_name ?? ""} ${req.employees.profiles.last_name ?? ""}`.trim()
                : "Employee";

              const statusBg =
                req.status === "approved"
                  ? "bg-success-bg text-success border border-success/20"
                  : req.status === "rejected"
                  ? "bg-error-bg text-error border border-error/20"
                  : "bg-surface-bg text-text-muted border border-border";

              return (
                <div key={req.id} className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-[#F5F6FB]/70 transition-colors">
                  <div>
                    <p className="text-sm font-medium text-text-main">{empName}</p>
                    <p className="text-xs text-text-muted">
                      {req.leave_type.toUpperCase()} • {new Date(req.start_date).toLocaleDateString("en-PH", { month: "short", day: "numeric" })} - {new Date(req.end_date).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })} ({req.total_days} days)
                    </p>
                  </div>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${statusBg}`}>
                    {req.status}
                  </span>
                </div>
              );
            })}
          </WorkspaceCard>
        )}
      </section>
    </div>
  );
}
