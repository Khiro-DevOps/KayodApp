import { describe, expect, it } from "vitest";
import {
  ACTIVE_STAGES,
  getNextDbStatus,
  getStageForStatus,
  normalizeApplicationStatus,
} from "./application-stages";
import {
  computeOverallScore,
  detectSupervisorScheduleConflict,
  isScorecardLocked,
  isTerminalApplicationStatus,
  isValidScoreValue,
} from "./technical-interviews";
import {
  getDefaultThreeWorkingDaysSlot,
  isPastConfirmedInterview,
  isProposalExpired,
  isSlotInFuture,
  resolveApplicationInterviews,
} from "./interview-guardrails";
import {
  formatApplicationStage,
  formatInterviewStatus,
  formatInterviewType,
  formatModality,
  sanitizeNotificationCopy,
} from "./interview-labels";
import { computeEscalationState } from "./interview-negotiation";

describe("Phase 4A.1 — 5-Stage ATS Pipeline Normalization", () => {
  it("normalizes legacy applied and screening statuses to new_screening", () => {
    expect(normalizeApplicationStatus("applied")).toBe("new_screening");
    expect(normalizeApplicationStatus("screening")).toBe("new_screening");
    expect(normalizeApplicationStatus("new")).toBe("new_screening");
    expect(normalizeApplicationStatus("interview")).toBe("hr_interview");
    expect(normalizeApplicationStatus("technical_interview")).toBe("technical_interview");
  });

  it("maps legacy and canonical statuses into the 5 active stages", () => {
    expect(getStageForStatus("applied")).toBe("new_screening");
    expect(getStageForStatus("screening")).toBe("new_screening");
    expect(getStageForStatus("new_screening")).toBe("new_screening");
    expect(getStageForStatus("shortlisted")).toBe("new_screening");

    expect(getStageForStatus("interview")).toBe("hr_interview");
    expect(getStageForStatus("hr_interview")).toBe("hr_interview");
    expect(getStageForStatus("interview_scheduled")).toBe("hr_interview");

    expect(getStageForStatus("technical_interview")).toBe("technical_interview");
    expect(getStageForStatus("offer")).toBe("offer");
    expect(getStageForStatus("hired")).toBe("hired");
    expect(getStageForStatus("rejected")).toBe("closed");
    expect(getStageForStatus("withdrawn")).toBe("closed");
  });

  it("orders ACTIVE_STAGES into exactly 5 streamlined columns", () => {
    expect(ACTIVE_STAGES.map((s) => s.key)).toEqual([
      "new_screening",
      "hr_interview",
      "technical_interview",
      "offer",
      "hired",
    ]);
    expect(ACTIVE_STAGES.map((s) => s.label)).toEqual([
      "New & Screening",
      "HR Interview",
      "Technical Interview",
      "Offer",
      "Hired",
    ]);
  });

  it("returns the canonical next DB status along the 5-stage pipeline", () => {
    expect(getNextDbStatus("new_screening")).toBe("hr_interview");
    expect(getNextDbStatus("hr_interview")).toBe("technical_interview");
    expect(getNextDbStatus("technical_interview")).toBe("offer");
    expect(getNextDbStatus("offer")).toBeNull();
    expect(getNextDbStatus("hired")).toBeNull();
  });
});

