import { GoogleGenAI } from "@google/genai";
import {
  extractAnonymizedResumeSections,
  type CanonicalJobInput,
  type CanonicalResumeInput,
} from "@/lib/match-scoring";

export const EMBEDDING_DIMENSIONS = 768;
export const EMBEDDING_COSINE_MIN = 0.50;
export const EMBEDDING_COSINE_MAX = 0.80;

const EMBEDDING_MODELS = ["gemini-embedding-001", "text-embedding-004"] as const;
const MAX_EMBEDDING_INPUT_CHARS = 12_000;

export type VectorInput = number[] | string | null | undefined;

function getGeminiApiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY;
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^["']|["']$/g, "").trim();
  if (
    !cleaned ||
    cleaned === "undefined" ||
    cleaned === "null" ||
    cleaned === "your-gemini-api-key-here" ||
    cleaned.startsWith("your_") ||
    cleaned.startsWith("YOUR_")
  ) {
    return null;
  }
  return cleaned;
}

/**
 * Safely parses a pgvector value returned by Supabase (either a number[] or
 * a string-serialized array like `"[0.1,0.2,...]"`).
 */
export function parsePgVector(input: VectorInput): number[] | null {
  if (!input) return null;

  if (Array.isArray(input)) {
    if (input.length === 0) return null;
    const nums = input.map((v) => Number(v));
    if (nums.some((n) => !Number.isFinite(n))) return null;
    return nums;
  }

  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return null;

    try {
      const normalized =
        trimmed.startsWith("[") && trimmed.endsWith("]")
          ? trimmed
          : `[${trimmed.replace(/^\[|\]$/g, "")}]`;
      const parsed = JSON.parse(normalized) as unknown;
      if (!Array.isArray(parsed) || parsed.length === 0) return null;
      const nums = parsed.map((v) => Number(v));
      if (nums.some((n) => !Number.isFinite(n))) return null;
      return nums;
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Serializes a numeric embedding vector into pgvector literal format `"[v1,v2,...]"`.
 */
export function formatPgVector(vec: number[] | null | undefined): string | null {
  if (!Array.isArray(vec) || vec.length === 0) return null;
  if (vec.some((n) => !Number.isFinite(n))) return null;
  return `[${vec.join(",")}]`;
}

/**
 * Computes raw cosine similarity in [-1, 1] between two equal-length vectors.
 */
export function computeCosineSimilarity(
  vecA: VectorInput,
  vecB: VectorInput
): number | null {
  const a = parsePgVector(vecA);
  const b = parsePgVector(vecB);
  if (!a || !b || a.length === 0 || a.length !== b.length) return null;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }

  if (normA === 0 || normB === 0) return null;
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  if (!Number.isFinite(raw)) return null;
  return Math.max(-1, Math.min(1, raw));
}

/**
 * Rescales raw cosine similarity from the calibrated resume-JD band [0.50, 0.80]
 * onto [0, 100] and clamps to 0..100.
 */
export function rescaleCosineToScore(rawCosine: number): number {
  if (!Number.isFinite(rawCosine)) return 0;
  const normalized = Math.max(
    0,
    Math.min(
      1,
      (rawCosine - EMBEDDING_COSINE_MIN) /
        (EMBEDDING_COSINE_MAX - EMBEDDING_COSINE_MIN)
    )
  );
  return Math.round(normalized * 100);
}

/**
 * Computes cosine similarity between two 768-dim vectors (accepting number[] or
 * pgvector string-serialized arrays) and rescales onto 0..100.
 * Returns 0 if either vector is invalid or mismatched in length.
 */
export function computeRescaledEmbeddingScore(
  vecA: VectorInput,
  vecB: VectorInput
): number {
  const rawCosine = computeCosineSimilarity(vecA, vecB);
  if (rawCosine === null) return 0;
  return rescaleCosineToScore(rawCosine);
}

/**
 * Generates a 768-dimensional semantic embedding for a document using Gemini.
 * Returns `null` gracefully (logging the error, never throwing) if the API key
 * is missing or the embedding call fails.
 */
export async function generateDocumentEmbedding(
  text: string
): Promise<number[] | null> {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return null;

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    console.warn(
      "[embeddings] GEMINI_API_KEY is missing or placeholder; skipping embedding generation."
    );
    return null;
  }

  const truncated = normalized.slice(0, MAX_EMBEDDING_INPUT_CHARS);
  const ai = new GoogleGenAI({ apiKey });

  let lastError: unknown = null;

  for (const model of EMBEDDING_MODELS) {
    try {
      const response = await ai.models.embedContent({
        model,
        contents: truncated,
        config: {
          outputDimensionality: EMBEDDING_DIMENSIONS,
        },
      });

      const values = response.embeddings?.[0]?.values;
      if (
        Array.isArray(values) &&
        values.length === EMBEDDING_DIMENSIONS &&
        values.every((v) => typeof v === "number" && Number.isFinite(v))
      ) {
        return values;
      }

      lastError = new Error(
        `Unexpected embedding payload from ${model} (length=${values?.length ?? 0})`
      );
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isNotFound = msg.includes("404") || msg.includes("NOT_FOUND");
      if (isNotFound) {
        continue;
      }
      break;
    }
  }

  console.error(
    "[embeddings] Failed to generate document embedding:",
    lastError instanceof Error ? lastError.message : lastError
  );
  return null;
}

