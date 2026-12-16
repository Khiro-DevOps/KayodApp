import type {
  ExtractedDocumentData,
  ResumeGenerationInput,
  ResumeOutput,
} from "@/lib/gemini";

export type ViolationSeverity = "high" | "medium";

export interface FabricationViolation {
  section: string;
  field: string;
  generatedValue: string;
  reason: string;
  severity: ViolationSeverity;
}

export interface VerificationResult {
  passed: boolean;
  score: number;
  violations: FabricationViolation[];
}

export type ResumeVerificationStatus = "verified" | "sanitized" | "flagged";

export interface ResumeVerificationSummary {
  status: ResumeVerificationStatus;
  removedCount: number;
  score: number;
  violations: FabricationViolation[];
  removedViolations?: FabricationViolation[];
}

export interface VerifyResumeInput {
  sourceResumeText?: string | null;
  manualFields?:
    | Partial<ResumeGenerationInput>
    | ExtractedDocumentData
    | Record<string, unknown>
    | null;
  generatedResume: ResumeOutput;
}

// ─── NORMALIZATION & ALIASES ──────────────────────────────────────────────────

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "into",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
]);

const LEGAL_SUFFIXES = new Set([
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "llc",
  "ltd",
  "limited",
  "co",
  "company",
  "plc",
  "gmbh",
  "ph",
  "philippines",
  "phil",
  "intl",
  "international",
  "group",
  "holdings",
  "enterprises",
  "enterprise",
  "solutions",
  "services",
  "technologies",
  "technology",
  "tech",
]);

const TOKEN_SYNONYMS: Record<string, string[]> = {
  sr: ["senior"],
  senior: ["sr"],
  jr: ["junior"],
  junior: ["jr"],
  dev: ["developer", "development"],
  developer: ["dev"],
  eng: ["engineer", "engineering"],
  engineer: ["eng"],
  engr: ["engineer"],
  mgr: ["manager", "management"],
  manager: ["mgr"],
  asst: ["assistant"],
  assistant: ["asst"],
  assoc: ["associate"],
  associate: ["assoc"],
  admin: ["administrative", "administrator", "administration"],
  administrative: ["admin"],
  administrator: ["admin"],
  acct: ["accountant", "accounting"],
  accountant: ["acct", "accounting"],
  accounting: ["acct", "accountant"],
  univ: ["university"],
  university: ["univ"],
  dept: ["department"],
  department: ["dept"],
  rep: ["representative"],
  representative: ["rep"],
  spec: ["specialist"],
  specialist: ["spec"],
  coord: ["coordinator"],
  coordinator: ["coord"],
  exec: ["executive"],
  executive: ["exec"],
  ojt: ["intern", "internship", "trainee"],
  intern: ["ojt", "internship", "trainee"],
  internship: ["ojt", "intern", "trainee"],
  bs: ["bachelor", "science"],
  ba: ["bachelor", "arts"],
  ms: ["master", "science", "microsoft"],
  ma: ["master", "arts"],
  bachelor: ["bs", "ba", "bsit", "bscs", "bsa", "bsba", "bsn", "bsce", "bsee", "bsme"],
  science: ["bs", "ms", "bsit", "bscs", "bsa", "bsba", "bsn", "bsce", "bsee", "bsme"],
  master: ["ms", "ma", "mba"],
  arts: ["ba", "ma"],
  bsit: ["bachelor", "science", "information", "technology"],
  bscs: ["bachelor", "science", "computer", "science"],
  bsa: ["bachelor", "science", "accountancy"],
  bsba: ["bachelor", "science", "business", "administration"],
  bsn: ["bachelor", "science", "nursing"],
  bsce: ["bachelor", "science", "civil", "engineering"],
  bsee: ["bachelor", "science", "electrical", "engineering"],
  bsme: ["bachelor", "science", "mechanical", "engineering"],
  js: ["javascript"],
  javascript: ["js"],
  ts: ["typescript"],
  typescript: ["ts"],
  py: ["python"],
  python: ["py"],
  node: ["nodejs"],
  nodejs: ["node"],
  react: ["reactjs"],
  reactjs: ["react"],
  vue: ["vuejs"],
  vuejs: ["vue"],
  next: ["nextjs"],
  nextjs: ["next"],
  express: ["expressjs"],
  expressjs: ["express"],
  postgres: ["postgresql"],
  postgresql: ["postgres"],
  mongo: ["mongodb"],
  mongodb: ["mongo"],
  k8s: ["kubernetes"],
  kubernetes: ["k8s"],
  aws: ["amazon", "web", "services"],
  gcp: ["google", "cloud", "platform"],
  microsoft: ["ms"],
  qb: ["quickbooks"],
  quickbooks: ["qb"],
  hr: ["human", "resources"],
  qa: ["quality", "assurance"],
  ui: ["user", "interface"],
  ux: ["user", "experience"],
  ml: ["machine", "learning"],
  ai: ["artificial", "intelligence"],
};

