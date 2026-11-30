import { describe, expect, it } from "vitest";
import {
  assertNegotiationTransition,
  canTransitionNegotiationStatus,
  computeEscalationState,
  resolveTechnicalModality,
  validateProposalPayload,
} from "./interview-negotiation";
import { resolveApplicationInterviews } from "./interview-guardrails";
import { formatInterviewStatus } from "./interview-labels";

describe("interview negotiation state machine", () => {
  it("allows valid transitions and rejects invalid ones", () => {
    expect(canTransitionNegotiationStatus("PENDING_PROPOSAL", "PROPOSED_TO_APPLICANT")).toBe(true);
    expect(canTransitionNegotiationStatus("PENDING_PROPOSAL", "CANCELLED")).toBe(true);
    expect(canTransitionNegotiationStatus("PENDING_PROPOSAL", "CONFIRMED")).toBe(false);

    expect(canTransitionNegotiationStatus("PROPOSED_TO_APPLICANT", "CONFIRMED")).toBe(true);
    expect(canTransitionNegotiationStatus("PROPOSED_TO_APPLICANT", "CHANGE_REQUESTED")).toBe(true);
    expect(canTransitionNegotiationStatus("PROPOSED_TO_APPLICANT", "PENDING_PROPOSAL")).toBe(false);

    expect(canTransitionNegotiationStatus("CHANGE_REQUESTED", "CONFIRMED")).toBe(true);
    expect(canTransitionNegotiationStatus("CHANGE_REQUESTED", "PROPOSED_TO_APPLICANT")).toBe(true);
    expect(canTransitionNegotiationStatus("CHANGE_REQUESTED", "CANCELLED")).toBe(true);

    expect(canTransitionNegotiationStatus("CONFIRMED", "CANCELLED")).toBe(true);
    expect(canTransitionNegotiationStatus("CONFIRMED", "CHANGE_REQUESTED")).toBe(false);

    expect(() => assertNegotiationTransition("CONFIRMED", "PROPOSED_TO_APPLICANT")).toThrow(
      /Invalid negotiation status transition/
    );
  });
});

describe("resolveTechnicalModality", () => {
  it("inherits initial interview modality when not strict onsite", () => {
    expect(resolveTechnicalModality({ initialModality: "ONSITE", isStrictOnsite: false })).toBe("ONSITE");
    expect(resolveTechnicalModality({ initialModality: "in_person", isStrictOnsite: false })).toBe("ONSITE");
    expect(resolveTechnicalModality({ initialModality: "online", isStrictOnsite: false })).toBe("ONLINE");
    expect(resolveTechnicalModality({ initialModality: null, isStrictOnsite: false })).toBe("ONLINE");
  });

  it("forces ONSITE when job_postings.is_strict_onsite is true", () => {
    expect(resolveTechnicalModality({ initialModality: "ONLINE", isStrictOnsite: true })).toBe("ONSITE");
    expect(resolveTechnicalModality({ initialModality: null, isStrictOnsite: true })).toBe("ONSITE");
  });
});

describe("validateProposalPayload", () => {
  const slot1 = "2026-12-01T02:00:00.000Z";
  const slot2 = "2026-12-01T04:00:00.000Z";
  const slot3 = "2026-12-02T02:00:00.000Z";
  const slot4 = "2026-12-02T04:00:00.000Z";

  it("enforces 1 to 3 slots per round", () => {
    expect(
      validateProposalPayload({ proposedBy: "PANEL", slots: [], modality: "ONLINE" }).valid
    ).toBe(false);
    expect(
      validateProposalPayload({
        proposedBy: "PANEL",
        slots: [slot1, slot2, slot3, slot4],
        modality: "ONLINE",
      }).valid
    ).toBe(false);
    expect(
      validateProposalPayload({
        proposedBy: "PANEL",
        slots: [slot1, slot2],
        modality: "ONLINE",
      }).valid
    ).toBe(true);
  });

  it("requires a reason note when proposed by APPLICANT", () => {
    const missingNote = validateProposalPayload({
      proposedBy: "APPLICANT",
      slots: [slot1],
      modality: "ONLINE",
      note: "   ",
    });
    expect(missingNote.valid).toBe(false);

    const withNote = validateProposalPayload({
      proposedBy: "APPLICANT",
      slots: [slot1],
      modality: "ONLINE",
      note: "Conflict with current shift",
    });
    expect(withNote.valid).toBe(true);
  });

  it("blocks ONLINE modality when is_strict_onsite is true", () => {
    const blocked = validateProposalPayload({
      proposedBy: "APPLICANT",
      slots: [slot1],
      modality: "ONLINE",
      isStrictOnsite: true,
      note: "Prefer remote",
    });
    expect(blocked.valid).toBe(false);

    const allowed = validateProposalPayload({
      proposedBy: "APPLICANT",
      slots: [slot1],
      modality: "ONSITE",
      isStrictOnsite: true,
      note: "Afternoon works better",
    });
    expect(allowed.valid).toBe(true);
  });
});

