import { createHash } from "node:crypto";
import {
  PDFDocument,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { KAYOD_LOGO_WHITE_PNG_BASE64, base64ToUint8Array } from "@/lib/kayod-logo-base64";
import { normalizeWorkDays } from "@/lib/schedule-policy";

export { normalizeWorkDays };

export interface CompanyPoliciesConfig {
  working_hours_and_ot_policy: string;
  attendance_and_work_setup_policy: string;
  probationary_standards_policy: string;
  confidentiality_and_ip_policy: string;
  code_of_conduct_policy: string;
  default_hr_signatory_name?: string | null;
  default_hr_signatory_title?: string | null;
  default_hr_signatory_signature_path?: string | null;
  updated_at?: string | null;
  updated_by?: string | null;
}

export interface RolePoliciesConfig {
  role_probationary_kpis: string;
  role_work_and_equipment_policy: string;
  role_confidentiality_and_ip: string;
  role_additional_clauses: string;
}

export type PolicyContractSection =
  | "section_1_probation"
  | "section_2_operations"
  | "section_5_confidentiality"
  | "section_6_additional";

export interface RolePolicyClauseTag {
  id: string;
  label: string;
  title?: string | null;
  category?: string | null;
  keywords?: string[] | null;
  tags?: string[] | null;
  contract_section: PolicyContractSection;
  clause_text: string;
  clause_body?: string | null;
  is_active: boolean;
}

export const POLICY_CONTRACT_SECTION_META: Record<
  PolicyContractSection,
  { label: string; shortLabel: string; targetField: keyof RolePoliciesConfig }
> = {
  section_1_probation: {
    label: "Section 1 — Probationary & Regularization KPIs (Art. 296)",
    shortLabel: "Sec 1: Probation KPIs",
    targetField: "role_probationary_kpis",
  },
  section_2_operations: {
    label: "Section 2 — Floor Operations, Equipment & Shifting Schedule",
    shortLabel: "Sec 2: Operations & Equipment",
    targetField: "role_work_and_equipment_policy",
  },
  section_5_confidentiality: {
    label: "Section 5 — Confidentiality, IP & Data Privacy (R.A. 8293 / 10173)",
    shortLabel: "Sec 5: Confidentiality & IP",
    targetField: "role_confidentiality_and_ip",
  },
  section_6_additional: {
    label: "Section 6 — Additional Position-Specific Addenda",
    shortLabel: "Sec 6: Special Addendum",
    targetField: "role_additional_clauses",
  },
};

export const DEFAULT_ROLE_CLAUSE_LIBRARY: RolePolicyClauseTag[] = [
  {
    id: "tag_bpo_clean_desk_no_phones",
    label: "No Mobile Phones on Production Floor (Clean Desk)",
    contract_section: "section_2_operations",
    clause_text:
      "Clean Desk & Production Floor Security: Mobile phones, personal cameras, smartwatches with recording capability, and external USB storage devices are strictly prohibited inside the active production floor and must be stored in designated personal lockers during shift hours. Any unauthorized screen capture or recording of client systems constitutes a serious security violation under the Company Code of Conduct.",
    is_active: true,
  },
  {
    id: "tag_managerial_floor_device_auth",
    label: "Managerial Floor Device Authorization",
    contract_section: "section_2_operations",
    clause_text:
      "Managerial Floor Device Authorization: As a designated Team Lead / Manager / Supervisor, the Employee is authorized to carry an approved company or registered mobile device on the operations floor strictly for escalation management, client communication, and workforce coordination, subject to Information Security audit.",
    is_active: true,
  },
  {
    id: "tag_night_shift_shifting_schedule",
    label: "Night Shift & Shifting Schedule Compliance (Art. 86)",
    contract_section: "section_2_operations",
    clause_text:
      "Shifting Schedule & Night Shift Compliance: The Employee acknowledges that operations run on rotational shifts, including night shifts (10:00 PM to 6:00 AM), weekends, and Philippine holidays as required by business volume. All work performed between 10:00 PM and 6:00 AM shall earn the statutory Night Shift Differential of at least ten percent (10%) under Article 86 of the Labor Code.",
    is_active: true,
  },
  {
    id: "tag_eng_ip_and_laptop_custody",
    label: "Software/Engineering IP & Company Laptop Custody",
    contract_section: "section_5_confidentiality",
    clause_text:
      "Source Code Ownership & Engineering Device Custody: All source code, algorithms, system architectures, databases, and technical documentation developed during employment belong exclusively to the Employer under R.A. 8293. Company-issued laptops and development credentials must retain active disk encryption and endpoint security and must be surrendered immediately upon clearance or separation.",
    is_active: true,
  },
  {
    id: "tag_bpo_qa_csat_probation_kpis",
    label: "BPO / Support QA, CSAT & Schedule Adherence KPIs (Art. 296)",
    contract_section: "section_1_probation",
    clause_text:
      "Regularization Standards (BPO & Customer Operations): Pursuant to Art. 296 [281], regularization requires achieving at least 85% Quality Assurance (QA) score, target Customer Satisfaction (CSAT) / ticket resolution SLAs, at least 95% schedule adherence, and zero major compliance or data-privacy infractions during the 3rd-month and 5th-month probationary evaluations.",
    is_active: true,
  },
  {
    id: "tag_eng_technical_probation_kpis",
    label: "Engineering Sprint Delivery & Code Quality KPIs (Art. 296)",
    contract_section: "section_1_probation",
    clause_text:
      "Regularization Standards (Engineering & IT): Pursuant to Art. 296 [281], regularization is evaluated on sprint delivery reliability, code review and test coverage standards, system uptime/incident responsiveness, and secure engineering practices at the 3rd-month and 5th-month milestones.",
    is_active: true,
  },
  {
    id: "tag_ops_field_safety_handover",
    label: "Operations Field Safety, PPE & Shift Handover",
    contract_section: "section_2_operations",
    clause_text:
      "Field Safety, PPE & Shift Handover: The Employee must wear prescribed Personal Protective Equipment (PPE) or company ID at designated sites, complete daily shift handover logs accurately, and safeguard assigned tools, vehicles, and inventory items.",
    is_active: true,
  },
  {
    id: "tag_finance_hr_strict_confidentiality",
    label: "Finance, Payroll & HR 201 Strict Confidentiality (R.A. 10173)",
    contract_section: "section_5_confidentiality",
    clause_text:
      "Financial & Personnel Record Confidentiality: The Employee handles sensitive payroll, banking, tax, or employee 201 records protected under the Data Privacy Act of 2012 (R.A. 10173). Unauthorized disclosure, export, or modification of compensation or personnel records is strictly prohibited.",
    is_active: true,
  },
  {
    id: "tag_hybrid_remote_work_setup",
    label: "Hybrid & Remote Work Arrangement (Work Setup & Equipment)",
    category: "Work Setup",
    keywords: ["hybrid", "remote", "wfh", "onsite", "work setup", "equipment"],
    contract_section: "section_2_operations",
    clause_text:
      "Hybrid & Remote Work Arrangement: For approved Hybrid or Remote work setups, the Employee shall maintain a secure, distraction-free workspace with reliable internet connectivity during core working hours, adhere to scheduled on-site reporting days, and safeguard all company-issued laptops and peripherals.",
    is_active: true,
  },
  {
    id: "tag_general_confidentiality_privacy",
    label: "General Confidentiality, NDA & Data Privacy (R.A. 10173)",
    category: "Confidentiality",
    keywords: ["confidentiality", "nda", "privacy", "general", "proprietary"],
    contract_section: "section_5_confidentiality",
    clause_text:
      "General Confidentiality & Data Privacy (R.A. 10173): The Employee shall maintain strict confidentiality over all proprietary company information, internal workflows, client lists, and personal data processed during employment, both during and after separation.",
    is_active: true,
  },
];

export const DEFAULT_PH_COMPANY_POLICIES: CompanyPoliciesConfig = {
  working_hours_and_ot_policy:
    "Pursuant to Articles 83 to 87 of the Labor Code of the Philippines, the normal hours of work shall not exceed eight (8) hours a day or forty (40) to forty-eight (48) hours per workweek depending on the operational schedule, exclusive of a one (1) hour unpaid meal break and inclusive of two (2) fifteen-minute paid rest periods. Any work rendered beyond eight (8) hours per day requires prior written supervisor approval and shall be compensated with the statutory Overtime premium (+25% on ordinary working days; +30% on rest days and holidays). Work performed between 10:00 PM and 6:00 AM shall earn at least ten percent (10%) Night Shift Differential (Art. 86).",
  attendance_and_work_setup_policy:
    "Employees are expected to observe punctual attendance and log time-in and time-out accurately via the Kayod HRIS attendance portal within their designated geofence or approved remote/hybrid work arrangement. Unauthorized absences (AWOL), habitual tardiness, or undertime are subject to administrative review. Changes in work setup (On-Site, Hybrid, or Remote/WFH) remain subject to management prerogative and operational requirements.",
  probationary_standards_policy:
    "In accordance with Article 296 [281] of the Labor Code of the Philippines, probationary employment shall not exceed six (6) months (180 calendar days) from the employee's start date. Regularization is contingent upon meeting the company's baseline standards of work quality, attendance reliability, professional conduct, teamwork, and compliance with company rules, evaluated prior to the fifth (5th) and sixth (6th) month of service.",
  confidentiality_and_ip_policy:
    "During and after employment, the Employee shall hold in strict confidence all proprietary information, trade secrets, client lists, financial records, and business processes of the Employer. All inventions, software, designs, documentation, and work products created by the Employee in the course of employment or using company resources shall be the exclusive intellectual property of the Employer under the Intellectual Property Code of the Philippines (R.A. 8293).",
  code_of_conduct_policy:
    "The Employee agrees to uphold the Employer's Code of Conduct, ethical standards, workplace safety regulations, anti-sexual harassment policies (R.A. 7877 & R.A. 11313 Safe Spaces Act), and disciplinary rules. Any administrative infraction shall be governed by Philippine statutory twin-notice procedural due process (Notice to Explain and Notice of Decision) under Article 297 [282] of the Labor Code.",
  default_hr_signatory_name: "Authorized HR Signatory",
  default_hr_signatory_title: "Head of People & Human Resources",
};

export const DEFAULT_ROLE_POLICIES: RolePoliciesConfig = {
  role_probationary_kpis: "",
  role_work_and_equipment_policy: "",
  role_confidentiality_and_ip: "",
  role_additional_clauses: "",
};

export function normalizeCompanyPolicies(
  raw: unknown
): CompanyPoliciesConfig {
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const str = (key: keyof CompanyPoliciesConfig) => {
    const val = source[key];
    return typeof val === "string" && val.trim().length > 0
      ? val.trim()
      : (DEFAULT_PH_COMPANY_POLICIES[key] as string) || "";
  };

  return {
    working_hours_and_ot_policy: str("working_hours_and_ot_policy"),
    attendance_and_work_setup_policy: str("attendance_and_work_setup_policy"),
    probationary_standards_policy: str("probationary_standards_policy"),
    confidentiality_and_ip_policy: str("confidentiality_and_ip_policy"),
    code_of_conduct_policy: str("code_of_conduct_policy"),
    default_hr_signatory_name:
      typeof source.default_hr_signatory_name === "string" &&
      source.default_hr_signatory_name.trim().length > 0
        ? source.default_hr_signatory_name.trim()
        : DEFAULT_PH_COMPANY_POLICIES.default_hr_signatory_name,
    default_hr_signatory_title:
      typeof source.default_hr_signatory_title === "string" &&
      source.default_hr_signatory_title.trim().length > 0
        ? source.default_hr_signatory_title.trim()
        : DEFAULT_PH_COMPANY_POLICIES.default_hr_signatory_title,
    default_hr_signatory_signature_path:
      typeof source.default_hr_signatory_signature_path === "string" &&
      source.default_hr_signatory_signature_path.trim().length > 0
        ? source.default_hr_signatory_signature_path.trim()
        : null,
    updated_at:
      typeof source.updated_at === "string" ? source.updated_at : null,
    updated_by:
      typeof source.updated_by === "string" ? source.updated_by : null,
  };
}

export function normalizeRolePolicies(raw: unknown): RolePoliciesConfig {
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const str = (key: keyof RolePoliciesConfig) => {
    const val = source[key];
    return typeof val === "string" ? val.trim() : "";
  };

  return {
    role_probationary_kpis: str("role_probationary_kpis"),
    role_work_and_equipment_policy: str("role_work_and_equipment_policy"),
    role_confidentiality_and_ip: str("role_confidentiality_and_ip"),
    role_additional_clauses: str("role_additional_clauses"),
  };
}

export function normalizeRoleClauseLibrary(
  raw: unknown,
  options?: { fallbackToDefault?: boolean }
): RolePolicyClauseTag[] {
  const fallbackToDefault = options?.fallbackToDefault !== false;
  if (!Array.isArray(raw) || raw.length === 0) {
    return fallbackToDefault
      ? DEFAULT_ROLE_CLAUSE_LIBRARY.map((item) => ({ ...item }))
      : [];
  }

  const validSections = new Set<PolicyContractSection>([
    "section_1_probation",
    "section_2_operations",
    "section_5_confidentiality",
    "section_6_additional",
  ]);

  const parsed: RolePolicyClauseTag[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    const label =
      typeof obj.label === "string"
        ? obj.label.trim()
        : typeof obj.title === "string"
          ? obj.title.trim()
          : "";
    const clauseText =
      typeof obj.clause_text === "string"
        ? obj.clause_text.trim()
        : typeof obj.clause_body === "string"
          ? obj.clause_body.trim()
          : "";
    const rawSection =
      typeof obj.contract_section === "string"
        ? (obj.contract_section.trim() as PolicyContractSection)
        : "section_2_operations";
    const section: PolicyContractSection = validSections.has(rawSection)
      ? rawSection
      : "section_2_operations";

    if (!id || !label || !clauseText) continue;

    const rawKeywords = Array.isArray(obj.keywords)
      ? obj.keywords
      : Array.isArray(obj.tags)
        ? obj.tags
        : null;
    const keywords = rawKeywords
      ? rawKeywords.map((k) => String(k).trim()).filter(Boolean)
      : undefined;

    parsed.push({
      id,
      label,
      ...(typeof obj.title === "string" ? { title: obj.title.trim() } : {}),
      ...(typeof obj.category === "string"
        ? { category: obj.category.trim() }
        : {}),
      ...(keywords && keywords.length > 0 ? { keywords } : {}),
      contract_section: section,
      clause_text: clauseText,
      is_active: obj.is_active !== false,
    });
  }

  if (parsed.length > 0) {
    return parsed;
  }

  return fallbackToDefault
    ? DEFAULT_ROLE_CLAUSE_LIBRARY.map((item) => ({ ...item }))
    : [];
}

export interface SuggestedRolePoliciesResult {
  categoryLabel: string;
  suggestedTagIds: string[];
  rolePolicies: RolePoliciesConfig;
  matchedByKeywordCount: number;
}

const MATCH_STOP_WORDS = new Set([
  "and",
  "the",
  "for",
  "with",
  "from",
  "that",
  "this",
  "are",
  "not",
  "per",
  "all",
  "any",
  "role",
  "job",
  "work",
  "team",
  "staff",
  "full",
  "part",
  "time",
]);

const SHORT_ALLOWED_TOKENS = new Set(["it", "qa", "hr", "ip", "ph"]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function textMatchesTerm(haystack: string, term: string): boolean {
  const normalizedTerm = term.trim().toLowerCase();
  if (!normalizedTerm) return false;
  if (normalizedTerm.includes(" ") || normalizedTerm.length >= 4) {
    return haystack.includes(normalizedTerm);
  }
  const wordRegex = new RegExp(`\\b${escapeRegExp(normalizedTerm)}\\b`, "i");
  return wordRegex.test(haystack);
}

function matchTagsAgainstLibrary(params: {
  library: RolePolicyClauseTag[];
  baseTagIds: string[];
  jobTokens: string[];
  domainPhrases: string[];
}): { tagIds: string[]; matchedByKeywordCount: number } {
  const activeTags = params.library.filter((t) => t.is_active !== false);
  if (activeTags.length === 0) {
    return { tagIds: [], matchedByKeywordCount: 0 };
  }

  const matchedIds: string[] = [];

  for (const tag of activeTags) {
    const sectionMeta = POLICY_CONTRACT_SECTION_META[tag.contract_section];
    const tagSearchText = [
      tag.label,
      tag.title,
      tag.category,
      sectionMeta?.label,
      sectionMeta?.shortLabel,
      ...(tag.keywords ?? []),
      ...(tag.tags ?? []),
      tag.clause_text,
      tag.clause_body,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    const directIdMatch = params.baseTagIds.includes(tag.id);
    const tokenMatch = params.jobTokens.some((token) =>
      textMatchesTerm(tagSearchText, token)
    );
    const domainMatch = params.domainPhrases.some((phrase) =>
      textMatchesTerm(tagSearchText, phrase)
    );

    if (directIdMatch || tokenMatch || domainMatch) {
      matchedIds.push(tag.id);
    }
  }

  const matchedByKeywordCount = matchedIds.length;
  if (matchedByKeywordCount === 0) {
    return { tagIds: [], matchedByKeywordCount: 0 };
  }

  // Sensible default: when at least one role/work-mode tag matched, also attach
  // general confidentiality / data privacy tags if present in the active library.
  for (const tag of activeTags) {
    if (matchedIds.includes(tag.id)) continue;
    const labelAndKeywords = [
      tag.label,
      tag.title,
      tag.category,
      ...(tag.keywords ?? []),
      ...(tag.tags ?? []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    if (
      tag.id === "tag_general_confidentiality_privacy" ||
      /\b(general confidentiality|nda & data privacy|confidentiality.*data privacy)\b/i.test(
        labelAndKeywords
      )
    ) {
      matchedIds.push(tag.id);
    }
  }

  return { tagIds: matchedIds, matchedByKeywordCount };
}

/**
 * Generates position-matched Tier 2 role clauses and policy tag IDs based on title,
 * department, work mode, employment type, industry, skills, and optional tenant clause library.
 */
export function buildSuggestedRolePolicies(params: {
  title?: string | null;
  department?: string | null;
  workSetup?: string | null;
  workMode?: string | null;
  employmentType?: string | null;
  industry?: string | null;
  skills?: string[] | string | null;
  jobLevel?: string | null;
  library?: RolePolicyClauseTag[] | null;
}): SuggestedRolePoliciesResult {
  const rawWorkMode = (params.workMode ?? params.workSetup ?? "").trim();
  const normalizedWorkMode = rawWorkMode.toLowerCase();
  const skillsText = Array.isArray(params.skills)
    ? params.skills.join(" ")
    : params.skills || "";

  const workModeTerms =
    normalizedWorkMode === "hybrid"
      ? "hybrid work setup"
      : normalizedWorkMode === "remote"
        ? "remote wfh work from home"
        : normalizedWorkMode === "onsite" || normalizedWorkMode === "on-site"
          ? "onsite on-site"
          : rawWorkMode;

  const empTypeRaw = (params.employmentType || "").trim().toLowerCase();
  const empTypeTerms = empTypeRaw.replace(/_/g, " ");

  const combined = [
    params.title || "",
    params.department || "",
    params.industry || "",
    params.jobLevel || "",
    skillsText,
    workModeTerms,
    empTypeTerms,
  ]
    .join(" ")
    .toLowerCase();

  const isManagerial =
    /(manager|lead|supervisor|head|director|vp|chief)/i.test(combined);
  const isEngineering =
    /(engineer|developer|software|data|devops|qa|tech|product|cyber|it|system|cloud|frontend|backend|fullstack|react|typescript|javascript|python|node)/i.test(
      combined
    );
  const isBpoSupport =
    /(bpo|csr|customer service|call center|support|agent|moderator|telemarketing|back office|ticketing|chat)/i.test(
      combined
    );
  const isFinanceHr =
    /(finance|accounting|accountant|payroll|audit|treasury|bookkeeper|tax|hr|human resource|recruiter|people|admin|legal|compliance)/i.test(
      combined
    );
  const isOperationsField =
    /(operations|field|logistics|warehouse|driver|delivery|dispatch|maintenance|facility|technician|store|branch)/i.test(
      combined
    );
  const isHybridOrRemote =
    normalizedWorkMode === "hybrid" || normalizedWorkMode === "remote";

  const domainPhrases: string[] = [];
  if (isHybridOrRemote) {
    domainPhrases.push("hybrid", "remote", "wfh");
  }
  if (normalizedWorkMode === "onsite" || normalizedWorkMode === "on-site") {
    domainPhrases.push("onsite", "on-site", "production floor");
  }
  if (isEngineering) {
    domainPhrases.push(
      "engineering",
      "software",
      "developer",
      "source code",
      "laptop",
      "sprint",
      "ip"
    );
  }
  if (isBpoSupport) {
    domainPhrases.push("bpo", "csat", "clean desk", "night shift", "shifting");
  }
  if (isManagerial) {
    domainPhrases.push("managerial", "team lead", "supervisor", "escalation");
  }
  if (isFinanceHr) {
    domainPhrases.push("finance", "payroll", "201", "confidentiality");
  }
  if (isOperationsField) {
    domainPhrases.push("field safety", "ppe", "handover", "operations");
  }

  const rawTokens = combined
    .split(/[\s,/|()[\]{}:;._-]+/)
    .map((t) => t.trim())
    .filter(
      (t) =>
        (t.length >= 3 || SHORT_ALLOWED_TOKENS.has(t)) &&
        !MATCH_STOP_WORDS.has(t)
    );
  const jobTokens = Array.from(new Set(rawTokens));

  let baseResult: Omit<SuggestedRolePoliciesResult, "matchedByKeywordCount">;

  if (isEngineering) {
    const tagIds = [
      "tag_eng_technical_probation_kpis",
      "tag_eng_ip_and_laptop_custody",
      ...(isHybridOrRemote ? ["tag_hybrid_remote_work_setup"] : []),
      ...(isManagerial ? ["tag_managerial_floor_device_auth"] : []),
      "tag_general_confidentiality_privacy",
    ];
    baseResult = {
      categoryLabel: "Engineering / Software / IT",
      suggestedTagIds: tagIds,
      rolePolicies: {
        role_probationary_kpis:
          "Regularization Standards (Art. 296 [281]): Satisfactory delivery of assigned sprint milestones, code quality and peer review standards, system reliability/bug-resolution SLAs, and technical documentation evaluated at the 3rd-month and 5th-month probationary milestones.",
        role_work_and_equipment_policy:
          "Company Laptop & Engineering Equipment Custody: The Employee is entrusted with company-issued development hardware and security credentials. Full-disk encryption, MFA, and endpoint protection must remain active at all times. All equipment must be returned in good working condition upon clearance.",
        role_confidentiality_and_ip:
          "Source Code & Technical IP Ownership (R.A. 8293): All source code, repositories, APIs, architectures, and technical documentation authored during employment are the exclusive intellectual property of the Employer.",
        role_additional_clauses:
          "Participation in scheduled deployment windows or severity-1 incident response rotations as required by engineering operations.",
      },
    };
  } else if (isBpoSupport && !isManagerial) {
    baseResult = {
      categoryLabel: "BPO / Customer Service / Floor Operations",
      suggestedTagIds: [
        "tag_bpo_qa_csat_probation_kpis",
        "tag_bpo_clean_desk_no_phones",
        "tag_night_shift_shifting_schedule",
        ...(isHybridOrRemote ? ["tag_hybrid_remote_work_setup"] : []),
        "tag_general_confidentiality_privacy",
      ],
      rolePolicies: {
        role_probationary_kpis:
          "Regularization Standards (Art. 296 [281]): Maintain at least 85% Quality Assurance (QA) score, target CSAT / AHT / resolution metrics, at least 95% schedule adherence, and zero major compliance infractions during the 3rd-month and 5th-month evaluations.",
        role_work_and_equipment_policy:
          "Clean Desk & No Mobile Phones on Production Floor: Personal mobile phones, recording devices, and unauthorized storage media are strictly prohibited inside the production floor and must remain in assigned lockers during shift hours. Employee agrees to rotational/shifting schedules including night shifts (10% NSD under Art. 86).",
        role_confidentiality_and_ip:
          "Customer Data & PCI/PII Protection (R.A. 10173): Strict non-disclosure of customer personal data, payment details, call recordings, and client CRM records.",
        role_additional_clauses:
          "Mandatory completion of product certification and nesting requirements prior to endorsement to production operations.",
      },
    };
  } else if (isManagerial) {
    baseResult = {
      categoryLabel: "Managerial / Team Lead / Supervisor",
      suggestedTagIds: [
        "tag_managerial_floor_device_auth",
        ...(isHybridOrRemote ? ["tag_hybrid_remote_work_setup"] : []),
        "tag_general_confidentiality_privacy",
      ],
      rolePolicies: {
        role_probationary_kpis:
          "Regularization Standards (Art. 296 [281]): Achievement of team operational KPIs and SLAs, coaching and attendance governance, attrition control, and timely stakeholder reporting at the 3rd-month and 5th-month leadership evaluations.",
        role_work_and_equipment_policy:
          "Managerial Floor Device Authorization & Operational Readiness: Authorized to carry a registered communication device on the operations floor strictly for escalation handling, workforce management, and client coordination.",
        role_confidentiality_and_ip:
          "Management & Strategic Confidentiality: Strict protection of team performance records, client pricing, commercial contracts, and strategic planning documents.",
        role_additional_clauses:
          "Accountable for enforcing company policies, procedural due process, and accurate timekeeping approvals for direct reports.",
      },
    };
  } else if (isOperationsField) {
    baseResult = {
      categoryLabel: "Operations / Field / Logistics",
      suggestedTagIds: [
        "tag_ops_field_safety_handover",
        "tag_night_shift_shifting_schedule",
        ...(isHybridOrRemote ? ["tag_hybrid_remote_work_setup"] : []),
        "tag_general_confidentiality_privacy",
      ],
      rolePolicies: {
        role_probationary_kpis:
          "Regularization Standards (Art. 296 [281]): Timely completion of daily operational dispatches/quotas, zero preventable safety or inventory variances, punctual geofence attendance, and accurate shift handover logs at the 3rd-month and 5th-month reviews.",
        role_work_and_equipment_policy:
          "Site Safety, PPE & Equipment Custody: Mandatory wearing of prescribed PPE/company ID on site, proper custody of assigned tools/equipment, and compliance with daily shift handover protocols.",
        role_confidentiality_and_ip:
          "Operational & Vendor Confidentiality: Non-disclosure of warehouse inventory, delivery routes, vendor pricing, and operational checklists.",
        role_additional_clauses:
          "Subject to rotational shift assignments or field deployment within designated branch coverage areas.",
      },
    };
  } else if (isFinanceHr) {
    baseResult = {
      categoryLabel: "Finance / Payroll / HR / Administration",
      suggestedTagIds: [
        "tag_finance_hr_strict_confidentiality",
        ...(isHybridOrRemote ? ["tag_hybrid_remote_work_setup"] : []),
        "tag_general_confidentiality_privacy",
      ],
      rolePolicies: {
        role_probationary_kpis:
          "Regularization Standards (Art. 296 [281]): Accuracy and timeliness of statutory/financial/HR deliverables (BIR, SSS, PhilHealth, Pag-IBIG, DOLE, and internal SLA deadlines) with zero material audit findings during the 3rd-month and 5th-month evaluations.",
        role_work_and_equipment_policy:
          "Secure Workstation & Document Custody: All physical and digital personnel/financial files must be locked when unattended and accessed strictly via authorized Kayod HRIS / accounting portals.",
        role_confidentiality_and_ip:
          "Strict Payroll, Financial & 201 Record Confidentiality (R.A. 10173): Absolute confidentiality over employee compensation, 201 files, banking credentials, and corporate financial statements.",
        role_additional_clauses:
          "Compliance with internal audit controls and statutory remittance deadlines.",
      },
    };
  } else {
    baseResult = {
      categoryLabel: isHybridOrRemote
        ? "Hybrid / Remote Corporate Role"
        : "General Corporate & Operations",
      suggestedTagIds: isHybridOrRemote
        ? ["tag_hybrid_remote_work_setup", "tag_general_confidentiality_privacy"]
        : [],
      rolePolicies: {
        role_probationary_kpis:
          "Regularization Standards (Art. 296 [281]): Satisfactory attainment of role deliverables, quality benchmarks, attendance reliability, and team collaboration evaluated at the 3rd-month and 5th-month probationary milestones.",
        role_work_and_equipment_policy:
          "Equipment & Workspace Stewardship: Proper care and custody of all company-issued equipment, ID badges, and digital accounts assigned to the role.",
        role_confidentiality_and_ip:
          "Proprietary Information & Data Privacy (R.A. 8293 & R.A. 10173): Strict non-disclosure of company trade secrets, client records, and internal documentation.",
        role_additional_clauses: "",
      },
    };
  }

  if (Array.isArray(params.library)) {
    const matched = matchTagsAgainstLibrary({
      library: params.library,
      baseTagIds: baseResult.suggestedTagIds,
      jobTokens,
      domainPhrases,
    });
    return {
      ...baseResult,
      suggestedTagIds: matched.tagIds,
      matchedByKeywordCount: matched.matchedByKeywordCount,
    };
  }

  return {
    ...baseResult,
    matchedByKeywordCount: baseResult.suggestedTagIds.length,
  };
}

/**
 * Merges selected Policy Tag IDs from the Role Clause Library with base RolePoliciesConfig
 * and falls back to position-matched defaults so every job listing/offer has complete Tier 2 clauses.
 */
export function mergePolicyTagsIntoRolePolicies(params: {
  tagIds?: string[] | null;
  library?: RolePolicyClauseTag[] | null;
  baseRolePolicies?: Partial<RolePoliciesConfig> | null;
  title?: string | null;
  department?: string | null;
  workSetup?: string | null;
}): RolePoliciesConfig {
  const lib = normalizeRoleClauseLibrary(params.library);
  const selectedIds = new Set(
    Array.isArray(params.tagIds)
      ? params.tagIds.map((id) => String(id).trim()).filter(Boolean)
      : []
  );
  const selectedTags = lib.filter(
    (tag) => tag.is_active && selectedIds.has(tag.id)
  );

  const base = normalizeRolePolicies(params.baseRolePolicies);
  const suggested = buildSuggestedRolePolicies({
    title: params.title,
    department: params.department,
    workSetup: params.workSetup,
  }).rolePolicies;

  const combineSection = (
    section: PolicyContractSection,
    explicitText: string,
    fallbackText: string
  ): string => {
    const tagClauses = selectedTags
      .filter((t) => t.contract_section === section)
      .map((t) => `[${t.label}] ${t.clause_text.trim()}`);

    const parts: string[] = [];
    if (tagClauses.length > 0) {
      parts.push(...tagClauses);
    }
    if (explicitText.trim().length > 0) {
      // Avoid duplicating if explicitText already contains the exact tag clause
      const trimmedExplicit = explicitText.trim();
      const alreadyIncluded = tagClauses.some((tc) =>
        trimmedExplicit.includes(tc)
      );
      if (!alreadyIncluded) {
        parts.push(trimmedExplicit);
      } else {
        return trimmedExplicit;
      }
    }

    if (parts.length > 0) {
      return parts.join("\n\n");
    }
    return fallbackText;
  };

  return {
    role_probationary_kpis: combineSection(
      "section_1_probation",
      base.role_probationary_kpis,
      suggested.role_probationary_kpis
    ),
    role_work_and_equipment_policy: combineSection(
      "section_2_operations",
      base.role_work_and_equipment_policy,
      suggested.role_work_and_equipment_policy
    ),
    role_confidentiality_and_ip: combineSection(
      "section_5_confidentiality",
      base.role_confidentiality_and_ip,
      suggested.role_confidentiality_and_ip
    ),
    role_additional_clauses: combineSection(
      "section_6_additional",
      base.role_additional_clauses,
      suggested.role_additional_clauses
    ),
  };
}

export interface OfferApprovalEvaluation {
  requiresApproval: boolean;
  approvalStatus: "not_required" | "pending_approval";
  aboveSalaryMax: boolean;
  belowSalaryMin: boolean;
  hasCustomClauseRequest: boolean;
  reasons: string[];
}

/**
 * Evaluates whether an offer can be issued via Zero-Touch Standard Sending
 * or requires Exception HR Admin Approval (only when salary > salary_max OR a custom unapproved clause is requested).
 */
export function evaluateOfferApprovalRequirement(params: {
  basicSalary: number;
  salaryMin?: number | null;
  salaryMax?: number | null;
  customClauseNote?: string | null;
}): OfferApprovalEvaluation {
  const salary = Number(params.basicSalary ?? 0);
  const salaryMin =
    params.salaryMin != null && Number(params.salaryMin) > 0
      ? Number(params.salaryMin)
      : null;
  const salaryMax =
    params.salaryMax != null && Number(params.salaryMax) > 0
      ? Number(params.salaryMax)
      : null;

  const aboveSalaryMax =
    salaryMax !== null && Number.isFinite(salary) && salary > salaryMax;
  const belowSalaryMin =
    salaryMin !== null && Number.isFinite(salary) && salary < salaryMin;
  const hasCustomClauseRequest =
    typeof params.customClauseNote === "string" &&
    params.customClauseNote.trim().length > 0;

  const reasons: string[] = [];
  if (aboveSalaryMax && salaryMax !== null) {
    reasons.push(
      `Proposed basic salary (${formatPhpAscii(salary)}) exceeds the approved job listing maximum (${formatPhpAscii(salaryMax)}).`
    );
  }
  if (hasCustomClauseRequest) {
    reasons.push(
      "A custom one-off contract clause outside the pre-approved Role Clause Library was requested."
    );
  }

  const requiresApproval = aboveSalaryMax || hasCustomClauseRequest;

  return {
    requiresApproval,
    approvalStatus: requiresApproval ? "pending_approval" : "not_required",
    aboveSalaryMax,
    belowSalaryMin,
    hasCustomClauseRequest,
    reasons,
  };
}

export interface ProbationaryValidationResult {
  valid: boolean;
  probationDays: number;
  probationMonths: number;
  error?: string;
}

/**
 * Validates Philippine Labor Code Art. 296 [281] probationary cap (<= 6 months / 180 calendar days).
 */
export function validateProbationaryPeriodCap(params: {
  employmentStatus?: string | null;
  probationDays?: number | string | null;
  probationMonths?: number | string | null;
}): ProbationaryValidationResult {
  const statusNorm = String(params.employmentStatus ?? "probationary")
    .trim()
    .toLowerCase();

  const isProbationary =
    statusNorm === "probationary" ||
    statusNorm === "probation" ||
    statusNorm === "full_time" ||
    statusNorm === "full-time" ||
    statusNorm === "";

  if (!isProbationary) {
    return {
      valid: true,
      probationDays: 0,
      probationMonths: 0,
    };
  }

  if (params.probationMonths !== undefined && params.probationMonths !== null && params.probationMonths !== "") {
    const months = Number(params.probationMonths);
    if (!Number.isFinite(months) || months < 0) {
      return {
        valid: false,
        probationDays: 0,
        probationMonths: 0,
        error: "Probationary period must be a valid non-negative number.",
      };
    }
    if (months > 6) {
      return {
        valid: false,
        probationDays: Math.round(months * 30),
        probationMonths: months,
        error:
          "Under Article 296 [281] of the Labor Code of the Philippines, probationary employment cannot exceed 6 months (180 calendar days).",
      };
    }
  }

  const rawDays =
    params.probationDays !== undefined &&
    params.probationDays !== null &&
    params.probationDays !== ""
      ? Number(params.probationDays)
      : 180;

  if (!Number.isFinite(rawDays) || rawDays < 0) {
    return {
      valid: false,
      probationDays: 0,
      probationMonths: 0,
      error: "Probationary days must be a valid non-negative number.",
    };
  }

  if (rawDays > 180) {
    return {
      valid: false,
      probationDays: rawDays,
      probationMonths: Number((rawDays / 30).toFixed(1)),
      error:
        "Under Article 296 [281] of the Labor Code of the Philippines, probationary employment cannot exceed 6 months (180 calendar days).",
    };
  }

  return {
    valid: true,
    probationDays: rawDays,
    probationMonths: Number((rawDays / 30).toFixed(1)),
  };
}

export interface ContractAllowanceItem {
  label: string;
  amount: number;
  cadence?: string;
  taxNote?: string;
}

export interface PhilippineJobOfferPdfInput {
  offerId?: string | null;
  referenceNumber?: string | null;
  companyName: string;
  companyAddress?: string | null;
  candidateName: string;
  candidateEmail?: string | null;
  candidateAddress?: string | null;
  position: string;
  jobLevelLabel?: string | null;
  department?: string | null;
  reportingSupervisor?: string | null;
  startDate?: string | null;
  employmentClassification?: string | null;
  probationDays?: number | null;
  branchName?: string | null;
  branchAddress?: string | null;
  workSetup?: string | null;
  workScheduleSummary?: string | null;
  shiftStart?: string | null;
  shiftEnd?: string | null;
  workDays?: string[] | null;
  workDaysPerWeek?: number | null;
  monthlyBasicSalary: number;
  payFrequency?: string | null;
  allowances?: ContractAllowanceItem[] | null;
  monthlyAllowanceTotal?: number | null;
  attendanceIncentive?: number | null;
  performanceBonus?: number | null;
  thirteenthMonthPay?: boolean;
  leaveCreditsSummary?: string | null;
  vacationLeaveDays?: number | null;
  sickLeaveDays?: number | null;
  serviceIncentiveLeaveDays?: number | null;
  leaveEligibility?: string | null;
  hmoCoverage?: string | null;
  offerNotes?: string | null;
  companyPolicies?: Partial<CompanyPoliciesConfig> | null;
  rolePolicies?: Partial<RolePoliciesConfig> | null;
  hrSignerName?: string | null;
  hrSignerTitle?: string | null;
  hrSignedAt?: string | Date | null;
  hrCountersignedAt?: string | Date | null;
  hrSignaturePngBase64?: string | null;
  hrSignatureBytes?: Uint8Array | null;
  candidateSignaturePngBase64?: string | null;
  candidateSignedAt?: string | Date | null;
  candidateSignerIp?: string | null;
  expiresAt?: string | Date | null;
  preComputedSha256?: string | null;
}

export interface GeneratedPhilippineContractPdf {
  pdfBytes: Uint8Array;
  sha256: string;
  pageCount: number;
}

const [PAGE_WIDTH, PAGE_HEIGHT] = PageSizes.A4;
const MARGIN_X = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const TOP_START_Y = PAGE_HEIGHT - 86;
const BOTTOM_LIMIT_Y = 64;

const NAVY = rgb(0.11, 0.102, 0.306); // #1C1A4E
const SLATE_DARK = rgb(0.12, 0.14, 0.18);
const SLATE_MUTED = rgb(0.38, 0.42, 0.48);
const BORDER_COLOR = rgb(0.84, 0.86, 0.9);
const TINT_BG = rgb(0.965, 0.968, 0.988);
const ROLE_TINT_BG = rgb(0.945, 0.965, 0.995);
const ROLE_BORDER = rgb(0.68, 0.76, 0.92);
const EMERALD_BG = rgb(0.935, 0.985, 0.96);
const EMERALD_BORDER = rgb(0.55, 0.84, 0.72);
const EMERALD_TEXT = rgb(0.06, 0.42, 0.28);

export function computeContractPdfSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sanitizeWinAnsiText(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(/\u2014|\u2013/g, "-")
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\u2022|\u00B7/g, "-")
    .replace(/\u20B1/g, "PHP ")
    .replace(/₱/g, "PHP ")
    .replace(/\u00D7/g, "x")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, " ");
}

export function formatPhpAscii(amount: number | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return "PHP 0.00";
  return `PHP ${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatManilaContractDate(
  value: string | Date | null | undefined
): string {
  if (!value) return "To be confirmed";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function formatManilaContractDateTime(
  value: string | Date | null | undefined
): string {
  if (!value) return "Pending Signature";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${d.toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })} PHT`;
}

function wrapText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const clean = sanitizeWinAnsiText(text).replace(/\r\n/g, "\n");
  const paragraphs = clean.split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push("");
      continue;
    }

    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [""];
}

function decodePngDataUrl(dataUrlOrBase64: string): Uint8Array {
  const cleaned = dataUrlOrBase64
    .replace(/^data:image\/png;base64,/i, "")
    .trim();
  return Uint8Array.from(Buffer.from(cleaned, "base64"));
}

function formatClassificationLabel(
  raw: string | null | undefined,
  probationDays: number
): string {
  const norm = String(raw ?? "probationary")
    .trim()
    .toLowerCase();
  if (norm === "regular") {
    return "Regular Employment";
  }
  if (norm === "project_based" || norm === "project-based") {
    return "Project-Based Employment (Art. 295)";
  }
  if (norm === "seasonal") {
    return "Seasonal Employment (Art. 295)";
  }
  if (norm === "casual") {
    return "Casual Employment (Art. 295)";
  }
  const cappedDays = Math.min(180, Math.max(1, probationDays || 180));
  const approxMonths = Math.min(6, Math.max(1, Math.round(cappedDays / 30)));
  return `Probationary Employment (${cappedDays} Calendar Days / ${approxMonths} Months Max per Art. 296 [281])`;
}

function formatWorkSetupLabel(raw: string | null | undefined): string {
  const norm = String(raw ?? "onsite")
    .trim()
    .toLowerCase();
  if (norm === "hybrid") return "Hybrid Arrangement (Office + Approved WFH)";
  if (norm === "remote" || norm === "wfh") return "Remote / Work-From-Home (WFH)";
  return "On-Site (Designated Office Branch)";
}

function formatPayCadenceLabel(raw: string | null | undefined): string {
  const norm = String(raw ?? "semi_monthly")
    .trim()
    .toLowerCase();
  if (norm === "monthly") {
    return "Monthly (End of Month, compliant with Art. 103)";
  }
  if (norm === "bi_weekly" || norm === "bi-weekly") {
    return "Bi-Weekly (Every 2 Weeks, compliant with Art. 103)";
  }
  if (norm === "weekly") {
    return "Weekly (Compliant with Art. 103)";
  }
  return "Semi-Monthly (Every 15th and 30th/End of the Month per Art. 103, Labor Code)";
}

/**
 * Generates a formal 7-Section Philippine Employment Contract & Job Offer PDF
 * using zero-dependency `pdf-lib` with A4 multi-page layout, automatic page breaks,
 * running headers/footers, Tier 1 (Company) & Tier 2 (Role-Specific) policy clauses,
 * and dual E-Signature blocks (RA 8792).
 */
export async function generatePhilippineJobOfferPdf(
  input: PhilippineJobOfferPdfInput
): Promise<GeneratedPhilippineContractPdf> {
  // Enforce Art. 296 probationary period cap
  const probCheck = validateProbationaryPeriodCap({
    employmentStatus: input.employmentClassification ?? "probationary",
    probationDays: input.probationDays ?? 180,
  });
  if (!probCheck.valid) {
    throw new Error(probCheck.error);
  }

  const companyPolicies = normalizeCompanyPolicies(input.companyPolicies);
  const rolePolicies = normalizeRolePolicies(input.rolePolicies);

  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const oblique = await doc.embedFont(StandardFonts.HelveticaOblique);
  const kayodWhiteLogo = await doc.embedPng(
    base64ToUint8Array(KAYOD_LOGO_WHITE_PNG_BASE64)
  );

  const refNumber =
    input.referenceNumber?.trim() ||
    (input.offerId
      ? `PH-EMP-${input.offerId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase()}`
      : "PH-EMP-CONTRACT");

  const companyName = input.companyName?.trim() || "Employer";
  const branchDisplay = input.branchName?.trim()
    ? input.branchAddress?.trim()
      ? `${input.branchName.trim()} - ${input.branchAddress.trim()}`
      : input.branchName.trim()
    : input.companyAddress?.trim() || "Main Office Branch (Philippines)";

  const pages: PDFPage[] = [];
  let currentPage!: PDFPage;
  let y = TOP_START_Y;

  const drawRunningHeader = (page: PDFPage, isFirstPage: boolean) => {
    if (isFirstPage) {
      const bannerHeight = 82;
      page.drawRectangle({
        x: 0,
        y: PAGE_HEIGHT - bannerHeight,
        width: PAGE_WIDTH,
        height: bannerHeight,
        color: NAVY,
      });

      page.drawText(sanitizeWinAnsiText(companyName.toUpperCase()), {
        x: MARGIN_X,
        y: PAGE_HEIGHT - 30,
        size: 13,
        font: bold,
        color: rgb(1, 1, 1),
      });

      page.drawText(
        sanitizeWinAnsiText(branchDisplay).slice(0, 92),
        {
          x: MARGIN_X,
          y: PAGE_HEIGHT - 45,
          size: 8.2,
          font: regular,
          color: rgb(0.82, 0.85, 0.95),
        }
      );

      page.drawText(
        "PHILIPPINE EMPLOYMENT CONTRACT & FORMAL JOB OFFER",
        {
          x: MARGIN_X,
          y: PAGE_HEIGHT - 64,
          size: 10.2,
          font: bold,
          color: rgb(0.92, 0.94, 1),
        }
      );

      const refLabel = sanitizeWinAnsiText(`Ref: ${refNumber}`);
      const refW = regular.widthOfTextAtSize(refLabel, 8.2);
      page.drawText(refLabel, {
        x: PAGE_WIDTH - MARGIN_X - refW,
        y: PAGE_HEIGHT - 30,
        size: 8.2,
        font: regular,
        color: rgb(0.85, 0.88, 0.98),
      });

      const kayodBadgeText = "Kayod";
      const kayodBadgeTextW = bold.widthOfTextAtSize(kayodBadgeText, 8);
      const kayodLogoSize = 11;
      page.drawImage(kayodWhiteLogo, {
        x: PAGE_WIDTH - MARGIN_X - kayodBadgeTextW - kayodLogoSize - 4,
        y: PAGE_HEIGHT - 49,
        width: kayodLogoSize,
        height: kayodLogoSize,
        opacity: 0.85,
      });
      page.drawText(kayodBadgeText, {
        x: PAGE_WIDTH - MARGIN_X - kayodBadgeTextW,
        y: PAGE_HEIGHT - 46,
        size: 8,
        font: bold,
        color: rgb(0.88, 0.9, 1),
      });

      const statusText = input.candidateSignedAt
        ? "STATUS: EXECUTED & E-SIGNED (RA 8792)"
        : "STATUS: FORMAL OFFER FOR ACCEPTANCE";
      const statusW = bold.widthOfTextAtSize(statusText, 7.8);
      page.drawText(statusText, {
        x: PAGE_WIDTH - MARGIN_X - statusW,
        y: PAGE_HEIGHT - 64,
        size: 7.8,
        font: bold,
        color: input.candidateSignedAt
          ? rgb(0.65, 0.96, 0.8)
          : rgb(0.98, 0.86, 0.55),
      });

      return PAGE_HEIGHT - bannerHeight - 26;
    }

    // Continuation header on page 2+
    const subBannerH = 44;
    page.drawRectangle({
      x: 0,
      y: PAGE_HEIGHT - subBannerH,
      width: PAGE_WIDTH,
      height: subBannerH,
      color: NAVY,
    });

    page.drawText(
      sanitizeWinAnsiText(
        `${companyName.toUpperCase()} — EMPLOYMENT CONTRACT (${input.candidateName})`
      ).slice(0, 78),
      {
        x: MARGIN_X,
        y: PAGE_HEIGHT - 27,
        size: 9,
        font: bold,
        color: rgb(1, 1, 1),
      }
    );

    const refLabel = sanitizeWinAnsiText(`Ref: ${refNumber}`);
    const refW = regular.widthOfTextAtSize(refLabel, 8);
    page.drawText(refLabel, {
      x: PAGE_WIDTH - MARGIN_X - refW,
      y: PAGE_HEIGHT - 27,
      size: 8,
      font: regular,
      color: rgb(0.85, 0.88, 0.98),
    });

    return PAGE_HEIGHT - subBannerH - 26;
  };

  const addNewPage = () => {
    const isFirst = pages.length === 0;
    const page = doc.addPage(PageSizes.A4);
    pages.push(page);
    currentPage = page;
    y = drawRunningHeader(page, isFirst);
  };

  const ensureSpace = (neededHeight: number) => {
    if (y - neededHeight < BOTTOM_LIMIT_Y) {
      addNewPage();
    }
  };

  const drawSectionHeading = (sectionNum: number, title: string) => {
    ensureSpace(44);
    y -= 6;
    const boxH = 24;
    currentPage.drawRectangle({
      x: MARGIN_X,
      y: y - boxH + 5,
      width: CONTENT_WIDTH,
      height: boxH,
      color: TINT_BG,
      borderColor: BORDER_COLOR,
      borderWidth: 0.9,
    });
    currentPage.drawRectangle({
      x: MARGIN_X,
      y: y - boxH + 5,
      width: 4,
      height: boxH,
      color: NAVY,
    });
    currentPage.drawText(
      sanitizeWinAnsiText(`SECTION ${sectionNum}. ${title.toUpperCase()}`),
      {
        x: MARGIN_X + 12,
        y: y - 11,
        size: 9.5,
        font: bold,
        color: NAVY,
      }
    );
    y -= boxH + 10;
  };

  const drawParagraph = (
    text: string,
    options?: {
      font?: PDFFont;
      size?: number;
      color?: ReturnType<typeof rgb>;
      indent?: number;
      lineGap?: number;
      afterGap?: number;
    }
  ) => {
    const f = options?.font ?? regular;
    const sz = options?.size ?? 9.2;
    const col = options?.color ?? SLATE_DARK;
    const indent = options?.indent ?? 0;
    const lineGap = options?.lineGap ?? 13.5;
    const afterGap = options?.afterGap ?? 6;

    const lines = wrapText(text, f, sz, CONTENT_WIDTH - indent);
    for (const line of lines) {
      if (!line) {
        y -= 6;
        continue;
      }
      ensureSpace(lineGap + 4);
      currentPage.drawText(line, {
        x: MARGIN_X + indent,
        y,
        size: sz,
        font: f,
        color: col,
      });
      y -= lineGap;
    }
    y -= afterGap;
  };

  const drawKeyValueGrid = (rows: Array<[string, string]>) => {
    const valueX = MARGIN_X + 165;
    const valueColumnMaxWidth = MARGIN_X + CONTENT_WIDTH - 12 - valueX;
    const lineH = 12.5;
    const rowGap = 4.5;

    const wrappedRows = rows.map(([label, value]) => ({
      label,
      lines: wrapText(value || "N/A", regular, 8.8, valueColumnMaxWidth),
    }));

    const contentH = wrappedRows.reduce(
      (sum, row) => sum + row.lines.length * lineH + rowGap,
      0
    );
    const boxH = contentH + 14;
    ensureSpace(boxH + 10);

    currentPage.drawRectangle({
      x: MARGIN_X,
      y: y - boxH + 6,
      width: CONTENT_WIDTH,
      height: boxH,
      color: TINT_BG,
      borderColor: BORDER_COLOR,
      borderWidth: 0.8,
    });

    let rowY = y - 10;
    for (const row of wrappedRows) {
      currentPage.drawText(sanitizeWinAnsiText(`${row.label}:`), {
        x: MARGIN_X + 12,
        y: rowY,
        size: 8.8,
        font: bold,
        color: SLATE_MUTED,
      });
      row.lines.forEach((line, idx) => {
        currentPage.drawText(line, {
          x: valueX,
          y: rowY - idx * lineH,
          size: 8.8,
          font: regular,
          color: SLATE_DARK,
        });
      });
      rowY -= row.lines.length * lineH + rowGap;
    }

    y -= boxH + 8;
  };

  const drawPolicyBlock = (
    tierBadge: "COMPANY-WIDE POLICY (TIER 1)" | "ROLE-SPECIFIC CLAUSE (TIER 2)",
    heading: string,
    bodyText: string
  ) => {
    const cleanBody = bodyText.trim();
    if (!cleanBody) return;

    const isRole = tierBadge.includes("TIER 2");
    const boxInnerWidth = CONTENT_WIDTH - 24;
    const headerText = `[${tierBadge}] ${heading}`;
    const headerLines = wrapText(headerText, bold, 8.4, boxInnerWidth);
    const lines = wrapText(cleanBody, regular, 8.8, boxInnerWidth);
    const headerLineH = 11.5;
    const lineH = 12.5;
    const boxH = headerLines.length * headerLineH + lines.length * lineH + 22.5;

    ensureSpace(Math.min(boxH + 10, 120));

    // If the box fits on the current page, draw a framed callout; otherwise stream line-by-line
    if (y - boxH >= BOTTOM_LIMIT_Y) {
      currentPage.drawRectangle({
        x: MARGIN_X,
        y: y - boxH + 6,
        width: CONTENT_WIDTH,
        height: boxH,
        color: isRole ? ROLE_TINT_BG : TINT_BG,
        borderColor: isRole ? ROLE_BORDER : BORDER_COLOR,
        borderWidth: 0.85,
      });

      let headerY = y - 11;
      for (const hLine of headerLines) {
        currentPage.drawText(hLine, {
          x: MARGIN_X + 12,
          y: headerY,
          size: 8.4,
          font: bold,
          color: NAVY,
        });
        headerY -= headerLineH;
      }

      let lineY = y - 11 - headerLines.length * headerLineH - 2.5;
      for (const line of lines) {
        currentPage.drawText(line, {
          x: MARGIN_X + 12,
          y: lineY,
          size: 8.8,
          font: regular,
          color: SLATE_DARK,
        });
        lineY -= lineH;
      }

      y -= boxH + 8;
    } else {
      drawParagraph(headerText, {
        font: bold,
        size: 8.8,
        color: NAVY,
        afterGap: 2,
      });
      drawParagraph(cleanBody, {
        font: regular,
        size: 8.8,
        indent: 8,
        afterGap: 8,
      });
    }
  };

  // Start Page 1
  addNewPage();

  // Preamble
  drawParagraph(
    `This Philippine Employment Contract ("Agreement") is entered into by and between ${companyName} ("Employer"), with principal office branch at ${branchDisplay}, and ${input.candidateName} ("Employee"), under the terms, statutory protections, and company/role-specific policies set forth below.`
  );

  // =========================================================================
  // SECTION 1 — Parties, Position, Reporting Line & Classification
  // =========================================================================
  drawSectionHeading(
    1,
    "Parties, Position, Reporting Line & Classification"
  );

  const probationDays = Math.min(
    180,
    Math.max(0, Number(input.probationDays ?? 180) || 180)
  );
  const classificationText = formatClassificationLabel(
    input.employmentClassification,
    probationDays
  );

  drawKeyValueGrid([
    ["Employer / Company", companyName],
    [
      "Employee Legal Name",
      `${input.candidateName}${input.candidateEmail ? ` (${input.candidateEmail})` : ""}`,
    ],
    [
      "Position / Role Title",
      `${input.position}${input.jobLevelLabel ? ` (${input.jobLevelLabel})` : ""}`,
    ],
    ["Department", input.department?.trim() || "General Operations"],
    [
      "Reporting Supervisor",
      input.reportingSupervisor?.trim() || "Designated Department Supervisor / Team Lead",
    ],
    ["Target Start Date", formatManilaContractDate(input.startDate)],
    ["Employment Classification", classificationText],
  ]);

  drawParagraph(
    "Article 296 [281] Probationary Period Rule: Where employment is probationary, the probationary period shall not exceed six (6) months (180 calendar days) from the Employee's first day of work. The Employee is hereby informed at the time of engagement of the reasonable regularization standards prescribed by the Employer."
  );

  drawPolicyBlock(
    "COMPANY-WIDE POLICY (TIER 1)",
    "Baseline Probationary & Regularization Standards",
    companyPolicies.probationary_standards_policy
  );

  drawPolicyBlock(
    "ROLE-SPECIFIC CLAUSE (TIER 2)",
    `Role-Specific Regularization KPIs & Performance Standards (${input.position})`,
    rolePolicies.role_probationary_kpis ||
      `Achieve satisfactory technical, operational, and quality benchmarks assigned for the ${input.position} role during the 3rd-month and 5th-month probationary evaluations.`
  );

  // =========================================================================
  // SECTION 2 — Place of Work, Work Setup, Hours & Role Operational Rules
  // =========================================================================
  drawSectionHeading(
    2,
    "Place of Work, Work Setup, Hours & Role Operational Rules"
  );

  const shiftWindow = `${input.shiftStart || "08:00"} to ${input.shiftEnd || "17:00"}`;
  const normalizedDaysInfo = normalizeWorkDays(input.workDays);
  const workDaysText = normalizedDaysInfo.days.join(", ");
  const resolvedWorkDaysPerWeek =
    typeof input.workDaysPerWeek === "number" && input.workDaysPerWeek > 1
      ? input.workDaysPerWeek
      : normalizedDaysInfo.count;
  const scheduleSummary =
    input.workScheduleSummary?.trim() ||
    `Standard Shift: ${shiftWindow} (${workDaysText} - ${resolvedWorkDaysPerWeek} Work Days / Week)`;

  drawKeyValueGrid([
    ["Designated Office Branch", branchDisplay],
    ["Contracted Work Setup", formatWorkSetupLabel(input.workSetup)],
    ["Shift & Workweek Schedule", scheduleSummary],
    [
      "Work Days / Week",
      `${resolvedWorkDaysPerWeek} Work Days / Week (${workDaysText})`,
    ],
    [
      "Statutory Hours & Rest Day",
      "8 hours/day normal work; at least 24 consecutive hours rest day after 6 workdays (Arts. 83-91)",
    ],
  ]);

  drawPolicyBlock(
    "COMPANY-WIDE POLICY (TIER 1)",
    "Working Hours, Rest Periods, Overtime & Night Shift Differential (Arts. 83-91)",
    companyPolicies.working_hours_and_ot_policy
  );

  drawPolicyBlock(
    "COMPANY-WIDE POLICY (TIER 1)",
    "Attendance, Geofence Timekeeping & Work Setup Policy",
    companyPolicies.attendance_and_work_setup_policy
  );

  if (rolePolicies.role_work_and_equipment_policy) {
    drawPolicyBlock(
      "ROLE-SPECIFIC CLAUSE (TIER 2)",
      `Role Work Setup, Equipment Custody & Field/On-Call Rules (${input.position})`,
      rolePolicies.role_work_and_equipment_policy
    );
  }

  // =========================================================================
  // SECTION 3 — Compensation, Pay Schedule & De Minimis Benefits
  // =========================================================================
  drawSectionHeading(
    3,
    "Compensation, Pay Schedule & De Minimis Benefits"
  );

  const basicPayStr = `${formatPhpAscii(input.monthlyBasicSalary)} / month`;
  const payCadenceStr = formatPayCadenceLabel(input.payFrequency);

  const allowanceItems: ContractAllowanceItem[] =
    Array.isArray(input.allowances) && input.allowances.length > 0
      ? input.allowances.filter((a) => Number(a.amount) > 0)
      : [];

  const totalMonthlyAllowances =
    input.monthlyAllowanceTotal != null
      ? Number(input.monthlyAllowanceTotal)
      : allowanceItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);

  const compRows: Array<[string, string]> = [
    ["Monthly Basic Salary", basicPayStr],
    ["Pay Schedule (Art. 103)", payCadenceStr],
    [
      "Monthly De Minimis / Allowances",
      totalMonthlyAllowances > 0
        ? `${formatPhpAscii(totalMonthlyAllowances)} / month (BIR Non-Taxable De Minimis up to statutory ceilings)`
        : "Per Company De Minimis Schedule",
    ],
    [
      "Mandatory 13th-Month Pay",
      "Guaranteed 1/12 of total basic salary earned within the calendar year, payable on or before Dec 24 (P.D. 851)",
    ],
  ];

  if (Number(input.attendanceIncentive) > 0) {
    compRows.push([
      "Attendance Incentive",
      `${formatPhpAscii(input.attendanceIncentive)} / month (subject to 0 lates & 0 absences)`,
    ]);
  }
  if (Number(input.performanceBonus) > 0) {
    compRows.push([
      "Performance Incentive / Bonus",
      `${formatPhpAscii(input.performanceBonus)} (subject to KPI attainment)`,
    ]);
  }

  drawKeyValueGrid(compRows);

  if (allowanceItems.length > 0) {
    const itemizedLines = allowanceItems
      .map(
        (item) =>
          `- ${item.label}: ${formatPhpAscii(item.amount)}${item.cadence ? ` (${item.cadence})` : " / month"}`
      )
      .join("\n");
    drawPolicyBlock(
      "ROLE-SPECIFIC CLAUSE (TIER 2)",
      "Itemized BIR De Minimis Allowances & Role Incentives",
      itemizedLines
    );
  }

  drawParagraph(
    "Article 103 Time of Payment & Withholding Taxes: Wages shall be paid at intervals not exceeding sixteen (16) days. All compensation and taxable benefits beyond BIR non-taxable De Minimis thresholds under the TRAIN Law (R.A. 10963) shall be subject to applicable Philippine withholding tax."
  );

  // =========================================================================
  // SECTION 4 — Statutory Government Benefits & Leave Entitlements
  // =========================================================================
  drawSectionHeading(
    4,
    "Statutory Government Benefits & Leave Entitlements"
  );

  const leaveSummary =
    input.leaveCreditsSummary?.trim() ||
    (Number(input.vacationLeaveDays) > 0 || Number(input.sickLeaveDays) > 0
      ? `${Number(input.vacationLeaveDays ?? 15)} Days Vacation Leave (VL) + ${Number(input.sickLeaveDays ?? 15)} Days Sick Leave (SL) / year`
      : `${Math.max(5, Number(input.serviceIncentiveLeaveDays ?? 5))} Days Service Incentive Leave (SIL) / year (Art. 95)`);

  drawKeyValueGrid([
    [
      "Statutory Contributions",
      "Mandatory Employer-Employee Remittance to SSS, PhilHealth (NHIP), and Pag-IBIG (HDMF)",
    ],
    [
      "Service Incentive Leave (Art. 95)",
      "Minimum 5 days paid Service Incentive Leave (SIL) after 1 year of service (or integrated into VL/SL)",
    ],
    ["Contracted Leave Credits", leaveSummary],
    [
      "HMO & Healthcare Coverage",
      input.hmoCoverage?.trim() || "Per Company Healthcare Policy",
    ],
  ]);

  drawParagraph(
    "In addition to the above company leave credits, the Employee shall be entitled to all applicable Philippine statutory leaves, including Expanded Maternity Leave (R.A. 11210), Paternity Leave (R.A. 8187), Solo Parent Leave (R.A. 8972 / R.A. 11861), Special Leave for Women (R.A. 9710), and VAWC Leave (R.A. 9262), subject to statutory eligibility requirements."
  );

  // =========================================================================
  // SECTION 5 — Confidentiality, Non-Disclosure & Intellectual Property
  // =========================================================================
  drawSectionHeading(
    5,
    "Confidentiality, Non-Disclosure & Intellectual Property"
  );

  drawPolicyBlock(
    "COMPANY-WIDE POLICY (TIER 1)",
    "Company Non-Disclosure & Intellectual Property Ownership (R.A. 8293)",
    companyPolicies.confidentiality_and_ip_policy
  );

  if (rolePolicies.role_confidentiality_and_ip) {
    drawPolicyBlock(
      "ROLE-SPECIFIC CLAUSE (TIER 2)",
      `Role-Specific Confidentiality, Data Protection & IP Terms (${input.position})`,
      rolePolicies.role_confidentiality_and_ip
    );
  }

  // =========================================================================
  // SECTION 6 — Company Code of Conduct, Role-Specific Clauses & Data Privacy Consent (RA 10173)
  // =========================================================================
  drawSectionHeading(
    6,
    "Company Code of Conduct, Role-Specific Clauses & Data Privacy (RA 10173)"
  );

  drawPolicyBlock(
    "COMPANY-WIDE POLICY (TIER 1)",
    "Company Code of Conduct, Workplace Standards & Twin-Notice Due Process",
    companyPolicies.code_of_conduct_policy
  );

  if (rolePolicies.role_additional_clauses) {
    drawPolicyBlock(
      "ROLE-SPECIFIC CLAUSE (TIER 2)",
      `Additional Role-Specific Terms & Conditions (${input.position})`,
      rolePolicies.role_additional_clauses
    );
  }

  if (input.offerNotes?.trim()) {
    drawPolicyBlock(
      "ROLE-SPECIFIC CLAUSE (TIER 2)",
      "Special Offer Notes & Conditions",
      input.offerNotes.trim()
    );
  }

  drawParagraph(
    "Data Privacy Act of 2012 (Republic Act No. 10173) Consent: By executing this Agreement, the Employee explicitly consents to the collection, processing, storage, and lawful sharing of their personal and sensitive personal information by the Employer for human resource administration, payroll computation, statutory government remittances (BIR, SSS, PhilHealth, Pag-IBIG), HMO enrollment, and legitimate business operations in compliance with R.A. 10173 and National Privacy Commission (NPC) regulations."
  );

  // =========================================================================
  // SECTION 7 — Resignation Notice (Art. 300), Termination & Dual E-Signature Block
  // =========================================================================
  drawSectionHeading(
    7,
    "Resignation Notice (Art. 300), Termination & Dual E-Signature Block"
  );

  drawParagraph(
    "1. Voluntary Resignation (Article 300 [285], Labor Code): An Employee may terminate the employer-employee relationship without just cause by serving a written notice on the Employer at least thirty (30) calendar days in advance, and completing departmental exit clearance and property turnover."
  );
  drawParagraph(
    "2. Security of Tenure & Authorized/Just Causes (Articles 297-299 [282-284]): The Employer shall not terminate the services of the Employee except for just or authorized causes provided by the Labor Code of the Philippines and after observance of statutory procedural due process."
  );
  drawParagraph(
    "3. Electronic Signature Validity (Republic Act No. 8792): Pursuant to the Philippine Electronic Commerce Act of 2000 (R.A. 8792), the parties agree that electronic signatures affixed to this Employment Contract carry the full legal force, admissibility, and binding effect of an original handwritten signature."
  );

  // Acceptance Deadline Line in Section 7
  if (input.expiresAt) {
    ensureSpace(26);
    const validUntilStr = formatManilaContractDateTime(input.expiresAt);
    currentPage.drawRectangle({
      x: MARGIN_X,
      y: y - 20,
      width: CONTENT_WIDTH,
      height: 22,
      color: TINT_BG,
      borderColor: BORDER_COLOR,
      borderWidth: 0.75,
    });
    currentPage.drawText(
      sanitizeWinAnsiText(`Offer Valid Until: ${validUntilStr}`),
      {
        x: MARGIN_X + 10,
        y: y - 13,
        size: 8.5,
        font: bold,
        color: NAVY,
      }
    );
    y -= 28;
  }

  // Dual E-Signature Block (side by side)
  const sigBoxHeight = 156;
  ensureSpace(sigBoxHeight + 24);

  const colGap = 16;
  const colWidth = (CONTENT_WIDTH - colGap) / 2;
  const leftX = MARGIN_X;
  const rightX = MARGIN_X + colWidth + colGap;
  const boxTopY = y;

  const isCandidateSigned = Boolean(
    input.candidateSignedAt || input.candidateSignaturePngBase64
  );

  const hrSignerName =
    input.hrSignerName?.trim() || `${companyName} Human Resources`;
  const hrSignerTitle =
    input.hrSignerTitle?.trim() || "Authorized HR Representative";

  const hrRawBytes =
    input.hrSignatureBytes && input.hrSignatureBytes.length > 0
      ? input.hrSignatureBytes
      : input.hrSignaturePngBase64
        ? decodePngDataUrl(input.hrSignaturePngBase64)
        : null;

  const isHrCountersigned = Boolean(
    input.hrCountersignedAt && hrRawBytes && hrRawBytes.length > 0
  );

  // Employer / HR Box
  currentPage.drawRectangle({
    x: leftX,
    y: boxTopY - sigBoxHeight,
    width: colWidth,
    height: sigBoxHeight,
    color: isHrCountersigned ? EMERALD_BG : TINT_BG,
    borderColor: isHrCountersigned ? EMERALD_BORDER : BORDER_COLOR,
    borderWidth: 1,
  });

  currentPage.drawText("FOR THE EMPLOYER / HR AUTHORIZED SIGNATORY", {
    x: leftX + 10,
    y: boxTopY - 16,
    size: 7.8,
    font: bold,
    color: isHrCountersigned ? EMERALD_TEXT : NAVY,
  });

  let embeddedHrSignature = false;
  if (isHrCountersigned && hrRawBytes && hrRawBytes.length > 0) {
    try {
      let hrImg;
      try {
        hrImg = await doc.embedPng(hrRawBytes);
      } catch {
        hrImg = await doc.embedJpg(hrRawBytes);
      }
      const scale = Math.min(195 / hrImg.width, 46 / hrImg.height, 1);
      const drawW = hrImg.width * scale;
      const drawH = hrImg.height * scale;
      currentPage.drawImage(hrImg, {
        x: leftX + (colWidth - drawW) / 2,
        y: boxTopY - 78,
        width: drawW,
        height: drawH,
      });
      embeddedHrSignature = true;
    } catch {
      embeddedHrSignature = false;
    }
  }

  if (!embeddedHrSignature) {
    currentPage.drawText("[Awaiting HR Admin Countersignature]", {
      x: leftX + 12,
      y: boxTopY - 58,
      size: 8.2,
      font: oblique,
      color: SLATE_MUTED,
    });
  }

  currentPage.drawLine({
    start: { x: leftX + 10, y: boxTopY - 82 },
    end: { x: leftX + colWidth - 10, y: boxTopY - 82 },
    thickness: 0.8,
    color: embeddedHrSignature ? EMERALD_TEXT : NAVY,
  });

  currentPage.drawText(sanitizeWinAnsiText(hrSignerName).slice(0, 38), {
    x: leftX + 10,
    y: boxTopY - 95,
    size: 9,
    font: bold,
    color: SLATE_DARK,
  });

  currentPage.drawText(sanitizeWinAnsiText(hrSignerTitle).slice(0, 42), {
    x: leftX + 10,
    y: boxTopY - 108,
    size: 8,
    font: regular,
    color: SLATE_MUTED,
  });

  if (embeddedHrSignature && input.hrCountersignedAt) {
    const countersignedStr = formatManilaContractDateTime(
      input.hrCountersignedAt
    );
    currentPage.drawText(
      sanitizeWinAnsiText(`Date Countersigned: ${countersignedStr}`).slice(0, 46),
      {
        x: leftX + 10,
        y: boxTopY - 122,
        size: 7.5,
        font: bold,
        color: EMERALD_TEXT,
      }
    );
  } else {
    const pendingHrStatus = isCandidateSigned
      ? "Status: Pending HR Admin Countersignature"
      : "Status: Pending Candidate Signature & HR Countersignature";
    currentPage.drawText(pendingHrStatus.slice(0, 60), {
      x: leftX + 10,
      y: boxTopY - 122,
      size: 6.6,
      font: regular,
      color: SLATE_MUTED,
    });
  }

  currentPage.drawText(
    sanitizeWinAnsiText(`Company: ${companyName}`).slice(0, 44),
    {
      x: leftX + 10,
      y: boxTopY - 135,
      size: 7.5,
      font: regular,
      color: SLATE_MUTED,
    }
  );

  // Candidate Acceptance Box
  currentPage.drawRectangle({
    x: rightX,
    y: boxTopY - sigBoxHeight,
    width: colWidth,
    height: sigBoxHeight,
    color: isCandidateSigned ? EMERALD_BG : TINT_BG,
    borderColor: isCandidateSigned ? EMERALD_BORDER : BORDER_COLOR,
    borderWidth: 1,
  });

  currentPage.drawText("EMPLOYEE / CANDIDATE E-SIGNATURE (RA 8792)", {
    x: rightX + 10,
    y: boxTopY - 16,
    size: 7.8,
    font: bold,
    color: isCandidateSigned ? EMERALD_TEXT : NAVY,
  });

  if (input.candidateSignaturePngBase64) {
    try {
      const candPngBytes = decodePngDataUrl(input.candidateSignaturePngBase64);
      const candImg = await doc.embedPng(candPngBytes);
      const scale = Math.min(195 / candImg.width, 46 / candImg.height, 1);
      const drawW = candImg.width * scale;
      const drawH = candImg.height * scale;
      currentPage.drawImage(candImg, {
        x: rightX + (colWidth - drawW) / 2,
        y: boxTopY - 78,
        width: drawW,
        height: drawH,
      });
    } catch {
      currentPage.drawText(sanitizeWinAnsiText(input.candidateName), {
        x: rightX + 14,
        y: boxTopY - 62,
        size: 11,
        font: oblique,
        color: NAVY,
      });
    }
  } else if (isCandidateSigned) {
    currentPage.drawText(sanitizeWinAnsiText(input.candidateName), {
      x: rightX + 14,
      y: boxTopY - 62,
      size: 11,
      font: oblique,
      color: EMERALD_TEXT,
    });
  } else {
    currentPage.drawText("[ Awaiting Candidate Digital Signature ]", {
      x: rightX + 14,
      y: boxTopY - 58,
      size: 8.5,
      font: oblique,
      color: SLATE_MUTED,
    });
  }

  currentPage.drawLine({
    start: { x: rightX + 10, y: boxTopY - 82 },
    end: { x: rightX + colWidth - 10, y: boxTopY - 82 },
    thickness: 0.8,
    color: isCandidateSigned ? EMERALD_TEXT : NAVY,
  });

  currentPage.drawText(
    sanitizeWinAnsiText(input.candidateName).slice(0, 38),
    {
      x: rightX + 10,
      y: boxTopY - 95,
      size: 9,
      font: bold,
      color: SLATE_DARK,
    }
  );

  currentPage.drawText(
    sanitizeWinAnsiText(`Position Accepted: ${input.position}`).slice(0, 42),
    {
      x: rightX + 10,
      y: boxTopY - 108,
      size: 8,
      font: regular,
      color: SLATE_MUTED,
    }
  );

  const candSignedAtText = isCandidateSigned
    ? `Date Signed: ${formatManilaContractDateTime(input.candidateSignedAt)}`
    : "Date Signed: Pending Candidate Acceptance";
  currentPage.drawText(sanitizeWinAnsiText(candSignedAtText).slice(0, 46), {
    x: rightX + 10,
    y: boxTopY - 122,
    size: 7.5,
    font: isCandidateSigned ? bold : regular,
    color: isCandidateSigned ? EMERALD_TEXT : SLATE_MUTED,
  });

  const ipDisplay = input.candidateSignerIp?.trim() || (isCandidateSigned ? "Authenticated Session" : "Pending");
  currentPage.drawText(
    sanitizeWinAnsiText(`Signer IP / Audit: ${ipDisplay}`).slice(0, 46),
    {
      x: rightX + 10,
      y: boxTopY - 135,
      size: 7.5,
      font: regular,
      color: SLATE_MUTED,
    }
  );

  y = boxTopY - sigBoxHeight - 16;

  // Compute preliminary digest over content & metadata so the footer displays an immutable verification digest
  const digestSeed = JSON.stringify({
    refNumber,
    companyName,
    candidateName: input.candidateName,
    position: input.position,
    salary: input.monthlyBasicSalary,
    startDate: input.startDate,
    companyPolicies,
    rolePolicies,
    expiresAt: input.expiresAt ?? null,
    candidateSignedAt: input.candidateSignedAt ?? null,
    candidateSignerIp: input.candidateSignerIp ?? null,
    hrCountersignedAt: input.hrCountersignedAt ?? null,
  });
  const contentVerificationDigest =
    input.preComputedSha256?.trim() ||
    createHash("sha256").update(digestSeed).digest("hex");

  // Draw running footer with page numbers and SHA-256 verification digest on every page
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: MARGIN_X, y: 44 },
      end: { x: PAGE_WIDTH - MARGIN_X, y: 44 },
      thickness: 0.75,
      color: BORDER_COLOR,
    });

    const footerLeft = sanitizeWinAnsiText(
      `Kayod HRIS Native PH Employment Contract (RA 8792 / RA 10173) | Ref: ${refNumber} | SHA-256: ${contentVerificationDigest.slice(0, 24)}...`
    );
    p.drawText(footerLeft, {
      x: MARGIN_X,
      y: 30,
      size: 7.5,
      font: regular,
      color: SLATE_MUTED,
    });

    const pageLabel = `Page ${idx + 1} of ${totalPages}`;
    const pageW = bold.widthOfTextAtSize(pageLabel, 7.8);
    p.drawText(pageLabel, {
      x: PAGE_WIDTH - MARGIN_X - pageW,
      y: 30,
      size: 7.8,
      font: bold,
      color: NAVY,
    });
  });

  const pdfBytes = await doc.save();
  const sha256 = computeContractPdfSha256(pdfBytes);

  return {
    pdfBytes,
    sha256,
    pageCount: totalPages,
  };
}
