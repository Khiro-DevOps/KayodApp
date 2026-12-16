/**
 * Single Canonical Resume-to-Job Match Scoring Engine
 *
 * Used across:
 * - `/applicant/jobs` (Jobs For You · Top Matches + All Open Roles)
 * - Job Detail Modal & standalone Job Details page
 * - Quick Apply / Application submission (`submitApplication`)
 * - `/hr/applicants` Application Hub + "Recalculate scores" (`recalculateMatchScores`)
 *
 * Weighting & Domain Gate (v2-60pdf-40ai):
 * - 60% deterministic PDF section similarity (35% skills + 35% experience/OJT/capstone + 15% education + 15% achievements/certifications)
 * - 40% Gemini AI role-scope & seniority reasoning (PII-stripped)
 * - Domain-Mismatch Gate: When core role family and required skills have near-zero overlap
 *   (e.g., Full-Stack Engineer resume vs. HR & Payroll / Accounting / Digital Marketing),
 *   total score is capped in the 8%–24% band (< 25%) so location/work-setup overlap never
 *   inflates an unrelated role to 34%–48%.
 * - High-Fit Calibration: When required skills, tech stack, and role level strongly align
 *   (e.g., Senior Full-Stack Engineer Next.js & Supabase), scores in the 85%–98% band.
 */

import { getAdminClient } from "@/lib/supabase/admin";
import {
  computeRescaledEmbeddingScore,
  parsePgVector,
  type VectorInput,
} from "@/lib/matching/embeddings";

export type RoleDomain =
  | "software_engineering"
  | "devops_cloud"
  | "qa_testing"
  | "data_ai"
  | "product_design"
  | "hr_payroll"
  | "finance_accounting"
  | "marketing_growth"
  | "customer_ops"
  | "sales_bd"
  | "healthcare"
  | "hospitality_service"
  | "general";

export type SeniorityFitLabel =
  | "Aligned"
  | "Overqualified / Seniority Mismatch"
  | "Underqualified / Experience Gap"
  | "Entry-Level / Transferable";

export interface AnonymizedResumeSections {
  credentialTitle: string | null;
  summary: string;
  pastRoles: Array<{
    title: string;
    company: string;
    dateRange: string;
    bullets: string[];
  }>;
  actualResponsibilities: string[];
  skills: string[];
  education: string[];
  academicAchievements: string[];
  certifications: string[];
  anonymizedFullText: string;
}

export interface CanonicalResumeInput {
  id?: string | null;
  candidate_id?: string | null;
  title?: string | null;
  content_text?: string | null;
  input_data?: Record<string, unknown> | null;
  generated_content?: Record<string, unknown> | null;
  total_years_experience?: number | null;
  embedding?: VectorInput;
}

export interface CanonicalJobInput {
  id?: string | null;
  title: string;
  description?: string | null;
  requirements?: string | null;
  required_skills?: string[] | null;
  industry?: string | null;
  job_category?: string | null;
  work_setup?: string | null;
  is_remote?: boolean | null;
  location?: string | null;
  city_id?: string | number | null;
  province_id?: string | number | null;
  min_experience?: number | null;
  target_job_level?: string | null;
  employment_type?: string | null;
  embedding?: VectorInput;
}

export interface CanonicalCandidateContext {
  city_id?: string | number | null;
  province_id?: string | number | null;
  preferred_work_setup?: string | null;
  location?: string | null;
}

export interface CanonicalMatchInput {
  resume: CanonicalResumeInput | string | null | undefined;
  job: CanonicalJobInput;
  candidate?: CanonicalCandidateContext | null;
  jobEmbedding?: VectorInput;
  resumeEmbedding?: VectorInput;
  embeddingScore?: number | null;
  geminiSemanticScore?: number | null;
  aiSeniorityFit?: SeniorityFitLabel | null;
}

export interface CanonicalMatchSubScores {
  skills: number;
  title: number;
  experience: number;
  education: number;
  setup: number;
  achievementsAndCerts?: number;
}

export interface CanonicalMatchResult {
  score: number;
  match_level: "High" | "Medium" | "Low";
  sub_scores: CanonicalMatchSubScores;
  pdf_similarity_score: number;
  ai_reasoning_score: number;
  section_breakdown: {
    skills: number;
    experience: number;
    education: number;
    achievementsAndCerts: number;
  };
  seniority_fit: SeniorityFitLabel;
  scoring_version: string;
  technical_alignment: number;
  role_fit: number;
  domain_alignment: number;
  resume_domain: RoleDomain;
  job_domain: RoleDomain;
  is_domain_mismatch: boolean;
  matched_skills: string[];
  missing_skills: string[];
  top_reasons: [string, string];
  reasons: string[];
  gap_analysis: string;
  card_color_hex: string;
}

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "in", "on", "at", "to", "for",
  "of", "with", "by", "from", "is", "are", "was", "were", "be", "been",
  "being", "have", "has", "had", "do", "does", "did", "will", "would",
  "could", "should", "may", "might", "shall", "can", "need", "must",
  "it", "its", "this", "that", "these", "those", "i", "me", "my",
  "we", "our", "you", "your", "he", "she", "they", "them", "their",
  "what", "which", "who", "whom", "when", "where", "why", "how",
  "all", "each", "every", "both", "few", "more", "most", "other",
  "some", "such", "no", "not", "only", "same", "so", "than", "too",
  "very", "just", "because", "as", "until", "while", "about", "between",
  "through", "during", "before", "after", "above", "below", "up", "down",
  "out", "off", "over", "under", "again", "further", "then", "once",
  "also", "etc", "e.g", "i.e", "per", "via", "role", "looking", "join",
  "team", "work", "working", "experience", "years", "year", "specialist",
  "officer", "lead", "senior", "junior", "associate", "manager",
]);

/**
 * Domain synonym groups for skill matching.
 * Each canonical skill maps to exact or strongly implied technical equivalents.
 */
const SKILL_SYNONYMS: Record<string, string[]> = {
  "next.js": ["nextjs", "next js", "app router", "nextjs app router"],
  "react": ["reactjs", "react.js", "react hooks", "jsx", "tsx"],
  "typescript": ["ts", "tsx", "typed javascript"],
  "javascript": ["js", "es6", "ecmascript", "nodejs", "node.js", "typescript"],
  "node.js": ["nodejs", "node js", "express", "express.js", "nestjs"],
  "supabase": ["supabase auth", "supabase rls", "row-level security", "row level security", "pgvector"],
  "postgresql": ["postgres", "psql", "pg", "pgvector", "supabase", "relational database", "sql"],
  "sql": ["postgresql", "postgres", "mysql", "bigquery", "mssql", "tsql", "sqlite", "database"],
  "tailwind css": ["tailwind", "tailwindcss"],
  "rest apis": ["rest api", "restful", "restful api", "restful apis", "api routes", "server actions", "rpc", "graphql"],
  "git": ["github", "gitlab", "bitbucket", "version control", "github actions"],
  "zod": ["schema validation", "json schema", "typescript"],
  "aws": ["amazon web services", "ec2", "s3", "ecs", "eks", "lambda", "cloud infrastructure"],
  "terraform": ["infrastructure as code", "iac", "cloudformation", "pulumi"],
  "docker": ["containers", "containerization", "dockerfile", "container"],
  "kubernetes": ["k8s", "helm", "container orchestration", "eks", "gke"],
  "github actions": ["ci/cd", "cicd", "continuous integration", "continuous deployment", "github workflow"],
  "ci/cd": ["cicd", "github actions", "gitlab ci", "jenkins", "deployment pipeline", "automated deployment"],
  "linux": ["ubuntu", "debian", "bash", "shell scripting", "unix"],
  "playwright": ["cypress", "e2e testing", "end-to-end testing", "browser automation", "selenium"],
  "e2e testing": ["end-to-end testing", "playwright", "cypress", "test automation", "automated testing"],
  "api testing": ["postman", "rest api testing", "integration testing", "supertest", "playwright"],
  "test automation": ["automated testing", "playwright", "cypress", "jest", "vitest", "qa automation"],
  "qa": ["quality assurance", "software testing", "regression testing", "test cases", "defect tracking"],
  "python": ["pandas", "numpy", "scipy", "scikit-learn", "fastapi", "pytest", "pydantic"],
  "llm orchestration": ["llm", "large language model", "openai", "gemini", "openrouter", "langchain", "ai pipeline", "prompt engineering"],
  "gemini api": ["gemini", "google gemini", "openrouter", "llm", "generative ai", "ai builder"],
  "pgvector": ["vector database", "embeddings", "rag", "postgresql", "supabase"],
  "data pipelines": ["etl", "data pipeline", "data engineering", "airflow", "data ingestion"],
  "rag & embeddings": ["rag", "embeddings", "retrieval augmented generation", "vector search", "pgvector", "llm"],
  "figma": ["ui design", "ux design", "prototyping", "wireframing", "auto layout", "design tokens"],
  "ui/ux design": ["ui design", "ux design", "product design", "user interface", "user experience", "figma"],
  "design systems": ["design system", "component library", "design tokens", "material 3", "ui library"],
  "prototyping": ["interactive prototyping", "figma", "wireframing", "user flows"],
  "user research": ["usability testing", "user interviews", "ux research", "persona"],
  "wireframing": ["wireframes", "user flows", "mockups", "prototyping", "figma"],
  "mobile pwa": ["pwa", "progressive web app", "responsive design", "mobile-first", "mobile web"],
  "accessibility": ["wcag", "a11y", "aria", "accessible ui"],
  "philippine payroll": ["payroll processing", "semi-monthly payroll", "13th-month pay", "pd 851", "payroll computation"],
  "dole compliance": ["dole", "philippine labor code", "labor compliance", "labor law"],
  "sss philhealth pag-ibig": ["sss", "philhealth", "pag-ibig", "hdmf", "statutory contributions", "statutory remittances"],
  "bir 2316": ["bir", "withholding tax", "alphalist", "form 2316", "1601-c"],
  "hris": ["human resource information system", "hr platform", "hr operations", "201 file"],
  "timekeeping": ["attendance logs", "biometrics", "overtime computation", "leave credits", "dtr"],
  "onboarding": ["pre-employment", "201 file", "new hire onboarding"],
  "employee relations": ["hr generalist", "people operations", "talent acquisition", "human resources"],
  "cpa": ["certified public accountant", "accountancy", "prc cpa"],
  "bir tax compliance": ["bir", "1601-c", "2550q", "ewt", "vat", "withholding tax", "tax returns"],
  "financial reporting": ["financial statements", "monthly close", "balance sheet", "income statement", "pfrs"],
  "pfrs": ["ifrs", "gaap", "philippine financial reporting standards", "accounting standards"],
  "general ledger": ["journal entries", "gl reconciliation", "chart of accounts", "bookkeeping"],
  "payroll reconciliation": ["payroll register", "payroll journal", "statutory payables"],
  "xero / quickbooks": ["xero", "quickbooks", "netsuite", "sap", "erp", "accounting software"],
  "audit": ["external audit", "internal audit", "internal controls", "financial audit"],
  "digital marketing": ["performance marketing", "growth marketing", "paid media", "b2b marketing"],
  "seo": ["search engine optimization", "search console", "keyword research", "organic traffic"],
  "linkedin ads": ["meta ads", "google ads", "paid social", "ppc", "ad campaigns"],
  "google analytics 4": ["ga4", "google analytics", "web analytics", "conversion tracking"],
  "content strategy": ["content marketing", "copywriting", "editorial", "blogging"],
  "b2b growth": ["demand generation", "lead generation", "funnel optimization", "cro"],
  "copywriting": ["landing page copy", "email marketing", "content writing"],
  "lead generation": ["demand generation", "mql", "b2b leads", "hubspot", "crm"],
  "customer success": ["account management", "client success", "customer retention", "qbr"],
  "technical support": ["application support", "l2 support", "helpdesk", "troubleshooting", "ticket escalation"],
  "saas onboarding": ["client onboarding", "implementation specialist", "workspace configuration"],
  "client training": ["user training", "webinars", "help center", "product walkthrough"],
  "sql basics": ["sql", "postgresql", "database queries"],
  "sla management": ["zendesk", "intercom", "jira service desk", "support metrics", "csat"],
  "quickbooks": ["quickbooks online", "qbo", "xero", "bookkeeping", "accounting software"],
  "civil service": ["civil service eligibility", "csc", "csc professional", "csc subprofessional", "career service"],
  "b2b sales": ["sales", "account executive", "business development", "quota attainment", "pipeline management"],
  "hospitality": ["hotel operations", "front desk", "guest relations", "food and beverage", "f&b", "housekeeping"],
  "healthcare": ["patient care", "clinical", "nursing", "prc license", "medical records", "triage"],
};

interface DomainSignature {
  domain: RoleDomain;
  titleKeywords: string[];
  skillKeywords: string[];
  industryTags: string[];
}