const KNOWN_TECHNICAL_SKILLS = new Set([
  "aws",
  "azure",
  "gcp",
  "docker",
  "kubernetes",
  "k8s",
  "terraform",
  "ansible",
  "jenkins",
  "github",
  "gitlab",
  "ci",
  "cd",
  "react",
  "reactjs",
  "nextjs",
  "angular",
  "vue",
  "vuejs",
  "svelte",
  "node",
  "nodejs",
  "express",
  "nestjs",
  "django",
  "flask",
  "fastapi",
  "spring",
  "laravel",
  "rails",
  "python",
  "java",
  "javascript",
  "typescript",
  "golang",
  "go",
  "rust",
  "ruby",
  "php",
  "swift",
  "kotlin",
  "scala",
  "c++",
  "c#",
  ".net",
  "dotnet",
  "sql",
  "mysql",
  "postgresql",
  "postgres",
  "mongodb",
  "redis",
  "oracle",
  "firebase",
  "supabase",
  "graphql",
  "rest",
  "tailwind",
  "tailwindcss",
  "bootstrap",
  "figma",
  "sketch",
  "photoshop",
  "illustrator",
  "premiere",
  "autocad",
  "revit",
  "solidworks",
  "sap",
  "salesforce",
  "hubspot",
  "jira",
  "confluence",
  "tableau",
  "powerbi",
  "excel",
  "quickbooks",
  "xero",
  "netsuite",
  "workday",
  "zendesk",
  "shopify",
  "wordpress",
  "tensorflow",
  "pytorch",
  "pandas",
  "numpy",
  "spark",
  "hadoop",
  "snowflake",
  "databricks",
  "linux",
  "bash",
  "powershell",
  "git",
  "prisma",
  "drizzle",
  "vitest",
  "jest",
  "cypress",
  "playwright",
  "selenium",
  "stripe",
  "flutter",
]);

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/['’`]/g, "")
    .replace(/\b([a-z])\.([a-z])\./g, "$1$2")
    .replace(/\bph\.d\.?/g, "phd")
    .replace(/\bc\+\+/g, "cplusplus")
    .replace(/\bc#/g, "csharp")
    .replace(/\.net\b/g, "dotnet")
    .replace(/\b([a-z0-9]+)\.js\b/g, "$1js")
    .replace(/[^a-z0-9\s%$₱.,+-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeAlnum(value: string): string {
  return normalizeText(value)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(value: string, dropLegalSuffixes = false): string[] {
  const cleaned = normalizeAlnum(value);
  if (!cleaned) return [];
  return cleaned
    .split(" ")
    .map((t) => t.trim())
    .filter((t) => {
      if (!t) return false;
      if (STOP_WORDS.has(t)) return false;
      if (dropLegalSuffixes && LEGAL_SUFFIXES.has(t)) return false;
      return true;
    });
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);

  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function tokenMatchesCorpus(token: string, corpusTokens: Set<string>, corpusAlnum: string): boolean {
  if (!token) return true;
  if (corpusTokens.has(token)) return true;

  // Check synonym expansions (e.g., "sr" <-> "senior", "nodejs" <-> "node", "bachelor" <-> "bs")
  const synonyms = TOKEN_SYNONYMS[token];
  if (synonyms) {
    if (synonyms.every((syn) => corpusTokens.has(syn))) return true;
    if (synonyms.some((syn) => syn.length >= 2 && corpusTokens.has(syn))) return true;
  }

  // Handle plural / singular / simple morphological stems for longer words
  if (token.length >= 5) {
    if (token.endsWith("s") && corpusTokens.has(token.slice(0, -1))) return true;
    if (corpusTokens.has(`${token}s`)) return true;
    if (token.endsWith("ing") && corpusTokens.has(token.slice(0, -3))) return true;
    if (token.endsWith("ed") && corpusTokens.has(token.slice(0, -2))) return true;
    if (token.endsWith("js") && token.length >= 4 && corpusTokens.has(token.slice(0, -2))) {
      return true;
    }
  }

  // Fuzzy Levenshtein <= 1 for tokens of length >= 5
  if (token.length >= 5) {
    for (const candidate of corpusTokens) {
      if (candidate.length >= 5 && levenshtein(token, candidate) <= 1) {
        return true;
      }
    }
  }

  // Compact compound check (e.g. "power bi" vs "powerbi")
  if (token.length >= 4 && corpusAlnum.replace(/\s+/g, "").includes(token)) {
    return true;
  }

  return false;
}

function isPhraseGrounded(
  phrase: string,
  corpusAlnum: string,
  corpusTokens: Set<string>,
  options: { dropLegalSuffixes?: boolean; minMatchRatio?: number } = {}
): boolean {
  const trimmed = phrase.trim();
  if (!trimmed) return true;

  const normalizedPhrase = normalizeAlnum(trimmed);
  if (!normalizedPhrase) return true;

  // Direct substring match on normalized alphanumeric text
  if (corpusAlnum.includes(normalizedPhrase)) return true;

  // Compact match ignoring spaces (e.g. "Quick Books" vs "QuickBooks", "Power BI" vs "PowerBI")
  const compactPhrase = normalizedPhrase.replace(/\s+/g, "");
  const compactCorpus = corpusAlnum.replace(/\s+/g, "");
  if (compactPhrase.length >= 3 && compactCorpus.includes(compactPhrase)) return true;

  const tokens = tokenize(trimmed, options.dropLegalSuffixes ?? false);
  if (tokens.length === 0) {
    // Fallback to raw tokens if everything was a stop word / legal suffix
    const rawTokens = normalizeAlnum(trimmed).split(" ").filter(Boolean);
    if (rawTokens.length === 0) return true;
    return rawTokens.every((t) => tokenMatchesCorpus(t, corpusTokens, corpusAlnum));
  }

  const matchedCount = tokens.filter((t) => tokenMatchesCorpus(t, corpusTokens, corpusAlnum)).length;
  const ratio = matchedCount / tokens.length;
  const threshold = options.minMatchRatio ?? (tokens.length <= 2 ? 1.0 : 0.75);

  return ratio >= threshold;
}

// ─── SOURCE CORPUS BUILDER ────────────────────────────────────────────────────

function flattenUnknownValue(value: unknown, bucket: string[]): void {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) bucket.push(trimmed);
    return;
  }
  if (typeof value === "number") {
    bucket.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      flattenUnknownValue(item, bucket);
    }
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      // Do not treat target jobDescription as candidate source material!
      if (key === "jobDescription" || key === "job_description") continue;
      flattenUnknownValue(val, bucket);
    }
  }
}

export function buildSourceCorpusText(
  sourceResumeText?: string | null,
  manualFields?:
    | Partial<ResumeGenerationInput>
    | ExtractedDocumentData
    | Record<string, unknown>
    | null
): string {
  const parts: string[] = [];

  if (sourceResumeText && sourceResumeText.trim()) {
    parts.push(sourceResumeText.trim());
  }

  if (manualFields) {
    flattenUnknownValue(manualFields, parts);

    // If fresh-graduate mode has OJT or capstone populated, allow standard OJT/Capstone role labels
    const mf = manualFields as Partial<ResumeGenerationInput>;
    if (mf.isFreshGraduate) {
      if (mf.ojt && (mf.ojt.company?.trim() || mf.ojt.role?.trim() || mf.ojt.tasks?.trim())) {
        parts.push("OJT Intern Internship");
      }
      if (
        mf.capstone &&
        (mf.capstone.title?.trim() || mf.capstone.role?.trim() || mf.capstone.deliverables?.trim())
      ) {
        parts.push("Thesis Capstone Project Contributor");
      }
    }
  }

  return parts.join("\n");
}

// ─── DATES & METRICS EXTRACTION ───────────────────────────────────────────────

const YEAR_REGEX = /\b(19[6-9]\d|20[0-3]\d)\b/g;

function extractYears(text: string): string[] {
  const matches = text.match(YEAR_REGEX);
  if (!matches) return [];
  return Array.from(new Set(matches));
}

function parseScaledNumber(rawNumber: string, suffix?: string): number | null {
  const cleaned = rawNumber.replace(/,/g, "");
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num)) return null;
  const s = (suffix ?? "").toLowerCase();
  if (s === "k") return num * 1_000;
  if (s === "m") return num * 1_000_000;
  if (s === "b") return num * 1_000_000_000;
  return num;
}

