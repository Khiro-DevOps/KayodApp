export type InterviewModality = "ONLINE" | "ONSITE";

export type NegotiationStatus =
  | "PENDING_PROPOSAL"
  | "PROPOSED_TO_APPLICANT"
  | "CHANGE_REQUESTED"
  | "CONFIRMED"
  | "CANCELLED";

export type ProposalActor = "PANEL" | "APPLICANT";

export interface InterviewProposalRound {
  id: string;
  tenant_id: string | null;
  interview_schedule_id: string;
  round_number: number;
  proposed_by: ProposalActor;
  actor_user_id: string;
  proposed_slots: string[];
  proposed_modality: InterviewModality;
  note: string | null;
  accepted_slot: string | null;
  is_active: boolean;
  created_at: string;
}

export const ALLOWED_NEGOTIATION_TRANSITIONS: Record<
  NegotiationStatus,
  readonly NegotiationStatus[]
> = {
  PENDING_PROPOSAL: ["PROPOSED_TO_APPLICANT", "CANCELLED"],
  PROPOSED_TO_APPLICANT: ["CONFIRMED", "CHANGE_REQUESTED", "CANCELLED"],
  CHANGE_REQUESTED: ["CONFIRMED", "PROPOSED_TO_APPLICANT", "CANCELLED"],
  CONFIRMED: ["CANCELLED"],
  CANCELLED: [],
};

export function canTransitionNegotiationStatus(
  from: NegotiationStatus,
  to: NegotiationStatus
): boolean {
  return ALLOWED_NEGOTIATION_TRANSITIONS[from].includes(to);
}

export function assertNegotiationTransition(
  from: NegotiationStatus,
  to: NegotiationStatus
): void {
  if (!canTransitionNegotiationStatus(from, to)) {
    throw new Error(`Invalid negotiation status transition: ${from} -> ${to}`);
  }
}

export function normalizeInterviewModality(
  raw: string | null | undefined
): InterviewModality {
  const upper = String(raw ?? "").trim().toUpperCase();
  if (upper === "ONSITE" || upper === "IN_PERSON") {
    return "ONSITE";
  }
  return "ONLINE";
}

export function resolveTechnicalModality(params: {
  initialModality?: string | null;
  isStrictOnsite?: boolean | null;
}): InterviewModality {
  if (params.isStrictOnsite) {
    return "ONSITE";
  }
  if (!params.initialModality) {
    return "ONLINE";
  }
  return normalizeInterviewModality(params.initialModality);
}

export function validateProposalPayload(params: {
  proposedBy: ProposalActor;
  slots: string[];
  modality: InterviewModality;
  isStrictOnsite?: boolean;
  note?: string | null;
}): { valid: true; normalizedSlots: string[]; normalizedNote: string | null } | { valid: false; error: string } {
  if (!Array.isArray(params.slots) || params.slots.length < 1 || params.slots.length > 3) {
    return { valid: false, error: "Please provide between 1 and 3 proposed time slots." };
  }

  const normalizedSlots: string[] = [];
  const seen = new Set<string>();
  for (const raw of params.slots) {
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      return { valid: false, error: "One or more proposed time slots are invalid." };
    }
    const iso = parsed.toISOString();
    if (!seen.has(iso)) {
      seen.add(iso);
      normalizedSlots.push(iso);
    }
  }

  if (normalizedSlots.length < 1 || normalizedSlots.length > 3) {
    return { valid: false, error: "Please provide between 1 and 3 unique time slots." };
  }

  if (params.isStrictOnsite && params.modality !== "ONSITE") {
    return {
      valid: false,
      error: "This role requires an onsite interview; online modality is not permitted.",
    };
  }

  const trimmedNote = typeof params.note === "string" ? params.note.trim() : "";
  if (params.proposedBy === "APPLICANT" && trimmedNote.length === 0) {
    return {
      valid: false,
      error: "Please include a brief reason note when requesting a schedule change.",
    };
  }

  return {
    valid: true,
    normalizedSlots,
    normalizedNote: trimmedNote.length > 0 ? trimmedNote : null,
  };
}

export function computeEscalationState(currentRescheduleCount: number): {
  rescheduleCount: number;
  requiresRecruiterIntervention: boolean;
} {
  const safeCurrent =
    Number.isFinite(currentRescheduleCount) && currentRescheduleCount >= 0
      ? Math.floor(currentRescheduleCount)
      : 0;
  const nextCount = safeCurrent + 1;
  return {
    rescheduleCount: nextCount,
    requiresRecruiterIntervention: nextCount >= 3,
  };
}

export function getNegotiationStatusMeta(status: NegotiationStatus | string | null | undefined): {
  label: string;
  badgeClassName: string;
} {
  switch (status) {
    case "PENDING_PROPOSAL":
      return {
        label: "Pending Proposal",
        badgeClassName: "border-slate-200 bg-slate-50 text-slate-700",
      };
    case "PROPOSED_TO_APPLICANT":
      return {
        label: "Proposed to Applicant",
        badgeClassName: "border-indigo-200 bg-indigo-50 text-[#1C1A4E]",
      };
    case "CHANGE_REQUESTED":
      return {
        label: "Change Requested",
        badgeClassName: "border-amber-200 bg-amber-50 text-amber-800",
      };
    case "CONFIRMED":
      return {
        label: "Confirmed",
        badgeClassName: "border-emerald-200 bg-emerald-50 text-emerald-800",
      };
    case "CANCELLED":
      return {
        label: "Cancelled",
        badgeClassName: "border-rose-200 bg-rose-50 text-rose-700",
      };
    default:
      return {
        label: "Pending Proposal",
        badgeClassName: "border-slate-200 bg-slate-50 text-slate-700",
      };
  }
}