const DOMAIN_SIGNATURES: DomainSignature[] = [
  {
    domain: "software_engineering",
    titleKeywords: [
      "full-stack", "full stack", "fullstack", "software engineer", "software developer",
      "frontend", "front-end", "backend", "back-end", "web developer", "react developer",
      "next.js", "node.js", "typescript developer", "application developer",
    ],
    skillKeywords: [
      "next.js", "nextjs", "react", "typescript", "javascript", "node.js", "nodejs",
      "supabase", "postgresql", "tailwind css", "tailwind", "rest apis", "rest api",
      "graphql", "prisma", "zod", "server actions", "app router", "express", "vue", "angular",
    ],
    industryTags: ["full stack developer", "backend developer", "frontend developer", "software engineer"],
  },
  {
    domain: "devops_cloud",
    titleKeywords: [
      "devops", "cloud infrastructure", "site reliability", "sre", "platform engineer",
      "infrastructure engineer", "cloud engineer", "systems administrator", "devsecops",
    ],
    skillKeywords: [
      "terraform", "kubernetes", "k8s", "docker", "aws", "gcp", "azure",
      "github actions", "ci/cd", "prometheus", "grafana", "linux", "ansible", "helm",
    ],
    industryTags: ["devops engineer", "cloud engineer", "sre"],
  },
  {
    domain: "qa_testing",
    titleKeywords: [
      "qa", "quality assurance", "test automation", "automation engineer", "sdet",
      "quality engineer", "software tester", "playwright", "cypress",
    ],
    skillKeywords: [
      "playwright", "cypress", "selenium", "e2e testing", "test automation",
      "api testing", "regression testing", "test cases", "qa",
    ],
    industryTags: ["qa engineer", "quality assurance"],
  },
  {
    domain: "data_ai",
    titleKeywords: [
      "data engineer", "ai engineer", "machine learning", "ml engineer", "data scientist",
      "data pipeline", "ai & data", "llm", "analytics engineer", "data analyst",
      "data analytics", "business intelligence", "bi analyst", "bi lead",
    ],
    skillKeywords: [
      "python", "llm orchestration", "gemini api", "pgvector", "data pipelines",
      "rag", "embeddings", "pytorch", "tensorflow", "spark", "airflow", "bigquery",
    ],
    industryTags: ["data engineer", "data scientist", "ai engineer"],
  },
  {
    domain: "product_design",
    titleKeywords: [
      "ui/ux", "ux designer", "ui designer", "product designer", "interaction designer",
      "visual designer", "design system", "graphic designer",
    ],
    skillKeywords: [
      "figma", "ui/ux design", "design systems", "prototyping", "wireframing",
      "user research", "usability testing", "auto layout", "wcag",
    ],
    industryTags: ["product designer", "ui/ux designer", "design"],
  },
  {
    domain: "hr_payroll",
    titleKeywords: [
      "hr", "human resources", "payroll", "people & culture", "talent acquisition",
      "recruiter", "recruitment", "employee relations", "people operations", "comp & ben",
    ],
    skillKeywords: [
      "philippine payroll", "dole compliance", "sss philhealth pag-ibig", "bir 2316",
      "201 file", "employee relations", "labor code", "peme", "remittances", "timekeeping",
    ],
    industryTags: ["hr", "hr specialist", "human resources", "people & culture"],
  },
  {
    domain: "finance_accounting",
    titleKeywords: [
      "accounting", "accountant", "cpa", "tax compliance", "finance", "financial",
      "auditor", "bookkeeper", "controller", "treasury",
    ],
    skillKeywords: [
      "cpa", "bir tax compliance", "pfrs", "general ledger", "financial reporting",
      "payroll reconciliation", "xero", "quickbooks", "1601-c", "2550q", "ewt", "audit",
    ],
    industryTags: ["finance", "accountant", "accounting"],
  },
  {
    domain: "marketing_growth",
    titleKeywords: [
      "marketing", "digital marketing", "growth specialist", "seo", "content strategist",
      "demand generation", "social media", "brand manager", "copywriter",
    ],
    skillKeywords: [
      "digital marketing", "seo", "linkedin ads", "meta ads", "google ads",
      "google analytics 4", "ga4", "content strategy", "b2b growth", "lead generation", "copywriting",
    ],
    industryTags: ["marketing", "digital marketing specialist"],
  },
  {
    domain: "customer_ops",
    titleKeywords: [
      "customer success", "technical support", "customer support", "client operations",
      "account manager", "implementation specialist", "service desk", "client success",
    ],
    skillKeywords: [
      "customer success", "technical support", "saas onboarding", "client training",
      "sla management", "zendesk", "ticket escalation", "l2 support", "operations", "inventory", "logistics",
    ],
    industryTags: ["operations", "operations manager", "customer success"],
  },
  {
    domain: "sales_bd",
    titleKeywords: [
      "sales", "account executive", "business development", "sales representative",
      "branch sales", "loan officer", "relationship manager", "sales associate", "telemarketer",
    ],
    skillKeywords: [
      "b2b sales", "cold calling", "prospecting", "account management", "negotiation",
      "crm", "salesforce", "hubspot", "quota", "client acquisition", "retail sales",
    ],
    industryTags: ["sales", "business development", "retail"],
  },
  {
    domain: "healthcare",
    titleKeywords: [
      "nurse", "registered nurse", "pharmacist", "medical", "clinical", "healthcare",
      "caregiver", "medtech", "medical technologist", "physical therapist", "clinic",
    ],
    skillKeywords: [
      "patient care", "vital signs", "triage", "prc license", "bls", "acls",
      "electronic medical records", "emr", "phlebotomy", "medication administration",
    ],
    industryTags: ["healthcare", "medical", "hospital", "clinic"],
  },
  {
    domain: "hospitality_service",
    titleKeywords: [
      "hospitality", "hotel", "front desk", "receptionist", "barista", "server",
      "chef", "cook", "housekeeping", "concierge", "f&b", "food and beverage", "tourism",
    ],
    skillKeywords: [
      "guest relations", "front office", "pos", "food safety", "haccp",
      "reservation", "banquet", "table service", "housekeeping", "hospitality",
    ],
    industryTags: ["hospitality", "food & beverage", "hotel", "tourism"],
  },
];

/**
 * Cross-domain relatedness matrix (0.0 = completely unrelated, 1.0 = exact same domain).
 * Notice: Technical Engineering domains vs. HR / Accounting / Marketing have 0.0 relatedness.
 */
const DOMAIN_RELATEDNESS: Record<RoleDomain, Partial<Record<RoleDomain, number>>> = {
  software_engineering: {
    software_engineering: 1.0,
    data_ai: 0.72,
    qa_testing: 0.68,
    devops_cloud: 0.65,
    product_design: 0.42,
    customer_ops: 0.25,
    hr_payroll: 0.0,
    finance_accounting: 0.0,
    marketing_growth: 0.0,
  },
  devops_cloud: {
    devops_cloud: 1.0,
    software_engineering: 0.65,
    data_ai: 0.6,
    qa_testing: 0.55,
    customer_ops: 0.25,
    product_design: 0.15,
    hr_payroll: 0.0,
    finance_accounting: 0.0,
    marketing_growth: 0.0,
  },
  qa_testing: {
    qa_testing: 1.0,
    software_engineering: 0.68,
    devops_cloud: 0.55,
    data_ai: 0.45,
    product_design: 0.35,
    customer_ops: 0.35,
    hr_payroll: 0.0,
    finance_accounting: 0.0,
    marketing_growth: 0.0,
  },
  data_ai: {
    data_ai: 1.0,
    software_engineering: 0.72,
    devops_cloud: 0.6,
    qa_testing: 0.45,
    product_design: 0.25,
    customer_ops: 0.2,
    hr_payroll: 0.0,
    finance_accounting: 0.1,
    marketing_growth: 0.1,
  },
  product_design: {
    product_design: 1.0,
    software_engineering: 0.42,
    marketing_growth: 0.4,
    qa_testing: 0.3,
    customer_ops: 0.25,
    data_ai: 0.2,
    devops_cloud: 0.1,
    hr_payroll: 0.0,
    finance_accounting: 0.0,
  },
  hr_payroll: {
    hr_payroll: 1.0,
    finance_accounting: 0.38,
    customer_ops: 0.35,
    marketing_growth: 0.15,
    software_engineering: 0.0,
    devops_cloud: 0.0,
    qa_testing: 0.0,
    data_ai: 0.0,
    product_design: 0.0,
  },
  finance_accounting: {
    finance_accounting: 1.0,
    hr_payroll: 0.38,
    customer_ops: 0.2,
    data_ai: 0.1,
    marketing_growth: 0.1,
    software_engineering: 0.0,
    devops_cloud: 0.0,
    qa_testing: 0.0,
    product_design: 0.0,
  },
  marketing_growth: {
    marketing_growth: 1.0,
    product_design: 0.4,
    customer_ops: 0.35,
    hr_payroll: 0.15,
    finance_accounting: 0.1,
    software_engineering: 0.0,
    devops_cloud: 0.0,
    qa_testing: 0.0,
    data_ai: 0.05,
  },
  customer_ops: {
    customer_ops: 1.0,
    hr_payroll: 0.35,
    marketing_growth: 0.35,
    sales_bd: 0.45,
    hospitality_service: 0.35,
    qa_testing: 0.35,
    software_engineering: 0.22,
    product_design: 0.25,
    devops_cloud: 0.2,
    data_ai: 0.2,
    finance_accounting: 0.2,
  },
  sales_bd: {
    sales_bd: 1.0,
    marketing_growth: 0.55,
    customer_ops: 0.45,
    hospitality_service: 0.3,
    finance_accounting: 0.2,
    hr_payroll: 0.15,
  },
  healthcare: {
    healthcare: 1.0,
    customer_ops: 0.25,
    hospitality_service: 0.2,
  },
  hospitality_service: {
    hospitality_service: 1.0,
    customer_ops: 0.45,
    sales_bd: 0.3,
    healthcare: 0.2,
  },
  general: {
    general: 0.6,
  },
};

export function clampScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(100, Math.round(score)));
}

function normalizeText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim();
}

const PII_OBJECT_KEYS = new Set([
  "pdf_url",
  "id",
  "candidate_id",
  "personal_info",
  "contact",
  "fullName",
  "full_name",
  "first_name",
  "last_name",
  "name",
  "email",
  "phone",
  "phone_number",
  "location",
  "address",
  "street_address",
  "linkedin",
  "html",
  "ats_text",
]);

export function collectPiiValues(resume: CanonicalResumeInput): string[] {
  const values: string[] = [];
  const inp = resume.input_data as Record<string, unknown> | null | undefined;
  const gen = resume.generated_content as Record<string, unknown> | null | undefined;

  const pushIfStr = (v: unknown) => {
    if (typeof v === "string" && v.trim().length >= 3) {
      values.push(v.trim());
    }
  };

  if (inp) {
    pushIfStr(inp.fullName);
    pushIfStr(inp.full_name);
    pushIfStr(inp.email);
    pushIfStr(inp.phone);
    pushIfStr(inp.location);
    pushIfStr(inp.address);
    const pi = inp.personal_info as Record<string, unknown> | undefined;
    if (pi && typeof pi === "object") {
      pushIfStr(pi.full_name);
      pushIfStr(pi.fullName);
      pushIfStr(pi.email);
      pushIfStr(pi.phone);
      pushIfStr(pi.location);
      pushIfStr(pi.address);
    }
    const ext = inp.extracted_raw as Record<string, unknown> | undefined;
    if (ext && typeof ext === "object") {
      pushIfStr(ext.name);
      const c = ext.contact as Record<string, unknown> | undefined;
      if (c && typeof c === "object") {
        pushIfStr(c.email);
        pushIfStr(c.phone);
        pushIfStr(c.location);
      }
    }
  }

  if (gen) {
    const ext = gen.extracted_raw as Record<string, unknown> | undefined;
    if (ext && typeof ext === "object") {
      pushIfStr(ext.name);
    }
  }

  return Array.from(new Set(values));
}

export function stripPiiFromText(text: string, knownPii: string[] = []): string {
  if (!text) return "";
  let cleaned = text
    // Strip email addresses
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " ")
    // Strip phone numbers (international/local patterns)
    .replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{3,4}/g, (match) => {
      // Preserve 4-digit years (e.g. 2019, 2024) and date ranges
      const digits = match.replace(/\D/g, "");
      if (digits.length === 4 && /^(19|20)\d{2}$/.test(digits)) return match;
      return digits.length >= 7 ? " " : match;
    })
    // Strip LinkedIn/GitHub/personal URLs
    .replace(/https?:\/\/\S+/gi, " ");

  for (const pii of knownPii) {
    const trimmed = pii.trim();
    if (trimmed.length < 3) continue;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    cleaned = cleaned.replace(new RegExp(escaped, "gi"), " ");
  }

  return cleaned.replace(/[ \t]{2,}/g, " ").trim();
}

