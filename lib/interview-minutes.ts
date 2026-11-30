export interface AiInterviewMinutes {
  summary: string;
  key_discussion_points: string[];
  candidate_strengths: string[];
  red_flags: string[];
  recommended_next_steps: string;
  generated_at: string;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
}

export function parseAiInterviewMinutes(raw: unknown): AiInterviewMinutes | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const summary = typeof obj.summary === "string" ? obj.summary.trim() : "";
  const key_discussion_points = asStringArray(obj.key_discussion_points);
  const candidate_strengths = asStringArray(obj.candidate_strengths);
  const red_flags = asStringArray(obj.red_flags);
  const recommended_next_steps =
    typeof obj.recommended_next_steps === "string" ? obj.recommended_next_steps.trim() : "";
  const generated_at =
    typeof obj.generated_at === "string" && obj.generated_at.trim()
      ? obj.generated_at.trim()
      : new Date().toISOString();

  if (
    !summary &&
    key_discussion_points.length === 0 &&
    candidate_strengths.length === 0 &&
    red_flags.length === 0 &&
    !recommended_next_steps
  ) {
    return null;
  }

  return {
    summary,
    key_discussion_points,
    candidate_strengths,
    red_flags,
    recommended_next_steps,
    generated_at,
  };
}

export function formatAiMinutesForNotes(minutes: AiInterviewMinutes): string {
  const sections: string[] = [];

  if (minutes.summary) {
    sections.push(`Summary:\n${minutes.summary}`);
  }
  if (minutes.key_discussion_points.length > 0) {
    sections.push(
      `Key Discussion Points:\n${minutes.key_discussion_points.map((p) => `- ${p}`).join("\n")}`
    );
  }
  if (minutes.candidate_strengths.length > 0) {
    sections.push(
      `Candidate Strengths:\n${minutes.candidate_strengths.map((s) => `- ${s}`).join("\n")}`
    );
  }
  if (minutes.red_flags.length > 0) {
    sections.push(`Red Flags / Risks:\n${minutes.red_flags.map((r) => `- ${r}`).join("\n")}`);
  }
  if (minutes.recommended_next_steps) {
    sections.push(`Recommended Next Steps:\n${minutes.recommended_next_steps}`);
  }

  return sections.join("\n\n");
}
