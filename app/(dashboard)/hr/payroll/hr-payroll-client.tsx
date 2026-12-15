"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Plus,
  Receipt,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
} from "lucide-react";
import type { PayrollPeriod, Payslip } from "@/lib/types";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { Pagination, paginateItems, DEFAULT_PAGE_SIZE } from "@/components/ui/Pagination";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";
import { JOB_LEVEL_LABELS, type JobLevel } from "@/lib/rbac/permissions";
import { DatePicker } from "@/components/ui/DatePicker";
import { PayrollSubmitButton } from "./payroll-submit-button";
import {
  approvePayroll,
  createPayrollPeriod,
  generatePayslips,
  publishSinglePayslip,
  rejectPayroll,
} from "./hr-payroll-actions";

export interface HydratedPayslipRow {
  slip: Payslip;
  employeeName: string;
  initials: string;
  role: string;
  department: string;
  jobLevel: JobLevel;
  otHours: number;
  nightDiffHours: number;
  lateMinutes: number;
  overbreakMinutes: number;
  absentDays: number;
  isProrated: boolean;
}

export interface PreRunRosterRow {
  employeeId: string;
  name: string;
  initials: string;
  role: string;
  department: string;
  jobLevel: JobLevel;
  baseSalary: number;
  allowancesLabel: string;
  incentivesLabel: string;
  otHours: number;
  nightDiffHours: number;
  lateMinutes: number;
  overbreakMinutes: number;
  absentDays: number;
  isProrated: boolean;
  projectedGross: number;
  projectedDeductions: number;
  projectedNet: number;
}

export interface PeriodDirectoryItem {
  period: PayrollPeriod;
  payslipCount: number;
}

interface HRPayrollClientProps {
  activeEmployeeCount: number;
  totalPeriods: number;
  draftOrPendingSlipsCount: number;
  publishedOrPaidSlipsCount: number;
  periods: PeriodDirectoryItem[];
  reviewPeriod: PayrollPeriod | null;
  reviewPayslips: HydratedPayslipRow[];
  preRunRoster: PreRunRosterRow[];
  errorMessage?: string;
}

type PeriodFilter = "all" | "draft" | "pending_approval" | "approved";

function formatShortDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
  });
}

function formatFullDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatCurrency(amount: number): string {
  return `₱${Number(amount || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function getPeriodStatusMeta(status: string): { label: string; cls: string } {
  const s = status.toLowerCase();
  if (s === "approved" || s === "paid") {
    return {
      label: "Approved",
      cls: "bg-emerald-50 text-emerald-700 border-emerald-200",
    };
  }
  if (s === "pending_approval") {
    return {
      label: "Pending Approval",
      cls: "bg-amber-50 text-amber-800 border-amber-200",
    };
  }
  return {
    label: "Draft",
    cls: "bg-slate-100 text-slate-700 border-slate-200",
  };
}

export default function HRPayrollClient({
  activeEmployeeCount,
  totalPeriods,
  draftOrPendingSlipsCount,
  publishedOrPaidSlipsCount,
  periods,
  reviewPeriod,
  reviewPayslips,
  preRunRoster,
  errorMessage,
}: HRPayrollClientProps) {
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>("all");
  const [periodsPage, setPeriodsPage] = useState(1);
  const [showNewPeriodModal, setShowNewPeriodModal] = useState(false);
  const [newPeriodStart, setNewPeriodStart] = useState("");
  const [newPeriodEnd, setNewPeriodEnd] = useState("");
  const [newPayDate, setNewPayDate] = useState("");
  const [newPeriodError, setNewPeriodError] = useState<string | null>(null);
  const [showAdjustments, setShowAdjustments] = useState(false);

  const handleCreatePayrollPeriod = async (formData: FormData) => {
    setNewPeriodError(null);
    const result = await createPayrollPeriod(formData);
    if (result && !result.success) {
      setNewPeriodError(result.error);
    }
  };
  const [inspectedRow, setInspectedRow] = useState<HydratedPayslipRow | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (inspectedRow) {
        setInspectedRow(null);
      } else if (showNewPeriodModal) {
        setShowNewPeriodModal(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectedRow, showNewPeriodModal]);

  const filteredPeriods = useMemo(() => {
    if (periodFilter === "all") return periods;
    if (periodFilter === "approved") {
      return periods.filter(
        (p) => p.period.status === "approved" || p.period.status === "paid"
      );
    }
    return periods.filter((p) => p.period.status === periodFilter);
  }, [periods, periodFilter]);

  const isPeriodApproved =
    reviewPeriod?.status === "approved" || reviewPeriod?.status === "paid";

  // Employee Payslips panel: search + filters + pagination
  const [empSearch, setEmpSearch] = useState("");
  const [empDept, setEmpDept] = useState("All");
  const [empTier, setEmpTier] = useState("All");
  const [empStatus, setEmpStatus] = useState("All");
  const [empPage, setEmpPage] = useState(1);
  const EMP_PAGE_SIZE = 10;

  const empDepartments = useMemo(() => {
    const set = new Set<string>();
    for (const r of reviewPayslips) if (r.department) set.add(r.department);
    for (const r of preRunRoster) if (r.department) set.add(r.department);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [reviewPayslips, preRunRoster]);

  const matchesEmpFilters = (r: {
    name: string;
    role: string;
    department: string;
    jobLevel: JobLevel;
    status: "draft" | "published";
  }) => {
    const q = empSearch.trim().toLowerCase();
    if (q && !r.name.toLowerCase().includes(q) && !r.role.toLowerCase().includes(q)) {
      return false;
    }
    if (empDept !== "All" && r.department !== empDept) return false;
    if (empTier !== "All" && r.jobLevel !== empTier) return false;
    if (empStatus !== "All" && r.status !== empStatus) return false;
    return true;
  };

  const filteredPayslips = useMemo(
    () =>
      reviewPayslips.filter((r) => {
        const st = String(r.slip.status);
        return matchesEmpFilters({
          name: r.employeeName,
          role: r.role,
          department: r.department,
          jobLevel: r.jobLevel,
          status: st === "published" || st === "paid" ? "published" : "draft",
        });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reviewPayslips, empSearch, empDept, empTier, empStatus]
  );

  const filteredRoster = useMemo(
    () =>
      preRunRoster.filter((r) =>
        matchesEmpFilters({
          name: r.name,
          role: r.role,
          department: r.department,
          jobLevel: r.jobLevel,
          status: "draft",
        })
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preRunRoster, empSearch, empDept, empTier, empStatus]
  );

  const resetEmpPage = () => setEmpPage(1);

  const hasGeneratedSlips = reviewPayslips.length > 0;

  // Totals for the Tier 3 Midnight Indigo card
  const totalGross = hasGeneratedSlips
    ? reviewPayslips.reduce((sum, r) => sum + Number(r.slip.gross_pay || 0), 0)
    : preRunRoster.reduce((sum, r) => sum + Number(r.projectedGross || 0), 0);

  const totalDeductions = hasGeneratedSlips
    ? reviewPayslips.reduce((sum, r) => sum + Number(r.slip.total_deductions || 0), 0)
    : preRunRoster.reduce((sum, r) => sum + Number(r.projectedDeductions || 0), 0);

  const totalNet = hasGeneratedSlips
    ? reviewPayslips.reduce((sum, r) => sum + Number(r.slip.net_pay || 0), 0)
    : preRunRoster.reduce((sum, r) => sum + Number(r.projectedNet || 0), 0);

  const unpublishedCount = reviewPayslips.filter((r) => {
    const st = String(r.slip.status);
    return st !== "published" && st !== "paid";
  }).length;

  // Guided 3-Step Workflow State
  const currentStep = !reviewPeriod
    ? 1
    : isPeriodApproved && unpublishedCount === 0
      ? 3
      : hasGeneratedSlips
        ? 3
        : 2;

  const isStep1Done = Boolean(reviewPeriod);
  const isStep2Done = hasGeneratedSlips;
  const isStep3Done = Boolean(reviewPeriod && isPeriodApproved && unpublishedCount === 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#5B5896]">
            PAYROLL &amp; COMPENSATION
          </p>
          <h1 className="mt-1 text-2xl sm:text-[26px] font-bold tracking-tight text-[#1E1B4B]">
            Payroll &amp; Payslips
          </h1>
          <p className="mt-1 text-sm text-[#5B5896]">
            Create pay periods, compute Philippine statutory deductions, and publish employee payslips.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <span className="inline-flex items-center whitespace-nowrap rounded-full border border-[#1E1B4B]/10 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1E1B4B] shadow-xs">
            {activeEmployeeCount} active {activeEmployeeCount === 1 ? "employee" : "employees"}
          </span>
          <button
            type="button"
            onClick={() => setShowNewPeriodModal(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1E1B4B]/90"
          >
            <Plus className="h-3.5 w-3.5" />
            New Payroll Period
          </button>
        </div>
      </div>

      {/* 4 Top KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="indigo">
              <Users className="h-4 w-4" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">
              Active Payroll Headcount
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B] tabular-nums">
              {activeEmployeeCount}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="violet">
              <CalendarDays className="h-4 w-4" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">
              Payroll Periods
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B] tabular-nums">
              {totalPeriods}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="amber">
              <Receipt className="h-4 w-4" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">
              Draft / Pending Slips
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B] tabular-nums">
              {draftOrPendingSlipsCount}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="emerald">
              <CheckCircle2 className="h-4 w-4" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">
              Published / Paid Slips
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B] tabular-nums">
              {publishedOrPaidSlipsCount}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>
      </div>

      {/* Error Banner */}
      {errorMessage && (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 shadow-xs">
          <span className="font-semibold">Error:</span>
          <span>{decodeURIComponent(errorMessage)}</span>
        </div>
      )}

      {/* 2-Column Master-Detail Payroll Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Payroll Periods Directory */}
        <div className="xl:col-span-4 min-w-0">
          <WorkspaceCard variant="glass" className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#1E1B4B]">
                Payroll Periods ({filteredPeriods.length})
              </h2>
            </div>

            {/* Compact Status Filter Pills */}
            <div className="flex items-center gap-1.5 flex-nowrap overflow-x-auto pb-0.5">
              {(
                [
                  { key: "all", label: "All" },
                  { key: "draft", label: "Draft" },
                  { key: "pending_approval", label: "Pending" },
                  { key: "approved", label: "Approved" },
                ] as const
              ).map((pill) => {
                const active = periodFilter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => {
                      setPeriodFilter(pill.key);
                      setPeriodsPage(1);
                    }}
                    className={`whitespace-nowrap shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                      active
                        ? "bg-[#1E1B4B] text-white shadow-xs"
                        : "bg-[#F8F9FC] text-[#5B5896] border border-[#1E1B4B]/10 hover:bg-[#ECEAF9] hover:text-[#1E1B4B]"
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>

            {/* Vertical List of Payroll Periods */}
            {filteredPeriods.length === 0 ? (
              <div className="rounded-[16px] border border-dashed border-[#1E1B4B]/15 bg-[#F8F9FC] p-6 text-center space-y-2">
                <p className="text-xs font-medium text-[#5B5896]">
                  No payroll periods match this filter.
                </p>
                {periods.length === 0 && (
                  <button
                    type="button"
                    onClick={() => setShowNewPeriodModal(true)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E1B4B] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Create your first period
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {paginateItems(filteredPeriods, periodsPage, DEFAULT_PAGE_SIZE).map(({ period, payslipCount }) => {
                  const isSelected = reviewPeriod?.id === period.id;
                  const statusMeta = getPeriodStatusMeta(period.status);

                  return (
                    <Link
                      key={period.id}
                      href={`/hr/payslips?periodId=${period.id}`}
                      className={`block rounded-[18px] p-4 transition-all ${
                        isSelected
                          ? "bg-[#ECEAF9]/70 border-2 border-[#1E1B4B] shadow-xs"
                          : "bg-white border border-[#1E1B4B]/[0.08] hover:border-[#1E1B4B]/25 hover:bg-[#F8F9FC]/60"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#1E1B4B] truncate">
                            {formatShortDate(period.period_start)} &ndash;{" "}
                            {formatFullDate(period.period_end)}
                          </p>
                          <p className="mt-0.5 text-xs text-[#5B5896]">
                            Pay Date: {formatFullDate(period.pay_date)}
                          </p>
                        </div>
                        <ChevronRight
                          className={`h-4 w-4 shrink-0 mt-0.5 ${
                            isSelected ? "text-[#1E1B4B]" : "text-[#5B5896]/60"
                          }`}
                        />
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#5B5896]">
                          {payslipCount} {payslipCount === 1 ? "payslip" : "payslips"}
                        </span>
                        <span
                          className={`inline-flex items-center whitespace-nowrap shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.cls}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
            {filteredPeriods.length > 0 && (
              <Pagination
                currentPage={periodsPage}
                totalItems={filteredPeriods.length}
                pageSize={DEFAULT_PAGE_SIZE}
                onPageChange={setPeriodsPage}
                itemLabel="periods"
              />
            )}
          </WorkspaceCard>
        </div>

        {/* Right Column: Selected Period Run Workspace */}
        <div className="xl:col-span-8 space-y-5 min-w-0">
          {!reviewPeriod ? (
            <WorkspaceCard variant="glass" className="p-10 text-center space-y-3">
              <WorkspaceIconBadge tone="indigo" className="mx-auto">
                <Wallet className="h-5 w-5" />
              </WorkspaceIconBadge>
              <h2 className="text-base font-bold text-[#1E1B4B]">
                No Payroll Period Selected
              </h2>
              <p className="text-xs text-[#5B5896] max-w-md mx-auto">
                Create a new payroll period to compute Philippine statutory deductions and publish payslips for your active workforce.
              </p>
              <button
                type="button"
                onClick={() => setShowNewPeriodModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E1B4B]/90"
              >
                <Plus className="h-3.5 w-3.5" />
                New Payroll Period
              </button>
            </WorkspaceCard>
          ) : (
            <>
              {/* Guided 3-Step Workflow Bar */}
              <WorkspaceCard variant="glass" className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {[
                    {
                      num: 1,
                      label: "1. Period Created",
                      done: isStep1Done,
                      active: currentStep === 1,
                    },
                    {
                      num: 2,
                      label: "2. Compute & Review",
                      done: isStep2Done,
                      active: currentStep === 2,
                    },
                    {
                      num: 3,
                      label: "3. Approve & Publish",
                      done: isStep3Done,
                      active: currentStep === 3,
                    },
                  ].map((step, idx) => (
                    <div key={step.num} className="flex items-center gap-2 flex-1 min-w-[140px]">
                      <div
                        className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold whitespace-nowrap w-full justify-center transition-colors ${
                          step.done
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : step.active
                              ? "border-[#1E1B4B] bg-[#1E1B4B] text-white"
                              : "border-[#1E1B4B]/10 bg-[#F8F9FC] text-[#5B5896]"
                        }`}
                      >
                        {step.done ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : null}
                        <span>{step.label}</span>
                      </div>
                      {idx < 2 && (
                        <ChevronRight className="hidden sm:block h-4 w-4 text-[#5B5896]/50 shrink-0" />
                      )}
                    </div>
                  ))}
                </div>
              </WorkspaceCard>

              {/* Tier 3 #1E1B4B Midnight Indigo Run Summary Card */}
              <WorkspaceCard variant="midnight" className="p-6 space-y-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-lg sm:text-xl font-bold text-white">
                        {formatShortDate(reviewPeriod.period_start)} &ndash;{" "}
                        {formatFullDate(reviewPeriod.period_end)}
                      </h2>
                      <span
                        className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                          isPeriodApproved
                            ? "border-emerald-400/30 bg-emerald-400/15 text-emerald-300"
                            : reviewPeriod.status === "pending_approval"
                              ? "border-amber-300/30 bg-amber-300/15 text-amber-200"
                              : "border-white/20 bg-white/10 text-white/90"
                        }`}
                      >
                        {getPeriodStatusMeta(reviewPeriod.status).label}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-white/70">
                      Pay Date: {formatFullDate(reviewPeriod.pay_date)} &bull;{" "}
                      {hasGeneratedSlips
                        ? `${reviewPayslips.length} generated payslip(s)`
                        : `${preRunRoster.length} active employee(s) queued for computation`}
                    </p>
                  </div>

                  {isPeriodApproved && unpublishedCount === 0 && (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full border border-emerald-400/30 bg-emerald-400/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Payslips Published to Employees
                    </span>
                  )}
                </div>

                {/* 3 Dark-Glass Metric Tiles */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-[16px] border border-white/10 bg-white/[0.08] p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">
                      Total Gross {!hasGeneratedSlips ? "(Est.)" : ""}
                    </p>
                    <p className="mt-1.5 text-xl font-bold text-white tabular-nums">
                      {formatCurrency(totalGross)}
                    </p>
                  </div>

                  <div className="rounded-[16px] border border-white/10 bg-white/[0.08] p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">
                      Total Deductions {!hasGeneratedSlips ? "(Est.)" : ""}
                    </p>
                    <p className="mt-1.5 text-xl font-bold text-rose-300 tabular-nums">
                      -{formatCurrency(totalDeductions)}
                    </p>
                  </div>

                  <div className="rounded-[16px] border border-white/10 bg-white/[0.08] p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">
                      Total Net Payout {!hasGeneratedSlips ? "(Est.)" : ""}
                    </p>
                    <p className="mt-1.5 text-xl font-bold text-emerald-300 tabular-nums">
                      {formatCurrency(totalNet)}
                    </p>
                  </div>
                </div>

                {/* Stage-Aware Primary Action Bar */}
                {!hasGeneratedSlips && (
                  <form action={generatePayslips} className="space-y-3 pt-1">
                    <input type="hidden" name="period_id" value={reviewPeriod.id} />
                    <div className="flex flex-wrap items-center gap-2.5">
                      <PayrollSubmitButton
                        label={`Compute & Generate Batch Payslips (${activeEmployeeCount})`}
                        pendingLabel="Computing & Generating..."
                        className="inline-flex items-center justify-center rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-[#1E1B4B] shadow-sm transition-colors hover:bg-[#ECEAF9] disabled:opacity-60 whitespace-nowrap"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdjustments((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-white/20 whitespace-nowrap"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        Add Optional One-Time Period Adjustment
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${
                            showAdjustments ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                    </div>

                    <label className="flex items-start gap-2.5 rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        name="simulate_full_month"
                        defaultChecked={false}
                        className="mt-0.5 h-4 w-4 rounded border-white/30 bg-white/10 text-emerald-400 focus:ring-emerald-400"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-white">
                          Simulate Full Month (Demo)
                        </span>
                        <span className="block text-[11px] text-white/70">
                          Off by default &mdash; computes exact pro-rata pay for the selected date range
                        </span>
                      </span>
                    </label>

                    {showAdjustments && (
                      <div className="rounded-[16px] border border-white/15 bg-white/10 p-4 space-y-3">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-white/80">
                          Optional One-Time Period Adjustments (Applied to Batch)
                        </p>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                          <input
                            type="number"
                            name="allowances"
                            min="0"
                            step="0.01"
                            placeholder="Allowances (₱)"
                            className="rounded-xl border border-white/15 bg-white/95 px-3 py-2 text-xs text-[#1E1B4B] outline-none focus:ring-2 focus:ring-emerald-300"
                          />
                          <input
                            type="number"
                            name="bonuses"
                            min="0"
                            step="0.01"
                            placeholder="Bonuses (₱)"
                            className="rounded-xl border border-white/15 bg-white/95 px-3 py-2 text-xs text-[#1E1B4B] outline-none focus:ring-2 focus:ring-emerald-300"
                          />
                          <input
                            type="number"
                            name="other_deductions"
                            min="0"
                            step="0.01"
                            placeholder="Other Deductions (₱)"
                            className="rounded-xl border border-white/15 bg-white/95 px-3 py-2 text-xs text-[#1E1B4B] outline-none focus:ring-2 focus:ring-emerald-300"
                          />
                          <input
                            type="text"
                            name="remarks"
                            placeholder="Remarks (optional)"
                            className="rounded-xl border border-white/15 bg-white/95 px-3 py-2 text-xs text-[#1E1B4B] outline-none focus:ring-2 focus:ring-emerald-300"
                          />
                        </div>
                      </div>
                    )}
                  </form>
                )}

                {hasGeneratedSlips && (!isPeriodApproved || unpublishedCount > 0) && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
                    <p className="text-xs text-white/75">
                      {unpublishedCount > 0
                        ? `${unpublishedCount} of ${reviewPayslips.length} payslip(s) ready for review and publishing.`
                        : "All payslips in this period are published."}
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <form action={rejectPayroll}>
                        <input type="hidden" name="period_id" value={reviewPeriod.id} />
                        <PayrollSubmitButton
                          label="Reject & Revise"
                          pendingLabel="Reverting..."
                          className="rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20 transition-colors disabled:opacity-60 whitespace-nowrap"
                        />
                      </form>
                      <form action={approvePayroll as unknown as (formData: FormData) => Promise<void>}>
                        <input type="hidden" name="period_id" value={reviewPeriod.id} />
                        <PayrollSubmitButton
                          label="Approve & Publish All"
                          pendingLabel="Publishing..."
                          className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-400 transition-colors shadow-sm disabled:opacity-50 whitespace-nowrap"
                        />
                      </form>
                    </div>
                  </div>
                )}
              </WorkspaceCard>

              {/* Clean Scannable Employee Payslip Rows */}
              <WorkspaceCard variant="glass" className="p-5 space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-[#1E1B4B]/[0.08] pb-3">
                  <div className="flex items-center gap-2.5">
                    <WorkspaceIconBadge tone="indigo">
                      <FileText className="h-4 w-4" />
                    </WorkspaceIconBadge>
                    <div>
                      <h3 className="text-sm font-bold text-[#1E1B4B]">
                        {hasGeneratedSlips
                          ? `Employee Payslips (${reviewPayslips.length})`
                          : `Pre-Run Employee Roster (${preRunRoster.length})`}
                      </h3>
                      <p className="text-xs text-[#5B5896]">
                        {hasGeneratedSlips
                          ? "Click Inspect Breakdown for full Philippine statutory deductions."
                          : "Projected from active compensation contracts and attendance logs."}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Search + filters */}
                <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
                  <input
                    type="text"
                    value={empSearch}
                    onChange={(e) => {
                      setEmpSearch(e.target.value);
                      resetEmpPage();
                    }}
                    placeholder="Search employee name or job title..."
                    className="w-full rounded-xl border border-[#1E1B4B]/10 bg-[#F8F9FC] px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1E1B4B] focus:bg-white focus:outline-none lg:max-w-xs"
                  />
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:flex-1">
                    <WorkspaceSelect
                      ariaLabel="Filter by department"
                      value={empDept}
                      onChange={(v) => {
                        setEmpDept(v);
                        resetEmpPage();
                      }}
                      triggerClassName="py-2 text-xs"
                      options={[
                        { value: "All", label: "All Departments" },
                        ...empDepartments.map((d) => ({ value: d, label: d })),
                      ]}
                    />
                    <WorkspaceSelect
                      ariaLabel="Filter by tier"
                      value={empTier}
                      onChange={(v) => {
                        setEmpTier(v);
                        resetEmpPage();
                      }}
                      triggerClassName="py-2 text-xs"
                      options={[
                        { value: "All", label: "All Tiers" },
                        { value: "manager", label: JOB_LEVEL_LABELS.manager },
                        { value: "team_lead", label: JOB_LEVEL_LABELS.team_lead },
                        { value: "staff", label: JOB_LEVEL_LABELS.staff },
                      ]}
                    />
                    <WorkspaceSelect
                      ariaLabel="Filter by status"
                      value={empStatus}
                      onChange={(v) => {
                        setEmpStatus(v);
                        resetEmpPage();
                      }}
                      triggerClassName="py-2 text-xs"
                      options={[
                        { value: "All", label: "All Statuses" },
                        { value: "draft", label: "Draft" },
                        { value: "published", label: "Published" },
                      ]}
                    />
                  </div>
                  {(empSearch || empDept !== "All" || empTier !== "All" || empStatus !== "All") && (
                    <button
                      type="button"
                      onClick={() => {
                        setEmpSearch("");
                        setEmpDept("All");
                        setEmpTier("All");
                        setEmpStatus("All");
                        resetEmpPage();
                      }}
                      className="whitespace-nowrap rounded-xl border border-[#1E1B4B]/15 bg-white px-3 py-2 text-xs font-semibold text-[#1E1B4B] hover:bg-[#ECEAF9]"
                    >
                      Reset
                    </button>
                  )}
                </div>

                {hasGeneratedSlips && filteredPayslips.length === 0 ? (
                  <div className="rounded-[16px] border border-dashed border-[#1E1B4B]/15 bg-[#F8F9FC] p-6 text-center text-xs text-[#5B5896]">
                    No employees match your filters.
                  </div>
                ) : null}
                {!hasGeneratedSlips && preRunRoster.length > 0 && filteredRoster.length === 0 ? (
                  <div className="rounded-[16px] border border-dashed border-[#1E1B4B]/15 bg-[#F8F9FC] p-6 text-center text-xs text-[#5B5896]">
                    No employees match your filters.
                  </div>
                ) : null}

                {hasGeneratedSlips ? (
                  <div className="space-y-2.5">
                    {paginateItems(filteredPayslips, empPage, EMP_PAGE_SIZE).map((row) => {
                      const { slip } = row;
                      const slipStatus = String(slip.status);
                      const isPublished = slipStatus === "published" || slipStatus === "paid";

                      const hasExceptions =
                        row.absentDays > 0 ||
                        row.otHours > 0 ||
                        row.nightDiffHours > 0 ||
                        row.lateMinutes > 0 ||
                        row.overbreakMinutes > 0;

                      return (
                        <WorkspaceCard
                          key={slip.id}
                          variant="inset"
                          className="p-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"
                        >
                          {/* Left: Avatar, Name, Role/Department, Concise Exception Pills */}
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#ECEAF9] text-xs font-bold text-[#1E1B4B]">
                              {row.initials}
                            </div>
                            <div className="min-w-0 space-y-1">
                              <p className="text-sm font-bold text-[#1E1B4B] truncate">
                                {row.employeeName}
                              </p>
                              <p className="text-xs text-[#5B5896] truncate">
                                {row.role}
                                {row.department ? ` · ${row.department}` : ""}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {row.absentDays > 0 && (
                                  <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-700 whitespace-nowrap">
                                    {row.absentDays}d Absent
                                  </span>
                                )}
                                {row.otHours > 0 && (
                                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 whitespace-nowrap">
                                    OT {row.otHours}h
                                  </span>
                                )}
                                {row.nightDiffHours > 0 && (
                                  <span className="rounded-full bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 whitespace-nowrap">
                                    ND {row.nightDiffHours}h
                                  </span>
                                )}
                                {row.lateMinutes > 0 && (
                                  <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800 whitespace-nowrap">
                                    Late {row.lateMinutes}m
                                  </span>
                                )}
                                {row.overbreakMinutes > 0 && (
                                  <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-700 whitespace-nowrap">
                                    Overbreak {row.overbreakMinutes}m
                                  </span>
                                )}
                                {!hasExceptions && (
                                  <span className="rounded-full bg-white border border-[#1E1B4B]/10 px-2 py-0.5 text-[10px] font-semibold text-[#5B5896] whitespace-nowrap">
                                    Standard Attendance
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Center: 3 Clean Tabular Columns */}
                          <div className="grid grid-cols-3 gap-4 sm:gap-6 shrink-0">
                            <div>
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#5B5896]">
                                Gross Pay
                              </p>
                              <p className="text-xs sm:text-sm font-semibold text-[#1E1B4B] tabular-nums">
                                {formatCurrency(Number(slip.gross_pay))}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#5B5896]">
                                Deductions
                              </p>
                              <p className="text-xs sm:text-sm font-semibold text-rose-600 tabular-nums">
                                -{formatCurrency(Number(slip.total_deductions))}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#5B5896]">
                                Net Payout
                              </p>
                              <p className="text-xs sm:text-sm font-bold text-[#1E1B4B] tabular-nums">
                                {formatCurrency(Number(slip.net_pay))}
                              </p>
                            </div>
                          </div>

                          {/* Right: Status Pill, Inspect Breakdown, Individual Publish */}
                          <div className="flex flex-wrap items-center gap-2 shrink-0 lg:justify-end">
                            <span
                              className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                                isPublished
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                  : "border-amber-200 bg-amber-50 text-amber-800"
                              }`}
                            >
                              {isPublished ? "Published" : "Draft"}
                            </span>

                            <button
                              type="button"
                              onClick={() => setInspectedRow(row)}
                              className="whitespace-nowrap rounded-xl border border-[#1E1B4B]/15 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] transition-colors hover:bg-[#ECEAF9]"
                            >
                              Inspect Breakdown
                            </button>

                            {!isPublished && (
                              <form
                                action={
                                  publishSinglePayslip as unknown as (
                                    formData: FormData
                                  ) => Promise<void>
                                }
                              >
                                <input type="hidden" name="payslip_id" value={slip.id} />
                                <PayrollSubmitButton
                                  label="Publish"
                                  pendingLabel="Publishing..."
                                  className="whitespace-nowrap rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors disabled:opacity-60"
                                />
                              </form>
                            )}
                          </div>
                        </WorkspaceCard>
                      );
                    })}
                  </div>
                ) : preRunRoster.length === 0 ? (
                  <div className="rounded-[16px] border border-dashed border-[#1E1B4B]/15 bg-[#F8F9FC] p-6 text-center text-xs text-[#5B5896]">
                    No active employees found for this payroll period.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {paginateItems(filteredRoster, empPage, EMP_PAGE_SIZE).map((row) => {
                      const hasExceptions =
                        row.absentDays > 0 ||
                        row.otHours > 0 ||
                        row.nightDiffHours > 0 ||
                        row.lateMinutes > 0 ||
                        row.overbreakMinutes > 0;

                      return (
                        <WorkspaceCard
                          key={row.employeeId}
                          variant="inset"
                          className="p-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"
                        >
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#ECEAF9] text-xs font-bold text-[#1E1B4B]">
                              {row.initials}
                            </div>
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-bold text-[#1E1B4B] truncate">
                                  {row.name}
                                </p>
                                {row.isProrated && (
                                  <span className="rounded-full bg-[#ECEAF9] px-2 py-0.5 text-[10px] font-semibold text-[#1E1B4B] whitespace-nowrap">
                                    Prorated
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[#5B5896] truncate">
                                {row.role}
                                {row.department ? ` · ${row.department}` : ""}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {row.absentDays > 0 && (
                                  <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-700 whitespace-nowrap">
                                    {row.absentDays}d Absent
                                  </span>
                                )}
                                {row.otHours > 0 && (
                                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 whitespace-nowrap">
                                    OT {row.otHours}h
                                  </span>
                                )}
                                {row.nightDiffHours > 0 && (
                                  <span className="rounded-full bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 whitespace-nowrap">
                                    ND {row.nightDiffHours}h
                                  </span>
                                )}
                                {row.lateMinutes > 0 && (
                                  <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800 whitespace-nowrap">
                                    Late {row.lateMinutes}m
                                  </span>
                                )}
                                {row.overbreakMinutes > 0 && (
                                  <span className="rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-700 whitespace-nowrap">
                                    Overbreak {row.overbreakMinutes}m
                                  </span>
                                )}
                                {!hasExceptions && (
                                  <span className="rounded-full bg-white border border-[#1E1B4B]/10 px-2 py-0.5 text-[10px] font-semibold text-[#5B5896] whitespace-nowrap">
                                    Standard Attendance
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-4 sm:gap-6 shrink-0">
                            <div>
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#5B5896]">
                                Est. Gross
                              </p>
                              <p className="text-xs sm:text-sm font-semibold text-[#1E1B4B] tabular-nums">
                                {formatCurrency(row.projectedGross)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#5B5896]">
                                Est. Deductions
                              </p>
                              <p className="text-xs sm:text-sm font-semibold text-rose-600 tabular-nums">
                                -{formatCurrency(row.projectedDeductions)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#5B5896]">
                                Est. Net
                              </p>
                              <p className="text-xs sm:text-sm font-bold text-[#1E1B4B] tabular-nums">
                                {formatCurrency(row.projectedNet)}
                              </p>
                            </div>
                          </div>
                        </WorkspaceCard>
                      );
                    })}
                  </div>
                )}

                {(hasGeneratedSlips ? filteredPayslips.length : filteredRoster.length) > 0 && (
                  <Pagination
                    currentPage={empPage}
                    totalItems={hasGeneratedSlips ? filteredPayslips.length : filteredRoster.length}
                    pageSize={EMP_PAGE_SIZE}
                    onPageChange={setEmpPage}
                    itemLabel="employees"
                  />
                )}
              </WorkspaceCard>
            </>
          )}
        </div>
      </div>

      {/* Backdrop-Dismissible New Payroll Period Modal */}
      {showNewPeriodModal && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setShowNewPeriodModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-[#1E1B4B]/40 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-[24px] bg-white p-6 shadow-2xl border border-[#1E1B4B]/10 space-y-5"
          >
            <div className="flex items-center justify-between border-b border-[#1E1B4B]/[0.08] pb-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                  PAYROLL RUN
                </p>
                <h2 className="text-lg font-bold text-[#1E1B4B]">
                  New Payroll Period
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowNewPeriodModal(false)}
                className="h-8 w-8 rounded-full flex items-center justify-center text-[#5B5896] hover:bg-[#ECEAF9] transition-colors"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form action={handleCreatePayrollPeriod} className="space-y-4">
              {newPeriodError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                  {newPeriodError}
                </div>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="period_start"
                    className="block text-xs font-semibold text-[#1E1B4B]"
                  >
                    Period Start
                  </label>
                  <DatePicker
                    id="period_start"
                    name="period_start"
                    value={newPeriodStart}
                    onChange={setNewPeriodStart}
                    placeholder="Select start date"
                    align="left"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="period_end"
                    className="block text-xs font-semibold text-[#1E1B4B]"
                  >
                    Period End
                  </label>
                  <DatePicker
                    id="period_end"
                    name="period_end"
                    value={newPeriodEnd}
                    min={newPeriodStart || undefined}
                    onChange={setNewPeriodEnd}
                    placeholder="Select end date"
                    align="right"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="pay_date"
                  className="block text-xs font-semibold text-[#1E1B4B]"
                >
                  Pay Date
                </label>
                <DatePicker
                  id="pay_date"
                  name="pay_date"
                  value={newPayDate}
                  min={newPeriodEnd || newPeriodStart || undefined}
                  onChange={setNewPayDate}
                  placeholder="Select pay date"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t border-[#1E1B4B]/[0.08] pt-4">
                <button
                  type="button"
                  onClick={() => setShowNewPeriodModal(false)}
                  className="rounded-xl border border-[#1E1B4B]/15 px-4 py-2.5 text-xs font-semibold text-[#5B5896] hover:bg-[#F8F9FC]"
                >
                  Cancel
                </button>
                <PayrollSubmitButton
                  label="Create Period"
                  pendingLabel="Creating Period..."
                  className="rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1E1B4B]/90 disabled:opacity-60"
                />
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Wide Payslip Statutory Breakdown & Adjustment Modal */}
      {inspectedRow && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setInspectedRow(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-[#1E1B4B]/40 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[calc(100vh-4rem)] flex flex-col overflow-hidden rounded-[24px] bg-white shadow-2xl border border-[#1E1B4B]/10"
          >
            {/* Fixed Modal Header */}
            <div className="flex items-center justify-between border-b border-[#1E1B4B]/[0.08] px-6 py-4 bg-white shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#ECEAF9] text-xs font-bold text-[#1E1B4B]">
                  {inspectedRow.initials}
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-[#1E1B4B] truncate">
                    {inspectedRow.employeeName}
                  </h3>
                  <p className="text-xs text-[#5B5896] truncate">
                    {inspectedRow.role}
                    {inspectedRow.department ? ` · ${inspectedRow.department}` : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectedRow(null)}
                className="h-8 w-8 rounded-full flex items-center justify-center text-[#5B5896] hover:bg-[#ECEAF9] transition-colors shrink-0"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Breakdown Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              {/* Earnings */}
              <WorkspaceCard variant="inset" className="p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-[#1E1B4B]/[0.06] pb-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[#1E1B4B]">
                    Earnings
                  </h4>
                  <span className="text-xs font-bold text-[#1E1B4B] tabular-nums">
                    Gross: {formatCurrency(Number(inspectedRow.slip.gross_pay))}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
                  <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-[#1E1B4B]/[0.06]">
                    <span className="text-[#5B5896]">Basic Salary</span>
                    <span className="font-semibold text-[#1E1B4B] tabular-nums">
                      {formatCurrency(Number(inspectedRow.slip.basic_pay))}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-[#1E1B4B]/[0.06]">
                    <span className="text-[#5B5896]">Overtime (1.25x / RDOT)</span>
                    <span className="font-semibold text-[#1E1B4B] tabular-nums">
                      {formatCurrency(Number(inspectedRow.slip.overtime_pay))}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-[#1E1B4B]/[0.06]">
                    <span className="text-[#5B5896]">Night Diff / Bonuses &amp; Incentives</span>
                    <span className="font-semibold text-[#1E1B4B] tabular-nums">
                      {formatCurrency(Number(inspectedRow.slip.bonuses))}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-[#1E1B4B]/[0.06]">
                    <span className="text-[#5B5896]">De Minimis &amp; Monthly Allowances</span>
                    <span className="font-semibold text-[#1E1B4B] tabular-nums">
                      {formatCurrency(Number(inspectedRow.slip.allowances))}
                    </span>
                  </div>
                </div>
              </WorkspaceCard>

              {/* Statutory & Attendance Deductions */}
              <WorkspaceCard variant="inset" className="p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-[#1E1B4B]/[0.06] pb-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-rose-700">
                    Statutory &amp; Attendance Deductions
                  </h4>
                  <span className="text-xs font-bold text-rose-600 tabular-nums">
                    Total: -{formatCurrency(Number(inspectedRow.slip.total_deductions))}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
                  <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-[#1E1B4B]/[0.06]">
                    <span className="text-[#5B5896]">SSS Contribution</span>
                    <span className="font-semibold text-rose-700 tabular-nums">
                      -{formatCurrency(Number(inspectedRow.slip.sss_contribution))}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-[#1E1B4B]/[0.06]">
                    <span className="text-[#5B5896]">PhilHealth Contribution</span>
                    <span className="font-semibold text-rose-700 tabular-nums">
                      -{formatCurrency(Number(inspectedRow.slip.philhealth_contrib))}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-[#1E1B4B]/[0.06]">
                    <span className="text-[#5B5896]">Pag-IBIG Contribution</span>
                    <span className="font-semibold text-rose-700 tabular-nums">
                      -{formatCurrency(Number(inspectedRow.slip.pagibig_contrib))}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-[#1E1B4B]/[0.06]">
                    <span className="text-[#5B5896]">BIR Withholding Tax</span>
                    <span className="font-semibold text-rose-700 tabular-nums">
                      -{formatCurrency(Number(inspectedRow.slip.withholding_tax))}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-[#1E1B4B]/[0.06] sm:col-span-2">
                    <span className="text-[#5B5896]">
                      Late / Undertime / Absence &amp; Other Deductions
                    </span>
                    <span className="font-semibold text-rose-700 tabular-nums">
                      -{formatCurrency(Number(inspectedRow.slip.other_deductions))}
                    </span>
                  </div>
                </div>
              </WorkspaceCard>

              {/* Net Payout Summary & Remarks */}
              <WorkspaceCard variant="inset" className="p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#5B5896]">
                    Net Payout Summary
                  </p>
                  {inspectedRow.slip.remarks ? (
                    <p className="text-xs text-[#5B5896]">
                      Remarks: <span className="font-medium text-[#1E1B4B]">{inspectedRow.slip.remarks}</span>
                    </p>
                  ) : (
                    <p className="text-xs text-[#5B5896]">
                      Includes Philippine statutory deductions &amp; period adjustments.
                    </p>
                  )}
                </div>
                <p className="text-2xl font-bold text-[#1E1B4B] tabular-nums shrink-0">
                  {formatCurrency(Number(inspectedRow.slip.net_pay))}
                </p>
              </WorkspaceCard>
            </div>

            {/* Fixed Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E1B4B]/[0.08] bg-[#F8F9FC] px-6 py-4 shrink-0">
              <span className="text-xs text-[#5B5896]">
                Payslip status:{" "}
                <strong className="text-[#1E1B4B] capitalize">
                  {String(inspectedRow.slip.status) === "published" ||
                  String(inspectedRow.slip.status) === "paid"
                    ? "Published"
                    : "Draft"}
                </strong>
              </span>
              <div className="flex items-center gap-2">
                {String(inspectedRow.slip.status) !== "published" &&
                  String(inspectedRow.slip.status) !== "paid" && (
                    <form
                      action={
                        publishSinglePayslip as unknown as (formData: FormData) => Promise<void>
                      }
                    >
                      <input type="hidden" name="payslip_id" value={inspectedRow.slip.id} />
                      <PayrollSubmitButton
                        label="Publish Payslip"
                        pendingLabel="Publishing..."
                        className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors disabled:opacity-60"
                      />
                    </form>
                  )}
                <button
                  type="button"
                  onClick={() => setInspectedRow(null)}
                  className="rounded-xl border border-[#1E1B4B]/15 bg-white px-4 py-2 text-xs font-semibold text-[#1E1B4B] hover:bg-[#ECEAF9] transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
