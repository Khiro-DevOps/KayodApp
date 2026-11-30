"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Archive, Download, FileText, RefreshCw } from "lucide-react";
import { formatManilaDateDisplay, formatPhp } from "@/lib/offboarding-calculations";
import {
  getOffboardingDocumentUrlAction,
  requestCoeAction,
} from "@/app/actions/offboarding";

export interface SeparationRecordItem {
  caseId: string;
  companyName: string;
  position: string;
  startDate: string | null;
  endDate: string;
  netFinalPay: number | null;
  finalPayPdfPath: string | null;
  coePdfPath: string | null;
  coeIncludeCompensation: boolean;
}

export default function SeparationRecordsVault({
  records,
}: {
  records: SeparationRecordItem[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [compMap, setCompMap] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const r of records) {
      init[r.caseId] = r.coeIncludeCompensation;
    }
    return init;
  });

  if (records.length === 0) return null;

  async function handleDownload(
    caseId: string,
    docType: "coe" | "final_pay"
  ) {
    const res = await getOffboardingDocumentUrlAction(caseId, docType);
    if (!res.success || !res.data?.url) {
      toast.error(res.error ?? "Document is not available yet.");
      return;
    }
    window.open(res.data.url, "_blank", "noopener,noreferrer");
  }

  function handleRegenerateCoe(caseId: string) {
    startTransition(async () => {
      const res = await requestCoeAction({
        caseId,
        includeCompensation: Boolean(compMap[caseId]),
      });
      if (!res.success) {
        toast.error(res.error ?? "Failed to regenerate COE.");
        return;
      }
      toast.success(res.message ?? "COE updated.");
      router.refresh();
    });
  }

  return (
    <div
      id="separation-records"
      className="rounded-3xl border border-indigo-100 bg-white p-5 sm:p-6 shadow-xs space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2 text-[#1C1A4E]">
          <Archive className="h-5 w-5" />
          <div>
            <h2 className="text-base font-bold">
              Past Employment &amp; Separation Records
            </h2>
            <p className="text-xs text-slate-500">
              Your Certificate of Employment, Final Pay Statement, and historical payslips remain
              accessible here.
            </p>
          </div>
        </div>
        <Link
          href="/employee/payslips"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#1C1A4E] hover:bg-slate-100"
        >
          <FileText className="h-3.5 w-3.5" />
          Historical Payslips
        </Link>
      </div>

      <div className="space-y-4">
        {records.map((rec) => (
          <div
            key={rec.caseId}
            className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-extrabold text-[#1C1A4E]">{rec.companyName}</p>
                <p className="text-xs font-medium text-slate-600">{rec.position}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {rec.startDate ? formatManilaDateDisplay(rec.startDate) : "Start Date N/A"} —{" "}
                  {formatManilaDateDisplay(rec.endDate)}
                </p>
              </div>
              {rec.netFinalPay != null && (
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
                  Net Final Pay: {formatPhp(rec.netFinalPay)}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-2 rounded-xl border border-slate-200/70 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(compMap[rec.caseId])}
                  onChange={(e) =>
                    setCompMap((prev) => ({
                      ...prev,
                      [rec.caseId]: e.target.checked,
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-[#1C1A4E]"
                />
                Include compensation on COE
              </label>
              <button
                type="button"
                disabled={isPending}
                onClick={() => handleRegenerateCoe(rec.caseId)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1C1A4E] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#2a276d] disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Regenerate COE
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {rec.coePdfPath && (
                <button
                  type="button"
                  onClick={() => handleDownload(rec.caseId, "coe")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-bold text-[#1C1A4E] hover:bg-indigo-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  Certificate of Employment (PDF)
                </button>
              )}
              {rec.finalPayPdfPath && (
                <button
                  type="button"
                  onClick={() => handleDownload(rec.caseId, "final_pay")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  Final Pay Statement (PDF)
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
