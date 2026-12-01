import { isOfferExpiredByTime } from "@/lib/offer-expiration";

export type CanonicalOfferStage =
  | "FULLY_SIGNED"
  | "CANDIDATE_SIGNED"
  | "EXPIRED"
  | "NEGOTIATION"
  | "PENDING_APPROVAL"
  | "SENT"
  | "WITHDRAWN"
  | "DECLINED"
  | "DRAFT";

export interface CanonicalOfferInput {
  status?: string | null;
  candidate_signed_at?: string | null;
  hr_countersigned_at?: string | null;
  expires_at?: string | null;
  approval_status?: string | null;
  job_metadata?: Record<string, unknown> | null;
}

export interface CanonicalOfferMeta {
  stage: CanonicalOfferStage;
  label: string;
  badgeClassName: string;
  dotClassName: string;
}

export function resolveCanonicalOfferStage(
  offer: CanonicalOfferInput | null | undefined,
  now: Date = new Date()
): CanonicalOfferStage {
  if (!offer) return "DRAFT";

  const meta =
    offer.job_metadata && typeof offer.job_metadata === "object"
      ? offer.job_metadata
      : null;

  const statusUpper = String(offer.status ?? "")
    .trim()
    .toUpperCase();
  const approvalLower = String(
    offer.approval_status ??
      (typeof meta?.approval_status === "string" ? meta.approval_status : "")
  )
    .trim()
    .toLowerCase();

  const hrCountersignedAt =
    offer.hr_countersigned_at ??
    (typeof meta?.hr_countersigned_at === "string"
      ? meta.hr_countersigned_at
      : null);

  const candidateSignedAt =
    offer.candidate_signed_at ??
    (typeof meta?.candidate_signed_at === "string"
      ? meta.candidate_signed_at
      : null);

  // 1. FULLY_SIGNED / HIRED / HIRE_CONFIRMED (or hr_countersigned_at != null)
  if (
    ["FULLY_SIGNED", "HIRED", "HIRE_CONFIRMED"].includes(statusUpper) ||
    Boolean(hrCountersignedAt)
  ) {
    return "FULLY_SIGNED";
  }

  // 2. CANDIDATE_SIGNED (or candidate_signed_at != null && hr_countersigned_at == null)
  if (
    statusUpper === "CANDIDATE_SIGNED" ||
    statusUpper === "SIGNED" ||
    statusUpper === "ACCEPTED" ||
    (Boolean(candidateSignedAt) &&
      !hrCountersignedAt &&
      !["EXPIRED", "WITHDRAWN", "DECLINED"].includes(statusUpper))
  ) {
    return "CANDIDATE_SIGNED";
  }

  // 3. EXPIRED (or expires_at < now() while in SENT/NEGOTIATION)
  if (
    statusUpper === "EXPIRED" ||
    isOfferExpiredByTime(
      {
        status: statusUpper,
        expires_at: offer.expires_at ?? null,
        job_metadata: meta,
      },
      now
    )
  ) {
    return "EXPIRED";
  }

  // 4. NEGOTIATION
  if (
    ["NEGOTIATION", "NEGOTIATING", "NEGOTIATION_PENDING"].includes(statusUpper)
  ) {
    return "NEGOTIATION";
  }

  // 5. PENDING_APPROVAL
  if (
    statusUpper === "PENDING_APPROVAL" ||
    approvalLower === "pending_approval"
  ) {
    return "PENDING_APPROVAL";
  }

  // 6. SENT
  if (["SENT", "PENDING_SIGNATURE", "REVISED"].includes(statusUpper)) {
    return "SENT";
  }

  // 7. WITHDRAWN / DECLINED
  if (statusUpper === "WITHDRAWN") {
    return "WITHDRAWN";
  }
  if (statusUpper === "DECLINED") {
    return "DECLINED";
  }

  // 8. DRAFT
  return "DRAFT";
}

export function getCanonicalOfferMeta(
  offer: CanonicalOfferInput | null | undefined,
  now: Date = new Date()
): CanonicalOfferMeta {
  const stage = resolveCanonicalOfferStage(offer, now);
  switch (stage) {
    case "FULLY_SIGNED":
      return {
        stage,
        label: "Dual-Signed & Hired",
        badgeClassName: "border-emerald-200 bg-emerald-50 text-emerald-800",
        dotClassName: "bg-emerald-500",
      };
    case "CANDIDATE_SIGNED":
      return {
        stage,
        label: "Candidate Signed — Awaiting HR Admin",
        badgeClassName: "border-amber-200 bg-amber-50 text-amber-800",
        dotClassName: "bg-amber-500",
      };
    case "EXPIRED":
      return {
        stage,
        label: "Offer Expired",
        badgeClassName: "border-rose-200 bg-rose-50 text-rose-700",
        dotClassName: "bg-rose-500",
      };
    case "NEGOTIATION":
      return {
        stage,
        label: "Revision Requested",
        badgeClassName: "border-violet-200 bg-violet-50 text-violet-800",
        dotClassName: "bg-violet-500",
      };
    case "PENDING_APPROVAL":
      return {
        stage,
        label: "Pending HR Admin Approval",
        badgeClassName: "border-amber-300 bg-amber-50 text-amber-900",
        dotClassName: "bg-amber-500",
      };
    case "SENT":
      return {
        stage,
        label: "Offer Sent — Awaiting Candidate",
        badgeClassName: "border-sky-200 bg-sky-50 text-sky-800",
        dotClassName: "bg-sky-500",
      };
    case "WITHDRAWN":
      return {
        stage,
        label: "Withdrawn",
        badgeClassName: "border-slate-200 bg-slate-100 text-slate-600",
        dotClassName: "bg-slate-400",
      };
    case "DECLINED":
      return {
        stage,
        label: "Declined",
        badgeClassName: "border-rose-200 bg-rose-50 text-rose-700",
        dotClassName: "bg-rose-500",
      };
    case "DRAFT":
    default:
      return {
        stage: "DRAFT",
        label: "Draft",
        badgeClassName: "border-slate-200 bg-slate-100 text-slate-700",
        dotClassName: "bg-slate-400",
      };
  }
}
