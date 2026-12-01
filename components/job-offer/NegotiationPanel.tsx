"use client";

import { useMemo, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileDiff,
  RotateCcw,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  submitOfferNegotiation,
  withdrawOfferNegotiationAction,
  type NegotiationField,
  type OfferNegotiationRow,
} from "@/app/actions/offer-negotiation";
import {
  approveAndSendRevisionAction,
  createRevisionDraftAction,
  declineRevisionKeepV1Action,
} from "@/app/actions/offers";

export interface PendingRevisionOfferSummary {
  id: string;
  version_id?: number | null;
  salary?: number | null;
  monthly_allowance?: number | null;
  start_date?: string | null;
  work_setup?: string | null;
  notes?: string | null;
}

export interface NegotiationPanelProps {
  token: string;
  applicationId?: string;
  status: string;
  negotiations?: OfferNegotiationRow[];
  isHR?: boolean;
  canApproveNegotiations?: boolean;
  viewerHrRole?: string | null;
  currentSalary?: number | null;
  salaryMax?: number | null;
  currentAllowance?: number | null;
  currentStartDate?: string | null;
  currentWorkSetup?: string | null;
  currency?: string;
  pendingRevisionOffer?: PendingRevisionOfferSummary | null;
  signSectionRef?: RefObject<HTMLDivElement | null>;
  onAccept?: () => Promise<void>;
  isPreparingSigningSession?: boolean;
  acceptError?: string | null;
}

type TopicOption = {
  id: string;
  label: string;
  field: NegotiationField;
  placeholder: string;
};

const TOPIC_OPTIONS: TopicOption[] = [
  {
    id: "salary",
    label: "Compensation / Base Salary",
    field: "salary",
    placeholder: "e.g., 75000",
  },
  {
    id: "start_date",
    label: "Start Date",
    field: "start_date",
    placeholder: "YYYY-MM-DD",
  },
  {
    id: "work_setup",
    label: "Work Setup / Schedule",
    field: "work_setup",
    placeholder: "e.g., Hybrid (3 days onsite)",
  },
  {
    id: "other",
    label: "Allowances / Other",
    field: "other",
    placeholder: "e.g., Rice & Internet allowance adjustment",
  },
];

function formatVal(raw: unknown): string {
  if (raw === null || raw === undefined) return "—";
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if ("value" in obj && obj.value !== null && obj.value !== undefined) {
      return String(obj.value);
    }
    return JSON.stringify(raw);
  }
  const s = String(raw).trim();
  return s || "—";
}

function formatMoney(amount: number | null | undefined, currency = "PHP"): string {
  if (amount == null || !Number.isFinite(Number(amount))) return "—";
  try {
    return new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: currency || "PHP",
      maximumFractionDigits: 0,
    }).format(Number(amount));
  } catch {
    return `${currency} ${Number(amount).toLocaleString()}`;
  }
}