function collectStrings(value: unknown, bucket: string[], depth = 0): void {
  if (depth > 5 || value == null) return;
  if (typeof value === "string") {
    const normalized = normalizeText(value);
    if (normalized) bucket.push(normalized);
    return;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    bucket.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectStrings(entry, bucket, depth + 1);
    }
    return;
  }
  if (typeof value === "object") {
    for (const [k, entry] of Object.entries(value as Record<string, unknown>)) {
      if (PII_OBJECT_KEYS.has(k)) continue;
      collectStrings(entry, bucket, depth + 1);
    }
  }
}

export function extractResumeFullText(
  resume: CanonicalResumeInput | string | null | undefined
): string {
  if (!resume) return "";
  if (typeof resume === "string") return stripPiiFromText(resume.trim());

  const knownPii = collectPiiValues(resume);
  const pieces: string[] = [];
  if (resume.title) pieces.push(resume.title);

  const gen = resume.generated_content as Record<string, unknown> | null | undefined;
  const aiSections =
    gen && typeof gen.ai_sections === "object" && gen.ai_sections !== null
      ? (gen.ai_sections as Record<string, unknown>)
      : null;

  if (aiSections && Object.keys(aiSections).length > 0) {
    collectStrings(aiSections, pieces);
  } else {
    if (resume.content_text) pieces.push(stripPiiFromText(resume.content_text, knownPii));
    collectStrings(resume.generated_content, pieces);
    collectStrings(resume.input_data, pieces);
  }

  return stripPiiFromText(Array.from(new Set(pieces)).join("\n").trim(), knownPii);
}

export function extractAnonymizedResumeSections(
  resume: CanonicalResumeInput | string | null | undefined
): AnonymizedResumeSections {
  const fullText = extractResumeFullText(resume);
  if (!resume || typeof resume === "string") {
    const lines = fullText.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    return {
      credentialTitle: null,
      summary: lines.slice(0, 3).join(" "),
      pastRoles: [],
      actualResponsibilities: lines,
      skills: [],
      education: [],
      academicAchievements: [],
      certifications: [],
      anonymizedFullText: fullText,
    };
  }

  const knownPii = collectPiiValues(resume);
  const gen = (resume.generated_content ?? {}) as Record<string, unknown>;
  const aiSections = (gen.ai_sections && typeof gen.ai_sections === "object"
    ? gen.ai_sections
    : gen) as Record<string, unknown>;
  const inp = (resume.input_data ?? {}) as Record<string, unknown>;

  const credentialTitle =
    typeof inp.credentialTitle === "string" && inp.credentialTitle.trim()
      ? stripPiiFromText(inp.credentialTitle.trim(), knownPii)
      : null;

  const summary = stripPiiFromText(
    typeof aiSections.professionalSummary === "string"
      ? aiSections.professionalSummary
      : typeof inp.summary === "string"
        ? inp.summary
        : "",
    knownPii
  );

  const pastRoles: AnonymizedResumeSections["pastRoles"] = [];
  const rawExp = Array.isArray(aiSections.experience)
    ? aiSections.experience
    : Array.isArray(inp.experience)
      ? inp.experience
      : Array.isArray(inp.experienceEntries)
        ? inp.experienceEntries
        : [];

  for (const item of rawExp) {
    if (item && typeof item === "object") {
      const e = item as Record<string, unknown>;
      const title = stripPiiFromText(String(e.title ?? ""), knownPii);
      const company = stripPiiFromText(String(e.company ?? ""), knownPii);
      const dateRange = stripPiiFromText(String(e.dateRange ?? ""), knownPii);
      const bullets = Array.isArray(e.bullets)
        ? e.bullets.map((b) => stripPiiFromText(String(b ?? ""), knownPii)).filter(Boolean)
        : typeof e.duties === "string"
          ? e.duties.split(/\n+/).map((b) => stripPiiFromText(b, knownPii)).filter(Boolean)
          : [];
      if (title || company || bullets.length > 0) {
        pastRoles.push({ title, company, dateRange, bullets });
      }
    }
  }

  // Also include OJT / internship & capstone if present in fresh-grad input_data
  if (inp.isFreshGraduate && inp.ojt && typeof inp.ojt === "object") {
    const ojt = inp.ojt as Record<string, unknown>;
    const ojtTitle = stripPiiFromText(String(ojt.role ?? "OJT / Intern"), knownPii);
    const ojtCompany = stripPiiFromText(String(ojt.company ?? ""), knownPii);
    const ojtDates = stripPiiFromText(String(ojt.dateRange ?? ""), knownPii);
    const ojtBullets = typeof ojt.tasks === "string"
      ? ojt.tasks.split(/\n+/).map((b) => stripPiiFromText(b, knownPii)).filter(Boolean)
      : [];
    if (ojtTitle || ojtCompany || ojtBullets.length > 0) {
      pastRoles.push({ title: ojtTitle, company: ojtCompany, dateRange: ojtDates, bullets: ojtBullets });
    }
  }

  const actualResponsibilities: string[] = [];
  for (const role of pastRoles) {
    for (const b of role.bullets) actualResponsibilities.push(b);
  }
  if (actualResponsibilities.length === 0 && typeof inp.experience === "string") {
    for (const line of inp.experience.split(/\n+/)) {
      const c = stripPiiFromText(line, knownPii);
      if (c) actualResponsibilities.push(c);
    }
  }
  if (inp.capstone && typeof inp.capstone === "object") {
    const cap = inp.capstone as Record<string, unknown>;
    const capText = [cap.title, cap.role, cap.deliverables]
      .filter((x) => typeof x === "string" && x.trim())
      .map((x) => stripPiiFromText(String(x), knownPii))
      .join(" — ");
    if (capText) actualResponsibilities.push(capText);
  }
  if (actualResponsibilities.length === 0 && fullText) {
    for (const line of fullText.split(/[.\n]+/)) {
      const c = line.trim();
      if (c.length >= 15) actualResponsibilities.push(c);
    }
  }

  const skills = extractResumeSkillsList(resume).map((s) => stripPiiFromText(s, knownPii)).filter(Boolean);

  const education: string[] = [];
  const rawEdu = Array.isArray(aiSections.education)
    ? aiSections.education
    : Array.isArray(inp.education)
      ? inp.education
      : [];
  for (const item of rawEdu) {
    if (typeof item === "string" && item.trim()) {
      education.push(stripPiiFromText(item, knownPii));
    } else if (item && typeof item === "object") {
      const e = item as Record<string, unknown>;
      const line = [e.degree, e.institution, e.graduationYear, e.honors]
        .filter((x) => typeof x === "string" && x.trim())
        .map((x) => stripPiiFromText(String(x), knownPii))
        .join(" | ");
      if (line) education.push(line);
    }
  }
  if (education.length === 0 && typeof inp.education === "string") {
    for (const line of inp.education.split(/\n+/)) {
      const c = stripPiiFromText(line, knownPii);
      if (c) education.push(c);
    }
  }

  const academicAchievements: string[] = [];
  if (typeof inp.academicAchievements === "string" && inp.academicAchievements.trim()) {
    for (const line of inp.academicAchievements.split(/[\n,;]+/)) {
      const c = stripPiiFromText(line, knownPii);
      if (c) academicAchievements.push(c);
    }
  } else if (Array.isArray(aiSections.academicAchievements)) {
    for (const a of aiSections.academicAchievements) {
      if (typeof a === "string" && a.trim()) academicAchievements.push(stripPiiFromText(a, knownPii));
    }
  }

  const certifications: string[] = [];
  const rawCerts = Array.isArray(aiSections.certifications)
    ? aiSections.certifications
    : Array.isArray(inp.certifications)
      ? inp.certifications
      : typeof inp.certifications === "string"
        ? inp.certifications.split(/[,;\n]+/)
        : [];
  for (const c of rawCerts) {
    if (typeof c === "string" && c.trim()) {
      certifications.push(stripPiiFromText(c, knownPii));
    }
  }

  return {
    credentialTitle,
    summary,
    pastRoles,
    actualResponsibilities,
    skills,
    education,
    academicAchievements,
    certifications,
    anonymizedFullText: fullText,
  };
}

export function extractResumeSkillsList(
  resume: CanonicalResumeInput | string | null | undefined
): string[] {
  if (!resume || typeof resume === "string") return [];
  const skills: string[] = [];

  const addFromValue = (val: unknown) => {
    if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === "string" && item.trim()) skills.push(item.trim());
      }
    } else if (typeof val === "string" && val.trim()) {
      for (const part of val.split(/[,;\n|•]+/)) {
        const cleaned = part.trim();
        if (cleaned) skills.push(cleaned);
      }
    }
  };

  if (resume.generated_content && typeof resume.generated_content === "object") {
    const gen = resume.generated_content as Record<string, unknown>;
    addFromValue(gen.skills);
    addFromValue(gen.matchedKeywords);
    if (gen.ai_sections && typeof gen.ai_sections === "object") {
      addFromValue((gen.ai_sections as Record<string, unknown>).skills);
    }
  }
  if (resume.input_data && typeof resume.input_data === "object") {
    const input = resume.input_data as Record<string, unknown>;
    addFromValue(input.skills);
    addFromValue(input.rawSkills);
    if (input.extracted_raw && typeof input.extracted_raw === "object") {
      addFromValue((input.extracted_raw as Record<string, unknown>).rawSkills);
    }
  }

  return Array.from(new Set(skills));
}

