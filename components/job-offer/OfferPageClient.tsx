"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowUpRight,
  Briefcase,
  Building2,
  CheckCircle,
  Clock,
  Eye,
  FileCheck2,
  FileText,
  Lock,
  MapPin,
  PenLine,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Wallet,
} from "lucide-react";

import type { OfferNegotiationRow } from "@/app/actions/offer-negotiation";
import {
  acceptAndSignJobOfferAction,
  approveAndIssueExceptionOfferAction,
  countersignAndConfirmHireAction,
  extendOrReissueOfferAction,
  generateLegacyOfferRecordPdfAction,
  getJobOfferContractUrlAction,
  withdrawExpiredOfferAction,
} from "@/app/actions/offers";
import {
  formatOfferExpirationPht,
  isOfferExpiredByTime,
} from "@/lib/offer-expiration";
import {
  getCanonicalOfferMeta,
  resolveCanonicalOfferStage,
} from "@/lib/offer-status";
import NegotiationPanel from "@/components/job-offer/NegotiationPanel";
import { PortalHeroBanner } from "@/components/pwa/PortalHeroBanner";
import PageContainer from "@/components/ui/page-container";
import SignaturePad from "@/components/ui/SignaturePad";
import {
  DEFAULT_PH_COMPANY_POLICIES,
  DEFAULT_ROLE_POLICIES,
  normalizeCompanyPolicies,
  normalizeRolePolicies,
  type CompanyPoliciesConfig,
  type ContractAllowanceItem,
  type RolePoliciesConfig,
} from "@/lib/job-offer-contract-pdf";
import {
  buildWorkScheduleSummary,
  clampWorkDaysPerWeek,
  formatRestDaysPolicyLabel,
  formatScheduleTime12h,
  formatScheduleTypeLabel,
  formatShiftRotationPatternLabel,
  normalizeRestDaysPolicy,
  normalizeScheduleType,
  normalizeShiftRotationPattern,
  normalizeShortWorkDays,
} from "@/lib/schedule-policy";

interface OfferSummary {
  status: string;
}

import ContractPdfPreviewModal from "@/components/job-offer/ContractPdfPreviewModal";

export interface OfferPageClientProps {
  token: string;
  applicationId: string;
  jobId?: string | null;
  employeeId?: string | null;
  offer: OfferSummary;
  isAlreadySigned: boolean;
  applicationStatus?: string | null;
  companyName: string;
  candidateEmail: string;
  candidateFirstName: string;
  candidateFullName?: string;
  jobTitle: string;
  location: string | null;
  branchName?: string | null;
  branchAddress?: string | null;
  employmentType: string | null;
  probationDays?: number | null;
  workSetup: string | null;
  department: string | null;
  startDate: string | null;
  expiresAt: string | null;
  signedAt?: string | null;
  signingMethod?: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  jobSalaryMax?: number | null;
  currency: string;
  hrEmail?: string | null;
  hrSignerName?: string | null;
  hrSignedAt?: string | null;
  hrCountersignedAt?: string | null;
  hasHrSignatureOnFile?: boolean;
  candidateSignedAt?: string | null;
  candidateSignerIp?: string | null;
  contractSha256?: string | null;
  signedContractSha256?: string | null;
  signingUrl?: string | null;
  embedSrc?: string | null;
  signedPdfUrl?: string | null;
  negotiations?: OfferNegotiationRow[];
  isHR?: boolean;
  canApproveNegotiations?: boolean;
  viewerHrRole?: string | null;
  approvalStatus?: string | null;
  isLegacyAcceptedWithoutPdf?: boolean;
  hrHeaderAction?: ReactNode;
  mode?: "default" | "overview" | "sign";
  scheduleType?: string | null;
  workDaysPerWeek?: number | null;
  restDaysPolicy?: string | null;
  shiftRotationPattern?: string | null;
  shiftStart?: string | null;
  shiftEnd?: string | null;
  workDays?: string[] | null;
  workScheduleSummary?: string | null;
  reportsTo?: string | null;
  leaveCreditsSummary?: string | null;
  hmoCoverageSummary?: string | null;
  allowances?: ContractAllowanceItem[] | null;
  monthlyAllowanceTotal?: number | null;
  attendanceIncentive?: number | null;
  performanceBonus?: number | null;
  companyPolicies?: Partial<CompanyPoliciesConfig> | null;
  rolePolicies?: Partial<RolePoliciesConfig> | null;
  offerNotes?: string | null;
}

function formatDate(value: string) {
  try {
    return new Intl.DateTimeFormat("en-PH", {
      timeZone: "Asia/Manila",
      dateStyle: "medium",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function formatDateTimePht(value: string | null | undefined) {
  if (!value) return "Pending signature";
  try {
    return `${new Intl.DateTimeFormat("en-PH", {
      timeZone: "Asia/Manila",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value))} PHT`;
  } catch {
    return value;
  }
}

function daysRemaining(value: string) {
  const difference = new Date(value).getTime() - Date.now();
  return Math.max(0, Math.ceil(difference / (1000 * 60 * 60 * 24)));
}

function formatSalaryRange(
  minimum: number | null,
  maximum: number | null,
  currency: string
) {
  if (minimum == null && maximum == null) {
    return "To be confirmed";
  }

  const formatter = new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: currency || "PHP",
    maximumFractionDigits: 0,
  });

  if (minimum != null && maximum != null) {
    if (minimum === maximum) {
      return formatter.format(minimum);
    }
    return `${formatter.format(minimum)} – ${formatter.format(maximum)}`;
  }

  return formatter.format(minimum ?? maximum ?? 0);
}

function formatEnumTitleCase(
  value: string | null | undefined,
  fallback = "To be confirmed"
) {
  if (!value || !value.trim()) return fallback;
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === "wfh") return "WFH";
  return trimmed
    .replace(/[_-]+/g, " ")
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function getStatusPill(status: string, isHR?: boolean) {
  const meta = getCanonicalOfferMeta({ status });
  const label =
    meta.stage === "CANDIDATE_SIGNED" && !isHR
      ? "Signed — Awaiting HR Countersignature"
      : meta.label;
  return {
    label,
    wrapper: meta.badgeClassName,
    dot: meta.dotClassName,
  };
}

function getCompanyInitials(companyName: string) {
  return (
    companyName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("")
      .slice(0, 2) || "CO"
  );
}

function CompanyBadge({ name }: { name: string }) {
  return (
    <div className="inline-flex items-center gap-3 rounded-full border border-border bg-surface px-4 py-2 shadow-sm">
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#1C1A4E] text-xs font-bold text-white">
        {getCompanyInitials(name)}
      </span>
      <span className="text-sm font-semibold text-text-primary">{name}</span>
    </div>
  );
}

function StatusPill({ status, isHR }: { status: string; isHR?: boolean }) {
  const pill = getStatusPill(status, isHR);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs sm:text-sm font-semibold ${pill.wrapper}`}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${pill.dot}`} />
      {pill.label}
    </div>
  );
}