describe("Phase 4A.1 — Supervisor Conflict Detection", () => {
  it("flags an overlapping interview within ±60 minutes", () => {
    const res = detectSupervisorScheduleConflict({
      candidateStartIso: "2026-12-10T06:30:00.000Z", // 14:30 PHT
      durationMinutes: 60,
      existingInterviews: [
        {
          id: "iv-1",
          scheduled_at: "2026-12-10T05:00:00.000Z", // 13:00–14:00 PHT
          duration_minutes: 60,
          status: "scheduled",
        },
      ],
      approvedLeaves: [],
      approvedUndertimes: [],
    });

    expect(res.hasConflict).toBe(true);
    expect(res.reason).toContain("±60 minutes");
  });

  it("ignores cancelled or completed interviews and allows slots >60 minutes apart", () => {
    const res = detectSupervisorScheduleConflict({
      candidateStartIso: "2026-12-10T08:00:00.000Z", // 16:00 PHT
      durationMinutes: 60,
      existingInterviews: [
        {
          id: "iv-1",
          scheduled_at: "2026-12-10T05:00:00.000Z", // 13:00–14:00 PHT
          duration_minutes: 60,
          status: "scheduled",
        },
        {
          id: "iv-2",
          scheduled_at: "2026-12-10T08:00:00.000Z", // cancelled at same time
          duration_minutes: 60,
          status: "cancelled",
        },
      ],
      approvedLeaves: [],
      approvedUndertimes: [],
    });

    expect(res.hasConflict).toBe(false);
  });

  it("flags an approved leave covering the proposed PHT date", () => {
    const res = detectSupervisorScheduleConflict({
      candidateStartIso: "2026-12-11T02:00:00.000Z", // 2026-12-11 10:00 PHT
      durationMinutes: 60,
      existingInterviews: [],
      approvedLeaves: [
        {
          id: "lv-1",
          start_date: "2026-12-10",
          end_date: "2026-12-12",
          leave_type: "vacation",
        },
      ],
      approvedUndertimes: [],
    });

    expect(res.hasConflict).toBe(true);
    expect(res.reason).toContain("approved leave");
  });

  it("flags an approved undertime window overlapping the proposed PHT time", () => {
    const res = detectSupervisorScheduleConflict({
      candidateStartIso: "2026-12-12T06:00:00.000Z", // 14:00–15:00 PHT
      durationMinutes: 60,
      existingInterviews: [],
      approvedLeaves: [],
      approvedUndertimes: [
        {
          id: "ut-1",
          undertime_date: "2026-12-12",
          start_time: "13:30",
          end_time: "17:30",
        },
      ],
    });

    expect(res.hasConflict).toBe(true);
    expect(res.reason).toContain("approved undertime");
  });
});

describe("Phase 4A.1 — Technical Scorecard & Post-Decision Lock", () => {
  it("computes overall_score as the 4-dimension average rounded to 2 decimals", () => {
    expect(
      computeOverallScore({
        technical_depth: 5,
        problem_solving: 4,
        communication: 5,
        role_fit: 4,
      })
    ).toBe(4.5);

    expect(
      computeOverallScore({
        technical_depth: 4,
        problem_solving: 3,
        communication: 4,
        role_fit: 4,
      })
    ).toBe(3.75);
  });

  it("validates 1–5 integer bounds", () => {
    expect(isValidScoreValue(1)).toBe(true);
    expect(isValidScoreValue(5)).toBe(true);
    expect(isValidScoreValue(0)).toBe(false);
    expect(isValidScoreValue(6)).toBe(false);
    expect(isValidScoreValue(3.5)).toBe(false);
  });

  it("locks scorecard edits once the application leaves technical_interview", () => {
    expect(isScorecardLocked("technical_interview")).toBe(false);
    expect(isScorecardLocked("offer")).toBe(true);
    expect(isScorecardLocked("rejected")).toBe(true);
    expect(isScorecardLocked("hired")).toBe(true);
    expect(isScorecardLocked("hr_interview")).toBe(true);
  });

  it("identifies terminal application statuses to exclude from active interview counts", () => {
    expect(isTerminalApplicationStatus("withdrawn")).toBe(true);
    expect(isTerminalApplicationStatus("rejected")).toBe(true);
    expect(isTerminalApplicationStatus("hired")).toBe(true);
    expect(isTerminalApplicationStatus("declined")).toBe(true);
    expect(isTerminalApplicationStatus("technical_interview")).toBe(false);
    expect(isTerminalApplicationStatus("offer")).toBe(false);
    expect(isTerminalApplicationStatus(null)).toBe(false);
  });
});

describe("Phase 4A.1 — Expired Proposal & Past Interview Guardrails", () => {
  const now = new Date("2026-11-30T08:00:00.000Z");

  it("flags expired proposals on both hr_interview (proposed) and technical_interview (PROPOSED_TO_APPLICANT)", () => {
    expect(
      isProposalExpired(
        {
          status: "proposed",
          proposed_slots: [
            { start_time: "2026-11-29T05:00:00.000Z" },
            { start_time: "2026-11-30T07:00:00.000Z" },
          ],
        },
        now
      )
    ).toBe(true);

    expect(
      isProposalExpired(
        {
          negotiation_status: "PROPOSED_TO_APPLICANT",
          proposed_slots: ["2026-11-28T09:00:00.000Z"],
        },
        now
      )
    ).toBe(true);
  });

  it("does not flag proposals that still have at least one future slot", () => {
    expect(
      isProposalExpired(
        {
          status: "pending_applicant",
          negotiation_status: "PROPOSED_TO_APPLICANT",
          proposed_slots: [
            "2026-11-29T05:00:00.000Z",
            "2026-12-01T05:00:00.000Z",
          ],
        },
        now
      )
    ).toBe(false);
  });

  it("flags proposal_expires_at <= now even without slots", () => {
    expect(
      isProposalExpired(
        {
          status: "awaiting_panelist_schedule",
          proposal_expires_at: "2026-11-30T07:59:59.000Z",
        },
        now
      )
    ).toBe(true);
  });

  it("moves confirmed interviews >60 mins past scheduled_at into Past / Needs Scorecard", () => {
    expect(
      isPastConfirmedInterview(
        {
          status: "confirmed",
          scheduled_at: "2026-11-30T06:30:00.000Z", // +60m = 07:30 < 08:00
        },
        now
      )
    ).toBe(true);

    expect(
      isPastConfirmedInterview(
        {
          status: "scheduled",
          scheduled_at: "2026-11-30T07:30:00.000Z", // +60m = 08:30 > 08:00
        },
        now
      )
    ).toBe(false);
  });

  it("enforces strictly future slot validation", () => {
    expect(isSlotInFuture("2026-11-30T08:00:00.000Z", now)).toBe(false);
    expect(isSlotInFuture("2026-11-30T08:01:00.000Z", now)).toBe(true);
  });
});