export function extractResumeTitlesAndHeadline(
  resume: CanonicalResumeInput | string | null | undefined,
  fullText: string
): string {
  if (!resume) return "";
  if (typeof resume === "string") {
    return resume.split(/\n+/).slice(0, 6).join(" ");
  }

  const parts: string[] = [];
  if (resume.title) parts.push(resume.title);

  const gen = resume.generated_content as Record<string, unknown> | null | undefined;
  const aiSec =
    gen && typeof gen.ai_sections === "object" && gen.ai_sections !== null
      ? (gen.ai_sections as Record<string, unknown>)
      : gen;
  if (aiSec) {
    if (typeof aiSec.professionalSummary === "string") parts.push(aiSec.professionalSummary);
    if (typeof aiSec.summary === "string") parts.push(aiSec.summary);
    if (Array.isArray(aiSec.experience)) {
      for (const exp of aiSec.experience) {
        if (exp && typeof exp === "object") {
          const title = (exp as Record<string, unknown>).title;
          if (typeof title === "string") parts.push(title);
        }
      }
    }
  }

  const inp = resume.input_data as Record<string, unknown> | null | undefined;
  if (inp) {
    if (typeof inp.summary === "string") parts.push(inp.summary);
    if (typeof inp.rawSummary === "string") parts.push(inp.rawSummary);
    if (typeof inp.experience === "string") {
      parts.push(inp.experience.split(/\n+/).slice(0, 6).join(" "));
    }
  }

  if (parts.length === 0 && fullText) {
    parts.push(fullText.split(/\n+/).slice(0, 6).join(" "));
  }

  return parts.join(" ");
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsTerm(haystackLower: string, term: string): boolean {
  const normalizedTerm = term.toLowerCase().replace(/\s+/g, " ").trim();
  if (!normalizedTerm) return false;

  // Short terms (<= 3 chars like "it", "hr", "qa", "js", "ts", "r", "cpa") MUST match on word boundaries
  if (normalizedTerm.length <= 4 && /^[a-z0-9]+$/.test(normalizedTerm)) {
    const regex = new RegExp(`\\b${escapeRegExp(normalizedTerm)}\\b`, "i");
    return regex.test(haystackLower);
  }

  // Terms with special punctuation like next.js, node.js, c++, c#, ci/cd
  if (/[^a-z0-9\s]/.test(normalizedTerm)) {
    if (haystackLower.includes(normalizedTerm)) return true;
    // Also check stripped dot/hyphen form (e.g. "Next.js" vs "Nextjs" or "Next js")
    const dotSpace = normalizedTerm.replace(/[.-]/g, " ");
    const dotRemoved = normalizedTerm.replace(/[.-]/g, "");
    return haystackLower.includes(dotSpace) || haystackLower.includes(dotRemoved);
  }

  const regex = new RegExp(`\\b${escapeRegExp(normalizedTerm)}\\b`, "i");
  return regex.test(haystackLower);
}

/**
 * Classifies a job into its primary RoleDomain using job title, category, industry, and required_skills.
 */
export function classifyJobDomain(job: CanonicalJobInput): RoleDomain {
  const titleLower = (job.title ?? "").toLowerCase();
  const categoryLower = (job.job_category ?? "").toLowerCase();
  const industryLower = (job.industry ?? "").toLowerCase();
  const skillsLower = (job.required_skills ?? []).map((s) => s.toLowerCase()).join(" | ");

  let bestDomain: RoleDomain = "general";
  let bestScore = 0;

  for (const sig of DOMAIN_SIGNATURES) {
    let score = 0;

    for (const kw of sig.titleKeywords) {
      if (containsTerm(titleLower, kw)) {
        score += 6;
      }
      if (categoryLower && containsTerm(categoryLower, kw)) {
        score += 5;
      }
    }

    for (const tag of sig.industryTags) {
      if (categoryLower === tag || industryLower === tag) {
        score += 6;
      }
    }

    for (const sk of sig.skillKeywords) {
      if (containsTerm(skillsLower, sk)) {
        score += 2.5;
      }
      if (containsTerm(titleLower, sk)) {
        score += 3;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestDomain = sig.domain;
    }
  }

  return bestScore >= 3 ? bestDomain : "general";
}

/**
 * Classifies a resume into its primary RoleDomain (and secondary domain scores)
 * based on headline/titles, skills, and body text.
 */
export function classifyResumeDomain(
  resume: CanonicalResumeInput | string | null | undefined,
  fullText: string
): { primary: RoleDomain; domainScores: Record<RoleDomain, number> } {
  const headlineAndTitles = extractResumeTitlesAndHeadline(resume, fullText).toLowerCase();
  const explicitSkills = extractResumeSkillsList(resume).join(" | ").toLowerCase();
  const bodyLower = fullText.toLowerCase();

  const domainScores: Record<RoleDomain, number> = {
    software_engineering: 0,
    devops_cloud: 0,
    qa_testing: 0,
    data_ai: 0,
    product_design: 0,
    hr_payroll: 0,
    finance_accounting: 0,
    marketing_growth: 0,
    customer_ops: 0,
    sales_bd: 0,
    healthcare: 0,
    hospitality_service: 0,
    general: 0,
  };

  for (const sig of DOMAIN_SIGNATURES) {
    let score = 0;

    for (const kw of sig.titleKeywords) {
      if (containsTerm(headlineAndTitles, kw)) {
        score += 6;
      } else if (containsTerm(bodyLower, kw)) {
        score += 2;
      }
    }

    for (const sk of sig.skillKeywords) {
      if (explicitSkills && containsTerm(explicitSkills, sk)) {
        score += 3.5;
      } else if (containsTerm(bodyLower, sk)) {
        score += 2;
      }
    }

    domainScores[sig.domain] = score;
  }

  let primary: RoleDomain = "general";
  let maxScore = 0;
  for (const [dom, sc] of Object.entries(domainScores) as Array<[RoleDomain, number]>) {
    if (sc > maxScore) {
      maxScore = sc;
      primary = dom;
    }
  }

  return {
    primary: maxScore >= 4 ? primary : "general",
    domainScores,
  };
}

/**
 * Evaluates a single required skill against resume text & explicit skills list.
 * Returns 1.0 for direct/strong synonym match, 0.5 for partial/related token match, 0.0 for missing.
 */
export function matchSingleSkill(
  resumeLower: string,
  explicitSkillsLower: string,
  skill: string
): number {
  const normalizedSkill = skill.toLowerCase().replace(/\s+/g, " ").trim();
  if (!normalizedSkill) return 0;

  // 1. Direct match in explicit skills or resume text
  if (
    (explicitSkillsLower && containsTerm(explicitSkillsLower, normalizedSkill)) ||
    containsTerm(resumeLower, normalizedSkill)
  ) {
    return 1.0;
  }

  // 2. Synonym group lookup
  const directSynonyms = SKILL_SYNONYMS[normalizedSkill];
  if (directSynonyms) {
    for (const syn of directSynonyms) {
      if (
        (explicitSkillsLower && containsTerm(explicitSkillsLower, syn)) ||
        containsTerm(resumeLower, syn)
      ) {
        return 0.92;
      }
    }
  }

  for (const [canonical, variants] of Object.entries(SKILL_SYNONYMS)) {
    const allForms = [canonical, ...variants];
    if (allForms.includes(normalizedSkill)) {
      if (
        allForms.some(
          (form) =>
            (explicitSkillsLower && containsTerm(explicitSkillsLower, form)) ||
            containsTerm(resumeLower, form)
        )
      ) {
        return 0.9;
      }
    }
  }

  // 3. Multi-word compound skill decomposition (e.g. "Xero / QuickBooks", "RAG & Embeddings", "SSS PhilHealth Pag-IBIG")
  const subParts = normalizedSkill
    .split(/[/,&+]|\band\b/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2);
  if (subParts.length >= 2) {
    const matchedSubParts = subParts.filter(
      (part) =>
        (explicitSkillsLower && containsTerm(explicitSkillsLower, part)) ||
        containsTerm(resumeLower, part)
    );
    if (matchedSubParts.length > 0) {
      return Math.min(1.0, 0.6 + 0.4 * (matchedSubParts.length / subParts.length));
    }
  }

  // 4. Meaningful token overlap for multi-word skills (strictly excluding generic domain nouns)
  const genericSkillStopWords = new Set([
    ...STOP_WORDS,
    "compliance", "management", "operations", "reporting", "strategy",
    "system", "systems", "testing", "design", "development", "basic",
    "basics", "pipeline", "pipelines", "api", "apis", "philippine",
  ]);
  const tokens = normalizedSkill
    .replace(/[^a-z0-9+#.-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !genericSkillStopWords.has(t));

  if (tokens.length >= 2) {
    const matchedTokens = tokens.filter((t) => containsTerm(resumeLower, t));
    if (matchedTokens.length === tokens.length) return 0.85;
    if (matchedTokens.length / tokens.length >= 0.5) return 0.45;
  }

  return 0;
}

function extractSignificantTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[.-]+|[.-]+$/g, "").trim())
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function parseDateEndpointToMonthIndex(
  token: string,
  now: Date
): number | null {
  const cleaned = token.trim().toLowerCase();
  if (!cleaned) return null;

  if (/^(present|current|now|ongoing|date)$/.test(cleaned)) {
    return now.getFullYear() * 12 + now.getMonth();
  }

  // Month name + year, e.g. "Aug 2019", "September 2023", "Jan. 2021"
  const monthNameMatch = cleaned.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s*,?\s*((?:19|20)\d{2})\b/i
  );
  if (monthNameMatch) {
    const month = MONTH_NAME_MAP[monthNameMatch[1].toLowerCase()];
    const year = Number.parseInt(monthNameMatch[2], 10);
    if (month !== undefined && year >= 1960 && year <= now.getFullYear() + 1) {
      return year * 12 + month;
    }
  }

  // Numeric MM/YYYY or YYYY-MM, e.g. "08/2019" or "2019-08"
  const mmYyyyMatch = cleaned.match(/\b(0?[1-9]|1[0-2])[/-]((?:19|20)\d{2})\b/);
  if (mmYyyyMatch) {
    const month = Number.parseInt(mmYyyyMatch[1], 10) - 1;
    const year = Number.parseInt(mmYyyyMatch[2], 10);
    if (year >= 1960 && year <= now.getFullYear() + 1) {
      return year * 12 + month;
    }
  }

  const yyyyMmMatch = cleaned.match(/\b((?:19|20)\d{2})[/-](0?[1-9]|1[0-2])\b/);
  if (yyyyMmMatch) {
    const year = Number.parseInt(yyyyMmMatch[1], 10);
    const month = Number.parseInt(yyyyMmMatch[2], 10) - 1;
    if (year >= 1960 && year <= now.getFullYear() + 1) {
      return year * 12 + month;
    }
  }

  // Bare 4-digit year, e.g. "2020"
  const yearOnlyMatch = cleaned.match(/\b((?:19|20)\d{2})\b/);
  if (yearOnlyMatch) {
    const year = Number.parseInt(yearOnlyMatch[1], 10);
    if (year >= 1960 && year <= now.getFullYear() + 1) {
      return year * 12;
    }
  }

  return null;
}

const DATE_ENDPOINT_PATTERN =
  "(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?\\s*,?\\s*(?:19|20)\\d{2}|(?:0?[1-9]|1[0-2])[/-](?:19|20)\\d{2}|(?:19|20)\\d{2}[/-](?:0?[1-9]|1[0-2])|(?:19|20)\\d{2})";
const DATE_RANGE_REGEX = new RegExp(
  `(${DATE_ENDPOINT_PATTERN})\\s*(?:-|–|—|\\bto\\b)\\s*(present|current|now|ongoing|${DATE_ENDPOINT_PATTERN})`,
  "gi"
);

function extractMergedDateRangeYears(texts: string[], now: Date): number {
  const intervals: Array<[number, number]> = [];
  const maxMonthIndex = now.getFullYear() * 12 + now.getMonth();

  for (const text of texts) {
    if (!text) continue;
    DATE_RANGE_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = DATE_RANGE_REGEX.exec(text)) !== null) {
      const start = parseDateEndpointToMonthIndex(match[1], now);
      const rawEnd = parseDateEndpointToMonthIndex(match[2], now);
      if (start === null || rawEnd === null) continue;
      const end = Math.min(rawEnd, maxMonthIndex);
      if (end < start) continue;
      // Same-year bare range (e.g. "2022 - 2022") counts as at least 6 months
      const normalizedEnd = end === start ? start + 6 : end;
      intervals.push([start, normalizedEnd]);
    }
  }

  if (intervals.length === 0) return 0;

  // Sort by start month and merge overlapping or contiguous intervals
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of intervals) {
    if (merged.length === 0 || start > merged[merged.length - 1][1]) {
      merged.push([start, end]);
    } else {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], end);
    }
  }

  const totalMonths = merged.reduce(
    (sum, [start, end]) => sum + Math.max(1, end - start),
    0
  );
  return Math.min(40, Math.round((totalMonths / 12) * 10) / 10);
}

export function estimateYearsOfExperience(
  resume: CanonicalResumeInput | string | null | undefined,
  fullText?: string
): number | null {
  if (
    resume &&
    typeof resume === "object" &&
    typeof resume.total_years_experience === "number" &&
    Number.isFinite(resume.total_years_experience) &&
    resume.total_years_experience > 0
  ) {
    return resume.total_years_experience;
  }

  const resolvedFullText = fullText ?? extractResumeFullText(resume);
  const now = new Date();

  const explicitMatches = Array.from(
    resolvedFullText.matchAll(/(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)(?:\s+of\s+experience)?/gi)
  )
    .map((m) => Number.parseFloat(m[1]))
    .filter((v) => Number.isFinite(v) && v >= 0 && v <= 45);

  const maxExplicit: number | null =
    explicitMatches.length > 0 ? Math.round(Math.max(...explicitMatches) * 10) / 10 : null;

  // Prefer structured work history date ranges to avoid counting education dates;
  // fall back to full resume text when structured roles have no date ranges.
  const sections = extractAnonymizedResumeSections(resume);
  const roleDateTexts = sections.pastRoles
    .filter((r) => !NON_FORMAL_ROLE_TITLE.test(`${r.title} ${r.company}`))
    .map((r) => r.dateRange)
    .filter((d) => typeof d === "string" && d.trim().length > 0);

  const rangeTotal =
    roleDateTexts.length > 0
      ? extractMergedDateRangeYears(roleDateTexts, now)
      : extractMergedDateRangeYears([stripNonEmploymentBlocks(resolvedFullText, { includeEducation: true })], now);

  if (maxExplicit !== null && rangeTotal > 0) {
    return Math.max(maxExplicit, Math.min(30, rangeTotal));
  }
  if (maxExplicit !== null) return maxExplicit;
  if (rangeTotal > 0) return Math.min(30, rangeTotal);

  // Fallback: only infer years from undated entries if dated formal employment exists
  if (resume && typeof resume === "object" && hasDatedFormalEmployment(resume, resolvedFullText)) {
    const genExp = (resume.generated_content as Record<string, unknown> | null)?.experience;
    if (Array.isArray(genExp) && genExp.length > 0) {
      return Math.min(8, genExp.length * 2 + 1);
    }
  }

  return null;
}

function estimateRequiredYears(job: CanonicalJobInput): number {
  // Only treat min_experience === 0 as explicitly entry-level when the job title is intern/junior/entry;
  // otherwise 0 is the DB column default and should fall back to requirements/title heuristics.
  const titleRank = detectSeniorityRank(job.title ?? "");
  if (
    typeof job.min_experience === "number" &&
    Number.isFinite(job.min_experience) &&
    (job.min_experience > 0 || (job.min_experience === 0 && (titleRank === 0 || titleRank === 1)))
  ) {
    return job.min_experience;
  }
  const jobText = `${job.title ?? ""} ${job.requirements ?? ""} ${job.description ?? ""}`;
  const matches = Array.from(jobText.matchAll(/(\d+)\s*\+?\s*(?:-\s*\d+\s*)?(?:years?|yrs?)/gi))
    .map((m) => Number.parseInt(m[1], 10))
    .filter((v) => Number.isFinite(v) && v >= 0 && v <= 20);
  if (matches.length > 0) {
    return Math.min(...matches);
  }
  if (/\b(lead|principal|director|head of|vp|chief)\b/i.test(job.title)) return 7;
  if (/\bsenior\b|\bsr\.?\b/i.test(job.title)) return 5;
  if (/\b(intern|internship|ojt|trainee|fresh grad(?:uate)?)\b/i.test(job.title)) return 0;
  if (/\b(junior|jr\.?|entry[- ]level)\b/i.test(job.title)) return 1;
  return 2;
}

