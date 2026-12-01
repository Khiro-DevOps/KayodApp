export const DEFAULT_OFFER_VALIDITY_DAYS = 7;

const NON_EXPIRING_OFFER_STATUSES = new Set([
  "CANDIDATE_SIGNED",
  "FULLY_SIGNED",
  "SIGNED",
  "HIRED",
  "ACCEPTED",
  "DECLINED",
  "WITHDRAWN",
  "CANCELLED",
  "SUPERSEDED",
]);

const EXPIRABLE_OFFER_STATUSES = new Set([
  "SENT",
  "NEGOTIATION",
  "NEGOTIATING",
  "NEGOTIATION_PENDING",
  "REVISED",
  "PENDING_SIGNATURE",
  "EXPIRED",
]);

export function clampOfferValidityDays(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return DEFAULT_OFFER_VALIDITY_DAYS;
  }
  return Math.min(90, Math.max(1, Math.round(num)));
}

/**
 * Computes the offer expiration timestamp at 23:59:59 Asia/Manila (+08:00)
 * `validityDays` calendar days from `fromDate`.
 */
export function computeOfferExpiresAtPht(
  validityDays?: number | null,
  fromDate: Date = new Date()
): string {
  const days = clampOfferValidityDays(validityDays);
  // Shift to Asia/Manila wall-clock (+08:00) to get calendar date
  const manilaOffsetMs = 8 * 60 * 60 * 1000;
  const manilaNow = new Date(fromDate.getTime() + manilaOffsetMs);
  manilaNow.setUTCDate(manilaNow.getUTCDate() + days);

  const year = manilaNow.getUTCFullYear();
  const month = String(manilaNow.getUTCMonth() + 1).padStart(2, "0");
  const day = String(manilaNow.getUTCDate()).padStart(2, "0");

  // 23:59:59 PHT = 15:59:59 UTC on the same Manila calendar date
  const utcAtEndOfManilaDay = new Date(`${year}-${month}-${day}T23:59:59+08:00`);
  return utcAtEndOfManilaDay.toISOString();
}

export function resolveOfferExpiresAt(offer: {
  expires_at?: string | null;
  job_metadata?: Record<string, unknown> | null;
}): string | null {
  if (typeof offer.expires_at === "string" && offer.expires_at.trim()) {
    return offer.expires_at.trim();
  }
  const meta = offer.job_metadata;
  if (meta && typeof meta === "object") {
    if (typeof meta.expires_at === "string" && meta.expires_at.trim()) {
      return meta.expires_at.trim();
    }
    if (typeof meta.expiresAt === "string" && meta.expiresAt.trim()) {
      return meta.expiresAt.trim();
    }
  }
  return null;
}

export function isOfferExpiredByTime(
  offer: {
    status?: string | null;
    expires_at?: string | null;
    job_metadata?: Record<string, unknown> | null;
  },
  now: Date = new Date()
): boolean {
  const normalizedStatus = String(offer.status ?? "")
    .trim()
    .toUpperCase();

  if (normalizedStatus === "EXPIRED") {
    return true;
  }
  if (NON_EXPIRING_OFFER_STATUSES.has(normalizedStatus)) {
    return false;
  }
  if (normalizedStatus && !EXPIRABLE_OFFER_STATUSES.has(normalizedStatus)) {
    return false;
  }

  const expiresAtIso = resolveOfferExpiresAt(offer);
  if (!expiresAtIso) {
    return false;
  }

  const parsed = new Date(expiresAtIso);
  if (Number.isNaN(parsed.getTime())) {
    return false;
  }

  return parsed.getTime() < now.getTime();
}

export function formatOfferExpirationPht(
  expiresAt: string | Date | null | undefined
): string {
  if (!expiresAt) return "No expiration set";
  const d = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  if (Number.isNaN(d.getTime())) return String(expiresAt);
  return `${d.toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })} PHT`;
}
