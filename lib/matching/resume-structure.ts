import { createHash } from "node:crypto";
import { stripPiiFromText } from "@/lib/match-scoring";

export interface StructuredResumeExperience {
  title: string;
  company: string;
  dateRange: string;
  bullets: string[];
}

export interface StructuredResumeEducation {
  degree: string;
  institution: string;
  graduationYear: string;
  honors?: string;
}

export interface StructuredResumeSections {
  professionalSummary: string;
  experience: StructuredResumeExperience[];
  projects?: StructuredResumeExperience[];
  education: StructuredResumeEducation[];
  skills: string[];
  certifications: string[];
}

export type ResumeSectionKey =
  | "summary"
  | "experience"
  | "projects"
  | "skills"
  | "certifications"
  | "education";

const SECTION_HEADER_PATTERNS: Array<{ key: ResumeSectionKey; regex: RegExp }> = [
  {
    key: "summary",
    regex: /^(?:professional\s+summary|career\s+summary|executive\s+summary|summary|profile|about\s+me|career\s+objective|objective)$/i,
  },
  {
    key: "experience",
    regex: /^(?:work\s+experiences?|professional\s+experiences?|relevant\s+experiences?|employment\s+history|career\s+history|experiences?|work\s+history)$/i,
  },
  {
    key: "projects",
    regex: /^(?:projects?|academic\s+projects?|personal\s+projects?|key\s+projects?|capstone(?:\s+projects?)?|hackathons?(?:\s+&\s+competitions)?)$/i,
  },
  {
    key: "skills",
    regex: /^(?:technical\s+skills|core\s+competencies|key\s+skills|skills\s*(?:&|and)\s*competencies|skills\s*(?:&|and)\s*tools|skills|technologies|proficiencies)$/i,
  },
  {
    key: "certifications",
    regex: /^(?:certifications?\s*(?:&|and)\s*(?:eligibility|licenses?|training)|certifications?|certificates|licenses?\s*(?:&|and)\s*certifications?|eligibility|credentials)$/i,
  },
  {
    key: "education",
    regex: /^(?:educational\s+attainment|educational\s+background|academic\s+background|education\s*(?:&|and)\s*training|education)$/i,
  },
];

const INLINE_HEADER_PREFIX =
  /^(professional\s+summary|career\s+summary|summary|profile|work\s+experiences?|experience|technical\s+skills|core\s+competencies|skills|certifications?|education)\s*:\s*(.+)$/i;

const DATE_RANGE_REGEX =
  /((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}|\b(?:19|20)\d{2})\s*(?:[-–—]|to)\s*((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}|\b(?:19|20)\d{2}|Present|Current|Now)\b/i;

const SINGLE_YEAR_REGEX = /\b((?:19|20)\d{2})\b/;
const BULLET_PREFIX_REGEX = /^(?:[•●▪◦‣▸▹\-*]|\d+[.)])\s+/;

function normalizeHeaderCandidate(line: string): string {
  return line
    .trim()
    .replace(/^[•\-*_=\s]+/, "")
    .replace(/[:\-_=\s]+$/, "")
    .replace(/\s+/g, " ");
}

function matchSectionHeader(line: string): {
  key: ResumeSectionKey;
  inlineContent?: string;
} | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 80) return null;

  const candidate = normalizeHeaderCandidate(trimmed);
  for (const { key, regex } of SECTION_HEADER_PATTERNS) {
    if (regex.test(candidate)) {
      return { key };
    }
  }

  const inlineMatch = trimmed.match(INLINE_HEADER_PREFIX);
  if (inlineMatch) {
    const headerPart = normalizeHeaderCandidate(inlineMatch[1]);
    for (const { key, regex } of SECTION_HEADER_PATTERNS) {
      if (regex.test(headerPart)) {
        return { key, inlineContent: inlineMatch[2].trim() };
      }
    }
  }

  return null;
}