function TermItem({
  label,
  value,
  emphasis,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) {
  return (
    <div className="space-y-1 rounded-xl border border-slate-200/90 bg-slate-50/70 px-4 py-3">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p
        className={
          emphasis
            ? "text-lg sm:text-xl font-bold text-emerald-700"
            : "text-sm sm:text-base font-semibold text-slate-900"
        }
      >
        {value}
      </p>
    </div>
  );
}

function PolicyTierBadge({ tier }: { tier: "tier1" | "tier2" }) {
  if (tier === "tier1") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-700">
        <Building2 className="h-3 w-3" />
        Tier 1 — Company-Wide Policy
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">
      <Sparkles className="h-3 w-3" />
      Tier 2 — Role-Specific Clause
    </span>
  );
}

function Timeline({
  status,
  hasSigned,
}: {
  status: string;
  hasSigned: boolean;
}) {
  const stage = resolveCanonicalOfferStage({ status });
  const isCandidateSigned = stage === "CANDIDATE_SIGNED";
  const isFullySigned = stage === "FULLY_SIGNED";
  const timelineStages = [
    {
      key: "offer_sent",
      label: "Contract Issued",
      active: true,
    },
    {
      key: "your_response",
      label: "Candidate Review",
      active: [
        "SENT",
        "NEGOTIATION",
        "CANDIDATE_SIGNED",
        "FULLY_SIGNED",
        "DECLINED",
      ].includes(stage),
    },
    {
      key: "signed_done",
      label: isCandidateSigned
        ? "Candidate Signed — Awaiting HR Admin"
        : "Dual-Signed & Hired",
      active: isCandidateSigned || isFullySigned || hasSigned,
    },
    {
      key: "onboarding",
      label: "Onboarding & Day 1",
      active: isFullySigned,
    },
  ];

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
      <h2 className="text-sm font-bold uppercase tracking-wider text-[#1C1A4E]">
        Contract Execution Timeline
      </h2>
      <div className="flex items-center py-5">
        {timelineStages.map((stage, index) => (
          <Fragment key={stage.key}>
            <div className="flex flex-col items-center gap-1.5">
              <div
                className={`h-3.5 w-3.5 rounded-full border-2 transition-colors ${
                  stage.active
                    ? "border-emerald-600 bg-emerald-600"
                    : "border-slate-300 bg-slate-100"
                }`}
              />
              <span
                className={`text-[11px] font-semibold whitespace-nowrap ${
                  stage.active ? "text-emerald-700" : "text-slate-400"
                }`}
              >
                {stage.label}
              </span>
            </div>
            {index < timelineStages.length - 1 && (
              <div
                className={`mx-1 mb-4 h-0.5 flex-1 transition-colors ${
                  timelineStages[index + 1].active
                    ? "bg-emerald-600"
                    : "bg-slate-200"
                }`}
              />
            )}
          </Fragment>
        ))}
      </div>
    </section>
  );
}

