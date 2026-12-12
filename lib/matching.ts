import {
  computeCanonicalJobMatch,
  MATCH_SCORING_VERSION,
  type CanonicalCandidateContext,
  type CanonicalJobInput,
  type CanonicalMatchResult,
  type CanonicalResumeInput,
  type SeniorityFitLabel,
} from "@/lib/match-scoring";

export const CURRENT_MATCH_SCORING_VERSION = MATCH_SCORING_VERSION;

export type HybridFitLabel = "Strong Fit" | "Good Fit" | "Partial Fit" | "Low Fit";

export interface HybridLexicalMetrics {
  skillOverlapRatio?: number;
  titleTokenRatio?: number;
  reqOverlapRatio?: number;
  domainAlignment?: number;
}

export interface HybridAiEvaluation {
  semanticScore?: number | null;
  aiReasoningScore?: number | null;
  seniorityFit?: SeniorityFitLabel | null;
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

export interface HybridSectionBreakdown {
  skills: number;
  experience: number;
  education: number;
  achievementsAndCerts: number;
}

export interface HybridMatchBreakdown {
  scoringVersion: string;
  overallScore: number;
  pdfSimilarityScore: number;
  aiReasoningScore: number;
  sectionBreakdown: HybridSectionBreakdown;
  seniorityFit: SeniorityFitLabel;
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
 * Single-entry-point 60/40 Domain-Agnostic Hybrid Resume-to-Job Match Scorer (v2-60pdf-40ai).
 * - 60% Deterministic Full-PDF Section Similarity (skills 35%, experience/OJT/capstone 35%,
 *   education 15%, academic achievements & certifications 15%) with all PII stripped.
 * - 40% AI Role-Scope & Seniority Reasoning with bidirectional seniority calibration,
 *   falling back cleanly to calibrated pdfSimilarityScore when AI is skipped/unavailable.
 */
export function computeHybridMatchScore(
  input: HybridMatchInput
): HybridMatchBreakdown {
  const { parsedResume, jobPosting, candidate, lexicalMetrics, aiEvaluation } =
    input;

  const rawAiScore =
    typeof aiEvaluation?.aiReasoningScore === "number" &&
    Number.isFinite(aiEvaluation.aiReasoningScore)
      ? aiEvaluation.aiReasoningScore
      : typeof aiEvaluation?.semanticScore === "number" &&
          Number.isFinite(aiEvaluation.semanticScore)
        ? aiEvaluation.semanticScore
        : null;

  const semanticScore =
    rawAiScore !== null ? Math.max(0, Math.min(100, Math.round(rawAiScore))) : null;

  const canonical = computeCanonicalJobMatch({
    resume: parsedResume,
    job: jobPosting,
    candidate: candidate ?? null,
    jobEmbedding: jobPosting.embedding,
    resumeEmbedding:
      typeof parsedResume === "object" && parsedResume ? parsedResume.embedding : null,
    geminiSemanticScore: semanticScore,
    aiSeniorityFit: aiEvaluation?.seniorityFit ?? null,
  });

  const skillCoverage =
    typeof lexicalMetrics?.skillOverlapRatio === "number" &&
    Number.isFinite(lexicalMetrics.skillOverlapRatio)
      ? Math.max(0, Math.min(100, Math.round(lexicalMetrics.skillOverlapRatio * 100)))
      : canonical.section_breakdown.skills;

  const lexicalScore =
    typeof lexicalMetrics?.reqOverlapRatio === "number" &&
    Number.isFinite(lexicalMetrics.reqOverlapRatio)
      ? Math.max(0, Math.min(100, Math.round(lexicalMetrics.reqOverlapRatio * 100)))
      : canonical.pdf_similarity_score;

  return {
    scoringVersion: CURRENT_MATCH_SCORING_VERSION,
    overallScore: canonical.score,
    pdfSimilarityScore: canonical.pdf_similarity_score,
    aiReasoningScore: canonical.ai_reasoning_score,
    sectionBreakdown: canonical.section_breakdown,
    seniorityFit: canonical.seniority_fit,
    skillCoverage,
    seniorityAlignment: canonical.section_breakdown.experience,
    lexicalScore,
    semanticScore,
    matchedSkills: canonical.matched_skills,
    missingSkills: canonical.missing_skills,
    fitLabel: resolveHybridFitLabel(canonical.score),
    canonical,
  };
}
