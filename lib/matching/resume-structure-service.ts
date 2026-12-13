import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "@/lib/supabase/admin";
import { structureResumeWithGeminiFallback } from "@/lib/gemini";
import {
  collectPiiValues,
  stripPiiFromText,
  type CanonicalResumeInput,
} from "@/lib/match-scoring";
import {
  buildResumeEmbeddingText,
  formatPgVector,
  generateDocumentEmbedding,
} from "@/lib/matching/embeddings";
import {
  computeResumeContentHash,
  countPopulatedSections,
  parseResumeSections,
  shouldTriggerGeminiFallback,
  stripPiiFromStructuredSections,
  type StructuredResumeSections,
} from "@/lib/matching/resume-structure";

export type StructuredByMethod = "parser" | "gemini";

export interface StructureAndEmbedResult {
  resumeId: string;
  skipped: boolean;
  skipReason?: string;
  cacheHit: boolean;
  structuredBy: StructuredByMethod | null;
  usedGeminiFallback: boolean;
  sectionsFound: number;
  skillsCount: number;
  embeddingUpdated: boolean;
  contentHash: string;
}

interface ResumeDbRow extends CanonicalResumeInput {
  id: string;
  candidate_id: string;
  title?: string | null;
  content_text?: string | null;
  input_data?: Record<string, unknown> | null;
  generated_content?: Record<string, unknown> | null;
}

function isBuilderManagedResume(row: ResumeDbRow): boolean {
  const input = (row.input_data ?? {}) as Record<string, unknown>;
  const gen = (row.generated_content ?? {}) as Record<string, unknown>;
  const source = typeof input.source === "string" ? input.source : "";

  if (source === "kayod_ai_builder" || source === "ai_upload") {
    return true;
  }

  const hasAiSections =
    gen.ai_sections !== null &&
    typeof gen.ai_sections === "object" &&
    Object.keys(gen.ai_sections as Record<string, unknown>).length > 0;

  // If ai_sections already exists and was NOT derived by parser/gemini, preserve it.
  if (hasAiSections && input.structured_by !== "parser" && input.structured_by !== "gemini") {
    return true;
  }

  return false;
}

function extractCachedSections(
  gen: Record<string, unknown> | null | undefined
): StructuredResumeSections | null {
  if (!gen || typeof gen !== "object") return null;
  const ai = gen.ai_sections as Record<string, unknown> | undefined;
  if (!ai || typeof ai !== "object") return null;

  return {
    professionalSummary:
      typeof ai.professionalSummary === "string" ? ai.professionalSummary : "",
    experience: Array.isArray(ai.experience) ? ai.experience : [],
    education: Array.isArray(ai.education) ? ai.education : [],
    skills: Array.isArray(ai.skills)
      ? ai.skills.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      : [],
    certifications: Array.isArray(ai.certifications)
      ? ai.certifications.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
      : [],
  };
}

