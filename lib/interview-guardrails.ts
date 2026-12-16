/**
 * lib/interview-guardrails.ts
 * Time-based guardrails for interview proposals and past confirmed interviews.
 */

export interface ProposalScheduleLike {
  status?: string | null;
  negotiation_status?: string | null;
  negotiationStatus?: string | null;
  scheduled_at?: string | null;
  scheduledAt?: string | null;
  proposal_expires_at?: string | null;
  proposalExpiresAt?: string | null;
  proposed_slots?: Array<string | { start_time?: string | null; end_time?: string | null }> | null;
  proposedSlots?: Array<string | { start_time?: string | null; end_time?: string | null }> | null;
}

const PENDING_PROPOSAL_STATUSES = new Set([
  "awaiting_panelist_schedule",
  "pending_applicant",
  "counter_proposed_by_applicant",
  "proposed",
  "pending_selection",
  "reschedule_requested",
]);

const PENDING_NEGOTIATION_STATUSES = new Set([
  "PENDING_PROPOSAL",
  "PROPOSED_TO_APPLICANT",
  "CHANGE_REQUESTED",
]);

const CONFIRMED_STATUSES = new Set(["confirmed", "scheduled", "rescheduled"]);

function extractSlotTimestamps(schedule: ProposalScheduleLike): number[] {
  const rawSlots = schedule.proposed_slots ?? schedule.proposedSlots ?? [];
  const timestamps: number[] = [];

  if (Array.isArray(rawSlots)) {
    for (const item of rawSlots) {
      const iso = typeof item === "string" ? item : item?.start_time;
      if (!iso) continue;
      const ms = new Date(iso).getTime();
      if (!Number.isNaN(ms)) timestamps.push(ms);
    }
  }

  return timestamps;
}

/**
 * Returns true when a pending/proposed interview schedule has expired:
 * - status is in a pending proposal/negotiation state, AND
 * - either `proposal_expires_at` <= now, OR
 * - every proposed slot timestamp (or tentative `scheduled_at`) is <= now.
 */
export function isProposalExpired(
  schedule: ProposalScheduleLike | null | undefined,
  now: Date = new Date()
): boolean {
  if (!schedule) return false;

  const statusKey = String(schedule.status ?? "").trim().toLowerCase();
  // Active in-progress interviews must never be treated as expired/past-due
  if (statusKey === "in_progress") return false;
  const negKey = String(
    schedule.negotiation_status ?? schedule.negotiationStatus ?? ""
  )
    .trim()
    .toUpperCase();

  if (CONFIRMED_STATUSES.has(statusKey) && negKey === "CONFIRMED") {
    return false;
  }
  if (["completed", "cancelled", "no_show"].includes(statusKey)) {
    return false;
  }

  const isPendingState =
    PENDING_PROPOSAL_STATUSES.has(statusKey) ||
    PENDING_NEGOTIATION_STATUSES.has(negKey);
  if (!isPendingState) return false;

  const nowMs = now.getTime();

  const expiresAtIso = schedule.proposal_expires_at ?? schedule.proposalExpiresAt;
  if (expiresAtIso) {
    const expiresMs = new Date(expiresAtIso).getTime();
    if (!Number.isNaN(expiresMs) && expiresMs <= nowMs) {
      return true;
    }
  }

  const slotTimestamps = extractSlotTimestamps(schedule);
  if (slotTimestamps.length > 0) {
    return slotTimestamps.every((ms) => ms <= nowMs);
  }

  const tentativeIso = schedule.scheduled_at ?? schedule.scheduledAt;
  if (tentativeIso) {
    const tentativeMs = new Date(tentativeIso).getTime();
    if (!Number.isNaN(tentativeMs) && tentativeMs <= nowMs) {
      return true;
    }
  }

  return false;
}

/**
 * Returns true when a confirmed/scheduled interview's start time + 60 mins
 * has passed relative to `now`, so it moves out of Upcoming into Past / Needs Scorecard.
 */