function detectDegreeLevel(text: string): string | null {
  const normalized = text.toLowerCase();
  if (/\b(ph\.?d\.?|doctorate|doctor of philosophy)\b/i.test(normalized)) return "phd";
  if (/\b(master|m\.?s\.?|m\.?a\.?|mba|msc|meng)\b/i.test(normalized)) return "master";
  if (/\b(bachelor|b\.?s\.?|b\.?a\.?|bs\b|ba\b|bsc|beng|b\.s|b\.a|bsit|bscs|bsba|bsa)\b/i.test(normalized)) return "bachelor";
  if (/\b(associate|a\.?s\.?|aa\b|aas\b|diploma)\b/i.test(normalized)) return "associate";
  return null;
}

function computeEducationSubScore(
  resumeFullText: string,
  educationEntries: string[],
  job: CanonicalJobInput,
  domainAlignment: number
): number {
  const eduText = educationEntries.length > 0 ? educationEntries.join(" ") : resumeFullText;
  const jobText = `${job.title} ${job.requirements ?? ""} ${job.description ?? ""}`;
  const resumeDegree = detectDegreeLevel(eduText);
  const jobDegree = detectDegreeLevel(jobText);

  // Check if job requires specific professional license (e.g., CPA)
  const requiresCpa = /\bcpa\b|certified public accountant/i.test(job.title + " " + (job.requirements ?? ""));
  const hasCpa = /\bcpa\b|certified public accountant/i.test(resumeFullText);
  if (requiresCpa && !hasCpa) {
    return 15;
  }

  const hierarchy = ["associate", "bachelor", "master", "phd"];
  const fieldFactor = domainAlignment >= 0.7 ? 1.0 : domainAlignment >= 0.4 ? 0.75 : 0.3;

  // Do NOT silently default omitted degrees to "bachelor"
  if (!resumeDegree) {
    if (educationEntries.length > 0) {
      // Education entry exists (e.g. Senior High / Vocational / Coursework without degree keyword)
      const eduOverlap = computePhraseSentenceCosineSimilarity(eduText, jobText);
      const base = jobDegree ? 38 : 55;
      return clampScore((base + eduOverlap * 30) * fieldFactor);
    }
    return clampScore((jobDegree ? 25 : 45) * fieldFactor);
  }

  const resumeIdx = hierarchy.indexOf(resumeDegree);
  const jobIdx = jobDegree ? hierarchy.indexOf(jobDegree) : 1;

  const degreeRatio = resumeIdx >= jobIdx ? 1.0 : Math.max(0.45, 1 - (jobIdx - resumeIdx) * 0.25);
  const courseOverlap = computePhraseSentenceCosineSimilarity(eduText, jobText);
  const combined = degreeRatio * 0.8 + Math.min(1, courseOverlap * 2.2) * 0.2;

  return clampScore(combined * fieldFactor * 100);
}

/**
 * Computes TF-IDF weighted cosine similarity across unigrams + bigrams/trigrams (multi-word phrases)
 * and sentence-level overlap. Domain-agnostic across all industries.
 */
export function computePhraseSentenceCosineSimilarity(textA: string, textB: string): number {
  const buildFeatures = (raw: string): Map<string, number> => {
    const tokens = extractSignificantTokens(raw);
    const freq = new Map<string, number>();
    for (let i = 0; i < tokens.length; i++) {
      const t1 = tokens[i];
      freq.set(t1, (freq.get(t1) ?? 0) + 1);
      if (i + 1 < tokens.length) {
        const bigram = `${t1} ${tokens[i + 1]}`;
        freq.set(bigram, (freq.get(bigram) ?? 0) + 1.5);
      }
      if (i + 2 < tokens.length) {
        const trigram = `${t1} ${tokens[i + 1]} ${tokens[i + 2]}`;
        freq.set(trigram, (freq.get(trigram) ?? 0) + 2.0);
      }
    }
    return freq;
  };

  const vecA = buildFeatures(textA);
  const vecB = buildFeatures(textB);
  if (vecA.size === 0 || vecB.size === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (const [term, wA] of vecA.entries()) {
    // Sublinear TF-IDF-inspired weight: phrases (with spaces) carry higher specificity
    const idfBoost = term.includes(" ") ? 1.4 : 1.0;
    const weightedA = (1 + Math.log(wA)) * idfBoost;
    normA += weightedA * weightedA;
    const wB = vecB.get(term);
    if (wB !== undefined) {
      const weightedB = (1 + Math.log(wB)) * idfBoost;
      dot += weightedA * weightedB;
    }
  }

  for (const [term, wB] of vecB.entries()) {
    const idfBoost = term.includes(" ") ? 1.4 : 1.0;
    const weightedB = (1 + Math.log(wB)) * idfBoost;
    normB += weightedB * weightedB;
  }

  if (normA === 0 || normB === 0) return 0;
  return Math.max(0, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB))));
}

function computeSentenceBestMatchSimilarity(
  resumeSentences: string[],
  jobSentences: string[]
): number {
  if (resumeSentences.length === 0 || jobSentences.length === 0) return 0;
  const targetJobs = jobSentences.slice(0, 12);
  const sourceResumes = resumeSentences.slice(0, 20);

  let totalBest = 0;
  let count = 0;
  for (const jobSent of targetJobs) {
    if (extractSignificantTokens(jobSent).length < 2) continue;
    let best = 0;
    for (const resSent of sourceResumes) {
      const sim = computePhraseSentenceCosineSimilarity(resSent, jobSent);
      if (sim > best) best = sim;
    }
    totalBest += best;
    count++;
  }
  return count > 0 ? totalBest / count : 0;
}

function computeAchievementsAndCertsSubScore(
  sections: AnonymizedResumeSections,
  resumeFullText: string,
  job: CanonicalJobInput,
  domainAlignment: number
): number {
  const jobText = `${job.title} ${job.requirements ?? ""} ${job.description ?? ""} ${(job.required_skills ?? []).join(" ")}`.toLowerCase();
  const combinedAchievements = [
    ...sections.academicAchievements,
    ...sections.certifications,
  ].join(" | ");
  const searchPool = `${combinedAchievements} ${resumeFullText}`.toLowerCase();

  // Detect academic honors & awards
  const hasHonorSignals =
    /\b(cum laude|magna cum laude|summa cum laude|dean'?s list|dean'?s lister|latin honor|valedictorian|salutatorian|with honors|scholar|gpa|gwa)\b/i.test(
      searchPool
    );

  // Detect certifications, board/CSC eligibility, licenses & trainings
  const hasCertOrEligibility =
    sections.certifications.length > 0 ||
    /\b(certified|certificate|certification|license|licensed|prc|cpa|civil service|csc|eligibility|eligible|tesda|nc\s*ii|nc\s*iii|board passer|pmp|aws|comptia|shrm|bookkeeper|micb|bls|acls)\b/i.test(
      searchPool
    );

  // Check if job explicitly asks for a license/certification/eligibility
  const jobCertKeywords = [
    "cpa", "prc", "civil service", "csc", "licensed", "license",
    "certified", "certification", "tesda", "bls", "acls", "pmp", "aws", "shrm",
  ].filter((kw) => containsTerm(jobText, kw));

  if (jobCertKeywords.length > 0) {
    const matchedJobCerts = jobCertKeywords.filter((kw) => containsTerm(searchPool, kw));
    const certRatio = matchedJobCerts.length / jobCertKeywords.length;
    const honorBonus = hasHonorSignals ? 12 : 0;
    return clampScore((certRatio * 88 + honorBonus) * Math.max(0.35, domainAlignment));
  }

  // Job doesn't mandate a specific license; reward verified certs/eligibility & academic achievements
  let score = 45;
  if (hasCertOrEligibility) score += 28;
  if (hasHonorSignals) score += 22;
  if (sections.certifications.length >= 2) score += 5;

  const overlap = computePhraseSentenceCosineSimilarity(
    `${sections.certifications.join(" ")} ${sections.academicAchievements.join(" ")}`,
    jobText
  );
  score += Math.round(overlap * 25);

  return clampScore(score * (0.4 + 0.6 * domainAlignment));
}

/**
 * Numeric seniority tiers:
 * 0: Intern / Fresh Grad
 * 1: Junior / Entry
 * 2: Mid
 * 3: Senior
 * 4: Lead / Principal
 */
export type SeniorityTier = 0 | 1 | 2 | 3 | 4;

const NON_EMPLOYMENT_SECTION_HEADER =
  /^(?:[•\-*_=\s]*)(?:projects?|academic(?:\s+projects?|\s+achievements?|\s+background|\s+work)?|capstone(?:\s+projects?)?|thesis(?:\s+projects?)?|hackathons?(?:\s+&\s+competitions)?|competitions?|extracurricular(?:\s+activities)?|volunteer(?:ing)?|student\s+organizations?)(?:\s*[:\-_=\s]*)$/i;

const EDUCATION_SECTION_HEADER =
  /^(?:[•\-*_=\s]*)(?:education(?:al)?(?:\s+attainment|\s+background)?|academic\s+qualifications?)(?:\s*[:\-_=\s]*)$/i;

const FORMAL_RESUME_SECTION_HEADER =
  /^(?:[•\-*_=\s]*)(?:work\s+experiences?|professional\s+experiences?|relevant\s+experiences?|employment\s+history|career\s+history|experiences?|work\s+history|professional\s+summary|career\s+summary|executive\s+summary|summary|profile|technical\s+skills|core\s+competencies|skills|certifications?|licenses?)(?:\s*[:\-_=\s]*)$/i;

const INLINE_NON_EMPLOYMENT_LINE =
  /\b(?:projects?|capstone|hackathon|academic|thesis|coursework|student\s+org)\b/i;

const NON_FORMAL_ROLE_TITLE =
  /\b(intern|internship|ojt|trainee|capstone|thesis|hackathon|academic\s+project|student\s+project|volunteer)\b/i;

function stripNonEmploymentBlocks(
  text: string,
  options: { includeEducation?: boolean; stripInlineMentions?: boolean } = {}
): string {
  if (!text) return "";
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  let inNonEmploymentBlock = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (!inNonEmploymentBlock) kept.push("");
      continue;
    }

    if (
      NON_EMPLOYMENT_SECTION_HEADER.test(trimmed) ||
      (options.includeEducation && EDUCATION_SECTION_HEADER.test(trimmed))
    ) {
      inNonEmploymentBlock = true;
      continue;
    }

    if (
      FORMAL_RESUME_SECTION_HEADER.test(trimmed) ||
      (!options.includeEducation && EDUCATION_SECTION_HEADER.test(trimmed))
    ) {
      inNonEmploymentBlock = false;
      kept.push(line);
      continue;
    }

    if (inNonEmploymentBlock) continue;

    if (options.stripInlineMentions && INLINE_NON_EMPLOYMENT_LINE.test(trimmed)) {
      continue;
    }

    kept.push(line);
  }

  return kept.join("\n").trim();
}

function hasDatedFormalEmployment(
  resume: CanonicalResumeInput | string | null | undefined,
  fullText: string
): boolean {
  if (
    resume &&
    typeof resume === "object" &&
    typeof resume.total_years_experience === "number" &&
    Number.isFinite(resume.total_years_experience) &&
    resume.total_years_experience > 0
  ) {
    return true;
  }

  const sections = extractAnonymizedResumeSections(resume);
  for (const role of sections.pastRoles) {
    const roleLabel = `${role.title} ${role.company}`.trim();
    if (NON_FORMAL_ROLE_TITLE.test(roleLabel)) continue;
    if (role.dateRange && DATE_RANGE_REGEX.test(role.dateRange)) {
      DATE_RANGE_REGEX.lastIndex = 0;
      return true;
    }
    DATE_RANGE_REGEX.lastIndex = 0;
  }

  const employmentOnlyText = stripNonEmploymentBlocks(fullText, {
    includeEducation: true,
    stripInlineMentions: true,
  });
  const lines = employmentOnlyText.split(/\r?\n/);
  let inExperienceSection = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (
      /^(?:[•\-*_=\s]*)(?:work\s+experiences?|professional\s+experiences?|relevant\s+experiences?|employment\s+history|career\s+history|experiences?|work\s+history)(?:\s*[:\-_=\s]*)$/i.test(
        trimmed
      )
    ) {
      inExperienceSection = true;
      continue;
    }
    if (
      FORMAL_RESUME_SECTION_HEADER.test(trimmed) ||
      EDUCATION_SECTION_HEADER.test(trimmed)
    ) {
      inExperienceSection = false;
      continue;
    }
    if (inExperienceSection && DATE_RANGE_REGEX.test(trimmed)) {
      DATE_RANGE_REGEX.lastIndex = 0;
      if (!NON_FORMAL_ROLE_TITLE.test(trimmed)) {
        return true;
      }
    }
    DATE_RANGE_REGEX.lastIndex = 0;
  }

  return false;
}

