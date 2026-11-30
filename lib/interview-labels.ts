/**
 * lib/interview-labels.ts
 * Centralized human-readable formatting for ATS stages, interview types,
 * negotiation/schedule statuses, modalities, and notification copy.
 * Ensures raw snake_case enum strings never leak into UI or notifications.
 */

export function formatApplicationStage(stage: string | null | undefined): string {
  const key = String(stage ?? "").trim().toLowerCase();
  switch (key) {
    case "new_screening":
    case "new":
    case "applied":
    case "draft":
    case "submitted":
    case "screening":
    case "under_review":
    case "shortlisted":
      return "New & Screening";
    case "hr_interview":
    case "interview":
    case "interviewing":
    case "interview_scheduled":
    case "interviewed":
      return "HR Interview";
    case "technical_interview":
      return "Technical Interview";
    case "offer":
    case "offer_sent":
    case "negotiating":
    case "offer_accepted":
    case "offer_declined":
    case "offer_expired":
    case "pre_employment":
      return "Offer";
    case "hired":
    case "hire_confirmed":
      return "Hired";
    case "rejected":
      return "Rejected";
    case "withdrawn":
      return "Withdrawn";
    default:
      return "New & Screening";
  }
}

export function formatInterviewType(type: string | null | undefined): string {
  const key = String(type ?? "").trim().toLowerCase();
  if (key === "technical_interview" || key === "technical") {
    return "Technical Interview";
  }
  return "HR Interview";
}

export function formatInterviewStatus(
  status: string | null | undefined,
  isExpired = false,
  interviewType?: string | null
): string {
  const raw = String(status ?? "").trim();
  const key = raw.toLowerCase();

  if (key === "superseded") {
    return isExpired ? "Expired · Superseded" : "Superseded";
  }

  if (isExpired) {
    return "Proposal Expired — Reschedule Needed";
  }

  switch (key) {
    case "awaiting_panelist_schedule":
    case "pending_proposal": {
      const typeKey = String(interviewType ?? "").trim().toLowerCase();
      return typeKey === "hr_interview"
        ? "Awaiting HR Schedule"
        : "Awaiting Supervisor Schedule";
    }
    case "pending_applicant":
    case "proposed_to_applicant":
    case "pending_selection":
    case "proposed":
      return "Awaiting Applicant Confirmation";
    case "counter_proposed_by_applicant":
    case "change_requested":
    case "reschedule_requested":
      return "Applicant Proposed New Time";
    case "confirmed":
    case "scheduled":
    case "rescheduled":
      return "Confirmed";
    case "escalation_required":
      return "HR Escalation Required (3/3 Reschedules)";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    case "no_show":
      return "No Show";
    default:
      return "Awaiting Applicant Confirmation";
  }
}

export function formatModality(modality: string | null | undefined): string {
  const key = String(modality ?? "").trim().toLowerCase();
  switch (key) {
    case "onsite":
    case "in_person":
      return "Onsite Office";
    case "both":
    case "hybrid":
      return "Both (Applicant Chooses)";
    case "online":
    default:
      return "Online Video Room";
  }
}

const RAW_TOKEN_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bawaiting_panelist_schedule\b/gi, "Awaiting Supervisor Schedule"],
  [/\bcounter_proposed_by_applicant\b/gi, "Applicant Proposed New Time"],
  [/\btechnical_interview\b/gi, "Technical Interview"],
  [/\bescalation_required\b/gi, "HR Escalation Required"],
  [/\bpending_applicant\b/gi, "Awaiting Applicant Confirmation"],
  [/\bpending_selection\b/gi, "Awaiting Applicant Confirmation"],
  [/\breschedule_requested\b/gi, "Reschedule Requested"],
  [/\bnew_screening\b/gi, "New & Screening"],
  [/\bhr_interview\b/gi, "HR Interview"],
  [/\bPROPOSED_TO_APPLICANT\b/g, "Awaiting Applicant Confirmation"],
  [/\bCHANGE_REQUESTED\b/g, "Applicant Proposed New Time"],
  [/\bPENDING_PROPOSAL\b/g, "Awaiting Supervisor Schedule"],
  [/\(ONLINE\)/g, `(${formatModality("ONLINE")})`],
  [/\(ONSITE\)/g, `(${formatModality("ONSITE")})`],
];

/**
 * Replaces any raw snake_case enum tokens or ALL-CAPS modality tokens in
 * notification titles/bodies with clean, human-readable labels.
 */
export function sanitizeNotificationCopy(text: string | null | undefined): string {
  if (!text) return "";
  let out = text;
  for (const [pattern, replacement] of RAW_TOKEN_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}
