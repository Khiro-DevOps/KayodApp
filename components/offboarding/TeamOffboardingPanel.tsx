"use client";

import { DatePicker } from "@/components/ui/DatePicker";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Download,
  UserMinus,
} from "lucide-react";
import {
  OFFBOARDING_STATUS_META,
  SEPARATION_TYPE_LABELS,
  formatManilaDateDisplay,
  isTlAcknowledgmentEscalated,
  type ClearanceItemStatus,
  type OffboardingStatus,
  type SeparationType,
} from "@/lib/offboarding-calculations";
import {
  acknowledgeResignationAction,
  getOffboardingDocumentUrlAction,
  updateClearanceItemAction,
} from "@/app/actions/offboarding";

export interface TeamOffboardingCaseItem {
  id: string;
  employeeId: string;
  employeeName: string;
  jobTitle: string;
  separationType: SeparationType;
  status: OffboardingStatus;
  noticeSubmittedAt: string;
  lastWorkingDay: string;
  finalPayDueDate: string;
  earlyReleaseRequested: boolean;
  resignationLetterPdfPath: string | null;
  tlAcknowledgedAt: string | null;
  tlProposedLastDay: string | null;
  tlNotes: string | null;
  clearanceItems: Array<{
    id: string;
    department: string;
    itemTitle: string;
    status: ClearanceItemStatus;
    remarks: string | null;
  }>;
}