export function isPastConfirmedInterview(
  schedule: {
    status?: string | null;
    negotiation_status?: string | null;
    negotiationStatus?: string | null;
    scheduled_at?: string | null;
    scheduledAt?: string | null;
    confirmed_slot?: string | null;
    confirmedSlot?: string | null;
  } | null | undefined,
  now: Date = new Date()
): boolean {
  if (!schedule) return false;

  const statusKey = String(schedule.status ?? "").trim().toLowerCase();
  // Active in-progress interviews must never be treated as expired/past-due
  if (statusKey === "in_progress") return false;
  const negKey = String(
    schedule.negotiation_status ?? schedule.negotiationStatus ?? ""
  )
    .trim()
    .toUpperCase();

  const isConfirmed =
    CONFIRMED_STATUSES.has(statusKey) || negKey === "CONFIRMED";
  if (!isConfirmed) return false;

  const scheduledIso =
    schedule.confirmed_slot ??
    schedule.confirmedSlot ??
    schedule.scheduled_at ??
    schedule.scheduledAt;

  if (!scheduledIso) return false;
  const scheduledMs = new Date(scheduledIso).getTime();
  if (Number.isNaN(scheduledMs)) return false;

  return scheduledMs + 60 * 60 * 1000 < now.getTime();
}

/**
 * Returns true when a single slot ISO timestamp is strictly in the future (> now).
 */
export function isSlotInFuture(slotIso: string, now: Date = new Date()): boolean {
  const ms = new Date(slotIso).getTime();
  if (Number.isNaN(ms)) return false;
  return ms > now.getTime();
}

/**
 * Advances 3 working days (skipping Saturday & Sunday in Asia/Manila PHT)
 * and returns a `YYYY-MM-DDT10:00` string for `datetime-local` inputs.
 */
export function getDefaultThreeWorkingDaysSlot(fromDate: Date = new Date()): string {
  const phtDateStr = fromDate.toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  }); // YYYY-MM-DD
  const [year, month, day] = phtDateStr.split("-").map(Number);
  // Work in UTC calendar arithmetic on the PHT date components so day-of-week is exact
  const cursor = new Date(Date.UTC(year, (month ?? 1) - 1, day ?? 1));

  let added = 0;
  while (added < 3) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      added += 1;
    }
  }

  const outYear = cursor.getUTCFullYear();
  const outMonth = String(cursor.getUTCMonth() + 1).padStart(2, "0");
  const outDay = String(cursor.getUTCDate()).padStart(2, "0");
  return `${outYear}-${outMonth}-${outDay}T10:00`;
}

export interface ResolvableScheduleLike extends ProposalScheduleLike {
  id: string;
  created_at?: string | null;
  confirmed_slot?: string | null;
  confirmedSlot?: string | null;
  interview_type?: string | null;
  interviewType?: string | null;
}

export interface PreviousScheduleEntry<T extends ResolvableScheduleLike = ResolvableScheduleLike> {
  schedule: T;
  displayBadge: string;
  displayTimestamp: string | null;
  hadExpiredSlots: boolean;
}

export function hasScheduleSlotsExpired(
  schedule: ProposalScheduleLike | null | undefined,
  now: Date = new Date()
): boolean {
  if (!schedule) return false;
  const nowMs = now.getTime();
  const expiresAtIso = schedule.proposal_expires_at ?? schedule.proposalExpiresAt;
  if (expiresAtIso) {
    const expiresMs = new Date(expiresAtIso).getTime();
    if (!Number.isNaN(expiresMs) && expiresMs <= nowMs) return true;
  }
  const slotTimestamps = extractSlotTimestamps(schedule);
  if (slotTimestamps.length > 0) {
    return slotTimestamps.every((ms) => ms <= nowMs);
  }
  const tentativeIso = schedule.scheduled_at ?? schedule.scheduledAt;
  if (tentativeIso) {
    const tentativeMs = new Date(tentativeIso).getTime();
    if (!Number.isNaN(tentativeMs) && tentativeMs <= nowMs) return true;
  }
  return false;
}

function getLatestProposedSlotIso(schedule: ProposalScheduleLike): string | null {
  const rawSlots = schedule.proposed_slots ?? schedule.proposedSlots ?? [];
  if (!Array.isArray(rawSlots) || rawSlots.length === 0) return null;
  let latestIso: string | null = null;
  let latestMs = -Infinity;
  for (const item of rawSlots) {
    const iso = typeof item === "string" ? item : item?.start_time;
    if (!iso) continue;
    const ms = new Date(iso).getTime();
    if (!Number.isNaN(ms) && ms > latestMs) {
      latestMs = ms;
      latestIso = iso;
    }
  }
  return latestIso;
}

