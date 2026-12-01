export interface AppliedJobInfo {
  hasApplied: boolean;
  applicationId: string | null;
  status: string | null;
  matchScore: number | null;
}

export interface JobApplicationRowLike {
  id?: string | null;
  job_id?: string | null;
  status?: string | null;
  match_score?: number | null;
}

/**
 * Builds the set of active applied job IDs and a lookup map of `jobId -> AppliedJobInfo`
 * from `job_applications` rows, excluding withdrawn applications.
 */
export function buildAppliedJobsState(
  rows: JobApplicationRowLike[] | null | undefined
): {
  appliedJobIds: string[];
  applicationsMap: Record<string, AppliedJobInfo>;
} {
  const applicationsMap: Record<string, AppliedJobInfo> = {};
  const appliedSet = new Set<string>();

  for (const row of rows ?? []) {
    const jobId = typeof row.job_id === "string" ? row.job_id.trim() : "";
    if (!jobId) continue;

    const normalizedStatus =
      typeof row.status === "string" ? row.status.trim().toLowerCase() : "applied";
    if (normalizedStatus === "withdrawn") {
      continue;
    }

    appliedSet.add(jobId);
    applicationsMap[jobId] = {
      hasApplied: true,
      applicationId: typeof row.id === "string" ? row.id : null,
      status: normalizedStatus || "applied",
      matchScore:
        typeof row.match_score === "number" ? row.match_score : null,
    };
  }

  return {
    appliedJobIds: Array.from(appliedSet),
    applicationsMap,
  };
}

/**
 * Formats an application status into a concise badge label for job cards.
 */
export function formatApplicationStageLabel(status?: string | null): string {
  const normalized = String(status ?? "applied").trim().toLowerCase();
  switch (normalized) {
    case "screening":
    case "shortlisted":
      return "Screening";
    case "interview":
    case "interview_scheduled":
      return "Interview";
    case "offer":
    case "offer_sent":
      return "Offer";
    case "hired":
    case "hire_confirmed":
      return "Hired";
    default:
      return "Applied";
  }
}
