import { describe, expect, it } from "vitest";
import {
  buildAppliedJobsState,
  formatApplicationStageLabel,
} from "@/lib/applicant-jobs";

describe("buildAppliedJobsState", () => {
  it("resolves active appliedJobIds and applicationsMap while excluding withdrawn applications", () => {
    const { appliedJobIds, applicationsMap } = buildAppliedJobsState([
      {
        id: "app-1",
        job_id: "job-applied",
        status: "applied",
        match_score: 88,
      },
      {
        id: "app-2",
        job_id: "job-interview",
        status: "interview",
        match_score: 92,
      },
      {
        id: "app-3",
        job_id: "job-withdrawn",
        status: "withdrawn",
        match_score: 75,
      },
      {
        id: "app-4",
        job_id: "job-hired",
        status: "hired",
        match_score: null,
      },
    ]);

    expect(appliedJobIds).toEqual(["job-applied", "job-interview", "job-hired"]);
    expect(appliedJobIds).not.toContain("job-withdrawn");

    expect(applicationsMap["job-applied"]).toEqual({
      hasApplied: true,
      applicationId: "app-1",
      status: "applied",
      matchScore: 88,
    });
    expect(applicationsMap["job-interview"]).toEqual({
      hasApplied: true,
      applicationId: "app-2",
      status: "interview",
      matchScore: 92,
    });
    expect(applicationsMap["job-withdrawn"]).toBeUndefined();
    expect(applicationsMap["job-hired"]?.hasApplied).toBe(true);
  });

  it("handles empty or null rows gracefully", () => {
    expect(buildAppliedJobsState(null)).toEqual({
      appliedJobIds: [],
      applicationsMap: {},
    });
    expect(buildAppliedJobsState([])).toEqual({
      appliedJobIds: [],
      applicationsMap: {},
    });
  });

  it("formats application stage labels for job card badges", () => {
    expect(formatApplicationStageLabel("applied")).toBe("Applied");
    expect(formatApplicationStageLabel("screening")).toBe("Screening");
    expect(formatApplicationStageLabel("interview")).toBe("Interview");
    expect(formatApplicationStageLabel("offer")).toBe("Offer");
    expect(formatApplicationStageLabel("hired")).toBe("Hired");
    expect(formatApplicationStageLabel(null)).toBe("Applied");
  });
});
