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
  const normalized = cleanEmbeddingTextFragment(text);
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

export interface CanonicalEmbeddingParsedJson {
  credentialTitle?: string | null;
  summary?: string | null;
  professionalSummary?: string | null;
  skills?: string[] | string | null;
  experience?: Array<
    | {
        title?: string | null;
        company?: string | null;
        dateRange?: string | null;
        bullets?: string[] | null;
        duties?: string | null;
      }
    | string
  > | null;
  projects?: Array<
    | {
        name?: string | null;
        title?: string | null;
        role?: string | null;
        description?: string | null;
        deliverables?: string | null;
        bullets?: string[] | null;
      }
    | string
  > | null;
  education?: Array<
    | {
        degree?: string | null;
        institution?: string | null;
        graduationYear?: string | null;
        honors?: string | null;
      }
    | string
  > | null;
  certifications?: string[] | null;
  academicAchievements?: string[] | null;
}

function cleanEmbeddingTextFragment(raw: string): string {
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B-\u200D\uFEFF]/g, " ")
    .replace(/\bpage\s+\d+(?:\s+of\s+\d+)?\b/gi, " ")
    .replace(/[•●▪◦‣▸▹]/g, " ")
    .replace(/[-_=~]{3,}/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Serializes structured resume sections (`summary`, `skills`, `experience`,
 * `projects`, `education`) into clean canonical text without raw PDF layout noise
 * before calling `gemini-embedding-001`.
 */
export function buildCanonicalEmbeddingText(
  parsedJson: CanonicalEmbeddingParsedJson | Record<string, unknown> | null | undefined
): string {
  if (!parsedJson || typeof parsedJson !== "object") return "";
  const data = parsedJson as CanonicalEmbeddingParsedJson;
  const blocks: string[] = [];

  const credential =
    typeof data.credentialTitle === "string"
      ? cleanEmbeddingTextFragment(data.credentialTitle)
      : "";
  if (credential) {
    blocks.push(`Credential / Headline: ${credential}`);
  }

  const rawSummary =
    typeof data.summary === "string" && data.summary.trim()
      ? data.summary
      : typeof data.professionalSummary === "string"
        ? data.professionalSummary
        : "";
  const summary = cleanEmbeddingTextFragment(rawSummary);
  if (summary) {
    blocks.push(`Summary: ${summary}`);
  }

  const rawSkills = Array.isArray(data.skills)
    ? data.skills
    : typeof data.skills === "string"
      ? data.skills.split(/[,;\n|•]+/)
      : [];
  const seenSkills = new Set<string>();
  const cleanSkills: string[] = [];
  for (const item of rawSkills) {
    if (typeof item !== "string") continue;
    const cleaned = cleanEmbeddingTextFragment(item);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seenSkills.has(key)) {
      seenSkills.add(key);
      cleanSkills.push(cleaned);
    }
  }
  if (cleanSkills.length > 0) {
    blocks.push(`Skills: ${cleanSkills.join(", ")}`);
  }

  if (Array.isArray(data.experience) && data.experience.length > 0) {
    const expLines: string[] = [];
    for (const entry of data.experience) {
      if (typeof entry === "string") {
        const cleaned = cleanEmbeddingTextFragment(entry);
        if (cleaned) expLines.push(cleaned);
        continue;
      }
      if (!entry || typeof entry !== "object") continue;
      const title = cleanEmbeddingTextFragment(String(entry.title ?? ""));
      const company = cleanEmbeddingTextFragment(String(entry.company ?? ""));
      const header = [title, company].filter(Boolean).join(" — ");
      const rawBullets = Array.isArray(entry.bullets)
        ? entry.bullets
        : typeof entry.duties === "string"
          ? entry.duties.split(/\n+/)
          : [];
      const bullets = rawBullets
        .map((b) => cleanEmbeddingTextFragment(String(b ?? "")))
        .filter(Boolean)
        .map((b) => `- ${b}`);
      const block = [header, ...bullets].filter(Boolean).join("\n");
      if (block) expLines.push(block);
    }
    if (expLines.length > 0) {
      blocks.push(`Experience & Roles:\n${expLines.join("\n\n")}`);
    }
  }

  if (Array.isArray(data.projects) && data.projects.length > 0) {
    const projLines: string[] = [];
    for (const proj of data.projects) {
      if (typeof proj === "string") {
        const cleaned = cleanEmbeddingTextFragment(proj);
        if (cleaned) projLines.push(`- ${cleaned}`);
        continue;
      }
      if (!proj || typeof proj !== "object") continue;
      const name = cleanEmbeddingTextFragment(String(proj.name ?? proj.title ?? ""));
      const role = cleanEmbeddingTextFragment(String(proj.role ?? ""));
      const desc = cleanEmbeddingTextFragment(
        String(proj.description ?? proj.deliverables ?? "")
      );
      const header = [name, role].filter(Boolean).join(" — ");
      const bullets = Array.isArray(proj.bullets)
        ? proj.bullets
            .map((b) => cleanEmbeddingTextFragment(String(b ?? "")))
            .filter(Boolean)
            .map((b) => `- ${b}`)
        : [];
      const block = [header, desc, ...bullets].filter(Boolean).join("\n");
      if (block) projLines.push(block);
    }
    if (projLines.length > 0) {
      blocks.push(`Projects:\n${projLines.join("\n\n")}`);
    }
  }

  if (Array.isArray(data.education) && data.education.length > 0) {
    const eduItems: string[] = [];
    for (const edu of data.education) {
      if (typeof edu === "string") {
        const cleaned = cleanEmbeddingTextFragment(edu);
        if (cleaned) eduItems.push(cleaned);
        continue;
      }
      if (!edu || typeof edu !== "object") continue;
      const line = [edu.degree, edu.institution, edu.graduationYear, edu.honors]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .map((v) => cleanEmbeddingTextFragment(v))
        .filter(Boolean)
        .join(" | ");
      if (line) eduItems.push(line);
    }
    if (eduItems.length > 0) {
      blocks.push(`Education: ${eduItems.join(" | ")}`);
    }
  }

  const extraCerts = [
    ...(Array.isArray(data.certifications) ? data.certifications : []),
    ...(Array.isArray(data.academicAchievements) ? data.academicAchievements : []),
  ]
    .filter((v): v is string => typeof v === "string")
    .map((v) => cleanEmbeddingTextFragment(v))
    .filter(Boolean);
  if (extraCerts.length > 0) {
    blocks.push(`Certifications & Achievements: ${extraCerts.join(" | ")}`);
  }

  return blocks.join("\n\n").trim();
}

/**
 * Builds canonical, strictly PII-stripped text for embedding a candidate resume:
 * past roles, skills, experience/OJT/capstone/projects, education, and certifications.
 */
export function buildResumeEmbeddingText(
  resume: CanonicalResumeInput | string | null | undefined
): string {
  const sections = extractAnonymizedResumeSections(resume);
  const seenBullets = new Set<string>();
  for (const role of sections.pastRoles) {
    for (const b of role.bullets) seenBullets.add(b);
  }
  const extraProjects = sections.actualResponsibilities.filter(
    (line) => !seenBullets.has(line)
  );

  const canonical = buildCanonicalEmbeddingText({
    credentialTitle: sections.credentialTitle,
    summary: sections.summary,
    skills: sections.skills,
    experience: sections.pastRoles,
    projects: extraProjects,
    education: sections.education,
    certifications: sections.certifications,
    academicAchievements: sections.academicAchievements,
  });

  if (canonical) return canonical;
  if (sections.anonymizedFullText) {
    return cleanEmbeddingTextFragment(sections.anonymizedFullText);
  }
  return "";
}