export async function structureAndEmbedResume(params: {
  resumeId: string;
  candidateId?: string;
  skipAiFallback?: boolean;
  dryRun?: boolean;
  forceRestructure?: boolean;
  supabaseAdmin?: SupabaseClient;
}): Promise<StructureAndEmbedResult> {
  const admin = params.supabaseAdmin ?? getAdminClient();

  const { data: row, error } = await admin
    .from("resumes")
    .select("id, candidate_id, title, content_text, input_data, generated_content")
    .eq("id", params.resumeId)
    .maybeSingle<ResumeDbRow>();

  if (error || !row) {
    return {
      resumeId: params.resumeId,
      skipped: true,
      skipReason: error?.message ?? "Resume not found",
      cacheHit: false,
      structuredBy: null,
      usedGeminiFallback: false,
      sectionsFound: 0,
      skillsCount: 0,
      embeddingUpdated: false,
      contentHash: "",
    };
  }

  if (isBuilderManagedResume(row)) {
    return {
      resumeId: row.id,
      skipped: true,
      skipReason: "Builder or AI-synthesized resume",
      cacheHit: false,
      structuredBy: null,
      usedGeminiFallback: false,
      sectionsFound: 0,
      skillsCount: 0,
      embeddingUpdated: false,
      contentHash: "",
    };
  }

  const contentText = (row.content_text ?? "").trim();
  if (!contentText) {
    return {
      resumeId: row.id,
      skipped: true,
      skipReason: "Empty content_text",
      cacheHit: false,
      structuredBy: null,
      usedGeminiFallback: false,
      sectionsFound: 0,
      skillsCount: 0,
      embeddingUpdated: false,
      contentHash: "",
    };
  }

  const contentHash = computeResumeContentHash(contentText);
  const existingInput = (row.input_data ?? {}) as Record<string, unknown>;
  const existingGen = (row.generated_content ?? {}) as Record<string, unknown>;
  const knownPii = collectPiiValues(row);

  let structuredSections: StructuredResumeSections | null = null;
  let structuredBy: StructuredByMethod = "parser";
  let cacheHit = false;
  let usedGeminiFallback = false;

  // Step 3: Cache check by content_hash (current row first, then sibling rows for same candidate)
  if (!params.forceRestructure) {
    if (
      existingInput.content_hash === contentHash &&
      (existingInput.structured_by === "parser" || existingInput.structured_by === "gemini")
    ) {
      const cached = extractCachedSections(existingGen);
      if (cached) {
        structuredSections = cached;
        structuredBy = existingInput.structured_by;
        cacheHit = true;
      }
    }

    if (!structuredSections) {
      const { data: cachedSibling } = await admin
        .from("resumes")
        .select("input_data, generated_content")
        .eq("candidate_id", params.candidateId ?? row.candidate_id)
        .contains("input_data", { content_hash: contentHash })
        .neq("id", row.id)
        .limit(1)
        .maybeSingle<{
          input_data?: Record<string, unknown> | null;
          generated_content?: Record<string, unknown> | null;
        }>();

      const sibInput = cachedSibling?.input_data;
      const sibCached = extractCachedSections(cachedSibling?.generated_content);
      if (
        sibCached &&
        sibInput &&
        (sibInput.structured_by === "parser" || sibInput.structured_by === "gemini")
      ) {
        structuredSections = sibCached;
        structuredBy = sibInput.structured_by;
        cacheHit = true;
      }
    }
  }

  // Step 1 + Step 2: Rule-based parser first, single Gemini fallback only if parser fails
  if (!structuredSections) {
    const parsed = parseResumeSections(contentText);
    if (shouldTriggerGeminiFallback(parsed) && !params.skipAiFallback) {
      const anonymizedText = stripPiiFromText(contentText, knownPii);
      const aiResult = await structureResumeWithGeminiFallback(anonymizedText);
      if (aiResult && countPopulatedSections(aiResult) > 0) {
        structuredSections = aiResult;
        structuredBy = "gemini";
        usedGeminiFallback = true;
      } else {
        structuredSections = parsed;
        structuredBy = "parser";
      }
    } else {
      structuredSections = parsed;
      structuredBy = "parser";
    }
  }

  // Hard Constraint 4: Keep PII stripping on the structured output
  const cleanSections = stripPiiFromStructuredSections(structuredSections, knownPii);
  const sectionsFound = countPopulatedSections(cleanSections);
  const skillsCount = cleanSections.skills.length;

  console.info(
    `[resume-structure] resumeId=${row.id} structured_by=${structuredBy} cache_hit=${cacheHit} gemini_fallback=${usedGeminiFallback} sections=${sectionsFound} skills=${skillsCount}`
  );

  if (params.dryRun) {
    return {
      resumeId: row.id,
      skipped: false,
      cacheHit,
      structuredBy,
      usedGeminiFallback,
      sectionsFound,
      skillsCount,
      embeddingUpdated: false,
      contentHash,
    };
  }

  const nextInputData: Record<string, unknown> = {
    ...existingInput,
    structured_by: structuredBy,
    content_hash: contentHash,
  };

  const nextGeneratedContent: Record<string, unknown> = {
    ...existingGen,
    summary: cleanSections.professionalSummary,
    experience: cleanSections.experience,
    education: cleanSections.education,
    skills: cleanSections.skills,
    certifications: cleanSections.certifications,
    ai_sections: cleanSections,
  };

  // Step 4: Structure first, then build embedding from structured PII-stripped sections
  const updatedResumeForEmbedding: CanonicalResumeInput = {
    title: row.title ?? null,
    content_text: contentText,
    input_data: nextInputData,
    generated_content: nextGeneratedContent,
  };

  const embeddingText = buildResumeEmbeddingText(updatedResumeForEmbedding);
  const embeddingVec = await generateDocumentEmbedding(embeddingText);
  const formattedEmbedding = formatPgVector(embeddingVec);

  const updatePayload: Record<string, unknown> = {
    input_data: nextInputData,
    generated_content: nextGeneratedContent,
    updated_at: new Date().toISOString(),
  };
  if (formattedEmbedding) {
    updatePayload.embedding = formattedEmbedding;
  }

  const { error: updateErr } = await admin
    .from("resumes")
    .update(updatePayload)
    .eq("id", row.id);

  if (updateErr) {
    throw new Error(`Failed to persist structured resume ${row.id}: ${updateErr.message}`);
  }

  return {
    resumeId: row.id,
    skipped: false,
    cacheHit,
    structuredBy,
    usedGeminiFallback,
    sectionsFound,
    skillsCount,
    embeddingUpdated: Boolean(formattedEmbedding),
    contentHash,
  };
}