function extractDateRange(text: string): { dateRange: string; remainder: string } {
  const match = text.match(DATE_RANGE_REGEX);
  if (!match) return { dateRange: "", remainder: text.trim() };

  const dateRange = match[0].replace(/\s+/g, " ").trim();
  const remainder = text
    .replace(match[0], "")
    .replace(/[()[\]]/g, " ")
    .replace(/[\s|,\-–—/]+$/g, "")
    .replace(/^[\s|,\-–—/]+/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  return { dateRange, remainder };
}

function splitRoleAndCompany(text: string): { title: string; company: string } {
  const cleaned = text.trim();
  if (!cleaned) return { title: "", company: "" };

  // Prefer explicit pipe or slash or em/en-dash or spaced-hyphen separators
  const pipeParts = cleaned
    .split(/\s*\|\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (pipeParts.length >= 2) {
    return { title: pipeParts[0], company: pipeParts.slice(1).join(" | ") };
  }

  const slashParts = cleaned
    .split(/\s+\/\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (slashParts.length >= 2) {
    return { title: slashParts[0], company: slashParts.slice(1).join(" / ") };
  }

  const dashParts = cleaned
    .split(/\s+(?:—|–|-)\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (dashParts.length >= 2) {
    return { title: dashParts[0], company: dashParts.slice(1).join(" - ") };
  }

  const atParts = cleaned.split(/\s+at\s+/i).map((p) => p.trim()).filter(Boolean);
  if (atParts.length === 2) {
    return { title: atParts[0], company: atParts[1] };
  }

  return { title: cleaned, company: "" };
}

function isLikelyRoleHeader(line: string, prevWasBlank: boolean): boolean {
  const trimmed = line.trim();
  if (!trimmed || BULLET_PREFIX_REGEX.test(trimmed)) return false;
  if (trimmed.length > 130) return false;
  if (DATE_RANGE_REGEX.test(trimmed)) return true;
  if (trimmed.includes("|") || /\s+\/\s+/.test(trimmed)) return true;
  if (prevWasBlank && !/[.!?]$/.test(trimmed)) return true;
  return false;
}

function parseExperienceLines(lines: string[]): StructuredResumeExperience[] {
  const entries: StructuredResumeExperience[] = [];
  let current: StructuredResumeExperience | null = null;
  let prevWasBlank = true;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed) {
      prevWasBlank = true;
      continue;
    }

    if (BULLET_PREFIX_REGEX.test(trimmed)) {
      const bulletText = trimmed.replace(BULLET_PREFIX_REGEX, "").trim();
      if (bulletText) {
        if (!current) {
          current = { title: "", company: "", dateRange: "", bullets: [] };
          entries.push(current);
        }
        current.bullets.push(bulletText);
      }
      prevWasBlank = false;
      continue;
    }

    if (!current || isLikelyRoleHeader(trimmed, prevWasBlank)) {
      const { dateRange, remainder } = extractDateRange(trimmed);
      const { title, company: initialCompany } = splitRoleAndCompany(remainder);
      let company = initialCompany;

      // Handle "Role / Company" or "Role" on one line and "Company | Dates" on the next line
      const nextRaw = lines[i + 1]?.trim() ?? "";
      if (
        nextRaw &&
        !BULLET_PREFIX_REGEX.test(nextRaw) &&
        !dateRange &&
        (DATE_RANGE_REGEX.test(nextRaw) || nextRaw.includes("|"))
      ) {
        const nextParsed = extractDateRange(nextRaw);
        const nextSplit = splitRoleAndCompany(nextParsed.remainder);
        if (!company && nextSplit.title && !nextSplit.company) {
          company = nextSplit.title;
        } else if (!company && nextSplit.title) {
          company = [nextSplit.title, nextSplit.company].filter(Boolean).join(" — ");
        }
        const finalDateRange = nextParsed.dateRange || dateRange;
        current = {
          title,
          company,
          dateRange: finalDateRange,
          bullets: [],
        };
        entries.push(current);
        i++; // consume next line as part of this header
        prevWasBlank = false;
        continue;
      }

      // If current entry only had a title/company with no bullets yet and this line is just dates/company
      if (
        current &&
        current.bullets.length === 0 &&
        !current.dateRange &&
        dateRange &&
        !title &&
        !company
      ) {
        current.dateRange = dateRange;
        prevWasBlank = false;
        continue;
      }

      current = {
        title,
        company,
        dateRange,
        bullets: [],
      };
      entries.push(current);
      prevWasBlank = false;
      continue;
    }

    // Plain non-bullet line inside an experience entry
    current.bullets.push(trimmed);
    prevWasBlank = false;
  }

  return entries.filter(
    (e) => e.title || e.company || e.dateRange || e.bullets.length > 0
  );
}

function parseSkillsLines(lines: string[]): string[] {
  const rawSkills: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    let line = rawLine.trim().replace(BULLET_PREFIX_REGEX, "").trim();
    if (!line) continue;

    // Strip optional category prefix like "Languages: Python, SQL"
    const colonIdx = line.indexOf(":");
    if (colonIdx > 0 && colonIdx < 32) {
      const prefix = line.slice(0, colonIdx).trim();
      const after = line.slice(colonIdx + 1).trim();
      if (after && /^[a-zA-Z\s&/+-]+$/.test(prefix)) {
        line = after;
      }
    }

    const parts = line.split(/[,|•▪◦;]+/);
    for (const part of parts) {
      const cleaned = part.replace(BULLET_PREFIX_REGEX, "").trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        rawSkills.push(cleaned);
      }
    }
  }

  return rawSkills;
}