describe("computeEscalationState", () => {
  it("flags requires_recruiter_intervention when reschedule_count reaches 3", () => {
    expect(computeEscalationState(0)).toEqual({
      rescheduleCount: 1,
      requiresRecruiterIntervention: false,
    });
    expect(computeEscalationState(1)).toEqual({
      rescheduleCount: 2,
      requiresRecruiterIntervention: false,
    });
    expect(computeEscalationState(2)).toEqual({
      rescheduleCount: 3,
      requiresRecruiterIntervention: true,
    });
    expect(computeEscalationState(4)).toEqual({
      rescheduleCount: 5,
      requiresRecruiterIntervention: true,
    });
  });

  it("completes 3-step counter-proposal round-trip: Slot A -> Applicant Slot B -> HR/TL declines Slot B & proposes Slot C", () => {
    const now = new Date("2026-12-01T00:00:00.000Z");

    // Step 1: HR/TL proposes Slot A (pending_applicant / PROPOSED_TO_APPLICANT)
    assertNegotiationTransition("PENDING_PROPOSAL", "PROPOSED_TO_APPLICANT");
    const step1 = {
      id: "sched-a",
      interview_type: "hr_interview",
      status: "pending_applicant",
      negotiation_status: "PROPOSED_TO_APPLICANT",
      proposed_slots: ["2026-12-03T02:00:00.000Z"],
      reschedule_count: 0,
      created_at: "2026-12-01T00:01:00.000Z",
    };
    expect(resolveApplicationInterviews([step1], "hr_interview", now).activeSchedule?.id).toBe(
      "sched-a"
    );

    // Step 2: Applicant requests Slot B (counter_proposed_by_applicant / CHANGE_REQUESTED, reschedule_count = 1)
    assertNegotiationTransition("PROPOSED_TO_APPLICANT", "CHANGE_REQUESTED");
    const esc = computeEscalationState(step1.reschedule_count);
    const step2 = {
      ...step1,
      status: "counter_proposed_by_applicant",
      negotiation_status: "CHANGE_REQUESTED",
      proposed_slots: ["2026-12-04T02:00:00.000Z"],
      reschedule_count: esc.rescheduleCount,
    };
    expect(step2.reschedule_count).toBe(1);
    expect(formatInterviewStatus(step2.status, false, "hr_interview")).toBe(
      "Applicant Proposed New Time"
    );

    // Step 3: HR/TL declines Slot B due to conflict and proposes Slot C -> old row superseded, new row pending_applicant
    assertNegotiationTransition("CHANGE_REQUESTED", "PROPOSED_TO_APPLICANT");
    const supersededOld = {
      ...step2,
      status: "superseded",
    };
    const newActiveSlotC = {
      id: "sched-c",
      interview_type: "hr_interview",
      status: "pending_applicant",
      negotiation_status: "PROPOSED_TO_APPLICANT",
      proposed_slots: ["2026-12-05T02:00:00.000Z"],
      reschedule_count: step2.reschedule_count,
      created_at: "2026-12-01T00:05:00.000Z",
    };

    const resolved = resolveApplicationInterviews(
      [supersededOld, newActiveSlotC],
      "hr_interview",
      now
    );
    expect(resolved.activeSchedule?.id).toBe("sched-c");
    expect(resolved.activeSchedule?.status).toBe("pending_applicant");
    expect(resolved.activeSchedule?.reschedule_count).toBe(1);
    expect(formatInterviewStatus(resolved.activeSchedule?.status, false, "hr_interview")).toBe(
      "Awaiting Applicant Confirmation"
    );
    expect(resolved.previousSchedules).toHaveLength(1);
    expect(resolved.previousSchedules[0].schedule.id).toBe("sched-a");
    expect(resolved.previousSchedules[0].displayBadge).toBe("Superseded");
  });
});