function extractSourceNumbers(sourceText: string): Set<number> {
  const nums = new Set<number>();
  const numberRegex = /\b(\d[\d,]*(?:\.\d+)?)\s*([kKmMbB])?\b/g;
  let match: RegExpExecArray | null;
  while ((match = numberRegex.exec(sourceText)) !== null) {
    const rawNum = match[1];
    const suffix = match[2];
    const base = parseScaledNumber(rawNum);
    const scaled = parseScaledNumber(rawNum, suffix);

    // Skip standalone 4-digit years (1960–2039) unless they have a scale suffix or comma
    const isLikelyYear =
      !suffix &&
      !rawNum.includes(",") &&
      !rawNum.includes(".") &&
      base !== null &&
      base >= 1960 &&
      base <= 2039;

    if (!isLikelyYear && base !== null) {
      nums.add(base);
    }
    if (scaled !== null && scaled !== base) {
      nums.add(scaled);
    }
  }
  return nums;
}

interface ExtractedMetric {
  raw: string;
  numericValue: number;
  kind: "percentage" | "currency" | "scale";
}

function extractQuantifiedMetrics(text: string): ExtractedMetric[] {
  const found: ExtractedMetric[] = [];
  const seen = new Set<string>();

  const pushMetric = (raw: string, numericValue: number | null, kind: ExtractedMetric["kind"]) => {
    if (numericValue === null) return;
    const key = `${kind}:${numericValue}:${raw.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ raw: raw.trim(), numericValue, kind });
  };

  // 1. Percentages (e.g. 45%, 12.5%, 30 percent)
  const pctRegex = /\b(\d+(?:\.\d+)?)(?:\s*%(?!\w)|\s+percent\b)/gi;
  let m: RegExpExecArray | null;
  while ((m = pctRegex.exec(text)) !== null) {
    pushMetric(m[0], parseScaledNumber(m[1]), "percentage");
  }

  // 2. Currency amounts (e.g. ₱50,000, PHP 1.2M, $100k, USD 500)
  const currencyPrefixRegex = /(?:₱|PHP|Php|USD|\$|€|£)\s*(\d[\d,]*(?:\.\d+)?)\s*([kKmMbB])?\b/g;
  while ((m = currencyPrefixRegex.exec(text)) !== null) {
    pushMetric(m[0], parseScaledNumber(m[1], m[2]), "currency");
  }
  const currencySuffixRegex = /\b(\d[\d,]*(?:\.\d+)?)\s*([kKmMbB])?\s*(?:PHP|USD|pesos|dollars)\b/gi;
  while ((m = currencySuffixRegex.exec(text)) !== null) {
    pushMetric(m[0], parseScaledNumber(m[1], m[2]), "currency");
  }

  // 3. Quantified scale / headcount / multipliers (e.g. 10+, 50k, 2.5M, 3x, 15 team members, 500 clients)
  const plusOrScaleRegex = /\b(\d[\d,]*(?:\.\d+)?)\s*([kKmMbB])?\s*(\+|[xX])(?=\s|$|[.,;)])/g;
  while ((m = plusOrScaleRegex.exec(text)) !== null) {
    const val = parseScaledNumber(m[1], m[2]);
    // Ignore 4-digit years if somehow followed by something unusual
    if (val !== null && !(val >= 1960 && val <= 2039 && !m[2])) {
      pushMetric(m[0], val, "scale");
    }
  }
  const compactScaleRegex = /\b(\d[\d,]*(?:\.\d+)?)([kKmMbB])\b/g;
  while ((m = compactScaleRegex.exec(text)) !== null) {
    pushMetric(m[0], parseScaledNumber(m[1], m[2]), "scale");
  }
  const unitScaleRegex =
    /\b(\d[\d,]*(?:\.\d+)?)\s+(people|employees|staff|members|engineers|developers|clients|customers|users|accounts|branches|stores|projects|teams|students|patients|transactions|orders|tickets|calls)\b/gi;
  while ((m = unitScaleRegex.exec(text)) !== null) {
    const val = parseScaledNumber(m[1]);
    if (val !== null && !(val >= 1960 && val <= 2039)) {
      pushMetric(m[0], val, "scale");
    }
  }

  return found;
}

function isTechnicalSkill(skill: string): boolean {
  const normalized = normalizeText(skill);
  const tokens = normalizeAlnum(skill).split(" ").filter(Boolean);
  if (KNOWN_TECHNICAL_SKILLS.has(normalized)) return true;
  if (tokens.some((t) => KNOWN_TECHNICAL_SKILLS.has(t))) return true;
  // Acronyms of 2-5 uppercase letters in original string (e.g. AWS, SQL, SAP, ERP, CRM, BIR, IFRS)
  if (/\b[A-Z]{2,5}\b/.test(skill)) return true;
  // Contains tech punctuation like .js, C++, C#, .NET, CI/CD
  if (/[+#/.]/.test(skill)) return true;
  return false;
}

// ─── MAIN VALIDATOR ───────────────────────────────────────────────────────────

export function verifyResumeAgainstSource({
  sourceResumeText,
  manualFields,
  generatedResume,
}: VerifyResumeInput): VerificationResult {
  const violations: FabricationViolation[] = [];
  const sourceCorpus = buildSourceCorpusText(sourceResumeText, manualFields);
  const corpusAlnum = normalizeAlnum(sourceCorpus);
  const corpusTokens = new Set<string>(corpusAlnum.split(" ").filter(Boolean));
  const sourceYears = new Set<string>(extractYears(sourceCorpus));
  const sourceNumbers = extractSourceNumbers(sourceCorpus);
  const sourceAllowsPresent = /\b(present|current|currently|ongoing|to date|now)\b/i.test(
    sourceCorpus
  );

  // 1. Experience: Companies, Roles, Date Ranges, and Bullet Metrics
  for (let i = 0; i < (generatedResume.experience ?? []).length; i++) {
    const exp = generatedResume.experience[i];

    if (exp.company?.trim()) {
      const companyOk = isPhraseGrounded(exp.company, corpusAlnum, corpusTokens, {
        dropLegalSuffixes: true,
        minMatchRatio: 0.75,
      });
      if (!companyOk) {
        violations.push({
          section: "experience",
          field: `experience[${i}].company`,
          generatedValue: exp.company,
          reason: `Employer "${exp.company}" does not appear in source resume or manual inputs.`,
          severity: "high",
        });
      }
    }

    if (exp.title?.trim()) {
      const titleOk = isPhraseGrounded(exp.title, corpusAlnum, corpusTokens, {
        dropLegalSuffixes: false,
        minMatchRatio: 0.7,
      });
      if (!titleOk) {
        violations.push({
          section: "experience",
          field: `experience[${i}].title`,
          generatedValue: exp.title,
          reason: `Job title "${exp.title}" does not appear in source resume or manual inputs.`,
          severity: "high",
        });
      }
    }

    if (exp.dateRange?.trim()) {
      const years = extractYears(exp.dateRange);
      for (const year of years) {
        if (!sourceYears.has(year)) {
          violations.push({
            section: "experience",
            field: `experience[${i}].dateRange`,
            generatedValue: exp.dateRange,
            reason: `Year "${year}" in date range "${exp.dateRange}" is not present in source inputs.`,
            severity: "high",
          });
        }
      }

      if (/\b(present|current)\b/i.test(exp.dateRange) && !sourceAllowsPresent) {
        violations.push({
          section: "experience",
          field: `experience[${i}].dateRange`,
          generatedValue: exp.dateRange,
          reason: `Open-ended date "${exp.dateRange}" ("Present") is not supported by source inputs.`,
          severity: "medium",
        });
      }
    }

    for (let j = 0; j < (exp.bullets ?? []).length; j++) {
      const bullet = exp.bullets[j];
      const metrics = extractQuantifiedMetrics(bullet);
      for (const metric of metrics) {
        if (!sourceNumbers.has(metric.numericValue)) {
          violations.push({
            section: "experience",
            field: `experience[${i}].bullets[${j}]`,
            generatedValue: metric.raw,
            reason: `Quantified metric "${metric.raw}" in bullet does not exist in source inputs.`,
            severity: "high",
          });
        }
      }
    }
  }

  // 2. Professional Summary: Check for invented quantified metrics
  if (generatedResume.professionalSummary?.trim()) {
    const summaryMetrics = extractQuantifiedMetrics(generatedResume.professionalSummary);
    for (const metric of summaryMetrics) {
      if (!sourceNumbers.has(metric.numericValue)) {
        violations.push({
          section: "professionalSummary",
          field: "professionalSummary",
          generatedValue: metric.raw,
          reason: `Quantified metric "${metric.raw}" in summary does not exist in source inputs.`,
          severity: "high",
        });
      }
    }
  }

  // 3. Education: Institution, Degree, Graduation Year, Honors
  for (let i = 0; i < (generatedResume.education ?? []).length; i++) {
    const edu = generatedResume.education[i];

    if (edu.institution?.trim()) {
      const instOk = isPhraseGrounded(edu.institution, corpusAlnum, corpusTokens, {
        dropLegalSuffixes: false,
        minMatchRatio: 0.7,
      });
      if (!instOk) {
        violations.push({
          section: "education",
          field: `education[${i}].institution`,
          generatedValue: edu.institution,
          reason: `Institution "${edu.institution}" does not appear in source inputs.`,
          severity: "high",
        });
      }
    }

    if (edu.degree?.trim()) {
      const degOk = isPhraseGrounded(edu.degree, corpusAlnum, corpusTokens, {
        dropLegalSuffixes: false,
        minMatchRatio: 0.7,
      });
      if (!degOk) {
        violations.push({
          section: "education",
          field: `education[${i}].degree`,
          generatedValue: edu.degree,
          reason: `Degree "${edu.degree}" does not appear in source inputs.`,
          severity: "high",
        });
      }
    }

    if (edu.graduationYear?.trim()) {
      const years = extractYears(edu.graduationYear);
      for (const year of years) {
        if (!sourceYears.has(year)) {
          violations.push({
            section: "education",
            field: `education[${i}].graduationYear`,
            generatedValue: edu.graduationYear,
            reason: `Graduation year "${year}" is not present in source inputs.`,
            severity: "high",
          });
        }
      }
    }

    if (edu.honors?.trim()) {
      const honorsOk = isPhraseGrounded(edu.honors, corpusAlnum, corpusTokens, {
        dropLegalSuffixes: false,
        minMatchRatio: 0.75,
      });
      if (!honorsOk) {
        violations.push({
          section: "education",
          field: `education[${i}].honors`,
          generatedValue: edu.honors,
          reason: `Academic honors "${edu.honors}" do not appear in source inputs.`,
          severity: "high",
        });
      }
    }
  }

  // 4. Academic Achievements
  for (let i = 0; i < (generatedResume.academicAchievements ?? []).length; i++) {
    const ach = generatedResume.academicAchievements![i];
    if (!ach?.trim()) continue;
    const achOk = isPhraseGrounded(ach, corpusAlnum, corpusTokens, {
      dropLegalSuffixes: false,
      minMatchRatio: 0.7,
    });
    if (!achOk) {
      violations.push({
        section: "academicAchievements",
        field: `academicAchievements[${i}]`,
        generatedValue: ach,
        reason: `Academic achievement "${ach}" does not appear in source inputs.`,
        severity: "high",
      });
    }
  }

  // 5. Certifications
  for (let i = 0; i < (generatedResume.certifications ?? []).length; i++) {
    const cert = generatedResume.certifications[i];
    if (!cert?.trim()) continue;
    const certOk = isPhraseGrounded(cert, corpusAlnum, corpusTokens, {
      dropLegalSuffixes: false,
      minMatchRatio: 0.7,
    });
    if (!certOk) {
      violations.push({
        section: "certifications",
        field: `certifications[${i}]`,
        generatedValue: cert,
        reason: `Certification "${cert}" does not appear in source inputs.`,
        severity: "high",
      });
    }
  }

  // 6. Skills
  for (let i = 0; i < (generatedResume.skills ?? []).length; i++) {
    const skill = generatedResume.skills[i];
    if (!skill?.trim()) continue;
    const skillOk = isPhraseGrounded(skill, corpusAlnum, corpusTokens, {
      dropLegalSuffixes: false,
      minMatchRatio: 0.75,
    });
    if (!skillOk) {
      violations.push({
        section: "skills",
        field: `skills[${i}]`,
        generatedValue: skill,
        reason: `Skill "${skill}" is absent from both uploaded resume text and manual inputs.`,
        severity: isTechnicalSkill(skill) ? "high" : "medium",
      });
    }
  }

  const penalty = violations.reduce(
    (sum, v) => sum + (v.severity === "high" ? 20 : 8),
    0
  );
  const score = Math.max(0, 100 - penalty);

  return {
    passed: violations.length === 0,
    score,
    violations,
  };
}

const CANONICAL_SKILL_CASING: Record<string, string> = {
  js: "JavaScript",
  javascript: "JavaScript",
  ts: "TypeScript",
  typescript: "TypeScript",
  py: "Python",
  python: "Python",
  postgres: "Postgres",
  postgresql: "PostgreSQL",
  mysql: "MySQL",
  sql: "SQL",
  mongodb: "MongoDB",
  mongo: "MongoDB",
  redis: "Redis",
  supabase: "Supabase",
  firebase: "Firebase",
  graphql: "GraphQL",
  react: "React",
  reactjs: "React",
  "react.js": "React",
  next: "Next.js",
  nextjs: "Next.js",
  "next.js": "Next.js",
  node: "Node.js",
  nodejs: "Node.js",
  "node.js": "Node.js",
  vue: "Vue.js",
  vuejs: "Vue.js",
  "vue.js": "Vue.js",
  express: "Express.js",
  expressjs: "Express.js",
  "express.js": "Express.js",
  nestjs: "NestJS",
  fastapi: "FastAPI",
  django: "Django",
  flask: "Flask",
  tailwind: "Tailwind CSS",
  tailwindcss: "Tailwind CSS",
  "tailwind css": "Tailwind CSS",
  html: "HTML",
  css: "CSS",
  docker: "Docker",
  k8s: "Kubernetes",
  kubernetes: "Kubernetes",
  aws: "AWS",
  gcp: "GCP",
  azure: "Azure",
  git: "Git",
  github: "GitHub",
  gitlab: "GitLab",
  "ci/cd": "CI/CD",
  figma: "Figma",
  excel: "Excel",
  quickbooks: "QuickBooks",
  xero: "Xero",
  netsuite: "NetSuite",
  sap: "SAP",
  salesforce: "Salesforce",
  hubspot: "HubSpot",
  jira: "Jira",
  tableau: "Tableau",
  powerbi: "Power BI",
  "power bi": "Power BI",
  autocad: "AutoCAD",
  solidworks: "SolidWorks",
};

export function normalizeSkillDisplay(rawSkill: string): string {
  const cleaned = rawSkill.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const lower = cleaned.toLowerCase();
  if (CANONICAL_SKILL_CASING[lower]) {
    return CANONICAL_SKILL_CASING[lower];
  }
  if (cleaned === lower && /^[a-z0-9\s/+-]+$/.test(cleaned)) {
    return cleaned
      .split(" ")
      .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : ""))
      .join(" ");
  }
  return cleaned;
}

export interface MergeTailoredSkillsInput {
  sourceSkills: string[];
  tailoredSkills: string[];
  sourceResumeText?: string | null;
  manualFields?:
    | Partial<ResumeGenerationInput>
    | ExtractedDocumentData
    | Record<string, unknown>
    | null;
}

export interface MergeTailoredSkillsResult {
  skills: string[];
  rejectedSkills: string[];
}

/**
 * Lossless skill union for AI resume tailoring:
 * preserves 100% of verified source skills (deduplicated & case-normalized)
 * while adding only grounded JD keywords validated by fabrication-guard.
 */
export function mergeAndValidateTailoredSkills(
  input: MergeTailoredSkillsInput
): MergeTailoredSkillsResult {
  const seen = new Set<string>();
  const merged: string[] = [];
  const rejectedSkills: string[] = [];

  for (const raw of input.sourceSkills) {
    if (typeof raw !== "string") continue;
    const normalized = normalizeSkillDisplay(raw);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(normalized);
    }
  }

  const corpusText = buildSourceCorpusText(input.sourceResumeText, {
    ...(input.manualFields && typeof input.manualFields === "object" ? input.manualFields : {}),
    sourceSkills: input.sourceSkills,
  });
  const corpusAlnum = normalizeAlnum(corpusText);
  const corpusTokens = new Set(corpusAlnum.split(" ").filter(Boolean));

  for (const raw of input.tailoredSkills) {
    if (typeof raw !== "string") continue;
    const normalized = normalizeSkillDisplay(raw);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;

    const grounded = isPhraseGrounded(normalized, corpusAlnum, corpusTokens, {
      dropLegalSuffixes: false,
      minMatchRatio: 0.75,
    });

    if (grounded) {
      seen.add(key);
      merged.push(normalized);
    } else {
      rejectedSkills.push(normalized);
    }
  }

  return { skills: merged, rejectedSkills };
}