export interface JobEmbeddingSource extends CanonicalJobInput {
  responsibilities?: string | null;
  department?: string | null;
  departments?: { name?: string | null } | Array<{ name?: string | null }> | null;
}

/**
 * Builds canonical, structured text for embedding a job posting:
 * title, department/domain, required skills, responsibilities, and qualifications.
 */
export function buildJobEmbeddingText(job: JobEmbeddingSource): string {
  const deptName =
    job.department?.trim() ||
    (Array.isArray(job.departments)
      ? job.departments[0]?.name?.trim()
      : job.departments?.name?.trim()) ||
    "";

  const domainParts = [
    deptName,
    job.industry?.trim() ?? "",
    job.job_category?.trim() ?? "",
    job.target_job_level?.trim() ?? "",
  ].filter(Boolean);

  const skills = (job.required_skills ?? [])
    .map((s) => (typeof s === "string" ? s.trim() : ""))
    .filter(Boolean);

  const sections: string[] = [];
  if (job.title?.trim()) {
    sections.push(`Job Title: ${job.title.trim()}`);
  }
  if (domainParts.length > 0) {
    sections.push(`Department & Domain: ${domainParts.join(" | ")}`);
  }
  if (skills.length > 0) {
    sections.push(`Required Skills: ${skills.join(", ")}`);
  }
  if (job.responsibilities?.trim()) {
    sections.push(`Responsibilities:\n${job.responsibilities.trim()}`);
  }
  if (job.description?.trim()) {
    sections.push(`Role Description:\n${job.description.trim()}`);
  }
  if (job.requirements?.trim()) {
    sections.push(`Qualifications & Requirements:\n${job.requirements.trim()}`);
  }

  return sections.join("\n\n").trim();
}

/**
 * Builds canonical, strictly PII-stripped text for embedding a candidate resume:
 * past roles, skills, experience/OJT/capstone bullets, education, and certifications.
 */
export function buildResumeEmbeddingText(
  resume: CanonicalResumeInput | string | null | undefined
): string {
  const sections = extractAnonymizedResumeSections(resume);
  const blocks: string[] = [];

  if (sections.credentialTitle) {
    blocks.push(`Credential / Headline: ${sections.credentialTitle}`);
  }
  if (sections.summary) {
    blocks.push(`Summary: ${sections.summary}`);
  }
  if (sections.skills.length > 0) {
    blocks.push(`Skills: ${sections.skills.join(", ")}`);
  }

  const seenBullets = new Set<string>();
  if (sections.pastRoles.length > 0) {
    const roleLines = sections.pastRoles.map((role) => {
      const header = [role.title, role.company].filter(Boolean).join(" — ");
      for (const b of role.bullets) seenBullets.add(b);
      const bulletsText = role.bullets.map((b) => `- ${b}`).join("\n");
      return [header, bulletsText].filter(Boolean).join("\n");
    });
    blocks.push(`Experience & Roles:\n${roleLines.join("\n\n")}`);
  }

  const extraResponsibilities = sections.actualResponsibilities.filter(
    (line) => !seenBullets.has(line)
  );
  if (extraResponsibilities.length > 0) {
    blocks.push(
      `Responsibilities, OJT & Projects:\n${extraResponsibilities
        .map((line) => `- ${line}`)
        .join("\n")}`
    );
  }

  if (sections.education.length > 0) {
    blocks.push(`Education: ${sections.education.join(" | ")}`);
  }

  const honorsAndCerts = [
    ...sections.certifications,
    ...sections.academicAchievements,
  ];
  if (honorsAndCerts.length > 0) {
    blocks.push(`Certifications & Achievements: ${honorsAndCerts.join(" | ")}`);
  }

  if (blocks.length === 0 && sections.anonymizedFullText) {
    return sections.anonymizedFullText.trim();
  }

  return blocks.join("\n\n").trim();
}
