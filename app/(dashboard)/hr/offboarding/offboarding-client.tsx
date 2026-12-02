"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import {
  AlertTriangle,
  Banknote,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  Search,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import {
  OFFBOARDING_STATUS_META,
  SEPARATION_TYPE_LABELS,
  canFinalizeSeparationToday,
  computePhilippineFinalPay,
  diffCalendarDays,
  formatManilaDateDisplay,
  formatPhp,
  getTodayPhtDate,
  isTlAcknowledgmentEscalated,
  type OffboardingStatus,
} from "@/lib/offboarding-calculations";
import {
  acknowledgeResignationAction,
  computeAndGenerateFinalPayAction,
  finalizeOffboardingAction,
  getOffboardingDocumentUrlAction,
  reviewOffboardingNoticeAction,
  updateClearanceItemAction,
} from "@/app/actions/offboarding";
import type { HrOffboardingCaseRow } from "./page";

type FilterTab = "all" | OffboardingStatus;

function getDueBadge(dueDate: string, status: OffboardingStatus) {
  if (status === "completed") {
    return {
      label: "Released",
      className: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  }
  if (status === "cancelled") {
    return {
      label: "Cancelled",
      className: "border-slate-200 bg-slate-100 text-slate-500",
    };
  }
  const days = diffCalendarDays(getTodayPhtDate(), dueDate);
  if (days < 0) {
    return {
      label: `Overdue ${Math.abs(days)}d`,
      className: "border-rose-200 bg-rose-50 text-rose-700",
    };
  }
  if (days <= 7) {
    return {
      label: `Due in ${days}d`,
      className: "border-amber-200 bg-amber-50 text-amber-800",
    };
  }
  return {
    label: `${days}d left`,
    className: "border-slate-200 bg-slate-50 text-slate-600",
  };
}

export default function HrOffboardingClient({
  initialCases,
  initialCaseId,
}: {
  initialCases: HrOffboardingCaseRow[];
  initialCaseId: string | null;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [activeTab, setActiveTab] = useState<FilterTab>("all");
  const [search, setSearch] = useState("");
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(initialCaseId);
  const [mounted, setMounted] = useState(false);

  // Review state
  const [adjustedLwd, setAdjustedLwd] = useState("");
  const [earlyReleaseApproved, setEarlyReleaseApproved] = useState(true);
  const [hrIntakeNotes, setHrIntakeNotes] = useState("");

  // Clearance remarks per item
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});

  // Final Pay Calculator state
  const [monthlySalary, setMonthlySalary] = useState("0");
  const [unpaidDays, setUnpaidDays] = useState("0");
  const [ytdBasic, setYtdBasic] = useState("0");
  const [silDays, setSilDays] = useState("0");
  const [deductions, setDeductions] = useState("0");
  const [deductionNotes, setDeductionNotes] = useState("");
  const [coeIncludeComp, setCoeIncludeComp] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const selectedCase = useMemo(
    () => initialCases.find((c) => c.id === selectedCaseId) ?? null,
    [initialCases, selectedCaseId]
  );

  useEffect(() => {
    if (!selectedCase) return;
    setAdjustedLwd(selectedCase.lastWorkingDay);
    setEarlyReleaseApproved(selectedCase.earlyReleaseApproved ?? true);

    const nextRemarks: Record<string, string> = {};
    for (const item of selectedCase.clearanceItems) {
      nextRemarks[item.id] = item.remarks ?? "";
    }
    setRemarksMap(nextRemarks);

    if (selectedCase.finalPayBreakdown) {
      const b = selectedCase.finalPayBreakdown;
      setMonthlySalary(String(selectedCase.defaultMonthlySalary || Math.round(b.daily_rate * 26)));
      setUnpaidDays(String(b.unpaid_days_worked));
      setYtdBasic(String(b.ytd_basic_earned));
      setSilDays(String(b.sil_conversion_days));
      setDeductions(String(b.deductions_amount));
      setDeductionNotes(b.deduction_notes ?? "");
    } else {
      setMonthlySalary(String(selectedCase.defaultMonthlySalary));
      setUnpaidDays("0");
      setYtdBasic(String(selectedCase.defaultYtdBasic));
      setSilDays(String(selectedCase.defaultSilDays));
      setDeductions("0");
      setDeductionNotes("");
    }
    setCoeIncludeComp(selectedCase.coeIncludeCompensation);
  }, [selectedCase]);

  const livePreview = useMemo(
    () =>
      computePhilippineFinalPay({
        monthlyBasicSalary: Number(monthlySalary) || 0,
        unpaidDaysWorked: Number(unpaidDays) || 0,
        ytdBasicSalaryEarned: Number(ytdBasic) || 0,
        unusedSilDays: Number(silDays) || 0,
        deductionsAmount: Number(deductions) || 0,
        deductionNotes,
      }),
    [monthlySalary, unpaidDays, ytdBasic, silDays, deductions, deductionNotes]
  );

  const kpis = useMemo(() => {
    const todayPht = getTodayPhtDate();
    const active = initialCases.filter(
      (c) => c.status !== "completed" && c.status !== "cancelled"
    );
    const pendingClearances = active.filter((c) =>
      c.clearanceItems.some((item) => item.status !== "cleared")
    ).length;
    const dueWithin7Days = active.filter((c) => {
      const days = diffCalendarDays(todayPht, c.finalPayDueDate);
      return days <= 7;
    }).length;
    const completed = initialCases.filter((c) => c.status === "completed").length;

    return {
      activeCount: active.length,
      pendingClearances,
      dueWithin7Days,
      completed,
    };
  }, [initialCases]);

  const filteredCases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return initialCases.filter((c) => {
      if (activeTab !== "all" && c.status !== activeTab) return false;
      if (!q) return true;
      return (
        c.employeeName.toLowerCase().includes(q) ||
        (c.employeeNumber ?? "").toLowerCase().includes(q) ||
        c.jobTitle.toLowerCase().includes(q) ||
        c.department.toLowerCase().includes(q)
      );
    });
  }, [initialCases, activeTab, search]);

  function handleAcknowledgeNotice(actionType: "acknowledge" | "propose_date_adjustment") {
    if (!selectedCase) return;
    startTransition(async () => {
      const res = await acknowledgeResignationAction({
        caseId: selectedCase.id,
        actionType,
        proposedLastDay: adjustedLwd || undefined,
        notes: hrIntakeNotes || undefined,
        earlyReleaseApproved: selectedCase.earlyReleaseRequested
          ? earlyReleaseApproved
          : undefined,
        hrIntake: true,
      });
      if (!res.success) {
        toast.error(res.error ?? "Failed to update notice.");
        return;
      }
      toast.success(res.message ?? "Notice updated.");
      router.refresh();
    });
  }

  function handleCancelNotice() {
    if (!selectedCase) return;
    startTransition(async () => {
      const res = await reviewOffboardingNoticeAction({
        caseId: selectedCase.id,
        approve: false,
      });
      if (!res.success) {
        toast.error(res.error ?? "Failed to cancel notice.");
        return;
      }
      toast.success(res.message ?? "Offboarding case cancelled.");
      router.refresh();
    });
  }

  function handleClearanceUpdate(itemId: string, status: "cleared" | "flagged") {
    startTransition(async () => {
      const res = await updateClearanceItemAction({
        itemId,
        status,
        remarks: remarksMap[itemId] ?? "",
      });
      if (!res.success) {
        toast.error(res.error ?? "Failed to update clearance.");
        return;
      }
      toast.success(res.message ?? "Clearance updated.");
      router.refresh();
    });
  }

  function handleComputeFinalPay() {
    if (!selectedCase) return;
    startTransition(async () => {
      const res = await computeAndGenerateFinalPayAction({
        caseId: selectedCase.id,
        monthlyBasicSalary: Number(monthlySalary) || 0,
        unpaidDaysWorked: Number(unpaidDays) || 0,
        ytdBasicSalaryEarned: Number(ytdBasic) || 0,
        unusedSilDays: Number(silDays) || 0,
        deductionsAmount: Number(deductions) || 0,
        deductionNotes,
        coeIncludeCompensation: coeIncludeComp,
      });
      if (!res.success) {
        toast.error(res.error ?? "Failed to generate Final Pay & COE.");
        return;
      }
      toast.success(res.message ?? "Final Pay & COE PDFs generated.");
      router.refresh();
    });
  }

  function handleFinalizeOffboarding() {
    if (!selectedCase) return;
    startTransition(async () => {
      const res = await finalizeOffboardingAction(selectedCase.id);
      if (!res.success) {
        toast.error(res.error ?? "Cannot complete offboarding yet.");
        return;
      }
      toast.success(res.message ?? "Offboarding completed.");
      router.refresh();
    });
  }

  async function handleDownloadDoc(
    caseId: string,
    docType: "final_pay" | "coe" | "resignation_letter"
  ) {
    const res = await getOffboardingDocumentUrlAction(caseId, docType);
    if (!res.success || !res.data?.url) {
      toast.error(res.error ?? "Could not open document.");
      return;
    }
    window.open(res.data.url, "_blank", "noopener,noreferrer");
  }

  const allCleared =
    selectedCase !== null &&
    selectedCase.clearanceItems.length > 0 &&
    selectedCase.clearanceItems.every((i) => i.status === "cleared");

  useEffect(() => {
    if (!selectedCaseId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedCaseId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedCaseId]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#5B5896]">
            ORGANIZATION &amp; EXIT
          </p>
          <h1 className="mt-1 text-2xl sm:text-[26px] font-bold tracking-tight text-[#1E1B4B]">
            Offboarding &amp; Final Pay
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            Philippine resignation notices, just-cause terminations, departmental exit clearances,
            and DOLE Labor Advisory No. 06-20 final pay releases.
          </p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="indigo">
              <UserCheck className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Active Offboarding Cases
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {kpis.activeCount}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="amber">
              <ClipboardCheck className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Pending Clearances
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {kpis.pendingClearances}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="rose">
              <CalendarClock className="h-5 w-5" />
            </WorkspaceIconBadge>
            <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
              30d DOLE
            </span>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Final Pay Due &le; 7 Days
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {kpis.dueWithin7Days}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="emerald">
              <CheckCircle2 className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Completed Separations
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {kpis.completed}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>
      </div>

      {/* Filters & Search */}
      <WorkspaceCard variant="glass" className="p-4 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", "All Cases"],
                ["pending_review", "Pending Review"],
                ["clearance_in_progress", "Clearance"],
                ["final_pay_ready", "Final Pay Ready"],
                ["completed", "Completed"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                  activeTab === key
                    ? "bg-[#1C1A4E] text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee, ID, or dept..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-3 text-sm text-slate-800 outline-none focus:border-[#1C1A4E] focus:bg-white"
            />
          </div>
        </div>

        {filteredCases.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 py-12 text-center">
            <p className="text-sm font-semibold text-slate-700">No offboarding cases found</p>
            <p className="mt-1 text-xs text-slate-500">
              Cases appear when employees submit resignations or HR initiates termination offboarding.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-3">Employee</th>
                    <th className="py-3 px-3">Separation Type</th>
                    <th className="py-3 px-3">Last Working Day</th>
                    <th className="py-3 px-3">DOLE 30-Day Due</th>
                    <th className="py-3 px-3">Clearance</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCases.map((c) => {
                    const cleared = c.clearanceItems.filter((i) => i.status === "cleared").length;
                    const total = c.clearanceItems.length;
                    const due = getDueBadge(c.finalPayDueDate, c.status);
                    const statusMeta = OFFBOARDING_STATUS_META[c.status];
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-3">
                          <p className="font-bold text-[#1C1A4E]">{c.employeeName}</p>
                          <p className="text-xs text-slate-500">
                            {c.jobTitle} · {c.department}
                          </p>
                        </td>
                        <td className="py-3.5 px-3">
                          <span className="inline-flex rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                            {SEPARATION_TYPE_LABELS[c.separationType]}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 font-medium text-slate-700">
                          {formatManilaDateDisplay(c.lastWorkingDay)}
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-medium text-slate-700">
                              {formatManilaDateDisplay(c.finalPayDueDate)}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${due.className}`}
                            >
                              {due.label}
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-xs font-semibold text-slate-700">
                          {cleared} / {total} cleared
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusMeta.badgeClass}`}
                            >
                              {statusMeta.label}
                            </span>
                            {c.status === "pending_review" &&
                              isTlAcknowledgmentEscalated(
                                c.noticeSubmittedAt,
                                c.tlAcknowledgedAt
                              ) && (
                                <span className="inline-flex rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                                  Escalated to HR (48h SLA)
                                </span>
                              )}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedCaseId(c.id)}
                            className="rounded-xl bg-[#1C1A4E] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2a276d] transition-colors"
                          >
                            Manage Case
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards (375px+) */}
            <div className="grid grid-cols-1 gap-3 md:hidden">
              {filteredCases.map((c) => {
                const cleared = c.clearanceItems.filter((i) => i.status === "cleared").length;
                const total = c.clearanceItems.length;
                const due = getDueBadge(c.finalPayDueDate, c.status);
                const statusMeta = OFFBOARDING_STATUS_META[c.status];
                return (
                  <div
                    key={c.id}
                    className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-[#1C1A4E]">{c.employeeName}</p>
                        <p className="text-xs text-slate-500">
                          {c.jobTitle} · {c.department}
                        </p>
                      </div>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <p className="text-slate-400">Last Day</p>
                        <p className="font-semibold text-slate-800">{c.lastWorkingDay}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">DOLE Due</p>
                        <span
                          className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${due.className}`}
                        >
                          {due.label}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-xs font-semibold text-slate-600">
                        Clearance: {cleared}/{total}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedCaseId(c.id)}
                        className="rounded-xl bg-[#1C1A4E] px-3.5 py-1.5 text-xs font-semibold text-white"
                      >
                        Manage Case
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </WorkspaceCard>

      {/* Case Modal */}
      {mounted &&
        selectedCase &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setSelectedCaseId(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E1B4B]/40 p-4 sm:p-8 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative flex max-h-[calc(100vh-4rem)] w-full max-w-2xl flex-col overflow-hidden rounded-[24px] bg-white shadow-2xl"
            >
              {/* Drawer Header */}
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-[#1C1A4E] px-5 py-4 text-white">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-extrabold">{selectedCase.employeeName}</h2>
                    <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold">
                      {SEPARATION_TYPE_LABELS[selectedCase.separationType]}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-indigo-100">
                    {selectedCase.jobTitle} · {selectedCase.department}
                    {selectedCase.employeeNumber ? ` · ${selectedCase.employeeNumber}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCaseId(null)}
                  className="rounded-xl p-1.5 text-indigo-100 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Drawer Body */}
              <div className="flex-1 overflow-y-auto p-5 space-y-6">
                {/* Timeline & DOLE Deadline */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                    <p className="text-[11px] font-semibold uppercase text-slate-400">
                      Last Working Day
                    </p>
                    <p className="mt-1 text-sm font-bold text-[#1C1A4E]">
                      {formatManilaDateDisplay(selectedCase.lastWorkingDay)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                    <p className="text-[11px] font-semibold uppercase text-slate-400">
                      DOLE 30-Day Due Date
                    </p>
                    <p className="mt-1 text-sm font-bold text-[#1C1A4E]">
                      {formatManilaDateDisplay(selectedCase.finalPayDueDate)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                    <p className="text-[11px] font-semibold uppercase text-slate-400">Status</p>
                    <span
                      className={`mt-1 inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                        OFFBOARDING_STATUS_META[selectedCase.status].badgeClass
                      }`}
                    >
                      {OFFBOARDING_STATUS_META[selectedCase.status].label}
                    </span>
                  </div>
                </div>

                {selectedCase.resignationReason && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Notice / Reason
                      </p>
                      {selectedCase.resignationLetterHash && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          SHA-256 Verified
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap text-sm text-slate-700">
                      {selectedCase.resignationReason}
                    </p>
                    {selectedCase.resignationLetterPdfPath && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-3">
                        <span className="text-[11px] text-slate-500">
                          {selectedCase.resignationSignedAt
                            ? `Signed ${new Date(selectedCase.resignationSignedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}`
                            : "Formal Resignation Letter PDF"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadDoc(selectedCase.id, "resignation_letter")
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2a276d]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          View Signed Resignation Letter (PDF)
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Pending HR / TL Acknowledgment */}
                {selectedCase.status === "pending_review" && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-amber-900">
                        <AlertTriangle className="h-4 w-4" />
                        <h3 className="text-sm font-bold">
                          Notice Acknowledgment &amp; Turnover Date (Art. 300)
                        </h3>
                      </div>
                      {isTlAcknowledgmentEscalated(
                        selectedCase.noticeSubmittedAt,
                        selectedCase.tlAcknowledgedAt
                      ) ? (
                        <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                          Escalated to HR (48h SLA)
                        </span>
                      ) : selectedCase.tlAcknowledgedAt ? (
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                          TL Acknowledged
                        </span>
                      ) : (
                        <span className="rounded-full border border-amber-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                          Awaiting TL Acknowledgment (HR Intake Available)
                        </span>
                      )}
                    </div>

                    {selectedCase.tlProposedLastDay && (
                      <div className="rounded-xl border border-indigo-200 bg-white p-2.5 text-xs text-slate-700">
                        <strong className="text-[#1C1A4E]">TL Proposed Turnover Date:</strong>{" "}
                        {formatManilaDateDisplay(selectedCase.tlProposedLastDay)}
                        {selectedCase.tlNotes ? ` — ${selectedCase.tlNotes}` : ""}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          Confirmed / Proposed Last Working Day
                        </label>
                        <input
                          type="date"
                          value={adjustedLwd}
                          onChange={(e) => setAdjustedLwd(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                        />
                      </div>
                      {selectedCase.earlyReleaseRequested && (
                        <label className="flex items-center gap-2 pt-5 text-xs font-semibold text-slate-800">
                          <input
                            type="checkbox"
                            checked={earlyReleaseApproved}
                            onChange={(e) => setEarlyReleaseApproved(e.target.checked)}
                            className="h-4 w-4 rounded border-slate-300 text-[#1C1A4E]"
                          />
                          Confirm Early Release Waiver
                        </label>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Intake / Turnover Notes (Optional)
                      </label>
                      <input
                        type="text"
                        value={hrIntakeNotes}
                        onChange={(e) => setHrIntakeNotes(e.target.value)}
                        placeholder="e.g., 30-day statutory notice confirmed, or reason for turnover date adjustment"
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleAcknowledgeNotice("acknowledge")}
                        className="rounded-xl bg-[#1C1A4E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a276d] disabled:opacity-50"
                      >
                        Acknowledge Notice (HR Intake)
                      </button>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleAcknowledgeNotice("propose_date_adjustment")}
                        className="rounded-xl border border-indigo-200 bg-white px-4 py-2 text-xs font-semibold text-[#1C1A4E] hover:bg-indigo-50 disabled:opacity-50"
                      >
                        Propose Date Adjustment
                      </button>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={handleCancelNotice}
                        className="rounded-xl border border-rose-200 bg-white px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        Cancel Request
                      </button>
                    </div>
                  </div>
                )}

                {/* Departmental Exit Clearance Checklist */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#1C1A4E]">
                      Departmental Exit Clearance Checklist
                    </h3>
                    <span className="text-xs font-semibold text-slate-500">
                      {selectedCase.clearanceItems.filter((i) => i.status === "cleared").length} /{" "}
                      {selectedCase.clearanceItems.length} Cleared
                    </span>
                  </div>

                  {/* Live System Accountability Checks */}
                  <div className="flex flex-wrap gap-2 rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-[11px]">
                    <span
                      className={`rounded-full border px-2.5 py-0.5 font-semibold ${
                        selectedCase.accountability.pendingLeavesAndUndertime > 0
                          ? "border-amber-200 bg-amber-50 text-amber-800"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      Pending Leave / Undertime:{" "}
                      {selectedCase.accountability.pendingLeavesAndUndertime}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 font-semibold ${
                        selectedCase.accountability.futureShiftsPastLwd > 0
                          ? "border-amber-200 bg-amber-50 text-amber-800"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      Future Shifts Past LWD:{" "}
                      {selectedCase.accountability.futureShiftsPastLwd}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 font-semibold ${
                        selectedCase.accountability.openIncidentReports > 0
                          ? "border-rose-200 bg-rose-50 text-rose-700"
                          : "border-emerald-200 bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      Open Incident Reports:{" "}
                      {selectedCase.accountability.openIncidentReports}
                    </span>
                  </div>

                  <div className="space-y-3">
                    {selectedCase.clearanceItems.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-3.5 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="text-xs font-bold uppercase tracking-wider text-[#1C1A4E]">
                              {item.department}
                            </p>
                            <p className="text-sm font-medium text-slate-800">{item.itemTitle}</p>
                          </div>
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                              item.status === "cleared"
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                : item.status === "flagged"
                                  ? "border-rose-200 bg-rose-50 text-rose-700"
                                  : "border-amber-200 bg-amber-50 text-amber-800"
                            }`}
                          >
                            {item.status}
                          </span>
                        </div>

                        {item.status === "cleared" ||
                        selectedCase.status === "completed" ||
                        selectedCase.status === "cancelled" ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2 text-xs text-slate-600">
                            <span>
                              {item.remarks ? `Remarks: ${item.remarks}` : "Verified & locked"}
                            </span>
                            {item.status === "cleared" && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Cleared (Locked)
                                {item.clearedAt
                                  ? ` · ${new Date(item.clearedAt).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric" })}`
                                  : ""}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              value={remarksMap[item.id] ?? ""}
                              onChange={(e) =>
                                setRemarksMap((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              placeholder="Remarks (optional)"
                              className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                            />
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => handleClearanceUpdate(item.id, "cleared")}
                                className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                              >
                                Clear
                              </button>
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => handleClearanceUpdate(item.id, "flagged")}
                                className="rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                              >
                                Flag
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Final Pay Calculator & PDF Generation */}
                <div className="rounded-2xl border border-indigo-100 bg-indigo-50/30 p-4 space-y-4">
                  <div className="flex items-center gap-2 text-[#1C1A4E]">
                    <Banknote className="h-4 w-4" />
                    <h3 className="text-sm font-bold">
                      Philippine Final Pay Calculator (DOLE Advisory No. 06-20)
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Monthly Basic Salary (PHP)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={monthlySalary}
                        onChange={(e) => setMonthlySalary(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Unpaid Days Worked
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        value={unpaidDays}
                        onChange={(e) => setUnpaidDays(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        YTD Basic Earned (P.D. 851 13th Month)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={ytdBasic}
                        onChange={(e) => setYtdBasic(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Unused SIL Days (Max 5)
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="5"
                        step="0.5"
                        value={silDays}
                        onChange={(e) => setSilDays(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Deductions / Accountabilities (PHP)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={deductions}
                        onChange={(e) => setDeductions(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Deduction Notes
                      </label>
                      <input
                        type="text"
                        value={deductionNotes}
                        onChange={(e) => setDeductionNotes(e.target.value)}
                        placeholder="e.g., Unreturned headset"
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={coeIncludeComp}
                      onChange={(e) => setCoeIncludeComp(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-[#1C1A4E]"
                    />
                    Include monthly basic compensation on Certificate of Employment (COE)
                  </label>

                  {/* Live Preview */}
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-1.5 text-xs">
                    <div className="flex justify-between text-slate-700">
                      <span>Unpaid Salary ({livePreview.unpaid_days_worked}d):</span>
                      <span className="font-semibold">{formatPhp(livePreview.unpaid_salary)}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>Pro-Rated 13th Month (P.D. 851):</span>
                      <span className="font-semibold">
                        {formatPhp(livePreview.prorated_13th_month)}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>SIL Conversion ({livePreview.sil_conversion_days}d):</span>
                      <span className="font-semibold">
                        {formatPhp(livePreview.sil_conversion_amount)}
                      </span>
                    </div>
                    <div className="flex justify-between text-rose-700">
                      <span>Deductions:</span>
                      <span className="font-semibold">
                        - {formatPhp(livePreview.deductions_amount)}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-emerald-200 pt-1.5 text-sm font-extrabold text-emerald-900">
                      <span>Net Final Pay:</span>
                      <span>{formatPhp(livePreview.net_final_pay)}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {selectedCase.status !== "completed" &&
                      selectedCase.status !== "cancelled" && (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={handleComputeFinalPay}
                          className="inline-flex items-center gap-2 rounded-xl bg-[#1C1A4E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a276d] disabled:opacity-50"
                        >
                          <FileText className="h-4 w-4" />
                          Generate Final Pay & COE PDFs
                        </button>
                      )}

                    {selectedCase.finalPayPdfPath && (
                      <button
                        type="button"
                        onClick={() => handleDownloadDoc(selectedCase.id, "final_pay")}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#1C1A4E] hover:bg-slate-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Final Pay PDF
                      </button>
                    )}

                    {selectedCase.coePdfPath && (
                      <button
                        type="button"
                        onClick={() => handleDownloadDoc(selectedCase.id, "coe")}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#1C1A4E] hover:bg-slate-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        COE PDF
                      </button>
                    )}
                  </div>
                </div>

                {/* Complete Offboarding CTA */}
                {selectedCase.status !== "completed" &&
                  selectedCase.status !== "cancelled" && (
                    <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-sm font-bold text-[#1C1A4E]">Finalize Separation</p>
                        <p className="text-xs text-slate-600">
                          Requires all clearance items cleared, Final Pay + COE PDFs generated, and
                          Last Working Day reached.
                        </p>
                        {allCleared &&
                          selectedCase.finalPayPdfPath &&
                          !canFinalizeSeparationToday(selectedCase.lastWorkingDay) && (
                            <span className="mt-2 inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-[11px] font-bold text-[#1C1A4E]">
                              Clearance Complete — Active Until{" "}
                              {formatManilaDateDisplay(selectedCase.lastWorkingDay)}
                            </span>
                          )}
                      </div>
                      <button
                        type="button"
                        disabled={
                          isPending ||
                          !allCleared ||
                          !selectedCase.finalPayPdfPath ||
                          !selectedCase.finalPayBreakdown ||
                          !canFinalizeSeparationToday(selectedCase.lastWorkingDay)
                        }
                        onClick={handleFinalizeOffboarding}
                        className="shrink-0 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Complete Offboarding
                      </button>
                    </div>
                  )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