export function detectSeniorityRank(
  text: string,
  options: { hasFormalEmployment?: boolean } = {}
): SeniorityTier | null {
  const sanitized = stripNonEmploymentBlocks(text, {
    includeEducation: false,
    stripInlineMentions: options.hasFormalEmployment === false,
  });
  const lower = sanitized.toLowerCase();
  if (!lower.trim()) return null;
  if (
    /\b(lead|principal|tech lead|team lead|head of|director|vp|vice president|chief|cxo|cto|cfo|coo|manager|supervisor)\b/i.test(
      lower
    )
  ) {
    return 4;
  }
  if (/\b(senior|sr\.?|staff)\b/i.test(lower)) return 3;
  if (/\b(intern|internship|ojt|trainee|apprentice|fresh graduate|fresh grad)\b/i.test(lower)) {
    return 0;
  }
  if (/\b(junior|jr\.?|entry[- ]level)\b/i.test(lower)) return 1;
  if (/\b(mid[- ]level|intermediate|associate)\b/i.test(lower)) return 2;
  return null;
}

function detectJobLevelRank(targetJobLevel?: string | null): SeniorityTier | null {
  const level = (targetJobLevel ?? "").toLowerCase().trim();
  if (!level) return null;
  if (
    ["lead", "principal", "team_lead", "manager", "supervisor", "director", "executive", "vp", "cxo"].includes(
      level
    )
  ) {
    return 4;
  }
  if (["senior"].includes(level)) return 3;
  if (["staff", "mid", "intermediate", "associate"].includes(level)) return 2;
  if (["entry", "junior"].includes(level)) return 1;
  if (["intern", "internship", "ojt", "trainee", "fresh_grad", "fresh_graduate"].includes(level)) {
    return 0;
  }
  return null;
}

function yearsToSeniorityTier(years: number | null): SeniorityTier {
  // Explicit null/0 handling: never rely on truthy `if (years)` checks;
  // 0 or null formal years resolve to Tier 1 (Junior/Entry).
  if (years === null || !Number.isFinite(years) || years <= 0) return 1;
  if (years < 2) return 1;
  if (years < 5) return 2;
  if (years < 8) return 3;
  return 4;
}

export function normalizeJobSeniorityTier(
  job: CanonicalJobInput,
  requiredYears: number
): SeniorityTier {
  // Prioritize explicit seniority in the job title; fall back to target_job_level
  // (where Kayod's default "staff" means regular IC = Tier 2), employment_type, then requiredYears.
  const titleTier = detectSeniorityRank(job.title ?? "");
  const levelTier = detectJobLevelRank(job.target_job_level);
  const employmentTier = detectSeniorityRank(job.employment_type ?? "");
  if (titleTier !== null) return titleTier;
  if (levelTier !== null) return levelTier;
  if (employmentTier !== null) return employmentTier;
  if (typeof job.min_experience === "number" && Number.isFinite(job.min_experience) && job.min_experience >= 0) {
    return yearsToSeniorityTier(requiredYears);
  }
  return yearsToSeniorityTier(requiredYears);
}

export function normalizeCandidateSeniorityTier(
  resume: CanonicalResumeInput | string | null | undefined,
  fullText: string,
  candidateYears: number | null
): SeniorityTier {
  const isFreshGradResume =
    typeof resume === "object" &&
    resume !== null &&
    Boolean((resume.input_data as Record<string, unknown> | undefined)?.isFreshGraduate);

  const formalEmploymentExists = hasDatedFormalEmployment(resume, fullText);
  const isolatedHeaderText = stripNonEmploymentBlocks(
    typeof resume === "object" && resume
      ? `${resume.title ?? ""}\n${fullText.slice(0, 1600)}`
      : fullText.slice(0, 1600),
    {
      includeEducation: !formalEmploymentExists,
      stripInlineMentions: !formalEmploymentExists,
    }
  );
  const titleTier = detectSeniorityRank(isolatedHeaderText, {
    hasFormalEmployment: formalEmploymentExists,
  });

  const hasFormalYears =
    formalEmploymentExists &&
    candidateYears !== null &&
    Number.isFinite(candidateYears) &&
    candidateYears > 0;

  if (isFreshGradResume || titleTier === 0) {
    if (!hasFormalYears || (candidateYears !== null && candidateYears < 1)) {
      return 0;
    }
  }

  // Project-only / zero-formal-experience resumes (0 or null formal years) resolve explicitly to Tier 1
  if (!hasFormalYears) {
    return 1;
  }

  if (titleTier !== null) {
    return titleTier;
  }

  return yearsToSeniorityTier(candidateYears);
}

export function evaluateSeniorityFit(
  resume: CanonicalResumeInput | string | null | undefined,
  fullText: string,
  job: CanonicalJobInput,
  candidateYears: number | null,
  requiredYears: number
): {
  seniorityFit: SeniorityFitLabel;
  penaltyPoints: number;
  scoreDelta: number;
  candidateTier: SeniorityTier;
  jobTier: SeniorityTier;
  tierGap: number;
} {
  const jobTier = normalizeJobSeniorityTier(job, requiredYears);
  const candidateTier = normalizeCandidateSeniorityTier(resume, fullText, candidateYears);
  const tierGap = candidateTier - jobTier;

  const effectiveCandidateYears =
    candidateYears !== null && Number.isFinite(candidateYears) && candidateYears > 0
      ? candidateYears
      : 0;

  // Underqualified (tierGap < 0): -12 pts per tier below, plus up to -10 pts when candidateYears < jobMinYears
  if (tierGap < 0) {
    const tierPenalty = Math.abs(tierGap) * 12;
    const yearsGap = Math.max(0, requiredYears - effectiveCandidateYears);
    const yearsPenalty = yearsGap > 0 ? Math.min(10, Math.round(yearsGap * 2)) : 0;
    const totalPenalty = tierPenalty + yearsPenalty;
    return {
      seniorityFit: "Underqualified / Experience Gap",
      penaltyPoints: totalPenalty,
      scoreDelta: -totalPenalty,
      candidateTier,
      jobTier,
      tierGap,
    };
  }

  // Exact match (tierGap === 0): +5 point alignment boost
  if (tierGap === 0) {
    return {
      seniorityFit: "Aligned",
      penaltyPoints: -5,
      scoreDelta: 5,
      candidateTier,
      jobTier,
      tierGap,
    };
  }

  // Overqualified (tierGap > 0): lighter deduction (-5 pts per tier above, capped at -10)
  const overqualifiedPenalty = Math.min(10, tierGap * 5);
  return {
    seniorityFit: "Overqualified / Seniority Mismatch",
    penaltyPoints: overqualifiedPenalty,
    scoreDelta: -overqualifiedPenalty,
    candidateTier,
    jobTier,
    tierGap,
  };
}

/**
 * Calculates work setup & location compatibility (0 to 100).
 */
export function computeSetupAndLocationSubScore(
  job: CanonicalJobInput,
  resumeFullText: string,
  candidate?: CanonicalCandidateContext | null
): number {
  const jobSetup = (job.work_setup ?? "").toLowerCase().trim();
  const prefSetup = (candidate?.preferred_work_setup ?? "").toLowerCase().trim();

  let setupFit = 85;
  if (prefSetup && jobSetup) {
    if (prefSetup === jobSetup) {
      setupFit = 100;
    } else if (
      (prefSetup === "remote" && jobSetup === "wfh") ||
      (prefSetup === "wfh" && jobSetup === "remote")
    ) {
      setupFit = 100;
    } else if (jobSetup === "hybrid" || jobSetup === "remote" || jobSetup === "wfh") {
      setupFit = 85;
    } else {
      setupFit = 60;
    }
  } else if (jobSetup === "remote" || jobSetup === "wfh") {
    setupFit = 100;
  } else if (jobSetup === "hybrid") {
    setupFit = 92;
  }

  let locationFit = 80;
  if (jobSetup === "remote" || jobSetup === "wfh" || job.is_remote) {
    locationFit = 100;
  } else if (candidate?.city_id && job.city_id && String(candidate.city_id) === String(job.city_id)) {
    locationFit = 100;
  } else if (
    candidate?.province_id &&
    job.province_id &&
    String(candidate.province_id) === String(job.province_id)
  ) {
    locationFit = 90;
  } else if (job.location) {
    const resumeLower = resumeFullText.toLowerCase();
    const locParts = job.location
      .toLowerCase()
      .split(/[,/()-]+/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 3);
    if (locParts.some((part) => resumeLower.includes(part))) {
      locationFit = 95;
    } else if (!candidate?.city_id && !candidate?.province_id) {
      locationFit = 82;
    } else {
      locationFit = 55;
    }
  }

  return clampScore(setupFit * 0.55 + locationFit * 0.45);
}

/**
 * Compute domain alignment multiplier between resume and job (0.0 to 1.0).
 */
export function computeDomainAlignment(
  resumeDomain: RoleDomain,
  resumeDomainScores: Record<RoleDomain, number>,
  jobDomain: RoleDomain
): number {
  if (jobDomain === "general" || resumeDomain === "general") {
    return 0.65;
  }
  if (resumeDomain === jobDomain) {
    return 1.0;
  }

  const baseRelatedness = DOMAIN_RELATEDNESS[resumeDomain]?.[jobDomain] ?? 0.0;

  // Check if the candidate actually has strong secondary evidence in the job's domain
  const primaryScore = Math.max(1, resumeDomainScores[resumeDomain] ?? 1);
  const targetDomainScore = resumeDomainScores[jobDomain] ?? 0;
  const secondaryRatio = Math.min(1, targetDomainScore / Math.max(8, primaryScore * 0.75));

  return Math.max(baseRelatedness, secondaryRatio * 0.85);
}

function resolveMatchLevel(score: number): "High" | "Medium" | "Low" {
  if (score >= 75) return "High";
  if (score >= 50) return "Medium";
  return "Low";
}

function resolveCardColorHex(score: number): string {
  if (score >= 75) return "#10B981"; // emerald
  if (score >= 50) return "#F59E0B"; // amber
  return "#F43F5E"; // rose
}

export const MATCH_SCORING_VERSION = "v3-60pdf-40ai";
/** Rows computed before this timestamp belong to an earlier scoring version and are treated as stale on read. */
export const MATCH_SCORING_EPOCH_ISO = "2026-12-16T05:54:00.000Z";

/**
 * SINGLE CANONICAL RESUME-TO-JOB MATCH ENGINE (v2-60pdf-40ai)
 *
 * Domain-agnostic 60/40 Hybrid Scorer:
 * - Strips all PII (fullName, email, phone, location/address) before text similarity or AI evaluation.
 * - 60% Deterministic Full-PDF Section Similarity (`pdfSimilarityScore`, 0–100):
 *     - Skills & Sentence Competencies (35%)
 *     - Work Experience / OJT / Capstone Duties (35%)
 *     - Education & School (15%, no silent bachelor default)
 *     - Academic Achievements & Certifications/Eligibility (15%)
 * - 40% AI Role-Scope & Seniority Reasoning (`aiReasoningScore`, 0–100), with bidirectional seniority calibration
 *   and clean fallback to calibrated `pdfSimilarityScore` when AI is skipped/unavailable.
 */
