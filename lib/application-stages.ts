/**
 * lib/application-stages.ts
 * Single source of truth for application status → UI stage mapping.
 * Phase 4A.1: 5 streamlined active stages:
 *   New & Screening → HR Interview → Technical Interview → Offer → Hired
 * (plus Closed [Rejected / Withdrawn] & Other catch-all).
 */

export type UiStageKey =
  | "new_screening"
  | "hr_interview"
  | "technical_interview"
  | "offer"
  | "hired"
  | "closed"   // wraps rejected + withdrawn
  | "other";   // catch-all: never silently drop a card

export interface UiStage {
  key: UiStageKey;
  label: string;
  description: string;
  /** Token-based badge class – uses design-system tokens only */
  badgeClassName: string;
  /** Whether this stage is shown in the main board columns */
  isActive: boolean;
}

export const UI_STAGES: UiStage[] = [
  {
    key: "new_screening",
    label: "New & Screening",
    description: "Fresh applications & resume screening",
    badgeClassName: "bg-primary-light text-primary-dark border border-primary/20",
    isActive: true,
  },
  {
    key: "hr_interview",
    label: "HR Interview",
    description: "Initial HR & culture interview",
    badgeClassName: "bg-warning-bg text-warning border border-warning/20",
    isActive: true,
  },
  {
    key: "technical_interview",
    label: "Technical Interview",
    description: "Supervisor panel & 1–5 scorecard",
    badgeClassName: "bg-indigo-50 text-[#1C1A4E] border border-indigo-200",
    isActive: true,
  },
  {
    key: "offer",
    label: "Offer",
    description: "Offer, negotiation & contract",
    badgeClassName: "bg-success-bg text-success border border-success/20",
    isActive: true,
  },
  {
    key: "hired",
    label: "Hired",
    description: "Hire confirmed",
    badgeClassName: "bg-success-bg text-success border border-success/20",
    isActive: true,
  },
  {
    key: "closed",
    label: "Closed",
    description: "Rejected or withdrawn",
    badgeClassName: "bg-error-bg text-error border border-error/20",
    isActive: false,
  },
  {
    key: "other",
    label: "Other",
    description: "Unknown status – requires attention",
    badgeClassName: "bg-surface-bg text-text-muted border border-border",
    isActive: false,
  },
];

// ─── Status → Stage mapping ────────────────────────────────────────────────────

const STATUS_TO_STAGE: Record<string, UiStageKey> = {
  // ── New & Screening (canonical + legacy applied/screening) ─────────
  new_screening:        "new_screening",
  new:                  "new_screening",
  applied:              "new_screening",
  draft:                "new_screening",
  submitted:            "new_screening",
  screening:            "new_screening",
  under_review:         "new_screening",
  shortlisted:          "new_screening",

  // ── HR Interview ─────────────────────────────────────────────────
  hr_interview:         "hr_interview",
  interview:            "hr_interview",
  interviewing:         "hr_interview",
  interview_scheduled:  "hr_interview",
  interviewed:          "hr_interview",

  // ── Technical Interview ──────────────────────────────────────────
  technical_interview:  "technical_interview",

  // ── Offer ────────────────────────────────────────────────────────
  offer:                "offer",
  offer_sent:           "offer",
  negotiating:          "offer",
  offer_accepted:       "offer",
  offer_declined:       "offer",
  offer_expired:        "offer",
  pre_employment:       "offer",

  // ── Hired ────────────────────────────────────────────────────────
  hired:                "hired",
  hire_confirmed:       "hired",

  // ── Closed (rejected + withdrawn) ────────────────────────────────
  rejected:             "closed",
  withdrawn:            "closed",
};

/**
 * Normalize raw DB status into canonical Phase 4A.1 status string.
 */
export function normalizeApplicationStatus(status: string | null | undefined): string {
  if (!status) return "new_screening";
  const lower = status.trim().toLowerCase();
  if (lower === "applied" || lower === "screening" || lower === "new") {
    return "new_screening";
  }
  if (lower === "interview") {
    return "hr_interview";
  }
  return lower;
}

/**
 * Map a raw DB status value to a UI stage key.
 * Unknown values fall into "other" so cards are never silently dropped.
 */
export function getStageForStatus(status: string | null | undefined): UiStageKey {
  if (!status) return "other";
  return STATUS_TO_STAGE[status.trim().toLowerCase()] ?? "other";
}

/**
 * Returns all DB status values that map to the given UI stage.
 */
export function getStatusesForStage(stage: UiStageKey): string[] {
  return Object.entries(STATUS_TO_STAGE)
    .filter(([, s]) => s === stage)
    .map(([k]) => k);
}

/** Active stages shown as Kanban columns (in order) */
export const ACTIVE_STAGES = UI_STAGES.filter((s) => s.isActive);

/** Terminal stages (closed + other) shown as collapsed sections */
export const TERMINAL_STAGES = UI_STAGES.filter((s) => !s.isActive);

/** Next active stage key for the "advance" action */
const NEXT_STAGE: Partial<Record<UiStageKey, UiStageKey>> = {
  new_screening:       "hr_interview",
  hr_interview:        "technical_interview",
  technical_interview: "offer",
};

/** Returns the DB status string for the next stage, or null when at end of pipe */
export function getNextDbStatus(currentStage: UiStageKey): string | null {
  const nextStage = NEXT_STAGE[currentStage];
  if (!nextStage) return null;
  const STAGE_CANONICAL_STATUS: Record<UiStageKey, string | null> = {
    new_screening:       "new_screening",
    hr_interview:        "hr_interview",
    technical_interview: "technical_interview",
    offer:               "offer",
    hired:               "hired",
    closed:              "rejected",
    other:               null,
  };
  return STAGE_CANONICAL_STATUS[nextStage] ?? null;
}
