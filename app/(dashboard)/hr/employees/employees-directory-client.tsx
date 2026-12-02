"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Building2, Home, Laptop, Users } from "lucide-react";
import { PageHeroHeader } from "@/components/ui/option-b-surfaces";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { reviewWfhLocationAction } from "@/app/(pwa)/employee/profile/wfh-actions";
import type { ContractWorkSetup } from "@/lib/work-arrangement";
import { JOB_LEVEL_LABELS, type JobLevel } from "@/lib/rbac/permissions";
import { getJobLevelBadgeClasses } from "@/lib/workforce-hierarchy";

export interface DirectoryEmployee {
  id: string;
  fullName: string;
  initials: string;
  jobTitle: string;
  jobLevel: JobLevel;
  reportsToName: string | null;
  departmentName: string | null;
  email: string | null;
  employmentStatus: string;
  workMode: ContractWorkSetup;
  workSetupLabel?: string;
  branchName: string;
  branchNeedsSetup?: boolean;
  branchStatus?: "ok" | "pending" | "setup";
  pendingWfhRequest?: {
    address: string;
    latitude: number;
    longitude: number;
    reason: string | null;
  } | null;
  monthlySalary: number;
  startDate: string | null;
}

type WorkModeFilter = "All" | "Onsite" | "Hybrid" | "WFH" | "Remote";

const FILTER_OPTIONS: WorkModeFilter[] = ["All", "Onsite", "Hybrid", "WFH", "Remote"];
const PAGE_SIZE = 6;

function getStatusBadgeClasses(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized === "active") {
    return "bg-emerald-50 text-emerald-700 border-emerald-200";
  }
  if (normalized === "onboarding") {
    return "bg-amber-50 text-amber-700 border-amber-200";
  }
  if (normalized === "probation") {
    return "bg-purple-50 text-purple-700 border-purple-200";
  }
  if (normalized === "on_leave") {
    return "bg-sky-50 text-sky-700 border-sky-200";
  }
  return "bg-slate-100 text-slate-600 border-slate-200";
}

function getWorkModeBadgeClasses(mode: DirectoryEmployee["workMode"]): string {
  if (mode === "hybrid") {
    return "bg-purple-50 text-purple-700 border-purple-200";
  }
  if (mode === "remote" || mode === "wfh") {
    return "bg-indigo-50 text-indigo-700 border-indigo-200";
  }
  return "bg-slate-100 text-slate-700 border-slate-200";
}