describe("Phase 4A.1 — Human-Readable Labels & 3-Round Escalation", () => {
  it("formats application stages, interview types, statuses, and modalities without snake_case", () => {
    expect(formatApplicationStage("new_screening")).toBe("New & Screening");
    expect(formatApplicationStage("hr_interview")).toBe("HR Interview");
    expect(formatApplicationStage("technical_interview")).toBe("Technical Interview");
    expect(formatApplicationStage("offer")).toBe("Offer");
    expect(formatApplicationStage("hired")).toBe("Hired");
    expect(formatApplicationStage("rejected")).toBe("Rejected");
    expect(formatApplicationStage("withdrawn")).toBe("Withdrawn");

    expect(formatInterviewType("hr_interview")).toBe("HR Interview");
    expect(formatInterviewType("technical_interview")).toBe("Technical Interview");

    expect(formatInterviewStatus("pending_applicant", true)).toBe(
      "Proposal Expired — Reschedule Needed"
    );
    expect(formatInterviewStatus("awaiting_panelist_schedule", false)).toBe(
      "Awaiting Supervisor Schedule"
    );
    expect(formatInterviewStatus("escalation_required", false)).toBe(
      "HR Escalation Required (3/3 Reschedules)"
    );

    expect(formatModality("online")).toBe("Online Video Room");
    expect(formatModality("onsite")).toBe("Onsite Office");
    expect(formatModality("both")).toBe("Both (Applicant Chooses)");
  });

  it("sanitizes raw enum strings in notification copy", () => {
    const cleaned = sanitizeNotificationCopy(
      "Your technical_interview is awaiting_panelist_schedule (ONLINE) after hr_interview"
    );
    expect(cleaned).not.toContain("_");
    expect(cleaned).toContain("Technical Interview");
    expect(cleaned).toContain("Awaiting Supervisor Schedule");
    expect(cleaned).toContain("Online Video Room");
    expect(cleaned).toContain("HR Interview");
  });

  it("triggers HR escalation at 3rd reschedule round", () => {
    expect(computeEscalationState(1)).toEqual({
      rescheduleCount: 2,
      requiresRecruiterIntervention: false,
    });
    expect(computeEscalationState(2)).toEqual({
      rescheduleCount: 3,
      requiresRecruiterIntervention: true,
    });
  });

  it("computes default 3-working-day slot skipping weekends in PHT", () => {
    // Monday Nov 30, 2026 09:00 PHT -> Thursday Dec 3, 2026 10:00 PHT
    expect(
      getDefaultThreeWorkingDaysSlot(new Date("2026-11-30T01:00:00.000Z"))
    ).toBe("2026-12-03T10:00");

    // Friday Dec 4, 2026 14:00 PHT -> skips Sat/Sun -> Wednesday Dec 9, 2026 10:00 PHT
    expect(
      getDefaultThreeWorkingDaysSlot(new Date("2026-12-04T06:00:00.000Z"))
    ).toBe("2026-12-09T10:00");

    // Saturday Dec 5, 2026 10:00 PHT -> Mon (1), Tue (2), Wed (3) -> 2026-12-09T10:00
    expect(
      getDefaultThreeWorkingDaysSlot(new Date("2026-12-05T02:00:00.000Z"))
    ).toBe("2026-12-09T10:00");
  });

  it("suppresses Join Room for elapsed confirmed hr_interview and technical_interview sessions", () => {
    const now = new Date("2026-11-30T10:00:00.000Z");

    const elapsedHr = {
      status: "scheduled",
      scheduled_at: "2026-11-30T08:00:00.000Z", // +60m = 09:00 < 10:00
    };
    const elapsedTech = {
      status: "confirmed",
      negotiation_status: "CONFIRMED",
      scheduled_at: "2026-11-30T08:30:00.000Z", // +60m = 09:30 < 10:00
    };
    const activeTech = {
      status: "scheduled",
      negotiation_status: "CONFIRMED",
      scheduled_at: "2026-11-30T09:30:00.000Z", // +60m = 10:30 > 10:00
    };

    expect(isPastConfirmedInterview(elapsedHr, now)).toBe(true);
    expect(isPastConfirmedInterview(elapsedTech, now)).toBe(true);
    expect(isPastConfirmedInterview(activeTech, now)).toBe(false);
  });

  it("keeps an unreplaced expired proposal as activeSchedule and moves superseded ones to previousSchedules", () => {
    const now = new Date("2026-11-30T10:00:00.000Z");

    const expiredUnreplaced = {
      id: "sched-old",
      status: "proposed",
      negotiation_status: "PROPOSED_TO_APPLICANT",
      proposed_slots: ["2026-11-29T02:00:00.000Z"],
      created_at: "2026-11-28T01:00:00.000Z",
    };

    const beforeReplacement = resolveApplicationInterviews([expiredUnreplaced], now);
    expect(beforeReplacement.activeSchedule?.id).toBe("sched-old");
    expect(beforeReplacement.previousSchedules).toHaveLength(0);

    const supersededOld = {
      ...expiredUnreplaced,
      status: "superseded",
    };
    const newProposal = {
      id: "sched-new",
      status: "proposed",
      negotiation_status: "PROPOSED_TO_APPLICANT",
      proposed_slots: ["2026-12-03T02:00:00.000Z"],
      created_at: "2026-11-30T09:00:00.000Z",
    };

    const afterReplacement = resolveApplicationInterviews(
      [supersededOld, newProposal],
      now
    );
    expect(afterReplacement.activeSchedule?.id).toBe("sched-new");
    expect(afterReplacement.previousSchedules).toHaveLength(1);
    expect(afterReplacement.previousSchedules[0].schedule.id).toBe("sched-old");
    expect(afterReplacement.previousSchedules[0].displayBadge).toBe(
      "Expired · Superseded"
    );
    expect(formatInterviewStatus("superseded", true)).toBe("Expired · Superseded");
    expect(formatInterviewStatus("superseded", false)).toBe("Superseded");
  });

  it("scopes activeSchedule to hr_interview when currentStage is hr_interview, ignoring leftover technical_interview rows", () => {
    const now = new Date("2026-11-30T10:00:00.000Z");
    const hrProposal = {
      id: "hr-sched-1",
      interview_type: "hr_interview",
      status: "proposed",
      negotiation_status: "PROPOSED_TO_APPLICANT",
      proposed_slots: ["2026-12-03T02:00:00.000Z"],
      created_at: "2026-11-29T08:00:00.000Z",
    };
    const leftoverTech = {
      id: "tech-sched-orphan",
      interview_type: "technical_interview",
      status: "awaiting_panelist_schedule",
      negotiation_status: "PENDING_PROPOSAL",
      proposed_slots: [],
      created_at: "2026-11-30T09:00:00.000Z", // newer than hrProposal
    };

    const resolvedHr = resolveApplicationInterviews(
      [leftoverTech, hrProposal],
      "hr_interview",
      now
    );
    expect(resolvedHr.activeSchedule?.id).toBe("hr-sched-1");
    expect(resolvedHr.previousSchedules).toHaveLength(1);
    expect(resolvedHr.previousSchedules[0].schedule.id).toBe("tech-sched-orphan");

    const resolvedTech = resolveApplicationInterviews(
      [leftoverTech, hrProposal],
      "technical_interview",
      now
    );
    expect(resolvedTech.activeSchedule?.id).toBe("tech-sched-orphan");
  });

  it("formats awaiting_panelist_schedule as Awaiting HR Schedule for hr_interview and Awaiting Supervisor Schedule for technical_interview", () => {
    expect(formatInterviewStatus("awaiting_panelist_schedule", false, "hr_interview")).toBe(
      "Awaiting HR Schedule"
    );
    expect(formatInterviewStatus("awaiting_panelist_schedule", false, "technical_interview")).toBe(
      "Awaiting Supervisor Schedule"
    );
    expect(formatInterviewStatus("awaiting_panelist_schedule", false)).toBe(
      "Awaiting Supervisor Schedule"
    );
  });
});