export default function TeamOffboardingPanel({
  cases,
}: {
  cases: TeamOffboardingCaseItem[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [proposedDateMap, setProposedDateMap] = useState<Record<string, string>>({});
  const [notesMap, setNotesMap] = useState<Record<string, string>>({});
  const [remarksMap, setRemarksMap] = useState<Record<string, string>>({});

  if (cases.length === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-8 text-center">
        <UserMinus className="mx-auto h-8 w-8 text-slate-400" />
        <p className="mt-3 text-sm font-bold text-[#1C1A4E]">
          No Active Team Offboarding Cases
        </p>
        <p className="mt-1 text-xs text-slate-500">
          When a direct report submits a resignation notice, it will appear here for Team Lead
          acknowledgment and Supervisor/IT clearance.
        </p>
      </div>
    );
  }

  function handleAcknowledge(
    c: TeamOffboardingCaseItem,
    actionType: "acknowledge" | "propose_date_adjustment"
  ) {
    startTransition(async () => {
      const res = await acknowledgeResignationAction({
        caseId: c.id,
        actionType,
        proposedLastDay: proposedDateMap[c.id] || c.lastWorkingDay,
        notes: notesMap[c.id] || undefined,
      });
      if (!res.success) {
        toast.error(res.error ?? "Failed to update notice.");
        return;
      }
      toast.success(res.message ?? "Updated.");
      router.refresh();
    });
  }

  function handleClearance(itemId: string, status: "cleared" | "flagged") {
    startTransition(async () => {
      const res = await updateClearanceItemAction({
        itemId,
        status,
        remarks: remarksMap[itemId] ?? "",
      });
      if (!res.success) {
        toast.error(res.error ?? "Failed to update clearance item.");
        return;
      }
      toast.success(res.message ?? "Clearance updated.");
      router.refresh();
    });
  }

  async function handleViewLetter(caseId: string) {
    const res = await getOffboardingDocumentUrlAction(caseId, "resignation_letter");
    if (!res.success || !res.data?.url) {
      toast.error(res.error ?? "Signed letter not available.");
      return;
    }
    window.open(res.data.url, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="space-y-4">
      {cases.map((c) => {
        const escalated = isTlAcknowledgmentEscalated(
          c.noticeSubmittedAt,
          c.tlAcknowledgedAt
        );
        const tlClearanceItems = c.clearanceItems.filter(
          (item) =>
            item.department === "Supervisor / Operations" ||
            item.department === "IT & Company Assets"
        );

        return (
          <div
            key={c.id}
            className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
          >
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-extrabold text-[#1C1A4E]">
                    {c.employeeName}
                  </h3>
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                    {SEPARATION_TYPE_LABELS[c.separationType]}
                  </span>
                  {escalated && (
                    <span className="rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                      Escalated to HR (48h SLA)
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-500">{c.jobTitle}</p>
              </div>

              <span
                className={`rounded-full border px-3 py-1 text-xs font-bold ${
                  OFFBOARDING_STATUS_META[c.status].badgeClass
                }`}
              >
                {OFFBOARDING_STATUS_META[c.status].label}
              </span>
            </div>

            {/* Dates & Signed Letter */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3">
                <p className="text-[11px] font-semibold uppercase text-slate-400">
                  Last Working Day
                </p>
                <p className="mt-0.5 text-sm font-bold text-[#1C1A4E]">
                  {formatManilaDateDisplay(c.lastWorkingDay)}
                </p>
              </div>
              <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-3">
                <p className="flex items-center gap-1 text-[11px] font-semibold uppercase text-amber-800">
                  <CalendarClock className="h-3.5 w-3.5" />
                  DOLE 30-Day Due
                </p>
                <p className="mt-0.5 text-sm font-bold text-amber-950">
                  {formatManilaDateDisplay(c.finalPayDueDate)}
                </p>
              </div>
              <div className="flex items-center justify-start sm:justify-end">
                {c.resignationLetterPdfPath && (
                  <button
                    type="button"
                    onClick={() => handleViewLetter(c.id)}
                    className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-bold text-[#1C1A4E] hover:bg-indigo-100"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Signed Resignation PDF
                  </button>
                )}
              </div>
            </div>

            {/* TL Notice Acknowledgment */}
            {!c.tlAcknowledgedAt && c.status !== "completed" && c.status !== "cancelled" && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 space-y-3">
                <p className="text-xs font-bold text-amber-900">
                  Team Lead Acknowledgment &amp; Turnover Alignment (Art. 300)
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Turnover / Last Working Day
                    </label>
                    <DatePicker
                      value={proposedDateMap[c.id] ?? c.lastWorkingDay}
                      onChange={(val) =>
                        setProposedDateMap((prev) => ({
                          ...prev,
                          [c.id]: val,
                        }))
                      }
                      placeholder="Select date"
                      triggerClassName="!py-2 !text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700">
                      Turnover Notes (Optional)
                    </label>
                    <input
                      type="text"
                      value={notesMap[c.id] ?? ""}
                      onChange={(e) =>
                        setNotesMap((prev) => ({ ...prev, [c.id]: e.target.value }))
                      }
                      placeholder="Handover plan or reason for date adjustment"
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleAcknowledge(c, "acknowledge")}
                    className="min-h-[44px] sm:min-h-0 rounded-xl bg-[#1C1A4E] px-4 py-2 text-xs font-bold text-white hover:bg-[#2a276d] disabled:opacity-50"
                  >
                    Acknowledge Notice
                  </button>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleAcknowledge(c, "propose_date_adjustment")}
                    className="min-h-[44px] sm:min-h-0 rounded-xl border border-indigo-200 bg-white px-4 py-2 text-xs font-bold text-[#1C1A4E] hover:bg-indigo-50 disabled:opacity-50"
                  >
                    Propose Turnover Date Adjustment
                  </button>
                </div>
              </div>
            )}

            {c.tlAcknowledgedAt && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                Notice acknowledged by Team Lead
                {c.tlProposedLastDay
                  ? ` · Proposed date: ${formatManilaDateDisplay(c.tlProposedLastDay)}`
                  : ""}
              </div>
            )}

            {/* TL Exit Clearance Items (Supervisor / Operations & IT & Company Assets) */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#1C1A4E]">
                <ClipboardCheck className="h-4 w-4" />
                Supervisor &amp; Asset Exit Clearance
              </div>
              {tlClearanceItems.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-bold uppercase text-[#1C1A4E]">
                        {item.department}
                      </p>
                      <p className="text-xs font-medium text-slate-800">{item.itemTitle}</p>
                    </div>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${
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
                  c.status === "completed" ||
                  c.status === "cancelled" ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2 text-xs text-slate-600">
                      <span>
                        {item.remarks ? `Remarks: ${item.remarks}` : "Verified & locked"}
                      </span>
                      {item.status === "cleared" && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" />
                          Cleared (Locked)
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        value={remarksMap[item.id] ?? item.remarks ?? ""}
                        onChange={(e) =>
                          setRemarksMap((prev) => ({
                            ...prev,
                            [item.id]: e.target.value,
                          }))
                        }
                        placeholder="Handover / asset remarks (optional)"
                        className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleClearance(item.id, "cleared")}
                          className="min-h-[44px] sm:min-h-0 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          Clear
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleClearance(item.id, "flagged")}
                          className="min-h-[44px] sm:min-h-0 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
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
        );
      })}
    </div>
  );
}