export default function EmployeesDirectoryClient({
  employees,
}: {
  employees: DirectoryEmployee[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [searchQuery, setSearchQuery] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState<string>("All");
  const [modeFilter, setModeFilter] = useState<WorkModeFilter>("All");
  const [statusFilter, setStatusFilter] = useState<"active" | "separated">("active");
  const [currentPage, setCurrentPage] = useState(1);

  const handleReviewWfh = (employeeId: string, decision: "approve" | "reject") => {
    startTransition(async () => {
      const res = await reviewWfhLocationAction({ employeeId, decision });
      if (!res.success) {
        toast.error(res.error || "Failed to review WFH request");
        return;
      }
      toast.success(
        decision === "approve"
          ? "WFH residence location approved"
          : "WFH residence request declined",
      );
      router.refresh();
    });
  };

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const emp of employees) {
      const dept = emp.departmentName?.trim();
      if (dept) set.add(dept);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [employees]);

  const kpis = useMemo(() => {
    const activeStatuses = new Set(["active", "probation", "onboarding"]);
    const totalActive = employees.filter((e) =>
      activeStatuses.has(e.employmentStatus.toLowerCase())
    ).length;
    const onsite = employees.filter((e) => e.workMode === "onsite").length;
    const hybrid = employees.filter((e) => e.workMode === "hybrid").length;
    const remote = employees.filter((e) => e.workMode === "remote" || e.workMode === "wfh").length;

    return { totalActive, onsite, hybrid, remote };
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employees.filter((emp) => {
      const isSeparated = emp.employmentStatus.toLowerCase() === "separated";
      if (statusFilter === "active" && isSeparated) return false;
      if (statusFilter === "separated" && !isSeparated) return false;
      if (
        departmentFilter !== "All" &&
        (emp.departmentName?.trim() || "") !== departmentFilter
      ) {
        return false;
      }
      if (modeFilter !== "All" && emp.workMode !== modeFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        emp.fullName.toLowerCase().includes(q) ||
        emp.jobTitle.toLowerCase().includes(q) ||
        (emp.email?.toLowerCase().includes(q) ?? false) ||
        (emp.departmentName?.toLowerCase().includes(q) ?? false) ||
        emp.branchName.toLowerCase().includes(q)
      );
    });
  }, [employees, searchQuery, departmentFilter, modeFilter, statusFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, departmentFilter, modeFilter, statusFilter, filteredEmployees.length]);

  const totalPages = Math.max(1, Math.ceil(filteredEmployees.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedEmployees = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredEmployees.slice(start, start + PAGE_SIZE);
  }, [filteredEmployees, safePage]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeroHeader
        eyebrow="ORGANIZATION"
        title="Employees"
        subtitle="Manage active team members, work setups, compensation, and geofence settings"
        actions={
          <span className="inline-flex w-fit items-center rounded-full border border-[#1E1B4B]/10 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1E1B4B] shadow-xs">
            {employees.length} {employees.length === 1 ? "member" : "members"}
          </span>
        }
      />

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="indigo">
              <Users className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Total Active
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {kpis.totalActive}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="violet">
              <Building2 className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Onsite
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {kpis.onsite}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="amber">
              <Laptop className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Hybrid
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {kpis.hybrid}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="emerald">
              <Home className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Remote
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {kpis.remote}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>
      </div>

      {/* Search, Department & Work-Mode Filter Bar */}
      <WorkspaceCard
        variant="glass"
        className="flex flex-col gap-3 p-3.5 xl:flex-row xl:items-center xl:justify-between"
      >
        <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            >
              <path
                fillRule="evenodd"
                d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2 9a7 7 0 1 1 12.452 4.391l3.328 3.329a.75.75 0 1 1-1.06 1.06l-3.329-3.328A7 7 0 0 1 2 9Z"
                clipRule="evenodd"
              />
            </svg>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name, role, email, or branch..."
              className="w-full rounded-xl border border-[#1E1B4B]/10 bg-[#F8F9FC] py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E1B4B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1E1B4B]/15"
            />
          </div>

          <select
            aria-label="Filter by department"
            value={departmentFilter}
            onChange={(e) => setDepartmentFilter(e.target.value)}
            className="rounded-xl border border-[#1E1B4B]/10 bg-[#F8F9FC] px-3 py-2 text-xs font-semibold text-[#1E1B4B] focus:border-[#1E1B4B] focus:bg-white focus:outline-none sm:w-52"
          >
            <option value="All">All Departments</option>
            {departments.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(["active", "separated"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${statusFilter === st
                ? "bg-emerald-600 text-white shadow-xs"
                : "border border-[#1E1B4B]/10 bg-white text-slate-600 hover:text-[#1E1B4B]"
                }`}
            >
              {st}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-slate-200" />
          {FILTER_OPTIONS.map((option) => {
            const active = modeFilter === option;
            return (
              <button
                key={option}
                type="button"
                onClick={() => setModeFilter(option)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${active
                  ? "bg-[#1E1B4B] text-white shadow-xs"
                  : "border border-[#1E1B4B]/10 bg-white text-slate-600 hover:text-[#1E1B4B]"
                  }`}
              >
                {option}
              </button>
            );
          })}
        </div>
      </WorkspaceCard>

      {/* Directory Grid */}
      {employees.length === 0 ? (
        <WorkspaceCard variant="glass" className="border-dashed p-10 text-center">
          <p className="text-sm font-medium text-[#1E1B4B]">No employees yet</p>
          <p className="mt-1 text-xs text-slate-600">
            Employees are added automatically when you hire applicants.
          </p>
        </WorkspaceCard>
      ) : filteredEmployees.length === 0 ? (
        <WorkspaceCard variant="glass" className="border-dashed p-10 text-center">
          <p className="text-sm font-medium text-[#1E1B4B]">No matching employees</p>
          <p className="mt-1 text-xs text-slate-600">
            Try clearing your search or switching department/work mode filters.
          </p>
        </WorkspaceCard>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
            {paginatedEmployees.map((emp) => (
              <WorkspaceCard
                key={emp.id}
                variant="glass"
                className="flex flex-col justify-between p-5 transition-all hover:border-[#1E1B4B]/30 hover:shadow-md"
              >
                <div className="space-y-4">
                  {/* Top row: Avatar + Name/Role */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#ECEAF9] text-sm font-bold text-[#1E1B4B]">
                        {emp.initials}
                      </div>
                      <div className="min-w-0">
                        <h2 className="truncate text-sm font-semibold text-[#1E1B4B]">
                          {emp.fullName}
                        </h2>
                        <p className="truncate text-xs text-slate-600">
                          {emp.jobTitle}
                          {emp.departmentName ? ` · ${emp.departmentName}` : ""}
                        </p>
                        {emp.email && (
                          <p className="truncate text-xs text-slate-500">{emp.email}</p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Status, Job Level & Work Mode Pills */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${getStatusBadgeClasses(
                        emp.employmentStatus
                      )}`}
                    >
                      {emp.employmentStatus.replace("_", " ")}
                    </span>
                    <span
                      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getJobLevelBadgeClasses(
                        emp.jobLevel
                      )}`}
                    >
                      {JOB_LEVEL_LABELS[emp.jobLevel]}
                    </span>
                    <span
                      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getWorkModeBadgeClasses(
                        emp.workMode
                      )}`}
                    >
                      {emp.workSetupLabel ?? emp.workMode}
                    </span>
                  </div>

                  {/* Metadata Inset Block */}
                  <WorkspaceCard variant="inset" className="space-y-1.5 p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Reports To</span>
                      <span className="truncate font-medium text-[#1E1B4B]">
                        {emp.reportsToName ?? "Unassigned"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Assigned Branch</span>
                      {emp.branchNeedsSetup ? (
                        <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          {emp.branchName}
                        </span>
                      ) : (
                        <span className="truncate font-medium text-[#1E1B4B]">
                          {emp.branchName}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Monthly Salary</span>
                      <span className="font-semibold text-emerald-700">
                        ₱{emp.monthlySalary.toLocaleString("en-PH")}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Start Date</span>
                      <span className="font-medium text-[#1E1B4B]">
                        {emp.startDate
                          ? new Date(emp.startDate).toLocaleDateString("en-PH", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })
                          : "N/A"}
                      </span>
                    </div>
                  </WorkspaceCard>
                </div>

                <div className="mt-4 space-y-2 border-t border-[#1E1B4B]/[0.07] pt-3">
                  {emp.pendingWfhRequest ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-2.5 text-[11px] text-amber-950 space-y-2">
                      <p className="font-semibold line-clamp-2">
                        WFH Request: {emp.pendingWfhRequest.address}
                      </p>
                      {emp.pendingWfhRequest.reason ? (
                        <p className="text-amber-800 line-clamp-1">
                          Reason: {emp.pendingWfhRequest.reason}
                        </p>
                      ) : null}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleReviewWfh(emp.id, "approve")}
                          className="flex-1 rounded-lg bg-[#1E1B4B] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1E1B4B]/90 disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleReviewWfh(emp.id, "reject")}
                          className="rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <Link
                    href={`/hr/employees/${emp.id}`}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#1E1B4B]/15 bg-white px-3 py-2 text-xs font-semibold text-[#1E1B4B] transition-colors hover:bg-[#1E1B4B] hover:text-white"
                  >
                    Manage Profile &amp; Geofence
                  </Link>
                </div>
              </WorkspaceCard>
            ))}
          </div>

          {totalPages > 1 && (
            <WorkspaceCard
              variant="glass"
              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
            >
              <p className="text-xs font-medium text-text-muted">
                Showing {(safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE, filteredEmployees.length)} of{" "}
                {filteredEmployees.length}
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="rounded-xl border border-[#1E1B4B]/10 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] hover:bg-[#F8F9FC] disabled:opacity-40"
                >
                  Previous
                </button>
                {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pageNum) => (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={`h-8 min-w-[32px] rounded-xl px-2.5 text-xs font-semibold transition-colors ${pageNum === safePage
                      ? "bg-[#1E1B4B] text-white"
                      : "border border-[#1E1B4B]/10 bg-white text-[#1E1B4B] hover:bg-[#F8F9FC]"
                      }`}
                  >
                    {pageNum}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-xl border border-[#1E1B4B]/10 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] hover:bg-[#F8F9FC] disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </WorkspaceCard>
          )}
        </div>
      )}
    </div>
  );
}
