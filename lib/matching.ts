import {
  computeCanonicalJobMatch,
  type CanonicalCandidateContext,
  type CanonicalJobInput,
  type CanonicalMatchResult,
  type CanonicalResumeInput,
} from "@/lib/match-scoring";

export const CURRENT_MATCH_SCORING_VERSION = "v1-canonical-hybrid";

export type HybridFitLabel = "Strong Fit" | "Good Fit" | "Partial Fit" | "Low Fit";

export interface HybridLexicalMetrics {
  skillOverlapRatio?: number;
  titleTokenRatio?: number;
  reqOverlapRatio?: number;
  domainAlignment?: number;
}

export interface HybridAiEvaluation {
  semanticScore?: number | null;
  matchedKeywords?: string[];
  missingSkills?: string[];
}

export interface HybridMatchInput {
  parsedResume: CanonicalResumeInput | string | null | undefined;
  jobPosting: CanonicalJobInput;
  candidate?: CanonicalCandidateContext | null;
  lexicalMetrics?: HybridLexicalMetrics | null;
  aiEvaluation?: HybridAiEvaluation | null;
}

export interface HybridMatchBreakdown {
  scoringVersion: string;
  overallScore: number;
  skillCoverage: number;
  seniorityAlignment: number;
  lexicalScore: number;
  semanticScore: number | null;
  matchedSkills: string[];
  missingSkills: string[];
  fitLabel: HybridFitLabel;
  canonical: CanonicalMatchResult;
}

export function resolveHybridFitLabel(score: number): HybridFitLabel {
  if (score >= 80) return "Strong Fit";
  if (score >= 65) return "Good Fit";
  if (score >= 45) return "Partial Fit";
  return "Low Fit";
}

/**
 * Pure, single-entry-point hook for hybrid resume-to-job match scoring.
 * Currently delegates to `computeCanonicalJobMatch` without altering the
 * existing scoring formula, while exposing a clean, typed breakdown contract
 * for plugging in the updated scoring algorithm.
 */
export function computeHybridMatchScore(
  input: HybridMatchInput
): HybridMatchBreakdown {
  const { parsedResume, jobPosting, candidate, lexicalMetrics, aiEvaluation } =
    input;

  const semanticScore =
    typeof aiEvaluation?.semanticScore === "number" &&
    Number.isFinite(aiEvaluation.semanticScore)
      ? Math.max(0, Math.min(100, Math.round(aiEvaluation.semanticScore)))
      : null;

  const canonical = computeCanonicalJobMatch({
    resume: parsedResume,
    job: jobPosting,
    candidate: candidate ?? null,
    geminiSemanticScore: semanticScore,
  });

  const skillCoverage =
    typeof lexicalMetrics?.skillOverlapRatio === "number" &&
    Number.isFinite(lexicalMetrics.skillOverlapRatio)
      ? Math.max(0, Math.min(100, Math.round(lexicalMetrics.skillOverlapRatio * 100)))
      : canonical.sub_scores.skills;

  const lexicalScore =
    typeof lexicalMetrics?.reqOverlapRatio === "number" &&
    Number.isFinite(lexicalMetrics.reqOverlapRatio)
      ? Math.max(0, Math.min(100, Math.round(lexicalMetrics.reqOverlapRatio * 100)))
      : canonical.sub_scores.title;

  return {
    scoringVersion: CURRENT_MATCH_SCORING_VERSION,
    overallScore: canonical.score,
    skillCoverage,
    seniorityAlignment: canonical.sub_scores.experience,
    lexicalScore,
    semanticScore,
    matchedSkills: canonical.matched_skills,
    missingSkills: canonical.missing_skills,
    fitLabel: resolveHybridFitLabel(canonical.score),
    canonical,
  };
}