export default function NegotiationPanel({
  token,
  applicationId,
  status,
  negotiations = [],
  isHR = false,
  viewerHrRole = null,
  currentSalary = null,
  salaryMax = null,
  currentAllowance = null,
  currentStartDate = null,
  currentWorkSetup = null,
  currency = "PHP",
  pendingRevisionOffer = null,
}: NegotiationPanelProps) {
  const router = useRouter();
  const resolvedAppId = applicationId ?? token;
  const normalizedStatus = status.toLowerCase();
  const isHrAdmin = viewerHrRole === "hr_admin";

  // Applicant state
  const [isOpen, setIsOpen] = useState(false);
  const [selectedTopicId, setSelectedTopicId] = useState<string>("salary");
  const [proposedValue, setProposedValue] = useState("");
  const [rationale, setRationale] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // HR revision draft state
  const pendingSalaryReq = negotiations.find(
    (n) => n.status === "pending" && n.target_field === "salary"
  );
  const pendingStartReq = negotiations.find(
    (n) => n.status === "pending" && n.target_field === "start_date"
  );
  const pendingWorkReq = negotiations.find(
    (n) => n.status === "pending" && n.target_field === "work_setup"
  );
  const pendingOtherReq = negotiations.find(
    (n) => n.status === "pending" && n.target_field === "other"
  );

  const [draftSalary, setDraftSalary] = useState<string>(() =>
    String(
      pendingRevisionOffer?.salary ??
        (pendingSalaryReq ? formatVal(pendingSalaryReq.requested_value).replace(/[^0-9.]/g, "") : "") ??
        currentSalary ??
        ""
    )
  );
  const [draftAllowance, setDraftAllowance] = useState<string>(() =>
    String(pendingRevisionOffer?.monthly_allowance ?? currentAllowance ?? 0)
  );
  const [draftStartDate, setDraftStartDate] = useState<string>(() =>
    String(
      pendingRevisionOffer?.start_date ??
        (pendingStartReq ? formatVal(pendingStartReq.requested_value) : "") ??
        currentStartDate ??
        ""
    )
  );
  const [draftWorkSetup, setDraftWorkSetup] = useState<string>(() =>
    String(
      pendingRevisionOffer?.work_setup ??
        (pendingWorkReq ? formatVal(pendingWorkReq.requested_value) : "") ??
        currentWorkSetup ??
        "onsite"
    )
  );
  const [hrRevisionNotes, setHrRevisionNotes] = useState<string>(
    pendingRevisionOffer?.notes ?? ""
  );

  const pendingNegotiations = useMemo(
    () => negotiations.filter((n) => n.status === "pending"),
    [negotiations]
  );
  const hasPendingNegotiation =
    normalizedStatus === "negotiating" || pendingNegotiations.length > 0;

  const isLockedTerminal = [
    "candidate_signed",
    "fully_signed",
    "signed",
    "accepted",
    "hired",
    "declined",
    "expired",
  ].includes(normalizedStatus);

  const selectedTopic =
    TOPIC_OPTIONS.find((t) => t.id === selectedTopicId) ?? TOPIC_OPTIONS[0];

  const getCurrentTopicDisplay = (topicId: string): string => {
    switch (topicId) {
      case "salary":
        return formatMoney(currentSalary, currency);
      case "start_date":
        return currentStartDate || "To be confirmed";
      case "work_setup":
        return currentWorkSetup || "On-Site";
      default:
        return currentAllowance
          ? `${formatMoney(currentAllowance, currency)} / mo allowance`
          : "Standard company package";
    }
  };

  const handleApplicantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proposedValue.trim()) {
      setErrorMsg("Please enter your proposed value.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await submitOfferNegotiation(resolvedAppId, [
        {
          field: selectedTopic.field,
          requestedValue: proposedValue.trim(),
          comment: rationale.trim() || undefined,
        },
      ]);
      if (!res.success) {
        setErrorMsg(res.error || "Failed to submit revision request.");
        return;
      }
      setSuccessMsg("Revision request submitted for HR Admin review.");
      setIsOpen(false);
      router.refresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to submit revision request."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdrawRevision = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await withdrawOfferNegotiationAction(resolvedAppId);
      if (!res.success) {
        setErrorMsg(res.error || "Failed to withdraw revision request.");
        return;
      }
      setSuccessMsg("Revision request withdrawn. You can now sign the active offer.");
      router.refresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to withdraw revision request."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitV2ToHrAdmin = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await createRevisionDraftAction({
        parentOfferId: token,
        proposedSalary: draftSalary ? Number(draftSalary) : currentSalary,
        proposedMonthlyAllowance: draftAllowance ? Number(draftAllowance) : currentAllowance,
        proposedStartDate: draftStartDate || currentStartDate,
        proposedWorkSetup: draftWorkSetup || currentWorkSetup,
        notes: hrRevisionNotes.trim() || null,
      });
      if (!res.success) {
        setErrorMsg(res.error || "Failed to submit v2 revision draft.");
        return;
      }
      setSuccessMsg(
        `Revision v${res.version ?? 2} submitted to HR Admin for approval.`
      );
      router.refresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to submit v2 revision."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleHrAdminApproveAndSend = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      let targetRevId = pendingRevisionOffer?.id;
      if (!targetRevId) {
        const created = await createRevisionDraftAction({
          parentOfferId: token,
          proposedSalary: draftSalary ? Number(draftSalary) : currentSalary,
          proposedMonthlyAllowance: draftAllowance ? Number(draftAllowance) : currentAllowance,
          proposedStartDate: draftStartDate || currentStartDate,
          proposedWorkSetup: draftWorkSetup || currentWorkSetup,
          notes: hrRevisionNotes.trim() || null,
        });
        if (!created.success || !created.revisionOfferId) {
          setErrorMsg(created.error || "Failed to create revision draft.");
          return;
        }
        targetRevId = created.revisionOfferId;
      }

      const sendRes = await approveAndSendRevisionAction(targetRevId);
      if (!sendRes.success) {
        setErrorMsg(sendRes.error || "Failed to approve and send revised offer.");
        return;
      }
      setSuccessMsg("Revised Offer (v2) approved and sent to candidate!");
      router.refresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to approve & send revision."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeclineRevision = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await declineRevisionKeepV1Action(
        resolvedAppId,
        hrRevisionNotes.trim() || undefined
      );
      if (!res.success) {
        setErrorMsg(res.error || "Failed to decline revision.");
        return;
      }
      setSuccessMsg("Revision declined — original offer (v1) remains active.");
      router.refresh();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to decline revision."
      );
    } finally {
      setSubmitting(false);
    }
  };

  // =========================================================================
  // HR VIEW: HR Admin Revision Review & Diff Card
  // =========================================================================
  if (isHR) {
    if (!hasPendingNegotiation && !pendingRevisionOffer && negotiations.length === 0) {
      return null;
    }

    const numericProposedSalary = Number(draftSalary) || 0;
    const isOutOfBand =
      salaryMax != null &&
      salaryMax > 0 &&
      numericProposedSalary > salaryMax;

    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1C1A4E] text-white">
              <FileDiff className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#1C1A4E]">
                Offer Revision Review &amp; v1 vs. v2 Comparison
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {pendingRevisionOffer
                  ? `Draft Revision v${pendingRevisionOffer.version_id ?? 2} is queued for HR Admin approval.`
                  : "Review candidate revision requests and prepare an immutable v2 revision."}
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
              isOutOfBand
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : "border-emerald-200 bg-emerald-50 text-emerald-800"
            }`}
          >
            {isOutOfBand ? (
              <>
                <AlertTriangle className="h-3.5 w-3.5" />
                Out-of-Band (&gt; {formatMoney(salaryMax, currency)})
              </>
            ) : (
              <>
                <ShieldCheck className="h-3.5 w-3.5" />
                Within Job Salary Band
              </>
            )}
          </span>
        </div>

        {/* Comparison Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Term</th>
                <th className="px-4 py-2.5">Current (v1)</th>
                <th className="px-4 py-2.5">Proposed (v2)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-800">Base Salary</td>
                <td className="px-4 py-3 text-slate-600">
                  {formatMoney(currentSalary, currency)}
                </td>
                <td className="px-4 py-3">
                  <input
                    type="number"
                    min={0}
                    disabled={submitting || isLockedTerminal}
                    value={draftSalary}
                    onChange={(e) => setDraftSalary(e.target.value)}
                    className="w-full max-w-[180px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
                  />
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-800">
                  Monthly Allowances
                </td>
                <td className="px-4 py-3 text-slate-600">
                  {formatMoney(currentAllowance ?? 0, currency)}
                </td>
                <td className="px-4 py-3">
                  <input
                    type="number"
                    min={0}
                    disabled={submitting || isLockedTerminal}
                    value={draftAllowance}
                    onChange={(e) => setDraftAllowance(e.target.value)}
                    className="w-full max-w-[180px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
                  />
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-800">Start Date</td>
                <td className="px-4 py-3 text-slate-600">
                  {currentStartDate || "—"}
                </td>
                <td className="px-4 py-3">
                  <input
                    type="date"
                    disabled={submitting || isLockedTerminal}
                    value={draftStartDate}
                    onChange={(e) => setDraftStartDate(e.target.value)}
                    className="w-full max-w-[180px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
                  />
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-semibold text-slate-800">Work Mode</td>
                <td className="px-4 py-3 text-slate-600 capitalize">
                  {currentWorkSetup || "onsite"}
                </td>
                <td className="px-4 py-3">
                  <select
                    disabled={submitting || isLockedTerminal}
                    value={draftWorkSetup}
                    onChange={(e) => setDraftWorkSetup(e.target.value)}
                    className="w-full max-w-[180px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
                  >
                    <option value="onsite">On-Site</option>
                    <option value="hybrid">Hybrid</option>
                    <option value="remote">Remote / WFH</option>
                  </select>
                </td>
              </tr>
              {(pendingNegotiations.length > 0 || pendingOtherReq) && (
                <tr>
                  <td className="px-4 py-3 font-semibold text-slate-800">
                    Candidate Notes
                  </td>
                  <td colSpan={2} className="px-4 py-3 text-xs text-slate-700 space-y-1">
                    {pendingNegotiations.map((n) => (
                      <div key={n.id} className="rounded-lg bg-slate-50 px-3 py-2">
                        <span className="font-bold uppercase text-[10px] text-[#1C1A4E] mr-2">
                          {n.target_field}:
                        </span>
                        <span className="font-semibold">{formatVal(n.requested_value)}</span>
                        {n.comments ? (
                          <span className="text-slate-500"> — &ldquo;{n.comments}&rdquo;</span>
                        ) : null}
                      </div>
                    ))}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600">
            HR Revision / Decision Notes
          </label>
          <textarea
            rows={2}
            disabled={submitting || isLockedTerminal}
            value={hrRevisionNotes}
            onChange={(e) => setHrRevisionNotes(e.target.value)}
            placeholder="Optional rationale for HR Admin or candidate..."
            className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-xs sm:text-sm text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
          />
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700">
            {successMsg}
          </div>
        )}

        {!isLockedTerminal && (
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
            {isHrAdmin ? (
              <>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleDeclineRevision()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  <XCircle className="h-4 w-4" />
                  Decline Revision (Keep v1 Active)
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleHrAdminApproveAndSend()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {submitting
                    ? "Approving & Re-Issuing..."
                    : "Approve & Send Revised Offer (v2)"}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmitV2ToHrAdmin()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-indigo-950 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {submitting
                  ? "Submitting v2..."
                  : "Submit v2 to HR Admin for Approval"}
              </button>
            )}
          </div>
        )}
      </section>
    );
  }

  // =========================================================================
  // APPLICANT VIEW: Modern Revision Card
  // =========================================================================
  if (isLockedTerminal) {
    return null;
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-[#1C1A4E]">
            {hasPendingNegotiation
              ? "Revision Requested — Under HR Admin Review"
              : "Need an Adjustment Before Signing?"}
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            {hasPendingNegotiation
              ? "Your revision request is with HR Admin. You can wait for v2 or withdraw your request to sign v1 as-is."
              : "Request a structured revision to compensation, start date, work setup, or allowances."}
          </p>
        </div>

        {!hasPendingNegotiation && (
          <button
            type="button"
            onClick={() => setIsOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#1C1A4E] bg-white px-4 py-2 text-xs font-bold text-[#1C1A4E] hover:bg-indigo-50"
          >
            {isOpen ? "Close Request Form" : "Request Revision"}
          </button>
        )}
      </div>

      {hasPendingNegotiation && (
        <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/70 p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-blue-900">
            <Clock className="h-4 w-4" />
            Pending Revision Summary
          </div>
          <div className="space-y-2">
            {pendingNegotiations.map((n) => (
              <div
                key={n.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-100 bg-white px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-bold uppercase text-[#1C1A4E]">
                    {n.target_field}:
                  </span>
                  <span className="text-slate-500">
                    {formatVal(n.current_value)}
                  </span>
                  <ArrowRight className="h-3 w-3 text-slate-400" />
                  <span className="font-bold text-slate-900">
                    {formatVal(n.requested_value)}
                  </span>
                </div>
                {n.comments && (
                  <span className="text-slate-600 italic">&ldquo;{n.comments}&rdquo;</span>
                )}
              </div>
            ))}
          </div>
          <div className="flex justify-end pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleWithdrawRevision()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {submitting
                ? "Withdrawing..."
                : "Withdraw Revision Request & Sign Current Offer"}
            </button>
          </div>
        </div>
      )}

      {!hasPendingNegotiation && isOpen && (
        <form onSubmit={handleApplicantSubmit} className="space-y-4 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap gap-2">
            {TOPIC_OPTIONS.map((topic) => (
              <button
                key={topic.id}
                type="button"
                onClick={() => {
                  setSelectedTopicId(topic.id);
                  setProposedValue("");
                }}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors ${
                  selectedTopicId === topic.id
                    ? "border-[#1C1A4E] bg-[#1C1A4E] text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {topic.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Current Offer Value
              </p>
              <p className="mt-1 text-sm font-bold text-slate-900">
                {getCurrentTopicDisplay(selectedTopic.id)}
              </p>
            </div>

            <div>
              <label
                htmlFor="proposed-revision-value"
                className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600"
              >
                Proposed Value
              </label>
              <input
                id="proposed-revision-value"
                type={selectedTopic.id === "start_date" ? "date" : "text"}
                value={proposedValue}
                onChange={(e) => setProposedValue(e.target.value)}
                placeholder={selectedTopic.placeholder}
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="candidate-rationale"
              className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600"
            >
              Candidate Rationale
            </label>
            <textarea
              id="candidate-rationale"
              rows={2}
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              placeholder="Briefly explain why you are requesting this adjustment..."
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs sm:text-sm text-slate-900 focus:border-[#1C1A4E] focus:outline-none"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-5 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-indigo-950 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting ? "Submitting..." : "Submit Revision Request"}
            </button>
          </div>
        </form>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-700">
          {successMsg}
        </div>
      )}
    </section>
  );
}
