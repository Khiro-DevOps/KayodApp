/**
 * lib/technical-interviews.ts
 * Domain helpers for Phase 4A.1 Technical Interviews, Conflict Detection,
 * and 1–5 Technical Scorecards.
 */

export type TechnicalRecommendation = "strong_hire" | "hire" | "hold" | "no_hire";

export interface TechnicalScorecardInput {
  technical_depth: number;
  problem_solving: number;
  communication: number;
  role_fit: number;
}

export interface TechnicalScorecardRecord extends TechnicalScorecardInput {
  id: string;
  interview_schedule_id: string;
  application_id: string;
  evaluator_user_id: string;
  overall_score: number;
  recommendation: TechnicalRecommendation;
  evaluation_notes: string;
  submitted_at: string;
  updated_at: string;
}

export const SCORECARD_DIMENSIONS: Array<{
  key: keyof TechnicalScorecardInput;
  label: string;
  description: string;
}> = [
  {
    key: "technical_depth",
    label: "Technical Depth",
    description: "Core domain & architecture mastery",
  },
  {
    key: "problem_solving",
    label: "Problem Solving",
    description: "Analytical debugging & trade-offs",
  },
  {
    key: "communication",
    label: "Communication",
    description: "Clarity, listening & collaboration",
  },
  {
    key: "role_fit",
    label: "Role Fit",
    description: "Team readiness & level alignment",
  },
];

export const SCORECARD_RECOMMENDATIONS: Array<{
  value: TechnicalRecommendation;
  label: string;
  badgeClassName: string;
}> = [
  {
    value: "strong_hire",
    label: "Strong Hire",
    badgeClassName: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  {
    value: "hire",
    label: "Hire",
    badgeClassName: "border-indigo-200 bg-indigo-50 text-[#1C1A4E]",
  },
  {
    value: "hold",
    label: "Hold",
    badgeClassName: "border-amber-200 bg-amber-50 text-amber-800",
  },
  {
    value: "no_hire",
    label: "No Hire",
    badgeClassName: "border-rose-200 bg-rose-50 text-rose-700",
  },
];

export function getTechnicalRecommendationMeta(
  recommendation: string | null | undefined
): { value: TechnicalRecommendation; label: string; badgeClassName: string } {
  return (
    SCORECARD_RECOMMENDATIONS.find((item) => item.value === recommendation) ?? {
      value: "hold",
      label: "Pending",
      badgeClassName: "border-slate-200 bg-slate-100 text-slate-700",
    }
  );
}

export function isValidScoreValue(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 5;
}

/**
 * Mirrors PostgreSQL GENERATED ALWAYS AS ((technical_depth + problem_solving + communication + role_fit) / 4.0).
 */
export function computeOverallScore(scores: TechnicalScorecardInput): number {
  const sum =
    scores.technical_depth +
    scores.problem_solving +
    scores.communication +
    scores.role_fit;
  return Math.round((sum / 4) * 100) / 100;
}

/**
 * Post-decision lock rule: scorecards are editable ONLY while application.status === 'technical_interview'.
 */
export function isScorecardLocked(applicationStatus: string | null | undefined): boolean {
  return String(applicationStatus ?? "").trim().toLowerCase() !== "technical_interview";
}

export const TERMINAL_APPLICATION_STATUSES = new Set([
  "withdrawn",
  "rejected",
  "hired",
  "declined",
]);

/**
 * Returns true when the parent job application is in a terminal state
 * and should be excluded from active technical interview counts.
 */
export function isTerminalApplicationStatus(
  applicationStatus: string | null | undefined
): boolean {
  return TERMINAL_APPLICATION_STATUSES.has(
    String(applicationStatus ?? "").trim().toLowerCase()
  );
}

export interface ExistingInterviewWindow {
  id: string;
  scheduled_at: string | null;
  duration_minutes?: number | null;
  status?: string | null;
}

export interface ApprovedLeaveWindow {
  id: string;
  start_date: string; // YYYY-MM-DD
  end_date: string;   // YYYY-MM-DD
  leave_type?: string | null;
}

export interface ApprovedUndertimeWindow {
  id: string;
  undertime_date: string; // YYYY-MM-DD
  start_time?: string | null; // HH:mm
  end_time?: string | null;   // HH:mm
  is_half_day?: boolean | null;
}

export interface ConflictCheckResult {
  hasConflict: boolean;
  reason?: string;
}

function toPhtDateString(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
}

function toPhtMinutesOfDay(iso: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

function parseHhMmToMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Detects scheduling conflicts for a Supervisor picking or being assigned a technical interview slot:
 * 1) Existing active interviews within ±60 minutes of the proposed start (or overlapping duration)
 * 2) Approved leave requests covering the proposed PHT date
 * 3) Approved undertime requests on the proposed PHT date (overlapping window or half-day)
 */
export function detectSupervisorScheduleConflict(params: {
  candidateStartIso: string;
  durationMinutes?: number;
  excludeInterviewId?: string | null;
  existingInterviews: ExistingInterviewWindow[];
  approvedLeaves: ApprovedLeaveWindow[];
  approvedUndertimes: ApprovedUndertimeWindow[];
}): ConflictCheckResult {
  const startMs = new Date(params.candidateStartIso).getTime();
  if (Number.isNaN(startMs)) {
    return { hasConflict: true, reason: "Invalid interview date/time." };
  }

  const duration =
    typeof params.durationMinutes === "number" && params.durationMinutes > 0
      ? params.durationMinutes
      : 60;
  const endMs = startMs + duration * 60_000;
  const bufferMs = 60 * 60_000; // ±60 min guard

  for (const iv of params.existingInterviews) {
    if (params.excludeInterviewId && iv.id === params.excludeInterviewId) continue;
    if (!iv.scheduled_at) continue;
    const status = String(iv.status ?? "").toLowerCase();
    if (["cancelled", "completed", "no_show"].includes(status)) continue;

    const ivStart = new Date(iv.scheduled_at).getTime();
    if (Number.isNaN(ivStart)) continue;
    const ivDuration =
      typeof iv.duration_minutes === "number" && iv.duration_minutes > 0
        ? iv.duration_minutes
        : 60;
    const ivEnd = ivStart + ivDuration * 60_000;

    // Overlap or within ±60 mins of existing interview start/end
    if (startMs < ivEnd + bufferMs && endMs > ivStart - bufferMs) {
      return {
        hasConflict: true,
        reason:
          "Schedule conflict: you already have an interview scheduled within ±60 minutes of this time.",
      };
    }
  }

  const phtDate = toPhtDateString(params.candidateStartIso);

  for (const leave of params.approvedLeaves) {
    if (phtDate >= leave.start_date && phtDate <= leave.end_date) {
      return {
        hasConflict: true,
        reason: `Schedule conflict: you have an approved leave on ${phtDate}.`,
      };
    }
  }

  const startMins = toPhtMinutesOfDay(params.candidateStartIso);
  const endMins = startMins + duration;

  for (const ut of params.approvedUndertimes) {
    if (ut.undertime_date !== phtDate) continue;
    const utStart = parseHhMmToMinutes(ut.start_time);
    const utEnd = parseHhMmToMinutes(ut.end_time);
    if (utStart !== null && utEnd !== null) {
      if (startMins < utEnd && endMins > utStart) {
        return {
          hasConflict: true,
          reason: `Schedule conflict: you have an approved undertime (${ut.start_time}–${ut.end_time}) on ${phtDate}.`,
        };
      }
    } else {
      return {
        hasConflict: true,
        reason: `Schedule conflict: you have an approved undertime on ${phtDate}.`,
      };
    }
  }

  return { hasConflict: false };
}
