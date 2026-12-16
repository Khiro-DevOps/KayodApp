export const JOIN_OPENS_MINUTES_BEFORE = 10;
export const JOIN_GRACE_MINUTES = 15;

export type InterviewJoinState = "not_open" | "open" | "ended";

export function getInterviewJoinState(
  scheduledAt: string | Date | null | undefined,
  durationMinutes: number | null | undefined = 60,
  now: Date = new Date(),
  status?: string | null
): InterviewJoinState {
  if (["completed", "cancelled", "no_show", "superseded"].includes(status ?? "")) {
    return "ended";
  }
  if (!scheduledAt) return "not_open";
  const start = new Date(scheduledAt);
  if (Number.isNaN(start.getTime())) return "not_open";

  const opensAt = new Date(start.getTime() - JOIN_OPENS_MINUTES_BEFORE * 60_000);
  if (now < opensAt && status !== "in_progress") return "not_open";
  return "open";
}
