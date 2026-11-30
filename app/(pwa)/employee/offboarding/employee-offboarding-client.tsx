"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSignature,
  FileText,
  Lock,
  Scale,
  Send,
  ShieldCheck,
  Upload,
} from "lucide-react";
import {
  OFFBOARDING_STATUS_META,
  SEPARATION_TYPE_LABELS,
  diffCalendarDays,
  formatManilaDateDisplay,
  formatPhp,
  getTodayPhtDate,
} from "@/lib/offboarding-calculations";
import {
  getOffboardingDocumentUrlAction,
  requestCoeAction,
  submitVoluntaryResignationAction,
} from "@/app/actions/offboarding";
import SignaturePad from "@/components/disciplinary/SignaturePad";
import PwaHeroBanner from "@/components/pwa/PwaHeroBanner";
import type { EmployeeOffboardingCaseData } from "./page";

type LetterMode = "compose" | "upload";

export default function EmployeeOffboardingClient({
  companyName,
  employeeName,
  employeePosition,
  employeeDepartment,
  employeeNumber,
  isSeparated,
  defaultLastWorkingDay,
  activeCase,
}: {
  companyName: string;
  employeeName: string;
  employeePosition: string;
  employeeDepartment: string;
  employeeNumber: string | null;
  isSeparated: boolean;
  defaultLastWorkingDay: string;
  activeCase: EmployeeOffboardingCaseData | null;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [letterMode, setLetterMode] = useState<LetterMode>("compose");
  const [lastWorkingDay, setLastWorkingDay] = useState(defaultLastWorkingDay);
  const [earlyRelease, setEarlyRelease] = useState(false);
  const [reason, setReason] = useState("");
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [ra8792Confirmed, setRa8792Confirmed] = useState(false);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);

  const [includeComp, setIncludeComp] = useState(
    activeCase?.coeIncludeCompensation ?? false
  );

  const noticeDays = diffCalendarDays(getTodayPhtDate(), lastWorkingDay);
  const requiresEarlyRelease = noticeDays < 30;

  function handleSubmitResignation(e: React.FormEvent) {
    e.preventDefault();
    const formData = new FormData();
    formData.set("mode", letterMode);
    formData.set("lastWorkingDay", lastWorkingDay);
    formData.set(
      "earlyReleaseRequested",
      String(earlyRelease || requiresEarlyRelease)
    );
    formData.set("resignationReason", reason);

    if (letterMode === "compose") {
      if (signatureDataUrl) {
        formData.set("signatureDataUrl", signatureDataUrl);
      }
      formData.set("typedSignatureName", employeeName);
      formData.set("ra8792Confirmed", String(ra8792Confirmed));
    } else if (uploadedFile) {
      formData.set("signedPdf", uploadedFile);
    }

    startTransition(async () => {
      const res = await submitVoluntaryResignationAction(formData);
      if (!res.success) {
        toast.error(res.error ?? "Failed to submit resignation.");
        return;
      }
      toast.success(res.message ?? "Signed resignation letter submitted.");
      router.refresh();
    });
  }

  function handleRequestCoe() {
    if (!activeCase) return;
    startTransition(async () => {
      const res = await requestCoeAction({
        caseId: activeCase.id,
        includeCompensation: includeComp,
      });
      if (!res.success) {
        toast.error(res.error ?? "Failed to generate COE.");
        return;
      }
      toast.success(res.message ?? "COE generated.");
      router.refresh();
    });
  }

  async function handleDownload(
    docType: "final_pay" | "coe" | "resignation_letter"
  ) {
    if (!activeCase) return;
    const res = await getOffboardingDocumentUrlAction(activeCase.id, docType);
    if (!res.success || !res.data?.url) {
      toast.error(res.error ?? "Document is not available yet.");
      return;
    }
    window.open(res.data.url, "_blank", "noopener,noreferrer");
  }

  const statusPill = isSeparated
    ? "Post-Employment Read-Only"
    : activeCase
      ? OFFBOARDING_STATUS_META[activeCase.status].label
      : "Active Employment";

  const milestones = [
    {
      label: "Formal Notice Submitted",
      done: Boolean(activeCase),
    },
    {
      label: "HR Notice Review",
      done: Boolean(
        activeCase && activeCase.status !== "pending_review" && activeCase.status !== "cancelled"
      ),
    },
    {
      label: "Departmental Exit Clearance",
      done: Boolean(
        activeCase &&
          activeCase.clearanceItems.length > 0 &&
          activeCase.clearanceItems.every((i) => i.status === "cleared")
      ),
    },
    {
      label: "Final Pay & COE Generated",
      done: Boolean(activeCase?.finalPayPdfPath && activeCase?.coePdfPath),
    },
    {
      label: "Offboarding Completed",
      done: activeCase?.status === "completed",
    },
  ];

  return (
    <div className="w-full min-w-0 flex flex-col space-y-6 pb-24">
      <PwaHeroBanner
        eyebrow={companyName}
        title={isSeparated ? "Post-Employment Read-Only Portal" : "Resignation & Offboarding"}
        subtitle={
          isSeparated
            ? "Your employment has concluded. Download your signed Resignation Letter, Certificate of Employment, Final Pay Summary, and historical payslips."
            : "Submit a formal 30-day voluntary resignation notice (Art. 300) or track your exit clearance and DOLE 30-day final pay."
        }
        badge={
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/15 px-3.5 py-1.5 text-xs font-bold text-white">
            {isSeparated && <Lock className="h-3.5 w-3.5" />}
            {statusPill}
          </span>
        }
      />

      {/* Spacious 12-Column Desktop / Single-Column Mobile Workspace Grid */}
      <div className="mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left / Main Column */}
          <div className="lg:col-span-8 space-y-6 min-w-0">
            {isSeparated && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Link
                  href="/employee/payslips"
                  className="flex items-center justify-between rounded-2xl border border-indigo-100 bg-white p-4 shadow-xs hover:border-[#1C1A4E] transition-colors"
                >
                  <div>
                    <p className="text-sm font-bold text-[#1C1A4E]">Historical Payslips</p>
                    <p className="text-xs text-slate-500">View & download past pay periods</p>
                  </div>
                  <FileText className="h-5 w-5 text-[#1C1A4E]" />
                </Link>
                <Link
                  href="/employee/profile"
                  className="flex items-center justify-between rounded-2xl border border-indigo-100 bg-white p-4 shadow-xs hover:border-[#1C1A4E] transition-colors"
                >
                  <div>
                    <p className="text-sm font-bold text-[#1C1A4E]">Employment Profile</p>
                    <p className="text-xs text-slate-500">View archived role & separation date</p>
                  </div>
                  <Lock className="h-5 w-5 text-slate-500" />
                </Link>
              </div>
            )}

            {/* Formal Signed Resignation Letter Flow (when no active case and not separated) */}
            {!activeCase && !isSeparated && (
              <form
                onSubmit={handleSubmitResignation}
                className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-6"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
                  <div>
                    <h2 className="text-lg font-extrabold text-[#1C1A4E]">
                      Formal Notice of Voluntary Resignation
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Art. 300 [285], Labor Code of the Philippines · Generates an auditable signed PDF
                    </p>
                  </div>
                </div>

                {/* Mode Switcher */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setLetterMode("compose")}
                    className={`min-h-[44px] flex items-center justify-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-bold transition-colors ${
                      letterMode === "compose"
                        ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <FileSignature className="h-4 w-4" />
                    Compose & E-Sign Letter
                  </button>
                  <button
                    type="button"
                    onClick={() => setLetterMode("upload")}
                    className={`min-h-[44px] flex items-center justify-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-bold transition-colors ${
                      letterMode === "upload"
                        ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <Upload className="h-4 w-4" />
                    Upload Pre-Signed PDF
                  </button>
                </div>

                {/* Dates & Early Release */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Proposed Last Working Day
                    </label>
                    <input
                      type="date"
                      required
                      value={lastWorkingDay}
                      onChange={(e) => setLastWorkingDay(e.target.value)}
                      className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm outline-none focus:border-[#1C1A4E] focus:bg-white"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Notice period:{" "}
                      <span className="font-bold text-[#1C1A4E]">
                        {noticeDays} calendar day(s)
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-col justify-center">
                    <label className="min-h-[44px] flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={earlyRelease || requiresEarlyRelease}
                        onChange={(e) => setEarlyRelease(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1C1A4E]"
                      />
                      <span>
                        <strong className="block text-[#1C1A4E]">Request Early Release</strong>
                        {requiresEarlyRelease
                          ? "Required because your proposed last working day is under 30 days."
                          : "Optional if you wish to request an earlier separation date."}
                      </span>
                    </label>
                  </div>
                </div>

                {letterMode === "compose" ? (
                  <>
                    {/* Structured Art. 300 Letter Preview */}
                    <div className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4 space-y-2 text-xs text-slate-700 leading-relaxed">
                      <p className="font-bold uppercase tracking-wider text-[#1C1A4E]">
                        Formal Letter Preview (A4 PDF)
                      </p>
                      <p>
                        <strong>To:</strong> Human Resources &amp; Management, {companyName}
                      </p>
                      <p>
                        <strong>Subject:</strong> Formal Notice of Voluntary Resignation (Art. 300 [285])
                      </p>
                      <p className="text-slate-600">
                        I, <strong>{employeeName}</strong> ({employeePosition} · {employeeDepartment}
                        {employeeNumber ? ` · ${employeeNumber}` : ""}), hereby submit my formal
                        voluntary resignation with a proposed last working day of{" "}
                        <strong>{formatManilaDateDisplay(lastWorkingDay)}</strong>
                        {earlyRelease || requiresEarlyRelease
                          ? " (with request for early release)"
                          : " (observing the 30-day statutory notice)"}
                        .
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Resignation Statement / Reason
                      </label>
                      <textarea
                        required
                        rows={4}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="State your resignation reason and transition/handover commitment..."
                        className="mt-1 w-full rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-sm outline-none focus:border-[#1C1A4E] focus:bg-white"
                      />
                    </div>

                    {/* Signature Pad */}
                    <div className="space-y-3">
                      <SignaturePad
                        defaultName={employeeName}
                        label="Employee Digital Signature"
                        disclaimer="Your signature will be embedded into the formal A4 Resignation Letter PDF with a SHA-256 verification digest."
                        onChange={setSignatureDataUrl}
                      />

                      <label className="flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ra8792Confirmed}
                          onChange={(e) => setRa8792Confirmed(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1C1A4E]"
                        />
                        <span>
                          I attest under <strong>Republic Act No. 8792</strong> (E-Commerce Act) that
                          this electronic signature represents my binding voluntary resignation notice.
                        </span>
                      </label>
                    </div>
                  </>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Upload Signed Resignation Letter (.pdf, max 5 MB)
                      </label>
                      <input
                        type="file"
                        accept="application/pdf,.pdf"
                        required
                        onChange={(e) => setUploadedFile(e.target.files?.[0] ?? null)}
                        className="mt-1.5 block w-full rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-4 text-xs text-slate-700 file:mr-4 file:rounded-xl file:border-0 file:bg-[#1C1A4E] file:px-4 file:py-2 file:text-xs file:font-bold file:text-white hover:file:bg-[#2a276d]"
                      />
                      {uploadedFile && (
                        <p className="mt-1.5 text-xs font-semibold text-emerald-700">
                          Selected: {uploadedFile.name} (
                          {(uploadedFile.size / 1024).toFixed(1)} KB)
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Additional Notes for HR (Optional)
                      </label>
                      <textarea
                        rows={3}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="Optional handover notes or early release justification..."
                        className="mt-1 w-full rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-sm outline-none focus:border-[#1C1A4E] focus:bg-white"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isPending}
                  className="min-h-[44px] inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-2xl bg-[#1C1A4E] px-6 py-3 text-sm font-bold text-white hover:bg-[#2a276d] disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  {letterMode === "compose"
                    ? "Sign & Submit Resignation Letter"
                    : "Upload Signed Letter & Submit"}
                </button>
              </form>
            )}

            {/* Active or Completed Offboarding Tracker */}
            {activeCase && (
              <div className="space-y-6">
                <div className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                        {SEPARATION_TYPE_LABELS[activeCase.separationType]}
                      </p>
                      <h2 className="text-lg font-extrabold text-[#1C1A4E]">
                        Offboarding &amp; Clearance Tracker
                      </h2>
                    </div>
                    <span
                      className={`rounded-full border px-3 py-1 text-xs font-bold ${
                        OFFBOARDING_STATUS_META[activeCase.status].badgeClass
                      }`}
                    >
                      {OFFBOARDING_STATUS_META[activeCase.status].label}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5">
                      <p className="text-[11px] font-semibold uppercase text-slate-400">
                        Last Working Day
                      </p>
                      <p className="mt-1 text-sm font-bold text-[#1C1A4E]">
                        {formatManilaDateDisplay(activeCase.lastWorkingDay)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase text-amber-800">
                        <CalendarClock className="h-3.5 w-3.5" />
                        DOLE 30-Day Final Pay Due Date
                      </div>
                      <p className="mt-1 text-sm font-bold text-amber-950">
                        {formatManilaDateDisplay(activeCase.finalPayDueDate)}
                      </p>
                    </div>
                  </div>

                  {activeCase.resignationLetterPdfPath && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-3.5">
                      <div className="flex items-center gap-2 text-xs text-[#1C1A4E]">
                        <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                        <span>
                          <strong>Signed Resignation Letter</strong>
                          {activeCase.resignationLetterHash
                            ? ` · SHA-256 ${activeCase.resignationLetterHash.slice(0, 12)}...`
                            : ""}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownload("resignation_letter")}
                        className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#2a276d]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download Signed Letter
                      </button>
                    </div>
                  )}
                </div>

                {/* Exit Clearance Checklist */}
                <div className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-[#1C1A4E]">
                      <ClipboardCheck className="h-5 w-5" />
                      <h3 className="text-base font-bold">Exit Clearance Checklist</h3>
                    </div>
                    <span className="text-xs font-semibold text-slate-500">
                      {activeCase.clearanceItems.filter((i) => i.status === "cleared").length} /{" "}
                      {activeCase.clearanceItems.length} Cleared
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {activeCase.clearanceItems.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col gap-2 rounded-2xl border border-slate-100 bg-slate-50/70 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wider text-[#1C1A4E]">
                            {item.department}
                          </p>
                          <p className="text-sm font-medium text-slate-800">{item.itemTitle}</p>
                          {item.remarks && (
                            <p className="mt-0.5 text-xs text-slate-500">Remarks: {item.remarks}</p>
                          )}
                        </div>
                        <span
                          className={`self-start sm:self-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${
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
                    ))}
                  </div>
                </div>

                {/* Final Pay & COE Documents */}
                <div className="rounded-3xl border border-indigo-100 bg-white p-5 sm:p-6 shadow-xs space-y-4">
                  <div className="flex items-center gap-2 text-[#1C1A4E]">
                    <CheckCircle2 className="h-5 w-5" />
                    <h3 className="text-base font-bold">
                      Final Pay Summary &amp; Certificate of Employment (COE)
                    </h3>
                  </div>

                  {activeCase.finalPayBreakdown ? (
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-1.5 text-xs">
                      <div className="flex justify-between">
                        <span>Unpaid Salary:</span>
                        <span className="font-semibold">
                          {formatPhp(activeCase.finalPayBreakdown.unpaid_salary)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Pro-Rated 13th Month (P.D. 851):</span>
                        <span className="font-semibold">
                          {formatPhp(activeCase.finalPayBreakdown.prorated_13th_month)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>SIL Conversion:</span>
                        <span className="font-semibold">
                          {formatPhp(activeCase.finalPayBreakdown.sil_conversion_amount)}
                        </span>
                      </div>
                      <div className="flex justify-between text-rose-700">
                        <span>Deductions:</span>
                        <span className="font-semibold">
                          - {formatPhp(activeCase.finalPayBreakdown.deductions_amount)}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-emerald-200 pt-2 text-sm font-extrabold text-emerald-900">
                        <span>Net Final Pay:</span>
                        <span>{formatPhp(activeCase.finalPayBreakdown.net_final_pay)}</span>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Your Final Pay computation will appear here once HR completes the final payroll
                      review.
                    </p>
                  )}

                  <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        checked={includeComp}
                        onChange={(e) => setIncludeComp(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-[#1C1A4E]"
                      />
                      Include compensation details on my COE (DOLE Advisory No. 06-20)
                    </label>
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={handleRequestCoe}
                      className="min-h-[44px] sm:min-h-0 rounded-xl bg-[#1C1A4E] px-4 py-2 text-xs font-bold text-white hover:bg-[#2a276d] disabled:opacity-50"
                    >
                      Request / Regenerate COE
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {activeCase.coePdfPath && (
                      <button
                        type="button"
                        onClick={() => handleDownload("coe")}
                        className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-bold text-[#1C1A4E] hover:bg-indigo-100"
                      >
                        <Download className="h-4 w-4" />
                        Download COE PDF
                      </button>
                    )}
                    {activeCase.finalPayPdfPath && (
                      <button
                        type="button"
                        onClick={() => handleDownload("final_pay")}
                        className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                      >
                        <Download className="h-4 w-4" />
                        Download Final Pay Statement PDF
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Summary Sidebar */}
          <aside className="lg:col-span-4 space-y-5">
            <div className="rounded-3xl border border-indigo-100 bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-center gap-2 text-[#1C1A4E]">
                <Scale className="h-5 w-5" />
                <h3 className="text-sm font-extrabold uppercase tracking-wider">
                  DOLE Statutory Rights &amp; Timeline
                </h3>
              </div>

              <div className="space-y-3 text-xs">
                <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5">
                  <p className="font-bold text-[#1C1A4E]">Art. 300 [285] 30-Day Notice</p>
                  <p className="mt-0.5 text-slate-600">
                    Standard voluntary resignation requires 30 calendar days prior written notice,
                    unless early release is approved by management.
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5">
                  <p className="font-bold text-[#1C1A4E]">
                    DOLE Advisory No. 06-20 — Final Pay
                  </p>
                  <p className="mt-0.5 text-slate-600">
                    Final pay must be released within <strong>30 calendar days</strong> from your
                    separation / last working day.
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5">
                  <p className="font-bold text-[#1C1A4E]">COE Issuance Within 3 Days</p>
                  <p className="mt-0.5 text-slate-600">
                    Your Certificate of Employment is issued within 3 working days from request,
                    with optional compensation disclosure.
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5">
                  <p className="font-bold text-[#1C1A4E]">
                    P.D. 851 13th-Month &amp; SIL Conversion
                  </p>
                  <p className="mt-0.5 text-slate-600">
                    Includes unpaid basic salary, pro-rated 13th-month pay (YTD basic / 12), and
                    up to 5 unused Service Incentive Leave days.
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                Offboarding Milestones
              </h3>
              <ol className="space-y-2.5">
                {milestones.map((m, idx) => (
                  <li key={m.label} className="flex items-center gap-2.5 text-xs">
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                        m.done
                          ? "bg-emerald-600 text-white"
                          : "border border-slate-300 bg-slate-50 text-slate-500"
                      }`}
                    >
                      {m.done ? "✓" : idx + 1}
                    </span>
                    <span className={m.done ? "font-bold text-[#1C1A4E]" : "text-slate-500"}>
                      {m.label}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