function parseEducationLines(lines: string[]): StructuredResumeEducation[] {
  const entries: StructuredResumeEducation[] = [];

  for (const rawLine of lines) {
    const cleaned = rawLine.trim().replace(BULLET_PREFIX_REGEX, "").trim();
    if (!cleaned) continue;

    const rangeMatch = cleaned.match(DATE_RANGE_REGEX);
    const yearMatch = cleaned.match(SINGLE_YEAR_REGEX);
    const graduationYear = rangeMatch
      ? rangeMatch[0].trim()
      : yearMatch
        ? yearMatch[1]
        : "";

    const withoutYear = cleaned
      .replace(DATE_RANGE_REGEX, "")
      .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, "")
      .replace(/[\s|,\-–—]+$/g, "")
      .trim();

    const parts = withoutYear
      .split(/\s*(?:\||—|–| - )\s*/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (parts.length >= 2) {
      entries.push({
        degree: parts[0],
        institution: parts[1],
        graduationYear,
        ...(parts[2] ? { honors: parts.slice(2).join(" | ") } : {}),
      });
    } else {
      entries.push({
        degree: withoutYear || cleaned,
        institution: "",
        graduationYear,
      });
    }
  }

  return entries;
}

function parseCertificationsLines(lines: string[]): string[] {
  const certs: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    const cleaned = rawLine.trim().replace(BULLET_PREFIX_REGEX, "").trim();
    if (!cleaned) continue;

    const parts = cleaned.split(/[|•▪◦;]+/);
    for (const part of parts) {
      const item = part.trim();
      if (!item) continue;
      const key = item.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        certs.push(item);
      }
    }
  }

  return certs;
}

/**
 * Rule-based, zero-cost parser that splits plain-text resumes into the same
 * `ai_sections` shape stored by the Kayod resume builder.
 */
export function parseResumeSections(contentText: string): StructuredResumeSections {
  const normalized = (contentText ?? "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");

  const buckets: Record<ResumeSectionKey, string[]> = {
    summary: [],
    experience: [],
    projects: [],
    skills: [],
    certifications: [],
    education: [],
  };

  let activeSection: ResumeSectionKey | null = null;

  for (const line of lines) {
    const header = matchSectionHeader(line);
    if (header) {
      activeSection = header.key;
      if (header.inlineContent) {
        buckets[activeSection].push(header.inlineContent);
      }
      continue;
    }

    if (activeSection) {
      buckets[activeSection].push(line);
    }
  }

  const professionalSummary = buckets.summary
    .map((l) => l.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const projects = parseExperienceLines(buckets.projects);

  return {
    professionalSummary,
    experience: parseExperienceLines(buckets.experience),
    ...(projects.length > 0 ? { projects } : {}),
    education: parseEducationLines(buckets.education),
    skills: parseSkillsLines(buckets.skills),
    certifications: parseCertificationsLines(buckets.certifications),
  };
}

export function countPopulatedSections(sections: StructuredResumeSections): number {
  let count = 0;
  if (sections.professionalSummary.trim().length > 0) count++;
  if (sections.experience.length > 0) count++;
  if ((sections.projects?.length ?? 0) > 0) count++;
  if (sections.education.length > 0) count++;
  if (sections.skills.length > 0) count++;
  if (sections.certifications.length > 0) count++;
  return count;
}

export function shouldTriggerGeminiFallback(sections: StructuredResumeSections): boolean {
  return countPopulatedSections(sections) < 2 || sections.skills.length === 0;
}

export function computeResumeContentHash(contentText: string): string {
  return createHash("sha256")
    .update(contentText.replace(/\r\n?/g, "\n").trim())
    .digest("hex");
}

export function stripPiiFromStructuredSections(
  sections: StructuredResumeSections,
  knownPii: string[] = []
): StructuredResumeSections {
  return {
    professionalSummary: stripPiiFromText(sections.professionalSummary, knownPii),
    experience: sections.experience.map((exp) => ({
      title: stripPiiFromText(exp.title, knownPii),
      company: stripPiiFromText(exp.company, knownPii),
      dateRange: stripPiiFromText(exp.dateRange, knownPii),
      bullets: exp.bullets
        .map((b) => stripPiiFromText(b, knownPii))
        .filter(Boolean),
    })),
    ...(sections.projects && sections.projects.length > 0
      ? {
          projects: sections.projects.map((proj) => ({
            title: stripPiiFromText(proj.title, knownPii),
            company: stripPiiFromText(proj.company, knownPii),
            dateRange: stripPiiFromText(proj.dateRange, knownPii),
            bullets: proj.bullets
              .map((b) => stripPiiFromText(b, knownPii))
              .filter(Boolean),
          })),
        }
      : {}),
    education: sections.education.map((edu) => ({
      degree: stripPiiFromText(edu.degree, knownPii),
      institution: stripPiiFromText(edu.institution, knownPii),
      graduationYear: stripPiiFromText(edu.graduationYear, knownPii),
      ...(edu.honors ? { honors: stripPiiFromText(edu.honors, knownPii) } : {}),
    })),
    skills: sections.skills
      .map((s) => stripPiiFromText(s, knownPii))
      .filter(Boolean),
    certifications: sections.certifications
      .map((c) => stripPiiFromText(c, knownPii))
      .filter(Boolean),
  };
}