export default function OfferPageClient({
  token,
  applicationId,
  jobId,
  employeeId,
  offer,
  isAlreadySigned,
  applicationStatus,
  companyName,
  candidateEmail,
  candidateFirstName,
  candidateFullName,
  jobTitle,
  location,
  branchName,
  branchAddress,
  employmentType,
  probationDays = 180,
  workSetup,
  department,
  startDate,
  expiresAt,
  signedAt,
  salaryMin,
  salaryMax,
  jobSalaryMax,
  currency,
  hrEmail,
  hrSignerName,
  hrSignedAt,
  hrCountersignedAt = null,
  hasHrSignatureOnFile = false,
  candidateSignedAt,
  candidateSignerIp,
  contractSha256,
  signedContractSha256,
  signedPdfUrl,
  negotiations,
  isHR,
  hrHeaderAction,
  mode = "default",
  scheduleType,
  workDaysPerWeek,
  restDaysPolicy,
  shiftRotationPattern,
  shiftStart,
  shiftEnd,
  workDays,
  workScheduleSummary,
  reportsTo,
  leaveCreditsSummary,
  hmoCoverageSummary,
  allowances = [],
  monthlyAllowanceTotal = 0,
  attendanceIncentive = 0,
  performanceBonus = 0,
  companyPolicies,
  rolePolicies,
  offerNotes,
  canApproveNegotiations = true,
  viewerHrRole = null,
  approvalStatus = null,
  isLegacyAcceptedWithoutPdf = false,
}: OfferPageClientProps) {
  const router = useRouter();
  const signSectionRef = useRef<HTMLDivElement>(null);

  const normalizedApplicationStatus = String(applicationStatus ?? "")
    .trim()
    .toLowerCase();
  const normalizedStatus = offer.status.toLowerCase();
  const isExpiredOffer =
    normalizedStatus === "expired" ||
    isOfferExpiredByTime({
      status: offer.status,
      expires_at: expiresAt ?? null,
    });
  const isSignedStatus = [
    "candidate_signed",
    "fully_signed",
    "signed",
    "accepted",
    "hired",
  ].includes(normalizedStatus);
  const isCandidateSignedOnly = normalizedStatus === "candidate_signed";
  const isHrAdminViewer = viewerHrRole === "hr_admin";
  const [busyDualSignAction, setBusyDualSignAction] = useState(false);

  const [hasSigned, setHasSigned] = useState(
    isAlreadySigned || isSignedStatus
  );
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [ra8792Checked, setRa8792Checked] = useState(false);
  const [isSubmittingSignature, setIsSubmittingSignature] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  const [signToastMessage, setSignToastMessage] = useState<string | null>(null);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewPreferSigned, setPreviewPreferSigned] = useState(true);
  const [previewLegacy, setPreviewLegacy] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [localSignedAt, setLocalSignedAt] = useState<string | null>(
    candidateSignedAt ?? signedAt ?? null
  );
  const [localSha256, setLocalSha256] = useState<string | null>(
    signedContractSha256 ?? contractSha256 ?? null
  );

  useEffect(() => {
    if (isAlreadySigned || isSignedStatus) {
      setHasSigned(true);
    }
  }, [isAlreadySigned, isSignedStatus]);

  useEffect(() => {
    if (!signToastMessage) return;
    const timerId = window.setTimeout(() => setSignToastMessage(null), 6000);
    return () => window.clearTimeout(timerId);
  }, [signToastMessage]);

  const resolvedCompanyPolicies = normalizeCompanyPolicies(
    companyPolicies ?? DEFAULT_PH_COMPANY_POLICIES
  );
  const resolvedRolePolicies = normalizeRolePolicies(
    rolePolicies ?? DEFAULT_ROLE_POLICIES
  );

  const displayCandidateName =
    candidateFullName?.trim() || candidateFirstName || "Candidate";
  const salaryText = formatSalaryRange(salaryMin, salaryMax, currency);
  const semiMonthlyMin = salaryMin != null ? salaryMin / 2 : null;
  const semiMonthlyMax = salaryMax != null ? salaryMax / 2 : null;
  const semiMonthlyText = formatSalaryRange(
    semiMonthlyMin,
    semiMonthlyMax,
    currency
  );
  const formattedEmploymentType = formatEnumTitleCase(
    employmentType,
    "Full-Time"
  );
  const formattedWorkSetup = formatEnumTitleCase(workSetup, "On-Site");
  const cappedProbationDays = Math.min(
    180,
    Math.max(0, Number(probationDays ?? 180) || 180)
  );
  const resolvedBranchDisplay =
    location?.trim() ||
    (branchName
      ? branchAddress
        ? `${branchName} — ${branchAddress}`
        : branchName
      : "Main Office Branch");

  const resolvedScheduleType = normalizeScheduleType(scheduleType);
  const resolvedWorkDays = normalizeShortWorkDays(workDays);
  const resolvedWorkDaysPerWeek =
    resolvedScheduleType !== "rotating" && resolvedWorkDays.length > 0
      ? resolvedWorkDays.length
      : clampWorkDaysPerWeek(
          workDaysPerWeek,
          resolvedWorkDays.length > 0 ? resolvedWorkDays.length : 5
        );
  const resolvedRestDaysPolicy = normalizeRestDaysPolicy(
    restDaysPolicy,
    resolvedScheduleType
  );
  const resolvedRotationPattern = normalizeShiftRotationPattern(
    shiftRotationPattern,
    resolvedScheduleType
  );
  const resolvedShiftStart = shiftStart || "08:00";
  const resolvedShiftEnd = shiftEnd || "17:00";
  const shiftHoursText = `${formatScheduleTime12h(
    resolvedShiftStart
  )} – ${formatScheduleTime12h(resolvedShiftEnd)}`;
  const resolvedScheduleSummary =
    workScheduleSummary?.trim() ||
    buildWorkScheduleSummary({
      scheduleType: resolvedScheduleType,
      workDaysPerWeek: resolvedWorkDaysPerWeek,
      restDaysPolicy: resolvedRestDaysPolicy,
      shiftRotationPattern: resolvedRotationPattern,
      shiftStart: resolvedShiftStart,
      shiftEnd: resolvedShiftEnd,
      workDays: resolvedWorkDays,
    });

  const displayStatus = isExpiredOffer
    ? "expired"
    : hasSigned
      ? isCandidateSignedOnly
        ? "candidate_signed"
        : "fully_signed"
      : normalizedStatus;
  const isNegotiatingLocked =
    normalizedStatus === "negotiating" && !hasSigned && !isExpiredOffer;
  const isOfferFinalized =
    isExpiredOffer ||
    hasSigned ||
    isSignedStatus ||
    [
      "candidate_signed",
      "fully_signed",
      "signed",
      "accepted",
      "hired",
      "hire_confirmed",
      "declined",
      "expired",
    ].includes(normalizedStatus) ||
    ["pre_employment", "hired"].includes(normalizedApplicationStatus);

  const isHired =
    normalizedApplicationStatus === "hired" ||
    normalizedStatus === "hired" ||
    normalizedStatus === "fully_signed";
  const pipelineHref = jobId
    ? `/hr/applicants?jobId=${encodeURIComponent(jobId)}`
    : "/hr/applicants";
  const employeeRecordHref = employeeId
    ? `/hr/employees/${encodeURIComponent(employeeId)}`
    : "/hr/employees";

  const handleDownloadContractPdf = async (preferSigned = true) => {
    setPreviewLegacy(false);
    setPreviewPreferSigned(preferSigned);
    setPreviewOpen(true);
  };

  const handleGenerateLegacyRecordCopy = () => {
    setPreviewLegacy(true);
    setPreviewPreferSigned(true);
    setPreviewOpen(true);
  };

  const handleApproveAndIssue = async () => {
    setIsApproving(true);
    try {
      const res = await approveAndIssueExceptionOfferAction(token || applicationId);
      if (!res.success) {
        toast.error(res.error || "Failed to approve and issue contract.");
        return;
      }
      toast.success("Exception approved. Contract issued to candidate.");
      router.refresh();
    } finally {
      setIsApproving(false);
    }
  };

  const handleSignAndAccept = async () => {
    setSignError(null);
    if (!signatureDataUrl) {
      const msg =
        "Please draw or type your digital signature on the signature pad above.";
      setSignError(msg);
      toast.error(msg);
      return;
    }
    if (!ra8792Checked) {
      const msg =
        "Please check the Republic Act No. 8792 & Data Privacy Act (RA 10173) attestation box.";
      setSignError(msg);
      toast.error(msg);
      return;
    }

    setIsSubmittingSignature(true);
    try {
      const res = await acceptAndSignJobOfferAction({
        offerIdOrApplicationId: token || applicationId,
        signatureDataUrl,
        ra8792Attested: ra8792Checked,
        dataPrivacyAttested: true,
      });

      if (!res.success) {
        const errMsg = res.error || "Failed to e-sign employment contract.";
        setSignError(errMsg);
        toast.error(errMsg);
        return;
      }

      setHasSigned(true);
      setLocalSignedAt(res.signedAt ?? new Date().toISOString());
      if (res.signedContractSha256) {
        setLocalSha256(res.signedContractSha256);
      }
      setSignToastMessage(
        "Employment Contract e-signed and accepted! Your onboarding record is now active."
      );
      toast.success("Employment contract signed & accepted!");
      router.refresh();
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : "Failed to e-sign contract.";
      setSignError(errMsg);
      toast.error(errMsg);
    } finally {
      setIsSubmittingSignature(false);
    }
  };

  const scrollToSignCard = async () => {
    signSectionRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const toastBannerInner = signToastMessage ? (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-4 top-4 z-50 flex max-w-md items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 shadow-lg"
    >
      <CheckCircle className="h-5 w-5 shrink-0 text-emerald-600" />
      <span>{signToastMessage}</span>
    </div>
  ) : null;

  const toastBanner = (
    <>
      {toastBannerInner}
      <ContractPdfPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        offerIdOrApplicationId={token || applicationId}
        preferSigned={previewPreferSigned}
        title={hasSigned ? "Signed Employment Contract" : "Employment Contract"}
        loader={
          previewLegacy
            ? (id) => generateLegacyOfferRecordPdfAction(id)
            : undefined
        }
      />
    </>
  );

  // Shared 7-Section Philippine Employment Contract Viewer Block
  const sevenSectionContractNode = (
    <section className="rounded-3xl border border-slate-200/90 bg-white p-5 sm:p-7 shadow-xs space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-100 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#1C1A4E]">
            <FileCheck2 className="h-3.5 w-3.5" />
            7-Section Philippine Employment Contract
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-[#1C1A4E]">
            Formal Employment Agreement &amp; Merged Policies
          </h2>
          <p className="text-xs text-slate-500">
            Compliant with the Labor Code of the Philippines, P.D. 851, R.A.
            10173 (Data Privacy Act), and R.A. 8792 (E-Commerce Act).
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleDownloadContractPdf(true)}
          disabled={isDownloadingPdf}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#1C1A4E] px-4 py-2.5 text-xs sm:text-sm font-bold text-white shadow-xs transition-colors hover:bg-indigo-950 disabled:opacity-60"
        >
          <Eye className="h-4 w-4" />
          {isDownloadingPdf
            ? "Preparing PDF..."
            : hasSigned
              ? "View Signed Contract PDF"
              : "View Contract PDF"}
        </button>
      </div>

      {/* Section 1 */}
      <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-[#1C1A4E]">
            Section 1. Parties, Position, Reporting Line &amp; Classification
          </h3>
          <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#1C1A4E]">
            Art. 296 [281] (&le; 6 Months / 180 Days Cap)
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <TermItem label="Employer / Company" value={companyName} />
          <TermItem label="Candidate Legal Name" value={displayCandidateName} />
          <TermItem label="Position Title" value={jobTitle} />
          <TermItem
            label="Department"
            value={department ?? "General Operations"}
          />
          <TermItem
            label="Reporting Supervisor"
            value={reportsTo ?? "Designated Department Supervisor / Team Lead"}
          />
          <TermItem
            label="Target Start Date"
            value={startDate ? formatDate(startDate) : "To be confirmed"}
          />
          <TermItem
            label="Employment Classification"
            value={`${formattedEmploymentType} (Probationary: ${cappedProbationDays} Days / Max 6 Mos)`}
          />
        </div>

        <div className="space-y-3 pt-1">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                Baseline Probationary &amp; Regularization Standards
              </span>
              <PolicyTierBadge tier="tier1" />
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {resolvedCompanyPolicies.probationary_standards_policy}
            </p>
          </div>

          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#1C1A4E]">
                Role-Specific Regularization KPIs ({jobTitle})
              </span>
              <PolicyTierBadge tier="tier2" />
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              {resolvedRolePolicies.role_probationary_kpis ||
                `Achieve satisfactory technical, operational, and quality benchmarks assigned for the ${jobTitle} role during the 3rd-month and 5th-month probationary evaluations.`}
            </p>
          </div>
        </div>
      </div>

      {/* Section 2 */}
      <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-[#1C1A4E]">
            Section 2. Place of Work, Work Setup, Hours &amp; Role Operational
            Rules
          </h3>
          <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#1C1A4E]">
            Labor Code Arts. 83–91
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <TermItem
            label="Designated Office Branch"
            value={resolvedBranchDisplay}
          />
          <TermItem label="Contracted Work Setup" value={formattedWorkSetup} />
          <TermItem label="Shift Hours" value={shiftHoursText} />
          <TermItem
            label="Schedule Type"
            value={formatScheduleTypeLabel(resolvedScheduleType)}
          />
          <TermItem
            label="Work Days / Week"
            value={`${resolvedWorkDaysPerWeek} Work Days / Week`}
          />
          <TermItem
            label="Rest Days Policy"
            value={formatRestDaysPolicyLabel(resolvedRestDaysPolicy)}
          />
        </div>

        <p className="text-xs font-medium text-slate-600">
          Schedule Summary: {resolvedScheduleSummary}
        </p>

        <div className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                Working Hours, Overtime &amp; Night Shift Differential Policy
              </span>
              <PolicyTierBadge tier="tier1" />
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {resolvedCompanyPolicies.working_hours_and_ot_policy}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                Attendance, Timekeeping &amp; Work Setup Policy
              </span>
              <PolicyTierBadge tier="tier1" />
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {resolvedCompanyPolicies.attendance_and_work_setup_policy}
            </p>
          </div>

          {resolvedRolePolicies.role_work_and_equipment_policy && (
            <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1C1A4E]">
                  Role Work Setup, Equipment Custody &amp; Field/On-Call Rules
                </span>
                <PolicyTierBadge tier="tier2" />
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">
                {resolvedRolePolicies.role_work_and_equipment_policy}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Section 3 */}
      <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-[#1C1A4E]">
            Section 3. Compensation, Pay Schedule &amp; De Minimis Benefits
          </h3>
          <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#1C1A4E]">
            Labor Code Art. 103 &amp; P.D. 851
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <TermItem label="Monthly Basic Salary" value={salaryText} emphasis />
          <TermItem
            label="Semi-Monthly Estimate"
            value={`${semiMonthlyText} (15th & 30th)`}
          />
          <TermItem
            label="Mandatory 13th-Month Pay"
            value="Guaranteed 1/12 of Annual Basic Earned (P.D. 851)"
          />
          <TermItem
            label="De Minimis Monthly Allowances"
            value={
              Number(monthlyAllowanceTotal) > 0
                ? `PHP ${Number(monthlyAllowanceTotal).toLocaleString("en-PH")} / month`
                : "Per Company De Minimis Schedule"
            }
          />
          {Number(attendanceIncentive) > 0 && (
            <TermItem
              label="Perfect Attendance Incentive"
              value={`PHP ${Number(attendanceIncentive).toLocaleString("en-PH")} / month`}
            />
          )}
          {Number(performanceBonus) > 0 && (
            <TermItem
              label="Performance / KPI Bonus"
              value={`PHP ${Number(performanceBonus).toLocaleString("en-PH")} / month`}
            />
          )}
        </div>

        {Array.isArray(allowances) && allowances.length > 0 && (
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#1C1A4E]">
                Itemized BIR Non-Taxable De Minimis Allowances
              </span>
              <PolicyTierBadge tier="tier2" />
            </div>
            <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 text-xs text-slate-700">
              {allowances.map((item, idx) => (
                <li key={`${item.label}-${idx}`} className="flex items-center justify-between rounded-lg bg-white px-3 py-1.5 border border-slate-200/80">
                  <span className="font-medium">{item.label}</span>
                  <span className="font-bold text-[#1C1A4E]">
                    PHP {Number(item.amount).toLocaleString("en-PH")}/mo
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Section 4 */}
      <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-[#1C1A4E]">
            Section 4. Statutory Government Benefits &amp; Leave Entitlements
          </h3>
          <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#1C1A4E]">
            SSS · PhilHealth · Pag-IBIG · Art. 95 SIL
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <TermItem
            label="Statutory Remittances"
            value="SSS, PhilHealth (NHIP) & Pag-IBIG (HDMF)"
          />
          <TermItem
            label="Contracted Leave Credits"
            value={
              leaveCreditsSummary ??
              "5 Days Service Incentive Leave (Art. 95 SIL)"
            }
          />
          <TermItem
            label="HMO & Healthcare Coverage"
            value={hmoCoverageSummary ?? "Per Company Policy"}
          />
        </div>
      </div>

      {/* Section 5 */}
      <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-[#1C1A4E]">
            Section 5. Confidentiality, Non-Disclosure &amp; Intellectual
            Property
          </h3>
          <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#1C1A4E]">
            IP Code of the Philippines (R.A. 8293)
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900">
              Company Non-Disclosure &amp; Intellectual Property Policy
            </span>
            <PolicyTierBadge tier="tier1" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {resolvedCompanyPolicies.confidentiality_and_ip_policy}
          </p>
        </div>

        {resolvedRolePolicies.role_confidentiality_and_ip && (
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#1C1A4E]">
                Role-Specific Confidentiality, Data Protection &amp; IP Clauses
              </span>
              <PolicyTierBadge tier="tier2" />
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              {resolvedRolePolicies.role_confidentiality_and_ip}
            </p>
          </div>
        )}
      </div>

      {/* Section 6 */}
      <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-[#1C1A4E]">
            Section 6. Company Code of Conduct, Role Clauses &amp; Data Privacy
            (RA 10173)
          </h3>
          <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#1C1A4E]">
            Art. 297 [282] &amp; R.A. 10173
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900">
              Company Code of Conduct &amp; Twin-Notice Due Process
            </span>
            <PolicyTierBadge tier="tier1" />
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            {resolvedCompanyPolicies.code_of_conduct_policy}
          </p>
        </div>

        {resolvedRolePolicies.role_additional_clauses && (
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#1C1A4E]">
                Additional Role-Specific Contract Clauses ({jobTitle})
              </span>
              <PolicyTierBadge tier="tier2" />
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              {resolvedRolePolicies.role_additional_clauses}
            </p>
          </div>
        )}

        {offerNotes?.trim() && (
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#1C1A4E]">
                Special Offer Notes &amp; Conditions
              </span>
              <PolicyTierBadge tier="tier2" />
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              {offerNotes}
            </p>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-600 leading-relaxed">
          <strong className="text-slate-900">
            Data Privacy Act of 2012 (R.A. 10173) Consent:
          </strong>{" "}
          The Employee explicitly consents to the collection, processing, and
          storage of personal and sensitive personal information by {companyName}{" "}
          for human resource administration, payroll computation, statutory
          government remittances (BIR, SSS, PhilHealth, Pag-IBIG), and HMO
          enrollment in compliance with R.A. 10173.
        </div>
      </div>

      {/* Section 7 */}
      <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-[#1C1A4E]">
            Section 7. Resignation Notice (Art. 300), Termination &amp; Dual
            E-Signature Block
          </h3>
          <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#1C1A4E]">
            Art. 300 [285] &amp; R.A. 8792
          </span>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          <strong className="text-slate-900">
            30-Day Voluntary Resignation Rule (Art. 300 [285]):
          </strong>{" "}
          An Employee may terminate the employer-employee relationship without
          just cause by serving a written notice on the Employer at least thirty
          (30) calendar days in advance and completing departmental exit
          clearance. Under{" "}
          <strong className="text-slate-900">
            Republic Act No. 8792 (Electronic Commerce Act of 2000)
          </strong>
          , electronic signatures affixed below carry full legal force and
          binding effect.
        </p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">
              Employer / HR Signatory
            </p>
            <p className="text-sm font-bold text-slate-900">
              {hrSignerName || `${companyName} Human Resources`}
            </p>
            <p className="text-xs text-slate-500">
              Issued: {formatDateTimePht(hrSignedAt)}
            </p>
          </div>

          <div
            className={`rounded-xl border p-4 space-y-1.5 ${
              hasSigned
                ? "border-emerald-200 bg-emerald-50/70"
                : "border-amber-200 bg-amber-50/60"
            }`}
          >
            <p
              className={`text-[10px] font-bold uppercase tracking-wider ${
                hasSigned ? "text-emerald-800" : "text-amber-800"
              }`}
            >
              Candidate Acceptance (RA 8792)
            </p>
            <p className="text-sm font-bold text-slate-900">
              {displayCandidateName}
            </p>
            <p className="text-xs text-slate-600">
              {hasSigned
                ? `E-Signed: ${formatDateTimePht(localSignedAt)}`
                : "Status: Awaiting Candidate Digital Signature"}
            </p>
            {hasSigned && candidateSignerIp && (
              <p className="text-[11px] text-slate-500">
                Signer Audit IP: {candidateSignerIp}
              </p>
            )}
          </div>
        </div>

        {localSha256 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
              <Lock className="h-3.5 w-3.5 text-[#1C1A4E]" />
              SHA-256 Document Integrity Digest:
            </span>
            <code className="font-mono text-[11px] text-slate-700 break-all">
              {localSha256}
            </code>
          </div>
        )}
      </div>
    </section>
  );

  // ===========================================================================
  // HR EXECUTIVE VIEW
  // ===========================================================================
  if (isHR) {
    const isRecruiterViewer = viewerHrRole === "recruiter";
    const isPostSigning =
      ["fully_signed", "signed", "accepted", "hired", "hire_confirmed"].includes(
        normalizedStatus
      ) || normalizedApplicationStatus === "hired";
    if (isRecruiterViewer && isPostSigning) {
      return (
        <div className="w-full space-y-6">
          {toastBanner}
          <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xs">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1C1A4E] text-white">
              <Lock className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-xl font-bold text-[#1C1A4E]">
              Hired — Contract Locked in HRIS 201 File
            </h1>
            <p className="mx-auto mt-2 max-w-xl text-sm text-slate-600">
              {displayCandidateName} has accepted and e-signed the employment contract for {jobTitle}.
              The signed contract and final compensation are now restricted to HR Admin and HR Generalist.
            </p>
            <div className="mt-4 flex justify-center">
              <StatusPill status="signed" isHR />
            </div>
            <Link
              href="/hr/offers"
              className="mt-6 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Offers
            </Link>
          </div>
        </div>
      );
    }
    const isPendingApproval = String(approvalStatus ?? "").toLowerCase() === "pending_approval";
    const canApproveException = !isRecruiterViewer;
    const hasPendingNegotiation =
      normalizedStatus === "negotiating" ||
      (negotiations ?? []).some((n) => n.status === "pending");

    const canonicalStage = resolveCanonicalOfferStage({
      status: offer.status,
      candidate_signed_at: candidateSignedAt,
      hr_countersigned_at: hrCountersignedAt,
      expires_at: expiresAt,
      approval_status: approvalStatus,
    });

    return (
      <div className="w-full space-y-6">
        {toastBanner}

        {canonicalStage === "CANDIDATE_SIGNED" && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-amber-300 bg-amber-50/95 p-4 sm:p-5 shadow-xs">
            <div className="space-y-1">
              <p className="text-sm font-bold text-amber-950">
                Candidate E-Signed on{" "}
                {candidateSignedAt
                  ? formatDateTimePht(candidateSignedAt)
                  : "Record"}{" "}
                — Ready for HR Admin Countersignature
              </p>
              <p className="text-xs text-amber-800">
                {isHrAdminViewer
                  ? "Click Countersign & Confirm Hire to embed the HR Admin signature into Section 7 and activate the employee record."
                  : "Awaiting HR Admin countersignature to finalize the dual-signed contract and confirm hire."}
              </p>
            </div>
            {isHrAdminViewer ? (
              hasHrSignatureOnFile ? (
                <button
                  type="button"
                  disabled={busyDualSignAction}
                  onClick={async () => {
                    setBusyDualSignAction(true);
                    try {
                      const res = await countersignAndConfirmHireAction(token);
                      if (!res.success) {
                        setSignToastMessage(
                          res.error || "Failed to countersign contract."
                        );
                        return;
                      }
                      setSignToastMessage(
                        "Contract dual-signed and candidate moved to Hired!"
                      );
                      router.refresh();
                    } finally {
                      setBusyDualSignAction(false);
                    }
                  }}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:opacity-60"
                >
                  <CheckCircle className="h-4 w-4" />
                  {busyDualSignAction
                    ? "Countersigning..."
                    : "Countersign & Confirm Hire"}
                </button>
              ) : (
                <Link
                  href="/hr/policies"
                  className="inline-flex shrink-0 items-center justify-center rounded-xl border border-amber-400 bg-white px-4 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100"
                >
                  Upload HR Admin Signature on /hr/policies
                </Link>
              )
            ) : (
              <span className="inline-flex shrink-0 items-center rounded-full border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-bold text-amber-900">
                Awaiting HR Admin Countersignature
              </span>
            )}
          </div>
        )}

        {/* Top Breadcrumb & Executive Header Bar */}
        <div className="rounded-3xl border border-[#e6e4f0] bg-white p-5 shadow-xs sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <Link
              href="/hr/offers"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 transition-colors hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Offers
            </Link>
            <StatusPill status={displayStatus} isHR />
          </div>

          <div className="mt-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <CompanyBadge name={companyName} />
                {expiresAt && (
                  <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-600">
                    Expires {formatDate(expiresAt)} · {daysRemaining(expiresAt)}d
                    left
                  </span>
                )}
              </div>
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  {displayCandidateName}
                </h1>
                <p className="mt-0.5 text-sm font-medium text-slate-600">
                  {jobTitle}
                  {candidateEmail ? ` · ${candidateEmail}` : ""}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleDownloadContractPdf(true)}
                disabled={isDownloadingPdf}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1C1A4E] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-950 disabled:opacity-60"
              >
                <Eye className="h-4 w-4" />
                {isDownloadingPdf
                  ? "Opening preview..."
                  : hasSigned
                    ? "View Signed Contract PDF"
                    : "View Contract PDF"}
              </button>
              {isCandidateSignedOnly && isHrAdminViewer && (
                <button
                  type="button"
                  disabled={busyDualSignAction}
                  onClick={async () => {
                    setBusyDualSignAction(true);
                    try {
                      const res = await countersignAndConfirmHireAction(token);
                      if (!res.success) {
                        setSignToastMessage(res.error || "Failed to countersign contract.");
                        return;
                      }
                      setSignToastMessage("Contract dual-signed and candidate moved to Hired!");
                      router.refresh();
                    } finally {
                      setBusyDualSignAction(false);
                    }
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:opacity-60"
                >
                  <CheckCircle className="h-4 w-4" />
                  {busyDualSignAction
                    ? "Countersigning..."
                    : "Countersign & Confirm Hire"}
                </button>
              )}
              {isCandidateSignedOnly && !isHrAdminViewer && (
                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">
                  Candidate Signed — Awaiting HR Admin
                </span>
              )}
              {isExpiredOffer && (
                <>
                  <button
                    type="button"
                    disabled={busyDualSignAction}
                    onClick={async () => {
                      setBusyDualSignAction(true);
                      try {
                        const res = await extendOrReissueOfferAction(token, 5);
                        if (!res.success) {
                          setSignToastMessage(res.error || "Failed to extend offer.");
                          return;
                        }
                        setSignToastMessage("Offer extended & re-issued (+5 days).");
                        router.refresh();
                      } finally {
                        setBusyDualSignAction(false);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {busyDualSignAction ? "Extending..." : "Extend / Re-Issue (+5d)"}
                  </button>
                  <button
                    type="button"
                    disabled={busyDualSignAction}
                    onClick={async () => {
                      setBusyDualSignAction(true);
                      try {
                        const res = await withdrawExpiredOfferAction(token);
                        if (!res.success) {
                          setSignToastMessage(res.error || "Failed to release slot.");
                          return;
                        }
                        setSignToastMessage("Expired offer withdrawn and slot released.");
                        router.refresh();
                      } finally {
                        setBusyDualSignAction(false);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-60"
                  >
                    Release Slot
                  </button>
                </>
              )}
              {isPendingApproval && (
                <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900">
                  Pending Approval
                </span>
              )}
              {isPendingApproval && canApproveException && (
                <button
                  type="button"
                  onClick={() => void handleApproveAndIssue()}
                  disabled={isApproving}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {isApproving ? "Issuing..." : "Approve & Issue Contract"}
                </button>
              )}
              {isLegacyAcceptedWithoutPdf && (
                <>
                  <span className="inline-flex items-center rounded-full border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700">
                    Legacy Accepted Offer
                  </span>
                  <button
                    type="button"
                    onClick={handleGenerateLegacyRecordCopy}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#1C1A4E] bg-white px-4 py-2.5 text-xs font-semibold text-[#1C1A4E] hover:bg-indigo-50"
                  >
                    Generate Record Copy (7-Section PDF)
                  </button>
                </>
              )}
              {hrHeaderAction}
            </div>
          </div>
        </div>

        {/* Responsive 12-Column Executive Workspace */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="space-y-6 lg:col-span-8">
            {hasPendingNegotiation && (
              <NegotiationPanel
                token={token}
                applicationId={applicationId}
                status={normalizedStatus}
                negotiations={negotiations}
                isHR
                canApproveNegotiations={canApproveNegotiations}
                viewerHrRole={viewerHrRole}
                currentSalary={salaryMin}
                salaryMax={jobSalaryMax ?? salaryMax}
                currentAllowance={monthlyAllowanceTotal}
                currentStartDate={startDate}
                currentWorkSetup={workSetup}
                currency={currency}
                signSectionRef={signSectionRef}
                onAccept={scrollToSignCard}
                isPreparingSigningSession={false}
                acceptError={null}
              />
            )}

            {sevenSectionContractNode}

            {!hasPendingNegotiation && (
              <NegotiationPanel
                token={token}
                applicationId={applicationId}
                status={normalizedStatus}
                negotiations={negotiations}
                isHR
                canApproveNegotiations={canApproveNegotiations}
                viewerHrRole={viewerHrRole}
                currentSalary={salaryMin}
                salaryMax={jobSalaryMax ?? salaryMax}
                currentAllowance={monthlyAllowanceTotal}
                currentStartDate={startDate}
                currentWorkSetup={workSetup}
                currency={currency}
                signSectionRef={signSectionRef}
                onAccept={scrollToSignCard}
                isPreparingSigningSession={false}
                acceptError={null}
              />
            )}

            <Timeline status={displayStatus} hasSigned={hasSigned} />
          </div>

          <div className="space-y-6 lg:col-span-4">
            <section className="rounded-2xl border border-[#e6e4f0] bg-white p-6 shadow-xs space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-100">
                  <Wallet className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Compensation Breakdown
                  </h2>
                  <p className="text-xs text-slate-500">
                    Payroll summary ({currency})
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <p className="text-xs font-medium text-slate-500">
                    Monthly Basic Salary
                  </p>
                  <p className="mt-1 text-xl font-bold text-emerald-700">
                    {salaryText}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <p className="text-xs font-medium text-slate-500">
                    Semi-Monthly Est.
                  </p>
                  <p className="mt-1 text-base font-bold text-slate-900">
                    {semiMonthlyText}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">
                    Pay Cadence
                  </span>
                  <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                    Semi-Monthly (15th &amp; 30th)
                  </span>
                </div>
                {leaveCreditsSummary ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                    <p className="text-xs font-medium text-slate-500">
                      Leave Credits (SIL / VL / SL)
                    </p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">
                      {leaveCreditsSummary}
                    </p>
                  </div>
                ) : null}
                {hmoCoverageSummary ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                    <p className="text-xs font-medium text-slate-500">
                      HMO Coverage
                    </p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">
                      {hmoCoverageSummary}
                    </p>
                  </div>
                ) : null}
              </div>
            </section>

            <section className="rounded-2xl border border-[#e6e4f0] bg-white p-6 shadow-xs space-y-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                  <Briefcase className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Hiring Pipeline Quick Links
                  </h2>
                  <p className="text-xs text-slate-500">
                    Jump to related HR records
                  </p>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <Link
                  href={pipelineHref}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-800 transition-colors hover:border-indigo-300 hover:bg-indigo-50/50"
                >
                  <span>View Applicant in Pipeline</span>
                  <ArrowUpRight className="h-4 w-4 text-slate-500" />
                </Link>

                {isHired && (
                  <Link
                    href={employeeRecordHref}
                    className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100/70"
                  >
                    <span className="inline-flex items-center gap-2">
                      <UserCheck className="h-4 w-4 text-emerald-700" />
                      View Employee Record
                    </span>
                    <ArrowUpRight className="h-4 w-4 text-emerald-700" />
                  </Link>
                )}

                <Link
                  href="/hr/offers"
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                >
                  <span>All Job Offers</span>
                  <ArrowUpRight className="h-4 w-4 text-slate-400" />
                </Link>
              </div>
            </section>
          </div>
        </div>
      </div>
    );
  }

  // ===========================================================================
  // CANDIDATE PWA VIEW (Flushed Full-Width #1C1A4E Hero Banner + 7 Sections + In-App E-Sign)
  // ===========================================================================
  return (
    <PageContainer>
      <div className="w-full min-w-0 space-y-6 pb-8">
        {toastBanner}

        <PortalHeroBanner
          eyebrow={`Employment Contract & Job Offer · ${companyName}`}
          title={jobTitle}
          allowWrap
          subtitle={
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm text-white/85">
              <Link
                href={
                  mode === "sign"
                    ? `/applicant/offer/${encodeURIComponent(applicationId)}`
                    : `/applicant/applications/${encodeURIComponent(applicationId)}`
                }
                className="inline-flex items-center gap-1.5 font-semibold text-indigo-200 transition-colors hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>
                  {mode === "sign"
                    ? "Back to Offer Overview"
                    : "Back to Application Track"}
                </span>
              </Link>
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-indigo-200 shrink-0" />
                <span>{resolvedBranchDisplay}</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Wallet className="h-3.5 w-3.5 text-indigo-200 shrink-0" />
                <span>{salaryText} / month</span>
              </span>
            </span>
          }
          badge={
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider ${
                hasSigned
                  ? "border-emerald-400/40 bg-emerald-500/20 text-emerald-100"
                  : isNegotiatingLocked
                    ? "border-blue-400/40 bg-blue-500/20 text-blue-100"
                    : "border-amber-300/40 bg-amber-500/20 text-amber-100"
              }`}
            >
              {hasSigned
                ? "E-SIGNED & ACCEPTED"
                : isNegotiatingLocked
                  ? "REVISION IN PROGRESS"
                  : "AWAITING E-SIGNATURE"}
            </span>
          }
          actions={
            <button
              type="button"
              onClick={() => void handleDownloadContractPdf(true)}
              disabled={isDownloadingPdf}
              className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/15 px-4 py-2.5 text-xs sm:text-sm font-bold text-white backdrop-blur-md transition-colors hover:bg-white/25 disabled:opacity-60"
            >
              <Eye className="h-4 w-4" />
              {isDownloadingPdf
                ? "Preparing PDF..."
                : "View Contract PDF"}
            </button>
          }
        />

        <div className="w-full min-w-0 space-y-6">
        {/* All 7 Contract Sections clearly distinguishing Tier 1 Company & Tier 2 Role Policies */}
        {sevenSectionContractNode}

        {/* Primary Action: Review & E-Sign Employment Contract Card */}
        <section
          ref={signSectionRef}
          id="e-sign-contract-card"
          className="rounded-3xl border-2 border-[#1C1A4E]/20 bg-white p-5 sm:p-7 shadow-sm space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#1C1A4E] px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                <ShieldCheck className="h-3.5 w-3.5" />
                In-App Digital Execution (RA 8792)
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-[#1C1A4E]">
                Review &amp; E-Sign Employment Contract
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Sign directly below using your mouse, stylus, or finger, or
                switch to Type mode. Your signature is embedded into the final
                7-section PDF with a SHA-256 verification digest.
              </p>
            </div>
            <StatusPill status={displayStatus} />
          </div>

          {isExpiredOffer ? (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900 space-y-2"
            >
              <p className="font-bold">Offer Expired</p>
              <p className="text-xs text-rose-800">
                This job offer expired on{" "}
                <strong>{formatOfferExpirationPht(expiresAt)}</strong>. Request a
                re-issue from the recruiter if the role is still open.
              </p>
            </div>
          ) : hasSigned ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white">
                    <CheckCircle className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-emerald-950">
                      {isCandidateSignedOnly
                        ? "Candidate Signed — Awaiting HR Admin Countersignature"
                        : "Employment Contract Dual-Signed & Accepted"}
                    </h3>
                    <p className="text-xs text-emerald-800 mt-0.5">
                      Signed by <strong>{displayCandidateName}</strong> on{" "}
                      {formatDateTimePht(localSignedAt)} · Legally binding under
                      Republic Act No. 8792.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleDownloadContractPdf(true)}
                    disabled={isDownloadingPdf}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-emerald-800 disabled:opacity-60"
                  >
                    <Eye className="h-4 w-4" />
                    {isDownloadingPdf
                      ? "Preparing Signed PDF..."
                      : "View Signed Contract PDF"}
                  </button>
                  {!isCandidateSignedOnly && (
                    <Link
                      href={`/applicant/applications/${encodeURIComponent(applicationId)}`}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1C1A4E] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-indigo-950"
                    >
                      Proceed to Pre-Employment Onboarding
                    </Link>
                  )}
                </div>
              </div>
            </div>
          ) : isNegotiatingLocked ? (
            <div className="rounded-2xl border border-blue-200 bg-blue-50 p-5 text-sm text-blue-900 space-y-2">
              <p className="font-bold">
                Revision Request Under HR Review
              </p>
              <p className="text-xs text-blue-800">
                You have submitted a revision request for this offer. In-app
                e-signing will automatically unlock once HR responds or issues
                the updated contract terms.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {expiresAt && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-2.5 text-xs font-semibold text-[#1C1A4E]">
                  <span>
                    Offer Valid Until:{" "}
                    <strong>{formatOfferExpirationPht(expiresAt)}</strong>
                  </span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-indigo-800 border border-indigo-200">
                    {daysRemaining(expiresAt)} day{daysRemaining(expiresAt) === 1 ? "" : "s"} remaining
                  </span>
                </div>
              )}

              <SignaturePad
                defaultName={displayCandidateName}
                label="Candidate Digital Signature (Draw or Type)"
                onChange={setSignatureDataUrl}
                disclaimer="Your signature image will be permanently embedded into Section 7 of your Philippine Employment Contract PDF alongside your PHT timestamp, IP address, and SHA-256 verification hash."
              />

              <label className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 cursor-pointer hover:bg-slate-100/70 transition-colors">
                <input
                  type="checkbox"
                  checked={ra8792Checked}
                  onChange={(e) => setRa8792Checked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1C1A4E] focus:ring-[#1C1A4E]"
                />
                <span className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                  I have read and understood all{" "}
                  <strong>7 Sections of this Philippine Employment Contract</strong>{" "}
                  (including Tier 1 Company Policies and Tier 2 Role-Specific
                  Clauses). I voluntarily affix my electronic signature pursuant
                  to{" "}
                  <strong>
                    Republic Act No. 8792 (Electronic Commerce Act of 2000)
                  </strong>{" "}
                  and consent to the processing of my personal data under{" "}
                  <strong>
                    Republic Act No. 10173 (Data Privacy Act of 2012)
                  </strong>
                  .
                </span>
              </label>

              {signError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm font-medium text-rose-700"
                >
                  {signError}
                </div>
              )}

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pt-1">
                <button
                  type="button"
                  onClick={() => void handleDownloadContractPdf(false)}
                  disabled={isDownloadingPdf || isSubmittingSignature}
                  className="inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs sm:text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                >
                  <Eye className="h-4 w-4" />
                  View Contract PDF
                </button>

                <button
                  type="button"
                  onClick={() => void handleSignAndAccept()}
                  disabled={isSubmittingSignature}
                  className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#1C1A4E] px-6 py-3.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-indigo-950 disabled:opacity-60"
                >
                  <PenLine className="h-4 w-4" />
                  {isSubmittingSignature
                    ? "Embedding Signature & Finalizing Contract..."
                    : "Sign & Accept Job Offer"}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Secondary Action Below: Request Revision / Negotiation */}
        {!isOfferFinalized && (
          <NegotiationPanel
            token={token}
            applicationId={applicationId}
            status={normalizedStatus}
            negotiations={negotiations}
            isHR={false}
            currentSalary={salaryMin}
            salaryMax={jobSalaryMax ?? salaryMax}
            currentAllowance={monthlyAllowanceTotal}
            currentStartDate={startDate}
            currentWorkSetup={workSetup}
            currency={currency}
            signSectionRef={signSectionRef}
            onAccept={scrollToSignCard}
            isPreparingSigningSession={false}
            acceptError={null}
          />
        )}

        <Timeline status={displayStatus} hasSigned={hasSigned} />

        <p className="text-center text-xs text-slate-500">
          Questions about your employment contract? Contact HR{" "}
          {hrEmail ? (
            <>
              at{" "}
              <a
                className="font-semibold text-[#1C1A4E] underline underline-offset-2"
                href={`mailto:${hrEmail}`}
              >
                {hrEmail}
              </a>
            </>
          ) : (
            <span>through your application portal.</span>
          )}
        </p>
        </div>
      </div>
    </PageContainer>
  );
}