export function computeCanonicalJobMatch(input: CanonicalMatchInput): CanonicalMatchResult {
  const {
    resume,
    job,
    candidate,
    jobEmbedding,
    resumeEmbedding,
    embeddingScore,
    geminiSemanticScore,
    aiSeniorityFit,
  } = input;
  const anonymizedSections = extractAnonymizedResumeSections(resume);
  const resumeFullText = anonymizedSections.anonymizedFullText;

  if (!resumeFullText) {
    return {
      score: 0,
      match_level: "Low",
      sub_scores: { skills: 0, title: 0, experience: 0, education: 0, setup: 0, achievementsAndCerts: 0 },
      pdf_similarity_score: 0,
      ai_reasoning_score: 0,
      section_breakdown: { skills: 0, experience: 0, education: 0, achievementsAndCerts: 0 },
      seniority_fit: "Entry-Level / Transferable",
      scoring_version: MATCH_SCORING_VERSION,
      technical_alignment: 0,
      role_fit: 0,
      domain_alignment: 0,
      resume_domain: "general",
      job_domain: classifyJobDomain(job),
      is_domain_mismatch: true,
      matched_skills: [],
      missing_skills: job.required_skills ?? [],
      top_reasons: ["Resume content is empty", "Add skills and experience to calculate match"],
      reasons: ["No resume content was available to evaluate."],
      gap_analysis: "Please complete or upload your resume to compute an accurate match score.",
      card_color_hex: resolveCardColorHex(0),
    };
  }

  const resumeLower = resumeFullText.toLowerCase();
  const explicitSkills = anonymizedSections.skills;
  const explicitSkillsLower = explicitSkills.join(" | ").toLowerCase();
  const headlineAndTitles = extractResumeTitlesAndHeadline(resume, resumeFullText).toLowerCase();

  // 1. Domain Classification & Alignment Gate (all industries treated fairly)
  const jobDomain = classifyJobDomain(job);
  const { primary: resumeDomain, domainScores } = classifyResumeDomain(resume, resumeFullText);
  const domainAlignment = computeDomainAlignment(resumeDomain, domainScores, jobDomain);

  // 2. Skills & Sentence Competencies (35% of PDF score)
  const requiredSkills = (job.required_skills ?? []).filter(
    (s): s is string => typeof s === "string" && s.trim().length > 0
  );

  const matchedSkills: string[] = [];
  const missingSkills: string[] = [];
  let skillPoints = 0;

  if (requiredSkills.length > 0) {
    for (const skill of requiredSkills) {
      const matchVal = matchSingleSkill(resumeLower, explicitSkillsLower, skill);
      skillPoints += matchVal;
      if (matchVal >= 0.5) {
        matchedSkills.push(skill);
      } else {
        missingSkills.push(skill);
      }
    }
  }

  const rawSkillRatio =
    requiredSkills.length > 0 ? skillPoints / requiredSkills.length : domainAlignment * 0.65;

  const jobResponsibilitiesText = `${requiredSkills.join(" ")} ${job.requirements ?? ""} ${job.description ?? ""}`;
  const resumeSkillsAndCompetenciesText = [
    ...explicitSkills,
    anonymizedSections.summary,
    ...anonymizedSections.actualResponsibilities,
  ].join(" ");

  const skillsPhraseCosine = computePhraseSentenceCosineSimilarity(
    resumeSkillsAndCompetenciesText,
    jobResponsibilitiesText
  );

  const jobSentences = `${job.requirements ?? ""}\n${job.description ?? ""}`
    .split(/[\n.!?;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
  const dutySentenceSim = computeSentenceBestMatchSimilarity(
    [...explicitSkills, ...anonymizedSections.actualResponsibilities],
    jobSentences
  );

  const combinedCompetencySim = Math.min(1, skillsPhraseCosine * 2.4 + dutySentenceSim * 1.8);
  const skillSubScore = clampScore(
    requiredSkills.length > 0
      ? (rawSkillRatio * 0.72 + combinedCompetencySim * 0.28) * 100
      : (domainAlignment * 0.45 + combinedCompetencySim * 0.55) * 100
  );

  // 3. Work Experience / OJT / Capstone Duties (35% of PDF score)
  const titleTokens = extractSignificantTokens(`${job.title ?? ""} ${job.job_category ?? ""}`);
  let titleTokenMatches = 0;
  for (const token of titleTokens) {
    if (containsTerm(headlineAndTitles, token)) {
      titleTokenMatches += 1.0;
    } else if (containsTerm(resumeLower, token)) {
      titleTokenMatches += 0.65;
    }
  }
  const titleTokenRatio =
    titleTokens.length > 0 ? Math.min(1, titleTokenMatches / titleTokens.length) : 0;

  const reqTokens = extractSignificantTokens(`${job.requirements ?? ""} ${job.description ?? ""}`).slice(0, 60);
  let reqMatches = 0;
  for (const token of reqTokens) {
    if (resumeLower.includes(token)) reqMatches++;
  }
  const reqOverlapRatio = reqTokens.length > 0 ? Math.min(1, reqMatches / Math.max(10, reqTokens.length * 0.55)) : 0;

  const titleSubScore = clampScore(
    (domainAlignment * 0.5 + titleTokenRatio * 0.32 + reqOverlapRatio * 0.18) * 100
  );

  const experienceRoleTitles = anonymizedSections.pastRoles
    .map((r) => `${r.title} ${r.bullets.join(" ")}`)
    .join(" ");
  const experienceText = [
    experienceRoleTitles,
    ...anonymizedSections.actualResponsibilities,
  ]
    .filter(Boolean)
    .join(" ");

  const experiencePhraseSim = computePhraseSentenceCosineSimilarity(
    experienceText || resumeFullText,
    `${job.title} ${job.requirements ?? ""} ${job.description ?? ""}`
  );
  const experienceSentenceSim = computeSentenceBestMatchSimilarity(
    anonymizedSections.actualResponsibilities,
    jobSentences
  );

  const candidateYears = estimateYearsOfExperience(resume, resumeFullText);
  const requiredYears = estimateRequiredYears(job);

  const dutiesOverlapRatio = Math.min(1, experiencePhraseSim * 2.4 + experienceSentenceSim * 1.8);
  const experienceSubScore = clampScore(
    (domainAlignment * 0.45 + Math.max(titleTokenRatio, rawSkillRatio * 0.5) * 0.20 + dutiesOverlapRatio * 0.35) * 100
  );

  // 4. Education & School (15% of PDF score — no silent bachelor default)
  const educationSubScore = computeEducationSubScore(
    resumeFullText,
    anonymizedSections.education,
    job,
    domainAlignment
  );

  // 5. Academic Achievements & Certifications/Eligibility (15% of PDF score)
  const achievementsAndCertsSubScore = computeAchievementsAndCertsSubScore(
    anonymizedSections,
    resumeFullText,
    job,
    domainAlignment
  );

  // 6. Work Setup & Location Sub-Score (kept in sub_scores for UI compatibility)
  const setupSubScore = computeSetupAndLocationSubScore(job, resumeFullText, candidate);

  // 7. 60% Deterministic Full-PDF Section Similarity Score
  let pdfSimilarityScore = clampScore(
    skillSubScore * 0.35 +
    experienceSubScore * 0.35 +
    educationSubScore * 0.15 +
    achievementsAndCertsSubScore * 0.15
  );

  // 8. Domain-Mismatch Gate (prevents unrelated cross-domain resumes from inflating)
  const isDomainMismatch =
    (domainAlignment <= 0.15 && rawSkillRatio < 0.25) ||
    (domainAlignment <= 0.25 && rawSkillRatio < 0.15) ||
    (domainAlignment === 0 && rawSkillRatio < 0.35);

  if (isDomainMismatch) {
    const mismatchRaw =
      8 +
      Math.round(
        rawSkillRatio * 28 +
        domainAlignment * 18 +
        reqOverlapRatio * 8 +
        combinedCompetencySim * 6
      );
    pdfSimilarityScore = Math.max(8, Math.min(24, mismatchRaw));
  } else if (domainAlignment < 0.45 && rawSkillRatio < 0.3) {
    pdfSimilarityScore = Math.min(46, Math.max(18, Math.round(pdfSimilarityScore * 0.72)));
  }

  // 9. Bidirectional Seniority Calibration + 40% Vector Embedding Semantic Score
  const seniorityEval = evaluateSeniorityFit(
    resume,
    resumeFullText,
    job,
    candidateYears,
    requiredYears
  );
  const seniorityFit: SeniorityFitLabel = aiSeniorityFit ?? seniorityEval.seniorityFit;

  const resolvedJobVec = parsePgVector(jobEmbedding ?? job.embedding);
  const resolvedResumeVec = parsePgVector(
    resumeEmbedding ?? (typeof resume === "object" && resume ? resume.embedding : null)
  );

  let rawAiEmbeddingScore: number | null = null;
  if (typeof embeddingScore === "number" && Number.isFinite(embeddingScore)) {
    rawAiEmbeddingScore = clampScore(embeddingScore);
  } else if (resolvedJobVec && resolvedResumeVec) {
    rawAiEmbeddingScore = computeRescaledEmbeddingScore(resolvedJobVec, resolvedResumeVec);
  } else if (typeof geminiSemanticScore === "number" && Number.isFinite(geminiSemanticScore)) {
    rawAiEmbeddingScore = clampScore(geminiSemanticScore);
  }

  let aiReasoningScore: number;
  let totalScore: number;

  if (isDomainMismatch) {
    // Domain-Mismatch Gate: unrelated domains cannot ride a high embedding score into top matches
    aiReasoningScore =
      rawAiEmbeddingScore !== null ? Math.min(24, rawAiEmbeddingScore) : pdfSimilarityScore;
    totalScore = Math.min(24, Math.round(pdfSimilarityScore * 0.60 + aiReasoningScore * 0.40));
  } else if (rawAiEmbeddingScore !== null) {
    aiReasoningScore = rawAiEmbeddingScore;
    const fused = Math.round(pdfSimilarityScore * 0.60 + aiReasoningScore * 0.40);
    totalScore = fused - seniorityEval.penaltyPoints;
  } else {
    // Clean fallback for legacy rows without embeddings (no artificial ceiling cliffs)
    aiReasoningScore = pdfSimilarityScore;
    totalScore = pdfSimilarityScore - seniorityEval.penaltyPoints;
  }

  const finalScore = Math.max(1, Math.min(98, totalScore));
  const matchLevel = resolveMatchLevel(finalScore);

  const subScores: CanonicalMatchSubScores = {
    skills: isDomainMismatch ? Math.min(24, skillSubScore) : skillSubScore,
    title: isDomainMismatch ? Math.min(20, titleSubScore) : titleSubScore,
    experience: isDomainMismatch ? Math.min(25, experienceSubScore) : experienceSubScore,
    education: isDomainMismatch ? Math.min(30, educationSubScore) : educationSubScore,
    setup: setupSubScore,
    achievementsAndCerts: isDomainMismatch
      ? Math.min(30, achievementsAndCertsSubScore)
      : achievementsAndCertsSubScore,
  };

  const sectionBreakdown = {
    skills: subScores.skills,
    experience: subScores.experience,
    education: subScores.education,
    achievementsAndCerts: subScores.achievementsAndCerts ?? achievementsAndCertsSubScore,
  };

  const roleFit = clampScore(
    subScores.title * 0.40 +
    subScores.experience * 0.30 +
    subScores.education * 0.15 +
    sectionBreakdown.achievementsAndCerts * 0.15
  );

  // Build concise, informative top reasons & breakdown reasons
  const topReason1 =
    matchedSkills.length > 0
      ? `Matches ${matchedSkills.length}/${requiredSkills.length || matchedSkills.length} key skills (${matchedSkills.slice(0, 4).join(", ")})`
      : isDomainMismatch
        ? `Different role domain (${formatDomainLabel(jobDomain)} vs ${formatDomainLabel(resumeDomain)})`
        : "Partial overlap with role requirements and domain scope";

  const topReason2 =
    seniorityFit === "Overqualified / Seniority Mismatch"
      ? `Overqualified / Seniority Mismatch (${candidateYears ?? "5"}+ yrs vs ${requiredYears}+ yrs target)`
      : seniorityFit === "Underqualified / Experience Gap"
        ? `Experience gap (${candidateYears ?? 0} yrs vs ${requiredYears}+ yrs target)`
        : missingSkills.length === 0 && requiredSkills.length > 0
          ? `Full core skill & ${job.work_setup ? job.work_setup.toUpperCase() : "role"} alignment`
          : missingSkills.length > 0
            ? `Missing required skills: ${missingSkills.slice(0, 3).join(", ")}`
            : `Role & experience alignment: ${roleFit}%`;

  const detailedReasons: string[] = [
    requiredSkills.length > 0
      ? `Skills & Competencies (${subScores.skills}%): Matched ${matchedSkills.length} of ${requiredSkills.length} required skills${matchedSkills.length > 0 ? ` (${matchedSkills.join(", ")})` : ""}.`
      : `Skills & Competencies (${subScores.skills}%): Evaluated against role keywords and sentence-level duties.`,
    `Work Experience & Duties (${subScores.experience}%): ${isDomainMismatch ? `Cross-domain mismatch (${formatDomainLabel(resumeDomain)} resume vs ${formatDomainLabel(jobDomain)} role)` : `Aligned with ${job.title}`}.`,
    `Education (${subScores.education}%): Degree and coursework alignment.`,
    `Achievements & Certifications (${sectionBreakdown.achievementsAndCerts}%): Academic honors, eligibility, and licenses.`,
    `Seniority Fit: ${seniorityFit} (${candidateYears !== null ? `${candidateYears}+ yrs detected` : "Evaluated from history"} vs ${requiredYears}+ yrs target).`,
  ];

  const gapAnalysis =
    seniorityFit === "Overqualified / Seniority Mismatch"
      ? `Overqualified / Seniority Mismatch: strong skill overlap for ${job.title}, but candidate seniority exceeds target role scope.`
      : finalScore >= 75
        ? missingSkills.length > 0
          ? `Strong fit for ${job.title}; minor gap in ${missingSkills.slice(0, 2).join(", ")}.`
          : `Excellent alignment across required skills, duties, and role seniority.`
        : finalScore >= 50
          ? `Good foundational fit with ${matchedSkills.slice(0, 3).join(", ") || "transferable duties"}, though ${missingSkills.slice(0, 3).join(", ") || "some domain requirements"} are not prominent.`
          : `Low match: this role targets ${formatDomainLabel(jobDomain)} (${requiredSkills.slice(0, 3).join(", ") || job.title}), which differs from your primary profile.`;

  return {
    score: finalScore,
    match_level: matchLevel,
    sub_scores: subScores,
    pdf_similarity_score: pdfSimilarityScore,
    ai_reasoning_score: aiReasoningScore,
    section_breakdown: sectionBreakdown,
    seniority_fit: seniorityFit,
    scoring_version: MATCH_SCORING_VERSION,
    technical_alignment: subScores.skills,
    role_fit: roleFit,
    domain_alignment: Math.round(domainAlignment * 100),
    resume_domain: resumeDomain,
    job_domain: jobDomain,
    is_domain_mismatch: isDomainMismatch,
    matched_skills: matchedSkills,
    missing_skills: missingSkills,
    top_reasons: [topReason1, topReason2],
    reasons: detailedReasons,
    gap_analysis: gapAnalysis,
    card_color_hex: resolveCardColorHex(finalScore),
  };
}

function formatDomainLabel(domain: RoleDomain): string {
  switch (domain) {
    case "software_engineering":
      return "Software Engineering";
    case "devops_cloud":
      return "DevOps & Cloud";
    case "qa_testing":
      return "QA & Test Automation";
    case "data_ai":
      return "Data & AI Engineering";
    case "product_design":
      return "UI/UX & Product Design";
    case "hr_payroll":
      return "HR & Payroll Operations";
    case "finance_accounting":
      return "Finance & Accounting";
    case "marketing_growth":
      return "Digital Marketing & Growth";
    case "customer_ops":
      return "Customer Success & Support";
    case "sales_bd":
      return "Sales & Business Development";
    case "healthcare":
      return "Healthcare & Clinical";
    case "hospitality_service":
      return "Hospitality & Food Service";
    default:
      return "General";
  }
}

/**
 * Persist canonical match breakdown to `match_scores` table (best-effort cache by applicant_id + job_id).
 */
export async function persistCanonicalMatchCache(params: {
  applicantId: string;
  jobId: string;
  result: CanonicalMatchResult;
}): Promise<void> {
  const { applicantId, jobId, result } = params;
  if (!applicantId || !jobId) return;

  try {
    const admin = getAdminClient();
    await admin.from("match_scores").upsert(
      {
        applicant_id: applicantId,
        job_id: jobId,
        score_total: result.score,
        score_skills: result.sub_scores.skills,
        score_title: result.sub_scores.title,
        score_experience: result.sub_scores.experience,
        score_education: result.sub_scores.education,
        score_setup: result.sub_scores.setup,
        reasons: result.reasons,
        computed_at: new Date().toISOString(),
      },
      { onConflict: "applicant_id,job_id" }
    );
  } catch (err) {
    // Non-blocking if match_scores table is absent or RLS-restricted in some test environments
    console.warn("persistCanonicalMatchCache warning:", err);
  }
}

/**
 * Batch-persist canonical match scores for a candidate viewing `/applicant/jobs`.
 */
export async function persistBatchCanonicalMatchCache(
  applicantId: string,
  entries: Array<{ jobId: string; result: CanonicalMatchResult }>
): Promise<void> {
  if (!applicantId || entries.length === 0) return;
  try {
    const admin = getAdminClient();
    const now = new Date().toISOString();
    const rows = entries.map(({ jobId, result }) => ({
      applicant_id: applicantId,
      job_id: jobId,
      score_total: result.score,
      score_skills: result.sub_scores.skills,
      score_title: result.sub_scores.title,
      score_experience: result.sub_scores.experience,
      score_education: result.sub_scores.education,
      score_setup: result.sub_scores.setup,
      reasons: result.reasons,
      computed_at: now,
    }));
    await admin.from("match_scores").upsert(rows, { onConflict: "applicant_id,job_id" });
  } catch (err) {
    console.warn("persistBatchCanonicalMatchCache warning:", err);
  }
}

export interface CachedMatchScoreRow {
  applicant_id: string;
  job_id: string;
  score_total: number;
  score_skills: number | null;
  score_title: number | null;
  score_experience: number | null;
  score_education: number | null;
  score_setup: number | null;
  reasons: string[] | null;
  computed_at: string | null;
}

/**
 * Fetches a single cached match_scores row for (applicantId, jobId).
 * Returns null if not cached or if the lookup fails.
 */
export async function fetchCachedMatchScore(
  applicantId: string,
  jobId: string
): Promise<CachedMatchScoreRow | null> {
  if (!applicantId || !jobId) return null;
  try {
    const admin = getAdminClient();
    const { data, error } = await admin
      .from("match_scores")
      .select(
        "applicant_id, job_id, score_total, score_skills, score_title, score_experience, score_education, score_setup, reasons, computed_at"
      )
      .eq("applicant_id", applicantId)
      .eq("job_id", jobId)
      .maybeSingle<CachedMatchScoreRow>();
    if (error || !data || typeof data.score_total !== "number") return null;
    if (
      !data.computed_at ||
      new Date(data.computed_at).getTime() < new Date(MATCH_SCORING_EPOCH_ISO).getTime()
    ) {
      return null;
    }
    return data;
  } catch (err) {
    console.warn("fetchCachedMatchScore warning:", err);
    return null;
  }
}

/**
 * Batch-fetches cached match_scores rows for a candidate across multiple job IDs.
 */
export async function fetchCachedMatchScoresMap(
  applicantId: string,
  jobIds: string[]
): Promise<Map<string, CachedMatchScoreRow>> {
  const map = new Map<string, CachedMatchScoreRow>();
  if (!applicantId || jobIds.length === 0) return map;

  try {
    const admin = getAdminClient();
    const uniqueJobIds = Array.from(new Set(jobIds.filter(Boolean)));
    if (uniqueJobIds.length === 0) return map;

    const { data, error } = await admin
      .from("match_scores")
      .select(
        "applicant_id, job_id, score_total, score_skills, score_title, score_experience, score_education, score_setup, reasons, computed_at"
      )
      .eq("applicant_id", applicantId)
      .in("job_id", uniqueJobIds)
      .returns<CachedMatchScoreRow[]>();

    if (error || !data) return map;
    const epochMs = new Date(MATCH_SCORING_EPOCH_ISO).getTime();
    for (const row of data) {
      if (
        row.job_id &&
        typeof row.score_total === "number" &&
        row.computed_at &&
        new Date(row.computed_at).getTime() >= epochMs
      ) {
        map.set(row.job_id, row);
      }
    }
  } catch (err) {
    console.warn("fetchCachedMatchScoresMap warning:", err);
  }
  return map;
}

/**
 * Computes and stores the canonical match score for a `job_applications` row,
 * updating both `job_applications` (`match_score`, `technical_alignment`, `role_fit`)
 * and `match_scores` breakdown table. Uses read-through cache when `forceRecompute` is false.
 */
export async function computeAndStoreApplicationMatch(
  applicationId: string,
  forceRecompute = false
) {
  const admin = getAdminClient();

  try {
    const { data: application, error: applicationError } = await admin
      .from("job_applications")
      .select("id, applicant_id, resume_id, job_id")
      .eq("id", applicationId)
      .maybeSingle<{
        id: string;
        applicant_id: string;
        resume_id: string | null;
        job_id: string;
      }>();

    if (applicationError) throw applicationError;
    if (!application) {
      return { success: false, error: "Application not found", status: 404 };
    }

    // Read-through cache: reuse match_scores row unless forceRecompute is requested
    if (!forceRecompute && application.applicant_id && application.job_id) {
      const cached = await fetchCachedMatchScore(
        application.applicant_id,
        application.job_id
      );
      if (cached && typeof cached.score_total === "number") {
        const subScores: CanonicalMatchSubScores = {
          skills: cached.score_skills ?? cached.score_total,
          title: cached.score_title ?? cached.score_total,
          experience: cached.score_experience ?? cached.score_total,
          education: cached.score_education ?? cached.score_total,
          setup: cached.score_setup ?? 80,
        };
        const cachedRoleFit = clampScore(
          subScores.title * 0.40 +
          subScores.experience * 0.45 +
          subScores.education * 0.15
        );

        const { error: syncError } = await admin
          .from("job_applications")
          .update({
            match_score: cached.score_total,
            technical_alignment: subScores.skills,
            role_fit: cachedRoleFit,
            updated_at: new Date().toISOString(),
          })
          .eq("id", application.id);

        if (syncError) {
          await admin
            .from("job_applications")
            .update({
              match_score: cached.score_total,
              updated_at: new Date().toISOString(),
            })
            .eq("id", application.id);
        }

        return {
          success: true,
          score: cached.score_total,
          sub_scores: subScores,
          reasons: cached.reasons ?? [],
          recomputed: false,
        };
      }
    }

    const { data: job, error: jobError } = await admin
      .from("job_postings")
      .select(
        "id, title, description, requirements, required_skills, industry, job_category, work_setup, location, city_id, province_id, min_experience, target_job_level, employment_type, embedding"
      )
      .eq("id", application.job_id)
      .maybeSingle<CanonicalJobInput>();

    if (jobError) throw jobError;
    if (!job) {
      return { success: false, error: "Job posting not found", status: 404 };
    }

    // Fetch specified resume, or fall back to candidate's latest resume
    let resume: CanonicalResumeInput | null = null;
    if (application.resume_id) {
      const { data: rData } = await admin
        .from("resumes")
        .select("*")
        .eq("id", application.resume_id)
        .maybeSingle<CanonicalResumeInput>();
      resume = rData ?? null;
    }

    if (!resume && application.applicant_id) {
      const { data: latestResumes } = await admin
        .from("resumes")
        .select("*")
        .eq("candidate_id", application.applicant_id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .returns<CanonicalResumeInput[]>();
      resume = latestResumes?.[0] ?? null;
    }

    if (!resume) {
      return { success: false, error: "Resume not found", status: 404 };
    }

    const { data: profile } = await admin
      .from("profiles")
      .select("work_setup, city_id, province_id, city")
      .eq("id", application.applicant_id)
      .maybeSingle<{
        work_setup?: string | null;
        city_id?: string | null;
        province_id?: string | null;
        city?: string | null;
      }>();

    const result = computeCanonicalJobMatch({
      resume,
      job,
      jobEmbedding: job.embedding,
      resumeEmbedding: resume.embedding,
      candidate: {
        city_id: profile?.city_id ?? null,
        province_id: profile?.province_id ?? null,
        preferred_work_setup: profile?.work_setup ?? null,
        location: profile?.city ?? null,
      },
    });

    await persistCanonicalMatchCache({
      applicantId: application.applicant_id,
      jobId: application.job_id,
      result,
    });

    const { error: updateError } = await admin
      .from("job_applications")
      .update({
        match_score: result.score,
        technical_alignment: result.technical_alignment,
        role_fit: result.role_fit,
        updated_at: new Date().toISOString(),
      })
      .eq("id", application.id);

    if (updateError) {
      // Fallback if technical_alignment or role_fit columns don't exist on some schemas
      await admin
        .from("job_applications")
        .update({
          match_score: result.score,
          updated_at: new Date().toISOString(),
        })
        .eq("id", application.id);
    }

    return {
      success: true,
      score: result.score,
      sub_scores: result.sub_scores,
      reasons: result.reasons,
      recomputed: true,
    };
  } catch (error) {
    console.error("computeAndStoreApplicationMatch error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to compute match score",
      status: 500,
    };
  }
}

export interface DisplayMatchScoreInput {
  applied: boolean;
  stored?: number | null;
  estimate?: number | null;
}

export interface DisplayMatchScoreResult {
  value: number | null;
  kind: "stored" | "estimate";
}

function normalizeScoreValue(raw: number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const scaled = n > 0 && n <= 1 ? Math.round(n * 100) : Math.round(n);
  return Math.max(0, Math.min(100, scaled));
}

/**
 * Single match-score selector:
 * - If applied and stored score exists -> returns stored score
 * - Otherwise -> returns canonical estimate score
 */
export function getDisplayMatchScore({
  applied,
  stored,
  estimate,
}: DisplayMatchScoreInput): DisplayMatchScoreResult {
  const normalizedStored = normalizeScoreValue(stored);
  const normalizedEstimate = normalizeScoreValue(estimate);

  if (applied && normalizedStored !== null) {
    return {
      value: normalizedStored,
      kind: "stored",
    };
  }

  return {
    value: normalizedEstimate ?? normalizedStored,
    kind: applied && normalizedStored !== null ? "stored" : "estimate",
  };
}