function getPreviousScheduleBadge(
  schedule: ResolvableScheduleLike,
  now: Date
): { displayBadge: string; hadExpiredSlots: boolean } {
  const statusKey = String(schedule.status ?? "").trim().toLowerCase();
  const hadExpiredSlots = hasScheduleSlotsExpired(schedule, now);

  if (statusKey === "superseded") {
    return {
      displayBadge: hadExpiredSlots ? "Expired · Superseded" : "Superseded",
      hadExpiredSlots,
    };
  }
  if (statusKey === "completed") {
    return { displayBadge: "Completed", hadExpiredSlots: false };
  }
  if (statusKey === "cancelled" || String(schedule.negotiation_status ?? "").toUpperCase() === "CANCELLED") {
    return { displayBadge: "Cancelled", hadExpiredSlots: false };
  }
  if (statusKey === "no_show") {
    return { displayBadge: "No Show", hadExpiredSlots: false };
  }
  if (isPastConfirmedInterview(schedule, now)) {
    return { displayBadge: "Completed", hadExpiredSlots: false };
  }
  return {
    displayBadge: hadExpiredSlots ? "Expired · Superseded" : "Superseded",
    hadExpiredSlots,
  };
}

function normalizeStageToInterviewType(stage: string | null | undefined): "hr_interview" | "technical_interview" | null {
  const key = String(stage ?? "").trim().toLowerCase();
  if (!key) return null;
  if (key === "technical_interview") return "technical_interview";
  if (
    key === "hr_interview" ||
    key === "interview" ||
    key === "interviewing" ||
    key === "interview_scheduled" ||
    key === "interviewed"
  ) {
    return "hr_interview";
  }
  return null;
}

/**
 * Deterministic Single-Active-Interview Resolver:
 * - activeSchedule: at most 1 newest non-terminal, non-superseded, non-elapsed schedule
 *   scoped to `currentStage` when provided ('hr_interview' or 'technical_interview').
 *   (Unreplaced expired proposals remain activeSchedule so the applicant sees Request New Schedule.)
 * - previousSchedules: all remaining schedules ordered newest-first with clean display badges.
 */
export function resolveApplicationInterviews<T extends ResolvableScheduleLike>(
  schedules: T[],
  currentStageOrNow?: string | Date | null,
  maybeNow?: Date
): {
  activeSchedule: T | null;
  previousSchedules: Array<PreviousScheduleEntry<T>>;
} {
  const currentStage = typeof currentStageOrNow === "string" ? currentStageOrNow : null;
  const now =
    currentStageOrNow instanceof Date
      ? currentStageOrNow
      : (maybeNow ?? new Date());
  const requiredInterviewType = normalizeStageToInterviewType(currentStage);

  const sorted = [...schedules].sort((a, b) => {
    const aMs = a.created_at ? new Date(a.created_at).getTime() : 0;
    const bMs = b.created_at ? new Date(b.created_at).getTime() : 0;
    return bMs - aMs;
  });

  const terminalStatuses = new Set(["completed", "cancelled", "no_show", "superseded"]);

  const activeSchedule =
    sorted.find((s) => {
      if (requiredInterviewType) {
        const schedType = String(s.interview_type ?? s.interviewType ?? "hr_interview")
          .trim()
          .toLowerCase();
        if (schedType !== requiredInterviewType) {
          return false;
        }
      }
      const statusKey = String(s.status ?? "").trim().toLowerCase();
      const negKey = String(s.negotiation_status ?? s.negotiationStatus ?? "")
        .trim()
        .toUpperCase();
      if (terminalStatuses.has(statusKey) || negKey === "CANCELLED") {
        return false;
      }
      if (isPastConfirmedInterview(s, now)) {
        return false;
      }
      return true;
    }) ?? null;

  const previousSchedules: Array<PreviousScheduleEntry<T>> = sorted
    .filter((s) => !activeSchedule || s.id !== activeSchedule.id)
    .map((s) => {
      const { displayBadge, hadExpiredSlots } = getPreviousScheduleBadge(s, now);
      const displayTimestamp =
        s.confirmed_slot ??
        s.confirmedSlot ??
        s.scheduled_at ??
        s.scheduledAt ??
        getLatestProposedSlotIso(s) ??
        s.created_at ??
        null;
      return {
        schedule: s,
        displayBadge,
        displayTimestamp,
        hadExpiredSlots,
      };
    });

  return { activeSchedule, previousSchedules };
}
