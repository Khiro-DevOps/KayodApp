import * as dotenv from "dotenv";
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import { computeAndStoreApplicationMatch } from "../lib/match-scoring";
import { getObjectPathFromPublicUrl, getResumeBucketName } from "../lib/supabase/storage";

// ============================================================================
// Constants & Safety Guardrails
// ============================================================================

const DEMO_DOMAIN = "@demo.kayod.ph";
const DEMO_PASSWORD = process.env.KAYOD_DEMO_PASSWORD || "KayodDemo2026!";
const SG_TENANT_ID = "d4daade6-70b7-4dc3-9049-5e7b3fde52c0";
const SG_COMPANY_FALLBACK_NAME = "SG Engineering";

/**
 * Existing production/dev accounts that MUST NEVER be modified or deleted.
 */
const PROTECTED_EMAILS = new Set([
  "bry1@gmail.com",
  "sgcompany@hr.com",
]);

type ValidUserRole = "candidate" | "employee" | "hr_manager" | "admin" | "hr";
type HrSubRole = "hr_admin" | "hr_generalist" | "recruiter" | "payroll_officer";
type WorkSetup = "onsite" | "hybrid" | "remote" | "wfh";
type JobLevel = "staff" | "team_lead" | "supervisor" | "manager";

interface CredentialRow {
  role: string;
  company: string;
  name: string;
  email: string;
  password: string;
  stageOrDept: string;
}

interface ExternalCompanySeed {
  name: string;
  industry: string;
  companySize: string;
  address: string;
  hrAdmin: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    city: string;
  };
  branch: {
    name: string;
    address: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
  };
  jobs: Array<{
    title: string;
    description: string;
    requirements: string;
    responsibilities: string;
    location: string;
    workSetup: WorkSetup;
    salaryMin: number;
    salaryMax: number;
    industry: string;
    jobCategory: string;
    requiredSkills: string[];
    slots: number;
    minExperience: number;
    riceAllowance: number;
    transportAllowance: number;
    internetAllowance: number;
  }>;
}

type ResumeOrigin = "kayod_ai" | "self_uploaded";

interface CandidateExperienceEntry {
  title: string;
  company: string;
  dates: string;
  bullets: string[];
}

interface CandidateSeed {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  city: string;
  address: string;
  workSetup: WorkSetup;
  resumeOrigin: ResumeOrigin;
  headline: string;
  skills: string[];
  certifications?: string[];
  experienceTitle: string;
  experienceCompany: string;
  experienceDates: string;
  experienceBullets: string[];
  priorExperience?: CandidateExperienceEntry;
  educationDegree: string;
  educationSchool: string;
  graduationYear: string;
  sgJobIndex: number;
  status:
    | "applied"
    | "screening"
    | "hr_interview"
    | "technical_interview"
    | "offer_sent"
    | "rejected";
  stageLabel: string;
  coverLetter: string;
  hrNotes: string;
  rejectionReason?: string;
  externalCompanyIndex?: number;
}

interface EmployeeSeed {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  city: string;
  address: string;
  departmentName: string;
  jobTitle: string;
  jobLevel: JobLevel;
  workMode: "onsite" | "hybrid" | "remote";
  dailyWorkModes: Record<string, "onsite" | "wfh" | "off">;
  baseSalary: number;
  monthlyAllowance: number;
  attendanceIncentive: number;
  startDaysAgo: number;
  shiftStart: string;
  shiftEnd: string;
  reportsToLead?: boolean;
  isLead?: boolean;
  remoteCoords?: { lat: number; lng: number; address: string };
}

// ============================================================================
// Seed Data Definitions
// ============================================================================

const EXTERNAL_COMPANIES: ExternalCompanySeed[] = [
  {
    name: "Cebu CloudWorks Inc.",
    industry: "Information Technology",
    companySize: "51-200",
    address: "12F Skyrise 4B, W. Geonzon St., Cebu IT Park, Apas, Cebu City 6000",
    hrAdmin: {
      firstName: "Clarissa",
      lastName: "Villanueva",
      email: "hr.cloudworks@demo.kayod.ph",
      phone: "+63 917 812 4401",
      city: "Cebu City",
    },
    branch: {
      name: "Cebu IT Park HQ",
      address: "12F Skyrise 4B, W. Geonzon St., Cebu IT Park, Apas, Cebu City",
      latitude: 10.3304,
      longitude: 123.9065,
      radiusMeters: 250,
    },
    jobs: [
      {
        title: "Cloud Infrastructure Engineer",
        description:
          "Design, automate, and scale multi-region AWS and Kubernetes workloads supporting enterprise SaaS clients across Southeast Asia.",
        requirements:
          "- 3+ years managing AWS (ECS/EKS, RDS, VPC, IAM)\n- Strong Terraform and GitHub Actions CI/CD proficiency\n- Linux networking, observability (Datadog/Grafana), and incident response experience",
        responsibilities:
          "- Maintain 99.95% uptime across production clusters\n- Author reusable Infrastructure-as-Code modules\n- Partner with security and engineering teams on SOC 2 readiness",
        location: "Cebu IT Park, Cebu City",
        workSetup: "hybrid",
        salaryMin: 68000,
        salaryMax: 92000,
        industry: "Information Technology",
        jobCategory: "Cloud & DevOps",
        requiredSkills: ["AWS", "Terraform", "Kubernetes", "Docker", "Linux", "CI/CD"],
        slots: 2,
        minExperience: 3,
        riceAllowance: 2000,
        transportAllowance: 1500,
        internetAllowance: 1500,
      },
      {
        title: "Senior React / Next.js Developer",
        description:
          "Build fast, accessible multi-tenant web applications using React 19, Next.js App Router, TypeScript, and Tailwind CSS.",
        requirements:
          "- 4+ years building production React and TypeScript applications\n- Deep familiarity with Next.js Server Components, REST/GraphQL APIs, and state management\n- Experience with automated testing (Vitest/Playwright)",
        responsibilities:
          "- Architect reusable design-system components and client workflows\n- Lead code reviews and mentor mid-level frontend engineers\n- Optimize Core Web Vitals and API caching layers",
        location: "Remote (Philippines)",
        workSetup: "remote",
        salaryMin: 75000,
        salaryMax: 105000,
        industry: "Information Technology",
        jobCategory: "Software Engineering",
        requiredSkills: ["React", "Next.js", "TypeScript", "Tailwind CSS", "PostgreSQL", "Vitest"],
        slots: 2,
        minExperience: 4,
        riceAllowance: 2000,
        transportAllowance: 0,
        internetAllowance: 2000,
      },
      {
        title: "DevOps Site Reliability Engineer",
        description:
          "Own release pipelines, container orchestration, and proactive monitoring for Cebu CloudWorks' core platform services.",
        requirements:
          "- 2+ years in DevOps, SRE, or Systems Engineering\n- Proficiency in Docker, Kubernetes, Prometheus, and Python or Bash scripting\n- Willing to work onsite at Cebu IT Park",
        responsibilities:
          "- Improve deployment velocity and automated rollback safety\n- Triage production alerts and lead blameless postmortems\n- Tune database performance and backup drills",
        location: "Cebu IT Park, Cebu City",
        workSetup: "onsite",
        salaryMin: 58000,
        salaryMax: 78000,
        industry: "Information Technology",
        jobCategory: "Cloud & DevOps",
        requiredSkills: ["Kubernetes", "Docker", "Prometheus", "Python", "Bash", "PostgreSQL"],
        slots: 1,
        minExperience: 2,
        riceAllowance: 2000,
        transportAllowance: 2000,
        internetAllowance: 1000,
      },
    ],
  },
  {
    name: "Visayas FinTech Solutions",
    industry: "Financial Technology",
    companySize: "51-200",
    address: "9F Ayala Life - FGU Center, Mindanao Ave., Cebu Business Park, Cebu City 6000",
    hrAdmin: {
      firstName: "Lorenzo",
      lastName: "Magsaysay",
      email: "hr.visayasfintech@demo.kayod.ph",
      phone: "+63 918 745 2290",
      city: "Cebu City",
    },
    branch: {
      name: "Cebu Business Park Office",
      address: "9F Ayala Life - FGU Center, Cebu Business Park, Cebu City",
      latitude: 10.3173,
      longitude: 123.9058,
      radiusMeters: 200,
    },
    jobs: [
      {
        title: "Backend Payments Engineer",
        description:
          "Develop resilient ledger services, InstaPay/PESONet integrations, and reconciliation pipelines for Visayas FinTech's merchant platform.",
        requirements:
          "- 3+ years with Node.js/TypeScript or Go and PostgreSQL\n- Strong grasp of idempotent APIs, ACID transactions, and webhook security\n- Prior fintech, banking, or payments gateway exposure is a strong plus",
        responsibilities:
          "- Build high-throughput payment settlement endpoints\n- Implement automated daily reconciliation and audit trails\n- Collaborate with compliance and QA teams on BSP-aligned controls",
        location: "Cebu Business Park, Cebu City",
        workSetup: "hybrid",
        salaryMin: 72000,
        salaryMax: 98000,
        industry: "Financial Technology",
        jobCategory: "Software Engineering",
        requiredSkills: ["Node.js", "TypeScript", "PostgreSQL", "REST APIs", "Redis", "Payments"],
        slots: 2,
        minExperience: 3,
        riceAllowance: 2000,
        transportAllowance: 1500,
        internetAllowance: 1500,
      },
      {
        title: "Compliance & Risk Analyst",
        description:
          "Monitor merchant onboarding KYC/AML reviews, prepare regulatory filings, and enforce RA 10173 data privacy standards.",
        requirements:
          "- Bachelor's degree in Accountancy, Finance, Legal Management, or related field\n- 2+ years in AML/KYC compliance, banking risk, or fintech audit\n- Familiarity with BSP circulars and AMLC reporting",
        responsibilities:
          "- Conduct enhanced due diligence on high-volume merchants\n- Maintain risk registers and coordinate internal audit evidence\n- Escalate suspicious transaction alerts promptly",
        location: "Cebu Business Park, Cebu City",
        workSetup: "onsite",
        salaryMin: 42000,
        salaryMax: 56000,
        industry: "Financial Technology",
        jobCategory: "Risk & Compliance",
        requiredSkills: ["KYC", "AML", "BSP Compliance", "Risk Assessment", "SQL", "Excel"],
        slots: 1,
        minExperience: 2,
        riceAllowance: 2000,
        transportAllowance: 2000,
        internetAllowance: 0,
      },
      {
        title: "Mobile App Developer (Flutter)",
        description:
          "Craft smooth, secure mobile wallet and merchant POS experiences for Android and iOS users nationwide.",
        requirements:
          "- 3+ years building production Flutter/Dart applications\n- Experience with biometric auth, QRPh scanning, and offline-first sync\n- Published apps on Google Play Store and Apple App Store",
        responsibilities:
          "- Implement responsive mobile UI flows and secure token storage\n- Write widget and integration tests for checkout journeys\n- Partner with product designers on mobile accessibility",
        location: "Remote (Philippines)",
        workSetup: "remote",
        salaryMin: 65000,
        salaryMax: 88000,
        industry: "Financial Technology",
        jobCategory: "Mobile Engineering",
        requiredSkills: ["Flutter", "Dart", "REST APIs", "Firebase", "Android", "iOS"],
        slots: 2,
        minExperience: 3,
        riceAllowance: 2000,
        transportAllowance: 0,
        internetAllowance: 2000,
      },
    ],
  },
  {
    name: "Mactan Logistics & Supply Corp.",
    industry: "Logistics & Supply Chain",
    companySize: "201-500",
    address: "Unit 4 Mactan Cargo Hub, A.S. Fortuna St., Banilad, Mandaue City, Cebu 6014",
    hrAdmin: {
      firstName: "Marisol",
      lastName: "Cabrera",
      email: "hr.mactanlogistics@demo.kayod.ph",
      phone: "+63 917 609 3318",
      city: "Mandaue City",
    },
    branch: {
      name: "Mandaue Logistics Hub",
      address: "Unit 4 Mactan Cargo Hub, A.S. Fortuna St., Mandaue City, Cebu",
      latitude: 10.3389,
      longitude: 123.9278,
      radiusMeters: 300,
    },
    jobs: [
      {
        title: "Fleet & Warehouse Operations Supervisor",
        description:
          "Oversee daily Cebu-Visayas dispatch operations, cold-chain warehouse SLA compliance, and delivery fleet scheduling.",
        requirements:
          "- 3+ years supervising warehouse, freight, or last-mile logistics teams\n- Strong knowledge of WMS, route optimization, and DOLE safety protocols\n- Amenable to onsite operations in Mandaue City",
        responsibilities:
          "- Lead shift briefings for 25+ warehouse associates and drivers\n- Track on-time dispatch KPIs and inventory cycle accuracy\n- Coordinate preventive maintenance with fleet vendors",
        location: "Mandaue City, Cebu",
        workSetup: "onsite",
        salaryMin: 38000,
        salaryMax: 52000,
        industry: "Logistics & Supply Chain",
        jobCategory: "Operations",
        requiredSkills: ["Warehouse Management", "Fleet Dispatch", "Inventory Control", "WMS", "Excel"],
        slots: 1,
        minExperience: 3,
        riceAllowance: 2000,
        transportAllowance: 2000,
        internetAllowance: 0,
      },
      {
        title: "Supply Chain Data Analyst",
        description:
          "Analyze freight lane costs, demand forecasting accuracy, and warehouse turnaround times across Visayas and Mindanao hubs.",
        requirements:
          "- 2+ years in supply chain analytics, BI, or operations analysis\n- Strong SQL, Power BI or Looker Studio, and advanced Excel modeling\n- Clear executive presentation skills",
        responsibilities:
          "- Build automated weekly SLA and lane-cost dashboards\n- Identify fulfillment bottlenecks and inventory shrinkage trends\n- Partner with procurement on carrier rate benchmarks",
        location: "Mandaue City, Cebu",
        workSetup: "hybrid",
        salaryMin: 44000,
        salaryMax: 60000,
        industry: "Logistics & Supply Chain",
        jobCategory: "Data & Analytics",
        requiredSkills: ["SQL", "Power BI", "Excel", "Supply Chain Analytics", "Python"],
        slots: 1,
        minExperience: 2,
        riceAllowance: 2000,
        transportAllowance: 1500,
        internetAllowance: 1000,
      },
      {
        title: "Customer Dispatch Coordinator",
        description:
          "Serve as the primary point of contact for B2B freight clients, coordinating booking confirmations, POD tracking, and exception handling.",
        requirements:
          "- 1+ year in logistics coordination, freight forwarding, or B2B customer operations\n- Excellent written and verbal English/Cebuano/Filipino communication\n- Organized and comfortable with ERP/TMS software",
        responsibilities:
          "- Confirm daily pickup and delivery windows with key accounts\n- Resolve transit delays proactively with drivers and clients\n- Verify billing weights and proof-of-delivery documents",
        location: "Mandaue City, Cebu",
        workSetup: "onsite",
        salaryMin: 26000,
        salaryMax: 34000,
        industry: "Logistics & Supply Chain",
        jobCategory: "Customer Operations",
        requiredSkills: ["Freight Coordination", "TMS", "Customer Service", "Documentation", "Excel"],
        slots: 2,
        minExperience: 1,
        riceAllowance: 2000,
        transportAllowance: 1500,
        internetAllowance: 0,
      },
    ],
  },
];

const SG_FALLBACK_JOBS = [
  {
    title: "Full-Stack Engineer",
    description:
      "Build and maintain scalable TypeScript, Next.js, and PostgreSQL applications for SG Engineering's enterprise digital platform.",
    requirements:
      "- 3+ years full-stack experience with TypeScript, React/Next.js, and Node.js\n- Solid PostgreSQL schema design and REST API security knowledge\n- Collaborative mindset with strong automated testing habits",
    responsibilities:
      "- Deliver end-to-end features from database migrations to responsive UI\n- Participate in architecture reviews and sprint planning\n- Improve system observability and deployment reliability",
    location: "Cebu City, Philippines",
    workSetup: "hybrid" as WorkSetup,
    salaryMin: 60000,
    salaryMax: 85000,
    industry: "Engineering & Technology",
    jobCategory: "Software Engineering",
    requiredSkills: ["TypeScript", "React", "Next.js", "Node.js", "PostgreSQL", "Tailwind CSS"],
    slots: 2,
    minExperience: 3,
    riceAllowance: 2000,
    transportAllowance: 1500,
    internetAllowance: 1500,
  },
  {
    title: "QA Automation Engineer",
    description:
      "Own end-to-end test automation, regression suites, and release quality gates across web and mobile workflows.",
    requirements:
      "- 2+ years in QA automation using Playwright, Cypress, or Vitest\n- Experience with API contract testing and CI/CD test pipelines\n- Detail-oriented bug triage and root-cause documentation",
    responsibilities:
      "- Expand automated E2E coverage for critical business flows\n- Execute pre-release smoke and regression verification\n- Collaborate with engineers to prevent recurring defects",
    location: "Cebu City, Philippines",
    workSetup: "hybrid" as WorkSetup,
    salaryMin: 48000,
    salaryMax: 68000,
    industry: "Engineering & Technology",
    jobCategory: "Quality Assurance",
    requiredSkills: ["Playwright", "TypeScript", "Vitest", "API Testing", "CI/CD", "SQL"],
    slots: 1,
    minExperience: 2,
    riceAllowance: 2000,
    transportAllowance: 1500,
    internetAllowance: 1500,
  },
  {
    title: "Product Analyst",
    description:
      "Translate product telemetry, funnel metrics, and customer interviews into actionable roadmap insights for SG Engineering.",
    requirements:
      "- 2+ years in product analytics, BI, or data analysis\n- Strong SQL, Looker/Power BI, and experimentation literacy\n- Clear storytelling with engineering and leadership stakeholders",
    responsibilities:
      "- Define KPI dashboards for feature adoption and retention\n- Conduct cohort analysis and A/B test evaluations\n- Partner with PMs on quarterly prioritization",
    location: "Cebu City, Philippines",
    workSetup: "onsite" as WorkSetup,
    salaryMin: 45000,
    salaryMax: 62000,
    industry: "Engineering & Technology",
    jobCategory: "Product & Analytics",
    requiredSkills: ["SQL", "Product Analytics", "Power BI", "Excel", "A/B Testing", "Python"],
    slots: 1,
    minExperience: 2,
    riceAllowance: 2000,
    transportAllowance: 1500,
    internetAllowance: 1000,
  },
];

const SG_CANDIDATES: CandidateSeed[] = [
  // 2 in Applied
  {
    firstName: "Rafael",
    lastName: "Soriano",
    email: "rafael.soriano@demo.kayod.ph",
    phone: "+63 917 310 1101",
    city: "Cebu City",
    address: "Banilad, Cebu City, Cebu",
    workSetup: "hybrid",
    resumeOrigin: "kayod_ai",
    headline: "Data Analyst — SQL, BigQuery & BI",
    skills: [
      "SQL",
      "BigQuery",
      "Python",
      "Pandas",
      "Tableau",
      "Power BI",
      "ETL Pipelines",
      "A/B Testing",
      "Data Visualization",
    ],
    certifications: ["Google Data Analytics Professional Certificate"],
    experienceTitle: "Data Analyst",
    experienceCompany: "Cebu Digital Commerce Corp.",
    experienceDates: "2023 – Present",
    experienceBullets: [
      "Built BigQuery SQL models and Tableau dashboards tracking retention across 45,000+ monthly active accounts",
      "Automated daily Python/Pandas ETL pipelines reducing manual reporting turnaround by 52%",
      "Designed checkout A/B testing experiments that lifted conversion rate by 8.4%",
    ],
    educationDegree: "BS Statistics",
    educationSchool: "University of the Philippines Cebu",
    graduationYear: "2023",
    sgJobIndex: 0,
    status: "applied",
    stageLabel: "Applied",
    coverLetter:
      "Excited to bring my SQL, BigQuery, Python, and Tableau analytics experience to SG Engineering's data team.",
    hrNotes: "Strong UP Cebu Statistics background with direct SQL, BigQuery, and Tableau alignment.",
    externalCompanyIndex: 0,
  },
  {
    firstName: "Camille",
    lastName: "Bautista",
    email: "camille.bautista@demo.kayod.ph",
    phone: "+63 917 310 1102",
    city: "Cebu City",
    address: "Tipolo, Mandaue City, Cebu",
    workSetup: "hybrid",
    resumeOrigin: "self_uploaded",
    headline: "Senior Business Intelligence & Data Analyst",
    skills: [
      "PostgreSQL",
      "BigQuery",
      "Pandas",
      "NumPy",
      "Scikit-learn",
      "SQL",
      "Power BI",
      "Tableau",
      "Data Visualization",
      "ETL Pipelines",
    ],
    certifications: [
      "Google Data Analytics Professional Certificate",
      "Tableau Desktop Specialist",
    ],
    experienceTitle: "Senior BI & Data Analyst",
    experienceCompany: "Visayas Retail Holdings Inc.",
    experienceDates: "2022 – Present",
    experienceBullets: [
      "Led PostgreSQL and BigQuery analytics reporting across 18 regional branches, cutting manual reporting time by 60%",
      "Built Python (Pandas, NumPy) data quality pipelines improving monthly executive KPI accuracy to 99.6%",
      "Mentored two junior BI analysts on SQL optimization and executive dashboard storytelling",
    ],
    educationDegree: "BS Mathematics",
    educationSchool: "University of the Philippines Cebu",
    graduationYear: "2022",
    sgJobIndex: 2,
    status: "applied",
    stageLabel: "Applied",
    coverLetter:
      "Experienced BI analyst specializing in PostgreSQL, BigQuery, and Python analytics ready to step into a BI Lead role.",
    hrNotes: "Strong PostgreSQL, BigQuery, and Pandas/NumPy profile with mentoring experience.",
  },

  // 2 in Screening
  {
    firstName: "Paolo",
    lastName: "Enriquez",
    email: "paolo.enriquez@demo.kayod.ph",
    phone: "+63 917 310 1103",
    city: "Cebu City",
    address: "Basak, Lapu-Lapu City, Cebu",
    workSetup: "hybrid",
    resumeOrigin: "self_uploaded",
    headline: "Junior Data & Reporting Analyst",
    skills: [
      "SQL",
      "PostgreSQL",
      "Power BI",
      "Tableau",
      "Data Visualization",
      "A/B Testing",
      "Microsoft Excel",
    ],
    experienceTitle: "Junior Data & Reporting Analyst",
    experienceCompany: "Mactan Supply & Distribution Inc.",
    experienceDates: "2024 – Present",
    experienceBullets: [
      "Wrote SQL and PostgreSQL queries to prepare weekly sales and inventory summary reports in Microsoft Excel",
      "Maintained Power BI and Tableau data visualization dashboards and assisted with basic A/B testing readouts",
    ],
    educationDegree: "BS Information Technology",
    educationSchool: "University of Cebu",
    graduationYear: "2024",
    sgJobIndex: 1,
    status: "screening",
    stageLabel: "Screening",
    coverLetter:
      "Growing reporting analyst eager to expand my SQL and Power BI skills into a full Data Analyst role.",
    hrNotes: "Borderline fit for Senior Data Analyst: has basic SQL & Power BI, but lacks Python, BigQuery, ETL, and statistical modeling.",
    externalCompanyIndex: 1,
  },
  {
    firstName: "Andrea",
    lastName: "Tolentino",
    email: "andrea.tolentino@demo.kayod.ph",
    phone: "+63 917 310 1104",
    city: "Cebu City",
    address: "Lawaan I, Talisay City, Cebu",
    workSetup: "hybrid",
    resumeOrigin: "self_uploaded",
    headline: "Data & Business Intelligence Analyst",
    skills: [
      "SQL",
      "PostgreSQL",
      "Python",
      "Pandas",
      "NumPy",
      "Power BI",
      "Looker",
      "ETL Pipelines",
      "Data Visualization",
      "Regression Analysis",
    ],
    experienceTitle: "Mid-Level Data Analyst",
    experienceCompany: "Pacific FinOps Studio",
    experienceDates: "2023 – Present",
    experienceBullets: [
      "Built PostgreSQL views and Looker/Power BI dashboards tracking billing churn and cohort revenue",
      "Developed Python (Pandas, NumPy) regression analysis notebooks and automated ETL pipelines",
      "Partnered with product and finance teams to standardize KPI definitions across 12 business units",
    ],
    educationDegree: "BS Mathematics",
    educationSchool: "University of San Jose – Recoletos",
    graduationYear: "2023",
    sgJobIndex: 0,
    status: "screening",
    stageLabel: "Screening",
    coverLetter:
      "Hands-on Data Analyst with 3+ years across PostgreSQL, Python, Power BI, Looker, and ETL pipelines.",
    hrNotes: "Solid mid-level analytics fit; shortlisted for initial HR interview.",
  },

  // 2 in Initial Interview (HR Interview)
  {
    firstName: "Miguel",
    lastName: "Navarro",
    email: "miguel.navarro@demo.kayod.ph",
    phone: "+63 917 310 1105",
    city: "Cebu City",
    address: "Lahug, Cebu City, Cebu",
    workSetup: "hybrid",
    resumeOrigin: "kayod_ai",
    headline: "Data Analyst — PostgreSQL, BigQuery & Python",
    skills: [
      "SQL",
      "PostgreSQL",
      "BigQuery",
      "Python",
      "Pandas",
      "Tableau",
      "Power BI",
      "ETL Pipelines",
      "A/B Testing",
      "Data Visualization",
    ],
    certifications: ["Google Data Analytics Professional Certificate"],
    experienceTitle: "Data Analyst",
    experienceCompany: "Central Visayas Cloud Corp.",
    experienceDates: "2022 – Present",
    experienceBullets: [
      "Engineered BigQuery and PostgreSQL data marts powering 30+ executive Tableau and Power BI dashboards",
      "Built scheduled Python (Pandas) ETL pipelines reducing weekly reporting prep from 12 hours to 45 minutes",
      "Analyzed pricing and onboarding A/B tests driving a 11% uplift in paid workspace conversions",
    ],
    educationDegree: "BS Computer Science",
    educationSchool: "University of San Carlos",
    graduationYear: "2022",
    sgJobIndex: 0,
    status: "hr_interview",
    stageLabel: "Initial Interview",
    coverLetter:
      "Looking forward to discussing how my PostgreSQL, BigQuery, Python, and Tableau experience fits SG Engineering.",
    hrNotes: "Confirmed online initial HR interview; strong analytics stack and 4 years experience.",
    externalCompanyIndex: 2,
  },
  {
    firstName: "Patricia",
    lastName: "Alvarez",
    email: "patricia.alvarez@demo.kayod.ph",
    phone: "+63 917 310 1106",
    city: "Cebu City",
    address: "Guadalupe, Cebu City, Cebu",
    workSetup: "hybrid",
    resumeOrigin: "kayod_ai",
    headline: "Senior Data Analytics & Business Intelligence Lead",
    skills: [
      "PostgreSQL",
      "BigQuery",
      "Pandas",
      "NumPy",
      "Scikit-learn",
      "SQL",
      "Python",
      "Tableau",
      "Power BI",
      "ETL Pipelines",
    ],
    certifications: [
      "Google Data Analytics Professional Certificate",
      "Tableau Desktop Specialist",
    ],
    experienceTitle: "Data Analytics & BI Team Lead",
    experienceCompany: "MetroPay Philippines",
    experienceDates: "2023 – Present",
    experienceBullets: [
      "Led a team of 4 data analysts building PostgreSQL and BigQuery warehouses and executive Tableau dashboards",
      "Cut manual monthly reporting time by 70% while improving financial reconciliation data accuracy to 99.8%",
      "Deployed Pandas, NumPy, and Scikit-learn churn prediction models across 200k+ merchant accounts",
    ],
    priorExperience: {
      title: "Senior Data Analyst",
      company: "Cebu Digital Payments Inc.",
      dates: "2020 – 2023",
      bullets: [
        "Owned cross-functional BI modernization migrating legacy spreadsheets to BigQuery and PostgreSQL",
        "Mentored junior analysts on Python analytics workflows and statistical validation",
      ],
    },
    educationDegree: "BS Statistics",
    educationSchool: "University of the Philippines Cebu",
    graduationYear: "2020",
    sgJobIndex: 2,
    status: "hr_interview",
    stageLabel: "Initial Interview",
    coverLetter:
      "6+ years leading data analytics and BI teams using PostgreSQL, BigQuery, Pandas, NumPy, and Scikit-learn.",
    hrNotes: "Confirmed HR interview; directly meets 5+ years leadership & full BI Lead stack.",
  },

  // 1 in Technical Interview (with scorecard)
  {
    firstName: "Gabriel",
    lastName: "Del Rosario",
    email: "gabriel.delrosario@demo.kayod.ph",
    phone: "+63 917 310 1107",
    city: "Cebu City",
    address: "Mabolo, Cebu City, Cebu",
    workSetup: "hybrid",
    resumeOrigin: "self_uploaded",
    headline: "Senior Data Analyst — SQL, Python & Predictive Modeling",
    skills: [
      "SQL",
      "PostgreSQL",
      "BigQuery",
      "Python",
      "Pandas",
      "NumPy",
      "Scikit-learn",
      "Tableau",
      "Power BI",
      "Looker",
      "ETL Pipelines",
      "A/B Testing",
      "Regression Analysis",
      "Data Visualization",
      "Predictive Modeling",
    ],
    certifications: [
      "Google Data Analytics Professional Certificate",
      "Tableau Desktop Specialist",
      "Cum Laude — BS Data Science & Computer Science",
    ],
    experienceTitle: "Senior Data Analyst",
    experienceCompany: "Visayas Digital Systems Cebu",
    experienceDates: "2022 – Present",
    experienceBullets: [
      "Architected SQL, PostgreSQL, and BigQuery ETL pipelines and data warehousing schemas supporting Tableau, Power BI, and Looker executive suites",
      "Built Python (Pandas, NumPy, Scikit-learn) regression analysis, predictive analytics, and predictive modeling workflows for demand forecasting",
      "Designed multi-variant A/B testing frameworks, business intelligence KPIs, and statistical data visualization readouts for senior leadership",
    ],
    priorExperience: {
      title: "Data Analyst",
      company: "Cebu Enterprise Analytics Corp.",
      dates: "2019 – 2022",
      bullets: [
        "Optimized complex SQL, PostgreSQL, and BigQuery data warehousing queries cutting compute costs by 38%",
        "Delivered interactive Tableau, Power BI, and Looker data visualization dashboards for 12 enterprise accounts",
      ],
    },
    educationDegree: "BS Data Science & Computer Science",
    educationSchool: "Cebu Institute of Technology – University",
    graduationYear: "2020",
    sgJobIndex: 1,
    status: "technical_interview",
    stageLabel: "Technical Interview",
    coverLetter:
      "Senior Data Analyst with 5+ years in SQL, PostgreSQL, BigQuery, Python, Tableau/Power BI/Looker, and predictive modeling.",
    hrNotes: "Passed HR interview with top marks; technical panel scorecard submitted (Strong Hire).",
  },

  // 1 in Offer (with PH compensation breakdown)
  {
    firstName: "Bianca",
    lastName: "Ocampo",
    email: "bianca.ocampo@demo.kayod.ph",
    phone: "+63 917 310 1108",
    city: "Cebu City",
    address: "Kasambagan, Cebu City, Cebu",
    workSetup: "hybrid",
    resumeOrigin: "kayod_ai",
    headline: "Senior Data Analyst (SQL, BigQuery, Python & BI)",
    skills: [
      "SQL",
      "PostgreSQL",
      "BigQuery",
      "Python",
      "Pandas",
      "NumPy",
      "Scikit-learn",
      "Tableau",
      "Power BI",
      "Looker",
      "ETL Pipelines",
      "A/B Testing",
      "Regression Analysis",
      "Data Visualization",
      "Predictive Modeling",
    ],
    certifications: [
      "Google Data Analytics Professional Certificate",
      "Tableau Desktop Specialist",
      "Magna Cum Laude — BS Statistics",
    ],
    experienceTitle: "Senior Data Analyst",
    experienceCompany: "Archipelago SaaS Analytics Inc.",
    experienceDates: "2022 – Present",
    experienceBullets: [
      "Owned end-to-end SQL, PostgreSQL, and BigQuery ETL pipelines and data warehousing powering Tableau, Power BI, and Looker dashboards",
      "Developed Python (Pandas, NumPy, Scikit-learn) predictive analytics, predictive modeling, and regression analysis pipelines improving forecast accuracy by 24%",
      "Led A/B testing experimentation, business intelligence reporting, and executive data visualization presentations across 30+ Philippine enterprise clients",
    ],
    priorExperience: {
      title: "Business Intelligence & Data Analyst",
      company: "Pacific Cloud Insights Cebu",
      dates: "2019 – 2022",
      bullets: [
        "Automated SQL, PostgreSQL, and BigQuery data warehousing jobs and built KPI scorecards reducing manual reporting hours by 65%",
        "Partnered with engineering and product leaders to establish data governance, regression analysis, and cohort tracking",
      ],
    },
    educationDegree: "BS Statistics",
    educationSchool: "University of San Carlos",
    graduationYear: "2020",
    sgJobIndex: 0,
    status: "offer_sent",
    stageLabel: "Offer",
    coverLetter:
      "Senior Data Analyst with 5+ years of SQL, PostgreSQL, BigQuery, Python, ETL, and BI leadership excited to join SG Engineering.",
    hrNotes: "Unanimous strong hire from HR & Tech panel. Formal PH offer letter sent (₱78,000 basic + allowances).",
  },

  // 1 in Rejected
  {
    firstName: "Jerome",
    lastName: "Pascual",
    email: "jerome.pascual@demo.kayod.ph",
    phone: "+63 917 310 1109",
    city: "Consolacion",
    address: "Poblacion Occidental, Consolacion, Cebu",
    workSetup: "onsite",
    resumeOrigin: "self_uploaded",
    headline: "Junior IT Support & Admin Intern",
    skills: ["HTML", "CSS", "JavaScript", "Helpdesk", "Microsoft Excel"],
    experienceTitle: "IT Support Intern",
    experienceCompany: "Cebu North Enterprises",
    experienceDates: "2025 – 2026",
    experienceBullets: [
      "Resolved L1 workstation and printer tickets for 60 office staff",
      "Maintained internal static intranet pages using HTML and CSS",
    ],
    educationDegree: "BS Information Technology",
    educationSchool: "University of Cebu",
    graduationYear: "2026",
    sgJobIndex: 1,
    status: "rejected",
    stageLabel: "Rejected",
    coverLetter:
      "Eager to transition from IT support into data analytics and enterprise software operations.",
    hrNotes: "Enthusiastic candidate, but role requires 3+ years SQL/Python/BI analytics experience. Keep on file for junior IT roles.",
    rejectionReason: "Insufficient data analytics, SQL, and Python experience for Senior Data Analyst role.",
  },
];

const SG_EMPLOYEES: EmployeeSeed[] = [
  {
    firstName: "Carlo",
    lastName: "Mendoza",
    email: "carlo.mendoza@demo.kayod.ph",
    phone: "+63 917 501 2001",
    city: "Cebu City",
    address: "Banilad, Cebu City, Cebu",
    departmentName: "Engineering",
    jobTitle: "Engineering Team Lead",
    jobLevel: "team_lead",
    workMode: "hybrid",
    dailyWorkModes: {
      Mon: "onsite",
      Tue: "onsite",
      Wed: "wfh",
      Thu: "onsite",
      Fri: "wfh",
      Sat: "off",
      Sun: "off",
    },
    baseSalary: 82000,
    monthlyAllowance: 5500,
    attendanceIncentive: 2500,
    startDaysAgo: 185,
    shiftStart: "09:00",
    shiftEnd: "18:00",
    isLead: true,
    remoteCoords: {
      lat: 10.3412,
      lng: 123.9115,
      address: "Maria Luisa Rd., Banilad, Cebu City",
    },
  },
  {
    firstName: "Katrina",
    lastName: "Villamor",
    email: "katrina.villamor@demo.kayod.ph",
    phone: "+63 917 501 2002",
    city: "Cebu City",
    address: "Lahug, Cebu City, Cebu",
    departmentName: "Engineering",
    jobTitle: "Full-Stack Software Engineer",
    jobLevel: "staff",
    workMode: "hybrid",
    dailyWorkModes: {
      Mon: "onsite",
      Tue: "onsite",
      Wed: "wfh",
      Thu: "onsite",
      Fri: "wfh",
      Sat: "off",
      Sun: "off",
    },
    baseSalary: 62000,
    monthlyAllowance: 4500,
    attendanceIncentive: 2000,
    startDaysAgo: 120,
    shiftStart: "09:00",
    shiftEnd: "18:00",
    reportsToLead: true,
    remoteCoords: {
      lat: 10.3285,
      lng: 123.9012,
      address: "Salinas Dr., Lahug, Cebu City",
    },
  },
  {
    firstName: "Mark Anthony",
    lastName: "Reyes",
    email: "mark.reyes@demo.kayod.ph",
    phone: "+63 917 501 2003",
    city: "Mandaue City",
    address: "Subangdaku, Mandaue City, Cebu",
    departmentName: "Quality Assurance",
    jobTitle: "QA Automation Engineer",
    jobLevel: "staff",
    workMode: "onsite",
    dailyWorkModes: {
      Mon: "onsite",
      Tue: "onsite",
      Wed: "onsite",
      Thu: "onsite",
      Fri: "onsite",
      Sat: "off",
      Sun: "off",
    },
    baseSalary: 48000,
    monthlyAllowance: 4000,
    attendanceIncentive: 2000,
    startDaysAgo: 95,
    shiftStart: "08:30",
    shiftEnd: "17:30",
    reportsToLead: true,
  },
  {
    firstName: "Denise",
    lastName: "Abad",
    email: "denise.abad@demo.kayod.ph",
    phone: "+63 917 501 2004",
    city: "Cebu City",
    address: "Guadalupe, Cebu City, Cebu",
    departmentName: "Product & Analytics",
    jobTitle: "Product Analyst",
    jobLevel: "staff",
    workMode: "remote",
    dailyWorkModes: {
      Mon: "wfh",
      Tue: "wfh",
      Wed: "wfh",
      Thu: "wfh",
      Fri: "wfh",
      Sat: "off",
      Sun: "off",
    },
    baseSalary: 52000,
    monthlyAllowance: 4000,
    attendanceIncentive: 1500,
    startDaysAgo: 75,
    shiftStart: "09:00",
    shiftEnd: "18:00",
    reportsToLead: true,
    remoteCoords: {
      lat: 10.3198,
      lng: 123.8825,
      address: "V. Rama Ave., Guadalupe, Cebu City",
    },
  },
  {
    firstName: "Joshua",
    lastName: "Lim",
    email: "joshua.lim@demo.kayod.ph",
    phone: "+63 917 501 2005",
    city: "Talisay City",
    address: "Tabunok, Talisay City, Cebu",
    departmentName: "Operations",
    jobTitle: "Site Operations Coordinator",
    jobLevel: "staff",
    workMode: "onsite",
    dailyWorkModes: {
      Mon: "onsite",
      Tue: "onsite",
      Wed: "onsite",
      Thu: "onsite",
      Fri: "onsite",
      Sat: "off",
      Sun: "off",
    },
    baseSalary: 36000,
    monthlyAllowance: 3500,
    attendanceIncentive: 1500,
    startDaysAgo: 60,
    shiftStart: "08:00",
    shiftEnd: "17:00",
  },
  {
    firstName: "Trisha",
    lastName: "Dizon",
    email: "trisha.dizon@demo.kayod.ph",
    phone: "+63 917 501 2006",
    city: "Lapu-Lapu City",
    address: "Mactan, Lapu-Lapu City, Cebu",
    departmentName: "Engineering",
    jobTitle: "Frontend UI Engineer",
    jobLevel: "staff",
    workMode: "hybrid",
    dailyWorkModes: {
      Mon: "onsite",
      Tue: "wfh",
      Wed: "onsite",
      Thu: "wfh",
      Fri: "onsite",
      Sat: "off",
      Sun: "off",
    },
    baseSalary: 54000,
    monthlyAllowance: 4500,
    attendanceIncentive: 2000,
    startDaysAgo: 45,
    shiftStart: "09:00",
    shiftEnd: "18:00",
    reportsToLead: true,
    remoteCoords: {
      lat: 10.3052,
      lng: 123.9648,
      address: "M.L. Quezon National Hwy., Lapu-Lapu City",
    },
  },
];

// ============================================================================
// Date & Manila Time Helpers
// ============================================================================

function getManilaTodayParts(): { year: number; month: number; day: number; iso: string } {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const iso = formatter.format(new Date()); // YYYY-MM-DD
  const [y, m, d] = iso.split("-").map(Number);
  return { year: y, month: m, day: d, iso };
}

function addDaysToIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getWeekdayName(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dow] ?? "Mon";
}

function getManilaMondayIso(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  return addDaysToIso(isoDate, offset);
}

function manilaDateTimeIso(isoDate: string, hhmm: string): string {
  return `${isoDate}T${hhmm}:00+08:00`;
}

/**
 * Returns up to `count` recent weekdays inside the current semi-monthly cutoff
 * (1st–15th or 16th–end of month) strictly before today. If early in the cutoff
 * (e.g., 1st–3rd or 16th–18th), falls back to recent weekdays immediately prior
 * so attendance & payroll preview are always populated.
 */
function getRecentCutoffWeekdays(count: number): string[] {
  const today = getManilaTodayParts();
  const cutoffStartDay = today.day <= 15 ? 1 : 16;
  const cutoffStartIso = `${today.year}-${String(today.month).padStart(2, "0")}-${String(
    cutoffStartDay
  ).padStart(2, "0")}`;

  const inCutoff: string[] = [];
  for (let delta = 1; delta <= 15 && inCutoff.length < count; delta++) {
    const candidate = addDaysToIso(today.iso, -delta);
    if (candidate < cutoffStartIso) break;
    const dow = getWeekdayName(candidate);
    if (dow !== "Sat" && dow !== "Sun") {
      inCutoff.push(candidate);
    }
  }

  // If today is near the start of a cutoff, fill remaining days from recent weekdays
  let fallbackDelta = 1;
  while (inCutoff.length < count && fallbackDelta <= 21) {
    const candidate = addDaysToIso(today.iso, -fallbackDelta);
    fallbackDelta++;
    const dow = getWeekdayName(candidate);
    if (dow !== "Sat" && dow !== "Sun" && !inCutoff.includes(candidate)) {
      inCutoff.push(candidate);
    }
  }

  return inCutoff.sort();
}

function getNextWeekdayIso(minDaysAhead: number): string {
  const today = getManilaTodayParts();
  for (let delta = minDaysAhead; delta <= minDaysAhead + 7; delta++) {
    const candidate = addDaysToIso(today.iso, delta);
    const dow = getWeekdayName(candidate);
    if (dow !== "Sat" && dow !== "Sun") {
      return candidate;
    }
  }
  return addDaysToIso(today.iso, minDaysAhead);
}

// ============================================================================
// Supabase Client & Auth Helpers
// ============================================================================

function createSupabaseAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local"
    );
  }

  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

async function listAllAuthUsers(admin: SupabaseClient): Promise<User[]> {
  const users: User[] = [];
  let page = 1;
  const perPage = 1000;

  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(`Failed to list auth users: ${error.message}`);
    }
    const batch = data?.users ?? [];
    users.push(...batch);
    if (batch.length < perPage) break;
    page++;
  }

  return users;
}

function assertDemoEmail(email: string): void {
  const normalized = email.trim().toLowerCase();
  if (!normalized.endsWith(DEMO_DOMAIN) || PROTECTED_EMAILS.has(normalized)) {
    throw new Error(
      `Safety violation: Refusing to create/modify/delete non-demo account "${email}".`
    );
  }
}

interface EnsureAuthUserInput {
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  role: ValidUserRole;
  hrRole?: HrSubRole | null;
  tenantId?: string | null;
  tenantName?: string | null;
  isTenantOwner?: boolean;
  city?: string;
  address?: string;
  workSetup?: WorkSetup | null;
}

async function ensureDemoUser(
  admin: SupabaseClient,
  existingUsersByEmail: Map<string, User>,
  input: EnsureAuthUserInput
): Promise<string> {
  const normalizedEmail = input.email.trim().toLowerCase();
  assertDemoEmail(normalizedEmail);

  let userId: string;
  const existing = existingUsersByEmail.get(normalizedEmail);

  if (existing) {
    userId = existing.id;
  } else {
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: normalizedEmail,
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: {
        first_name: input.firstName,
        last_name: input.lastName,
        full_name: `${input.firstName} ${input.lastName}`,
        phone: input.phone,
        role: input.role,
        city: input.city ?? "Cebu City",
        address: input.address ?? "Cebu City, Philippines",
        country: "Philippines",
        ...(input.workSetup ? { work_setup: input.workSetup } : {}),
      },
    });

    if (createErr || !created.user) {
      throw new Error(
        `Failed to create auth user ${normalizedEmail}: ${createErr?.message ?? "unknown error"}`
      );
    }

    userId = created.user.id;
    existingUsersByEmail.set(normalizedEmail, created.user);
  }

  // Always upsert into profiles by id so we override handle_new_user() trigger defaults
  // (which hardcode role='candidate', tenant_id=NULL, is_tenant_owner=false).
  const profilePayload: Record<string, unknown> = {
    id: userId,
    email: normalizedEmail,
    first_name: input.firstName,
    last_name: input.lastName,
    phone: input.phone,
    role: input.role,
    hr_role: input.hrRole ?? null,
    tenant_id: input.tenantId ?? null,
    tenant_name: input.tenantName ?? null,
    is_tenant_owner: Boolean(input.isTenantOwner),
    city: input.city ?? "Cebu City",
    address: input.address ?? "Cebu City, Philippines",
    country: "Philippines",
    updated_at: new Date().toISOString(),
  };

  if (input.workSetup) {
    profilePayload.work_setup = input.workSetup;
  }

  const { error: profileErr } = await admin
    .from("profiles")
    .upsert(profilePayload, { onConflict: "id" });

  if (profileErr) {
    throw new Error(`Failed to upsert profile for ${normalizedEmail}: ${profileErr.message}`);
  }

  return userId;
}

// ============================================================================
// Domain Helpers (Compensation, Resume, Departments, Jobs)
// ============================================================================

function buildCompensationPackageJson(opts: {
  riceAllowance: number;
  transportAllowance: number;
  internetAllowance: number;
  mealAllowance?: number;
  attendanceIncentive?: number;
}) {
  return {
    rice_allowance: { enabled: opts.riceAllowance > 0, amount: opts.riceAllowance },
    transport_allowance: {
      enabled: opts.transportAllowance > 0,
      amount: opts.transportAllowance,
    },
    internet_allowance: {
      enabled: opts.internetAllowance > 0,
      amount: opts.internetAllowance,
    },
    meal_allowance: {
      enabled: (opts.mealAllowance ?? 0) > 0,
      amount: opts.mealAllowance ?? 0,
    },
    clothing_allowance: { enabled: false, amount: 0 },
    attendance_incentive: {
      enabled: (opts.attendanceIncentive ?? 1500) > 0,
      amount: opts.attendanceIncentive ?? 1500,
    },
    performance_bonus: { enabled: false, amount: 0 },
    thirteenth_month_pay: true,
    hmo_coverage: { enabled: true, timing: "upon_regularization" },
    custom_items: [],
  };
}

function slugifyFileName(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function sanitizePdfText(input: string): string {
  return input
    .replace(/\u2014/g, " - ")
    .replace(/\u2013/g, "-")
    .replace(/\u2022/g, "-")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapTextLines(text: string, maxCharsPerLine: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxCharsPerLine) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Kayod AI-generated resume PDF: clean single-page A4 with deep navy `#1E1B4B`
 * header banner and modern Helvetica typography.
 */
async function buildKayodAiResumePdf(candidate: CandidateSeed): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4 portrait
  const { width, height } = page.getSize();

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const navy = rgb(30 / 255, 27 / 255, 75 / 255); // #1E1B4B
  const slateDark = rgb(15 / 255, 23 / 255, 42 / 255); // #0F172A
  const slateBody = rgb(51 / 255, 65 / 255, 85 / 255); // #334155
  const slateMuted = rgb(100 / 255, 116 / 255, 139 / 255); // #64748B
  const dividerColor = rgb(226 / 255, 232 / 255, 240 / 255); // #E2E8F0
  const lightLavender = rgb(224 / 255, 231 / 255, 255 / 255); // #E0E7FF
  const white = rgb(1, 1, 1);

  const fullName = `${candidate.firstName} ${candidate.lastName}`;
  const summary = `${candidate.headline} based in ${candidate.city}, Philippines with hands-on experience in ${candidate.skills.slice(0, 6).join(", ")}.`;

  // Header Banner (#1E1B4B)
  const headerHeight = 108;
  page.drawRectangle({
    x: 0,
    y: height - headerHeight,
    width,
    height: headerHeight,
    color: navy,
  });

  const marginX = 48;
  page.drawText(sanitizePdfText(fullName), {
    x: marginX,
    y: height - 42,
    size: 21,
    font: fontBold,
    color: white,
  });

  page.drawText(sanitizePdfText(candidate.headline), {
    x: marginX,
    y: height - 64,
    size: 11,
    font: fontRegular,
    color: lightLavender,
  });

  page.drawText(
    sanitizePdfText(`${candidate.city}, Philippines  |  ${candidate.email}  |  ${candidate.phone}`),
    {
      x: marginX,
      y: height - 86,
      size: 9.2,
      font: fontRegular,
      color: lightLavender,
    }
  );

  let cursorY = height - headerHeight - 30;

  const drawSectionHeader = (title: string) => {
    page.drawText(title, {
      x: marginX,
      y: cursorY,
      size: 10,
      font: fontBold,
      color: navy,
    });
    cursorY -= 5;
    page.drawLine({
      start: { x: marginX, y: cursorY },
      end: { x: width - marginX, y: cursorY },
      thickness: 1,
      color: dividerColor,
    });
    cursorY -= 15;
  };

  // 1. Professional Summary
  drawSectionHeader("PROFESSIONAL SUMMARY");
  for (const line of wrapTextLines(summary, 88)) {
    page.drawText(line, {
      x: marginX,
      y: cursorY,
      size: 9.8,
      font: fontRegular,
      color: slateBody,
    });
    cursorY -= 14;
  }
  cursorY -= 12;

  // 2. Work Experience
  drawSectionHeader("WORK EXPERIENCE");
  const allRoles: CandidateExperienceEntry[] = [
    {
      title: candidate.experienceTitle,
      company: candidate.experienceCompany,
      dates: candidate.experienceDates,
      bullets: candidate.experienceBullets,
    },
    ...(candidate.priorExperience ? [candidate.priorExperience] : []),
  ];

  for (const role of allRoles) {
    page.drawText(sanitizePdfText(role.title), {
      x: marginX,
      y: cursorY,
      size: 10.5,
      font: fontBold,
      color: slateDark,
    });
    cursorY -= 14;
    page.drawText(sanitizePdfText(`${role.company}  |  ${role.dates}`), {
      x: marginX,
      y: cursorY,
      size: 9.2,
      font: fontRegular,
      color: slateMuted,
    });
    cursorY -= 15;

    for (const bullet of role.bullets) {
      const wrapped = wrapTextLines(bullet, 82);
      wrapped.forEach((line, idx) => {
        page.drawText(idx === 0 ? `-  ${line}` : `   ${line}`, {
          x: marginX + 6,
          y: cursorY,
          size: 9.5,
          font: fontRegular,
          color: slateBody,
        });
        cursorY -= 13.5;
      });
    }
    cursorY -= 8;
  }
  cursorY -= 4;

  // 3. Technical & Core Skills
  drawSectionHeader("TECHNICAL & CORE SKILLS");
  const skillsLine = candidate.skills.join("   |   ");
  for (const line of wrapTextLines(skillsLine, 86)) {
    page.drawText(line, {
      x: marginX,
      y: cursorY,
      size: 9.5,
      font: fontRegular,
      color: slateBody,
    });
    cursorY -= 14;
  }
  cursorY -= 12;

  // 4. Certifications (optional)
  if (candidate.certifications && candidate.certifications.length > 0) {
    drawSectionHeader("CERTIFICATIONS");
    for (const cert of candidate.certifications) {
      page.drawText(sanitizePdfText(`-  ${cert}`), {
        x: marginX + 6,
        y: cursorY,
        size: 9.5,
        font: fontRegular,
        color: slateBody,
      });
      cursorY -= 14;
    }
    cursorY -= 10;
  }

  // 5. Education
  drawSectionHeader("EDUCATION");
  page.drawText(sanitizePdfText(candidate.educationDegree), {
    x: marginX,
    y: cursorY,
    size: 10,
    font: fontBold,
    color: slateDark,
  });
  cursorY -= 14;
  page.drawText(
    sanitizePdfText(`${candidate.educationSchool}  |  Class of ${candidate.graduationYear}`),
    {
      x: marginX,
      y: cursorY,
      size: 9.2,
      font: fontRegular,
      color: slateMuted,
    }
  );

  // Subtle Kayod Verified Footer
  page.drawLine({
    start: { x: marginX, y: 50 },
    end: { x: width - marginX, y: 50 },
    thickness: 0.75,
    color: dividerColor,
  });
  page.drawText("Formatted with Kayod AI Resume Builder  |  Verified Grounded Profile", {
    x: marginX,
    y: 35,
    size: 8.2,
    font: fontRegular,
    color: slateMuted,
  });

  return pdfDoc.save();
}

/**
 * Self-uploaded applicant resume PDF: classic monochrome black-and-white
 * Times Roman serif layout with centered header & thin rules (no Kayod branding).
 */
async function buildSelfUploadedResumePdf(candidate: CandidateSeed): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4 portrait
  const { width, height } = page.getSize();

  const fontSerif = await pdfDoc.embedFont(StandardFonts.TimesRoman);
  const fontSerifBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
  const fontSerifItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);

  const black = rgb(17 / 255, 17 / 255, 17 / 255);
  const charcoal = rgb(55 / 255, 55 / 255, 55 / 255);
  const ruleGray = rgb(120 / 255, 120 / 255, 120 / 255);

  const marginX = 54;
  const fullName = sanitizePdfText(`${candidate.firstName} ${candidate.lastName}`).toUpperCase();
  const contactLine = sanitizePdfText(
    `${candidate.city}, Philippines  •  ${candidate.phone}  •  ${candidate.email}`
  );
  const headlineLine = sanitizePdfText(candidate.headline);

  let cursorY = height - 54;

  // Centered classic header
  const nameWidth = fontSerifBold.widthOfTextAtSize(fullName, 18);
  page.drawText(fullName, {
    x: (width - nameWidth) / 2,
    y: cursorY,
    size: 18,
    font: fontSerifBold,
    color: black,
  });
  cursorY -= 18;

  const headWidth = fontSerifItalic.widthOfTextAtSize(headlineLine, 10.5);
  page.drawText(headlineLine, {
    x: (width - headWidth) / 2,
    y: cursorY,
    size: 10.5,
    font: fontSerifItalic,
    color: charcoal,
  });
  cursorY -= 15;

  const contactWidth = fontSerif.widthOfTextAtSize(contactLine, 9.5);
  page.drawText(contactLine, {
    x: (width - contactWidth) / 2,
    y: cursorY,
    size: 9.5,
    font: fontSerif,
    color: charcoal,
  });
  cursorY -= 12;

  page.drawLine({
    start: { x: marginX, y: cursorY },
    end: { x: width - marginX, y: cursorY },
    thickness: 1.25,
    color: black,
  });
  cursorY -= 24;

  const drawClassicHeading = (title: string) => {
    page.drawText(title, {
      x: marginX,
      y: cursorY,
      size: 11,
      font: fontSerifBold,
      color: black,
    });
    cursorY -= 4;
    page.drawLine({
      start: { x: marginX, y: cursorY },
      end: { x: width - marginX, y: cursorY },
      thickness: 0.6,
      color: ruleGray,
    });
    cursorY -= 15;
  };

  // Profile Summary
  const summary = `${candidate.headline} based in ${candidate.city}, Philippines with practical experience in ${candidate.skills.slice(0, 6).join(", ")}.`;
  drawClassicHeading("SUMMARY");
  for (const line of wrapTextLines(summary, 86)) {
    page.drawText(line, {
      x: marginX,
      y: cursorY,
      size: 10,
      font: fontSerif,
      color: charcoal,
    });
    cursorY -= 14;
  }
  cursorY -= 12;

  // Experience
  drawClassicHeading("EXPERIENCE");
  const allRoles: CandidateExperienceEntry[] = [
    {
      title: candidate.experienceTitle,
      company: candidate.experienceCompany,
      dates: candidate.experienceDates,
      bullets: candidate.experienceBullets,
    },
    ...(candidate.priorExperience ? [candidate.priorExperience] : []),
  ];

  for (const role of allRoles) {
    const titleText = sanitizePdfText(`${role.title} — ${role.company}`);
    const dateText = sanitizePdfText(role.dates);
    page.drawText(titleText, {
      x: marginX,
      y: cursorY,
      size: 10.5,
      font: fontSerifBold,
      color: black,
    });
    const dateWidth = fontSerifItalic.widthOfTextAtSize(dateText, 9.5);
    page.drawText(dateText, {
      x: width - marginX - dateWidth,
      y: cursorY,
      size: 9.5,
      font: fontSerifItalic,
      color: charcoal,
    });
    cursorY -= 15;

    for (const bullet of role.bullets) {
      const wrapped = wrapTextLines(bullet, 82);
      wrapped.forEach((line, idx) => {
        page.drawText(idx === 0 ? `•  ${line}` : `   ${line}`, {
          x: marginX + 8,
          y: cursorY,
          size: 9.8,
          font: fontSerif,
          color: charcoal,
        });
        cursorY -= 13.5;
      });
    }
    cursorY -= 10;
  }

  // Skills
  drawClassicHeading("SKILLS");
  for (const line of wrapTextLines(candidate.skills.join(", "), 86)) {
    page.drawText(line, {
      x: marginX,
      y: cursorY,
      size: 10,
      font: fontSerif,
      color: charcoal,
    });
    cursorY -= 14;
  }
  cursorY -= 12;

  // Certifications (optional)
  if (candidate.certifications && candidate.certifications.length > 0) {
    drawClassicHeading("CERTIFICATIONS");
    for (const cert of candidate.certifications) {
      page.drawText(sanitizePdfText(`•  ${cert}`), {
        x: marginX + 8,
        y: cursorY,
        size: 9.8,
        font: fontSerif,
        color: charcoal,
      });
      cursorY -= 14;
    }
    cursorY -= 10;
  }

  // Education
  drawClassicHeading("EDUCATION");
  page.drawText(sanitizePdfText(candidate.educationDegree), {
    x: marginX,
    y: cursorY,
    size: 10.5,
    font: fontSerifBold,
    color: black,
  });
  const gradText = sanitizePdfText(`Graduated ${candidate.graduationYear}`);
  const gradWidth = fontSerifItalic.widthOfTextAtSize(gradText, 9.5);
  page.drawText(gradText, {
    x: width - marginX - gradWidth,
    y: cursorY,
    size: 9.5,
    font: fontSerifItalic,
    color: charcoal,
  });
  cursorY -= 14;
  page.drawText(sanitizePdfText(candidate.educationSchool), {
    x: marginX,
    y: cursorY,
    size: 9.8,
    font: fontSerif,
    color: charcoal,
  });

  return pdfDoc.save();
}

async function buildDemoResumePdf(candidate: CandidateSeed): Promise<Uint8Array> {
  return candidate.resumeOrigin === "kayod_ai"
    ? buildKayodAiResumePdf(candidate)
    : buildSelfUploadedResumePdf(candidate);
}

function buildResumePayload(
  candidate: CandidateSeed,
  pdfMeta: {
    pdfUrl: string;
    filePath: string;
    fileName: string;
    fileSize: number;
  }
) {
  const fullName = `${candidate.firstName} ${candidate.lastName}`;
  const summary = `${candidate.headline} based in ${candidate.city}, Philippines with hands-on experience in ${candidate.skills.slice(0, 6).join(", ")}.`;
  const allRoles: CandidateExperienceEntry[] = [
    {
      title: candidate.experienceTitle,
      company: candidate.experienceCompany,
      dates: candidate.experienceDates,
      bullets: candidate.experienceBullets,
    },
    ...(candidate.priorExperience ? [candidate.priorExperience] : []),
  ];
  const experience = allRoles.map((r) => ({
    title: r.title,
    company: r.company,
    dateRange: r.dates,
    dates: r.dates,
    description: r.bullets.map((b) => `• ${b}`).join("\n"),
    bullets: r.bullets,
  }));
  const education = [
    {
      degree: candidate.educationDegree,
      institution: candidate.educationSchool,
      school: candidate.educationSchool,
      graduationYear: candidate.graduationYear,
      year: candidate.graduationYear,
    },
  ];
  const certifications = candidate.certifications ?? [];

  const expTextBlock = allRoles
    .map((r) =>
      [
        `${r.title.toUpperCase()} | ${r.company} | ${r.dates}`,
        ...r.bullets.map((b) => `• ${b}`),
      ].join("\n")
    )
    .join("\n\n");

  const contentText = [
    fullName.toUpperCase(),
    candidate.headline,
    `${candidate.city}, Philippines | ${candidate.email} | ${candidate.phone}`,
    "",
    "PROFESSIONAL SUMMARY",
    summary,
    "",
    "WORK EXPERIENCE",
    expTextBlock,
    "",
    "SKILLS",
    candidate.skills.join(" | "),
    ...(certifications.length > 0 ? ["", "CERTIFICATIONS", certifications.join(" | ")] : []),
    "",
    "EDUCATION",
    `${candidate.educationDegree} — ${candidate.educationSchool} (${candidate.graduationYear})`,
  ].join("\n");

  // Self-uploaded resumes mirror /api/upload-resume direct static upload (no AI payload)
  if (candidate.resumeOrigin === "self_uploaded") {
    return {
      title: `${fullName} Resume`,
      is_primary: true,
      pdf_url: pdfMeta.pdfUrl,
      file_path: pdfMeta.filePath,
      input_data: {
        source: "static_upload",
        file_name: pdfMeta.fileName,
        file_size: pdfMeta.fileSize,
        mime_type: "application/pdf",
      },
      generated_content: {},
      content_text: contentText,
      gemini_model: null,
      updated_at: new Date().toISOString(),
    };
  }

  // Kayod AI-generated resumes mirror /api/create-resume with verified grounded metadata
  return {
    title: `${fullName} — Kayod Resume`,
    is_primary: true,
    pdf_url: pdfMeta.pdfUrl,
    file_path: pdfMeta.filePath,
    input_data: {
      source: "kayod_ai_builder",
      file_name: pdfMeta.fileName,
      file_size: pdfMeta.fileSize,
      mime_type: "application/pdf",
      personal_info: {
        full_name: fullName,
        email: candidate.email,
        phone: candidate.phone,
        location: `${candidate.city}, Philippines`,
      },
      summary,
      experience,
      education,
      skills: candidate.skills,
      certifications,
    },
    generated_content: {
      template: "kayod-signature",
      ats_text: contentText,
      summary,
      experience,
      education,
      skills: candidate.skills,
      certifications,
      ai_sections: {
        professionalSummary: summary,
        experience,
        education,
        skills: candidate.skills,
        certifications,
      },
      verification: {
        status: "verified",
        removedCount: 0,
        score: 100,
        violations: [],
      },
    },
    content_text: contentText,
    gemini_model: "gemini-2.5-flash",
    updated_at: new Date().toISOString(),
  };
}

async function ensureDepartment(
  admin: SupabaseClient,
  name: string,
  tenantId: string
): Promise<string | null> {
  // Try lookup by exact name first (departments.name is globally unique in base schema)
  const { data: existing } = await admin
    .from("departments")
    .select("id")
    .eq("name", name)
    .maybeSingle<{ id: string }>();

  if (existing?.id) return existing.id;

  // Try inserting with tenant_id; fall back without tenant_id if column doesn't exist
  const { data: insertedWithTenant, error: errWithTenant } = await admin
    .from("departments")
    .insert({ name, description: `${name} Department`, tenant_id: tenantId })
    .select("id")
    .maybeSingle<{ id: string }>();

  if (!errWithTenant && insertedWithTenant?.id) {
    return insertedWithTenant.id;
  }

  const { data: insertedBasic, error: errBasic } = await admin
    .from("departments")
    .insert({ name, description: `${name} Department` })
    .select("id")
    .maybeSingle<{ id: string }>();

  if (!errBasic && insertedBasic?.id) {
    return insertedBasic.id;
  }

  // Re-fetch in case of race/unique conflict
  const { data: refetched } = await admin
    .from("departments")
    .select("id")
    .eq("name", name)
    .maybeSingle<{ id: string }>();

  return refetched?.id ?? null;
}

async function ensureJobPosting(
  admin: SupabaseClient,
  params: {
    tenantId: string;
    createdBy: string;
    departmentId: string | null;
    workLocationId: string | null;
    title: string;
    description: string;
    requirements: string;
    responsibilities: string;
    location: string;
    workSetup: WorkSetup;
    salaryMin: number;
    salaryMax: number;
    industry: string;
    jobCategory: string;
    requiredSkills: string[];
    slots: number;
    minExperience: number;
    riceAllowance: number;
    transportAllowance: number;
    internetAllowance: number;
  }
): Promise<{ id: string; title: string }> {
  const { data: existing } = await admin
    .from("job_postings")
    .select("id, title")
    .eq("tenant_id", params.tenantId)
    .eq("title", params.title)
    .maybeSingle<{ id: string; title: string }>();

  if (existing?.id) {
    return existing;
  }

  const closesAt = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString();
  const compPkg = buildCompensationPackageJson({
    riceAllowance: params.riceAllowance,
    transportAllowance: params.transportAllowance,
    internetAllowance: params.internetAllowance,
  });

  const { data: inserted, error } = await admin
    .from("job_postings")
    .insert({
      tenant_id: params.tenantId,
      department_id: params.departmentId,
      created_by: params.createdBy,
      title: params.title,
      description: params.description,
      requirements: params.requirements,
      responsibilities: params.responsibilities,
      location: params.location,
      work_setup: params.workSetup,
      is_remote: params.workSetup === "remote",
      employment_type: "full_time",
      salary_min: params.salaryMin,
      salary_max: params.salaryMax,
      currency: "PHP",
      slots: params.slots,
      min_experience: params.minExperience,
      is_published: true,
      published_at: new Date().toISOString(),
      closes_at: closesAt,
      industry: params.industry,
      job_category: params.jobCategory,
      required_skills: params.requiredSkills,
      offer_validity_days: 7,
      leave_policy_type: "company_standard",
      vacation_leave_days: 12,
      sick_leave_days: 12,
      service_incentive_leave_days: 5,
      leave_eligibility: "upon_regularization",
      offer_letter_settings: {
        work_location_id: params.workLocationId,
        phMonthlyBasicSalary: params.salaryMin,
        compensation_package: compPkg,
        hmo_provider: "Maxicare",
      },
    })
    .select("id, title")
    .single<{ id: string; title: string }>();

  if (error || !inserted) {
    throw new Error(`Failed to insert job posting "${params.title}": ${error?.message ?? "unknown"}`);
  }

  return inserted;
}

// ============================================================================
// Cleanup Mode (--cleanup)
// ============================================================================

async function runCleanup(admin: SupabaseClient): Promise<void> {
  console.log("🧹 Running Kayod demo data cleanup (--cleanup)...");

  const allUsers = await listAllAuthUsers(admin);
  const demoUsers = allUsers.filter((u) => {
    const email = (u.email ?? "").trim().toLowerCase();
    return email.endsWith(DEMO_DOMAIN) && !PROTECTED_EMAILS.has(email);
  });

  const demoUserIds = demoUsers.map((u) => u.id);
  console.log(`Found ${demoUsers.length} @demo.kayod.ph auth account(s) to remove.`);

  // 1. Delete child records for demo users first (prevents ON DELETE RESTRICT collisions)
  if (demoUserIds.length > 0) {
    const { data: demoEmployees } = await admin
      .from("employees")
      .select("id")
      .in("profile_id", demoUserIds);
    const demoEmpIds = (demoEmployees ?? []).map((e: { id: string }) => e.id);

    const { data: demoApps } = await admin
      .from("job_applications")
      .select("id")
      .in("applicant_id", demoUserIds);
    const demoAppIds = (demoApps ?? []).map((a: { id: string }) => a.id);

    if (demoAppIds.length > 0) {
      await admin.from("technical_scorecards").delete().in("application_id", demoAppIds);
      await admin.from("interview_schedules").delete().in("application_id", demoAppIds);
      await admin.from("job_offers").delete().in("application_id", demoAppIds);
      await admin.from("job_applications").delete().in("id", demoAppIds);
    }

    if (demoEmpIds.length > 0) {
      await admin.from("attendance_day_segments").delete().in("employee_id", demoEmpIds);
      await admin.from("attendance_breaks").delete().in("employee_id", demoEmpIds);
      await admin.from("attendance_logs").delete().in("employee_id", demoEmpIds);
      await admin.from("leave_requests").delete().in("employee_id", demoEmpIds);
      await admin.from("overtime_requests").delete().in("employee_id", demoEmpIds);
      await admin.from("employee_leave_balances").delete().in("employee_id", demoEmpIds);
      await admin.from("employee_remote_residences").delete().in("employee_id", demoEmpIds);
      await admin.from("schedules").delete().in("employee_id", demoEmpIds);
      // Clear reports_to self-references before deleting employees
      await admin
        .from("employees")
        .update({ reports_to: null })
        .in("reports_to", demoEmpIds);
      await admin.from("employees").delete().in("id", demoEmpIds);
    }

    // Remove uploaded @demo.kayod.ph PDFs from Supabase Storage before deleting resume rows
    const resumeBucket = getResumeBucketName();
    const { data: demoResumes } = await admin
      .from("resumes")
      .select("file_path, pdf_url")
      .in("candidate_id", demoUserIds);

    const storagePathsToDelete = new Set<string>();
    for (const row of (demoResumes ?? []) as Array<{
      file_path?: string | null;
      pdf_url?: string | null;
    }>) {
      if (row.file_path) {
        storagePathsToDelete.add(row.file_path);
      }
      if (row.pdf_url) {
        const extracted = getObjectPathFromPublicUrl(row.pdf_url, resumeBucket);
        if (extracted) {
          storagePathsToDelete.add(extracted);
        }
      }
    }

    if (storagePathsToDelete.size > 0) {
      const paths = Array.from(storagePathsToDelete);
      const { error: storageDelErr } = await admin.storage
        .from(resumeBucket)
        .remove(paths);
      if (storageDelErr) {
        console.warn(`⚠️  Could not delete demo resume PDFs from storage: ${storageDelErr.message}`);
      } else {
        console.log(`  ✓ Removed ${paths.length} demo PDF file(s) from "${resumeBucket}" bucket.`);
      }
    }

    await admin.from("resumes").delete().in("candidate_id", demoUserIds);
    await admin.from("notifications").delete().in("recipient_id", demoUserIds);
  }

  // 2. Delete ONLY the 3 seeded external tenants by exact name (never touch SG Engineering)
  const externalTenantNames = EXTERNAL_COMPANIES.map((c) => c.name);
  const { data: externalTenants } = await admin
    .from("tenants")
    .select("id, name")
    .in("name", externalTenantNames);

  for (const tenant of (externalTenants ?? []) as Array<{ id: string; name: string }>) {
    if (tenant.id === SG_TENANT_ID) {
      throw new Error("Safety guard: Refusing to delete SG Engineering tenant.");
    }
    await admin.from("job_postings").delete().eq("tenant_id", tenant.id);
    await admin.from("office_branches").delete().eq("tenant_id", tenant.id);
    const { error: tenantDelErr } = await admin.from("tenants").delete().eq("id", tenant.id);
    if (tenantDelErr) {
      console.warn(`⚠️  Could not delete tenant "${tenant.name}": ${tenantDelErr.message}`);
    } else {
      console.log(`  ✓ Deleted external tenant: ${tenant.name}`);
    }
  }

  // 3. Delete @demo.kayod.ph Auth users (cascades profiles)
  let deletedAuthCount = 0;
  for (const user of demoUsers) {
    const email = (user.email ?? "").trim().toLowerCase();
    assertDemoEmail(email);
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) {
      console.warn(`⚠️  Failed to delete auth user ${email}: ${error.message}`);
    } else {
      deletedAuthCount++;
    }
  }

  console.log(
    `✅ Cleanup complete. Removed ${deletedAuthCount} @demo.kayod.ph account(s) and external demo tenants.`
  );
  console.log("   All existing SG Engineering records & protected accounts were untouched.");
}

// ============================================================================
// Seed Mode (Default)
// ============================================================================

async function runSeed(admin: SupabaseClient): Promise<void> {
  console.log("🚀 Seeding Kayod Philippine demo data (idempotent)...\n");

  const credentials: CredentialRow[] = [];
  const existingUsers = await listAllAuthUsers(admin);
  const usersByEmail = new Map<string, User>();
  for (const user of existingUsers) {
    if (user.email) {
      usersByEmail.set(user.email.trim().toLowerCase(), user);
    }
  }

  // --------------------------------------------------------------------------
  // 0. Verify SG Engineering Tenant & Read-Only Lookup of Existing HR / Branch
  // --------------------------------------------------------------------------
  const { data: sgTenant, error: sgTenantErr } = await admin
    .from("tenants")
    .select("id, name")
    .eq("id", SG_TENANT_ID)
    .maybeSingle<{ id: string; name: string }>();

  if (sgTenantErr || !sgTenant) {
    throw new Error(
      `SG Engineering tenant (${SG_TENANT_ID}) was not found: ${sgTenantErr?.message ?? "missing"}`
    );
  }
  const sgCompanyName = sgTenant.name || SG_COMPANY_FALLBACK_NAME;

  const { data: sgHrProfile } = await admin
    .from("profiles")
    .select("id, email, first_name, last_name")
    .eq("tenant_id", SG_TENANT_ID)
    .in("role", ["hr_manager", "hr", "admin"])
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ id: string; email: string; first_name: string; last_name: string }>();

  if (!sgHrProfile) {
    throw new Error(
      `No existing HR admin profile found for SG Engineering (${SG_TENANT_ID}).`
    );
  }

  const { data: sgBranch } = await admin
    .from("office_branches")
    .select("id, name, address, latitude, longitude, radius_meters")
    .eq("tenant_id", SG_TENANT_ID)
    .order("is_primary", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{
      id: string;
      name: string;
      address: string | null;
      latitude: number;
      longitude: number;
      radius_meters: number;
    }>();

  console.log(
    `✓ Found ${sgCompanyName} (${SG_TENANT_ID}) — HR anchor: ${sgHrProfile.email}${
      sgBranch ? `, Branch: ${sgBranch.name}` : ""
    }`
  );

  // --------------------------------------------------------------------------
  // 1. Seed 3 External Companies (Tenants + HR Admins + Branches + 9 Jobs)
  // --------------------------------------------------------------------------
  console.log("\n📦 Step 1: Seeding 3 external Philippine companies...");
  const externalJobIdsByCompany: string[][] = [];

  for (const company of EXTERNAL_COMPANIES) {
    let tenantId: string;
    const { data: existingTenant } = await admin
      .from("tenants")
      .select("id")
      .eq("name", company.name)
      .maybeSingle<{ id: string }>();

    if (existingTenant?.id) {
      tenantId = existingTenant.id;
    } else {
      const { data: newTenant, error: tenantErr } = await admin
        .from("tenants")
        .insert({
          name: company.name,
          industry: company.industry,
          company_size: company.companySize,
          address: company.address,
          plan: "growth",
          plan_expires_at: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
        })
        .select("id")
        .single<{ id: string }>();

      if (tenantErr || !newTenant) {
        throw new Error(`Failed to create tenant "${company.name}": ${tenantErr?.message}`);
      }
      tenantId = newTenant.id;
    }

    const hrUserId = await ensureDemoUser(admin, usersByEmail, {
      email: company.hrAdmin.email,
      firstName: company.hrAdmin.firstName,
      lastName: company.hrAdmin.lastName,
      phone: company.hrAdmin.phone,
      role: "hr_manager",
      hrRole: "hr_admin",
      tenantId,
      tenantName: company.name,
      isTenantOwner: true,
      city: company.hrAdmin.city,
      address: company.address,
    });

    credentials.push({
      role: "HR Admin",
      company: company.name,
      name: `${company.hrAdmin.firstName} ${company.hrAdmin.lastName}`,
      email: company.hrAdmin.email,
      password: DEMO_PASSWORD,
      stageOrDept: "hr_admin (Tenant Owner)",
    });

    // Ensure office branch / geofence zone (strictly scoped to this external company's tenantId)
    if (tenantId === SG_TENANT_ID) {
      throw new Error(`Safety guard: External company "${company.name}" resolved to SG_TENANT_ID.`);
    }
    let branchId: string;
    const { data: existingBranch } = await admin
      .from("office_branches")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("name", company.branch.name)
      .maybeSingle<{ id: string }>();

    if (existingBranch?.id) {
      branchId = existingBranch.id;
    } else {
      const { data: newBranch, error: branchErr } = await admin
        .from("office_branches")
        .insert({
          tenant_id: tenantId,
          name: company.branch.name,
          address: company.branch.address,
          latitude: company.branch.latitude,
          longitude: company.branch.longitude,
          radius_meters: company.branch.radiusMeters,
          is_primary: true,
          is_default: true,
        })
        .select("id")
        .single<{ id: string }>();

      if (branchErr || !newBranch) {
        throw new Error(
          `Failed to create branch "${company.branch.name}": ${branchErr?.message}`
        );
      }
      branchId = newBranch.id;
    }

    const companyJobIds: string[] = [];
    for (const job of company.jobs) {
      const ensured = await ensureJobPosting(admin, {
        tenantId,
        createdBy: hrUserId,
        departmentId: null,
        workLocationId: branchId,
        ...job,
      });
      companyJobIds.push(ensured.id);
    }
    externalJobIdsByCompany.push(companyJobIds);
    console.log(
      `  ✓ ${company.name}: HR Admin + ${company.branch.name} + ${companyJobIds.length} published jobs`
    );
  }

  // --------------------------------------------------------------------------
  // 2. Seed 6 SG Engineering Active Employees + Schedules + Attendance + Requests
  //    (Seeded before Kanban so the Engineering Team Lead can be the Technical
  //     Interview panelist!)
  // --------------------------------------------------------------------------
  console.log(`\n👥 Step 2: Seeding ${SG_EMPLOYEES.length} active employees for ${sgCompanyName}...`);

  const today = getManilaTodayParts();
  const currentWeekStart = getManilaMondayIso(today.iso);
  const recentWeekdays = getRecentCutoffWeekdays(4);
  const sgBranchLat = sgBranch?.latitude ?? 10.3157;
  const sgBranchLng = sgBranch?.longitude ?? 123.8854;

  let teamLeadEmployeeId: string | null = null;
  let teamLeadProfileId: string | null = null;
  const seededEmployees: Array<{
    seed: EmployeeSeed;
    profileId: string;
    employeeId: string;
  }> = [];

  for (const empSeed of SG_EMPLOYEES) {
    const profileId = await ensureDemoUser(admin, usersByEmail, {
      email: empSeed.email,
      firstName: empSeed.firstName,
      lastName: empSeed.lastName,
      phone: empSeed.phone,
      role: "employee",
      hrRole: null,
      tenantId: SG_TENANT_ID,
      tenantName: sgCompanyName,
      isTenantOwner: false,
      city: empSeed.city,
      address: empSeed.address,
      workSetup: empSeed.workMode,
    });

    const deptId = await ensureDepartment(admin, empSeed.departmentName, SG_TENANT_ID);
    const startDate = addDaysToIso(today.iso, -empSeed.startDaysAgo);
    const probationEndDate = addDaysToIso(startDate, 180);

    const reportsToId: string | null =
      empSeed.reportsToLead && teamLeadEmployeeId ? teamLeadEmployeeId : null;

    const empUpsertResult: {
      data: { id: string } | null;
      error: { message: string } | null;
    } = await admin
      .from("employees")
      .upsert(
        {
          tenant_id: SG_TENANT_ID,
          profile_id: profileId,
          department_id: deptId,
          reports_to: reportsToId,
          job_level: empSeed.jobLevel,
          job_title: empSeed.jobTitle,
          employment_type: "full_time",
          employment_status: "active",
          is_active: true,
          start_date: startDate,
          probation_end_date: probationEndDate,
          base_salary: empSeed.baseSalary,
          salary: empSeed.baseSalary,
          monthly_allowance: empSeed.monthlyAllowance,
          attendance_incentive: empSeed.attendanceIncentive,
          pay_frequency: "semi_monthly",
          pay_basis: "monthly",
          monthly_divisor: 261,
          currency: "PHP",
          work_mode: empSeed.workMode,
          work_location_id: sgBranch?.id ?? null,
          shift_start: empSeed.shiftStart,
          shift_end: empSeed.shiftEnd,
          work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
          daily_work_modes: empSeed.dailyWorkModes,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "profile_id" }
      )
      .select("id")
      .single<{ id: string }>();

    const upsertedEmp: { id: string } | null = empUpsertResult.data;
    const empErr = empUpsertResult.error;

    if (empErr || !upsertedEmp) {
      throw new Error(`Failed to upsert employee ${empSeed.email}: ${empErr?.message}`);
    }

    if (empSeed.isLead) {
      teamLeadEmployeeId = upsertedEmp.id;
      teamLeadProfileId = profileId;
    }

    seededEmployees.push({
      seed: empSeed,
      profileId,
      employeeId: upsertedEmp.id,
    });

    // Weekly schedule (published for current week)
    const { error: schedErr } = await admin.from("schedules").upsert(
      {
        employee_id: upsertedEmp.id,
        created_by: sgHrProfile.id,
        week_start: currentWeekStart,
        shift: "morning",
        shift_start: empSeed.shiftStart,
        shift_end: empSeed.shiftEnd,
        work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
        daily_work_modes: empSeed.dailyWorkModes,
        location:
          empSeed.workMode === "remote"
            ? "remote"
            : empSeed.workMode === "hybrid"
              ? "hybrid"
              : "office",
        notes: `${empSeed.workMode.toUpperCase()} Mon–Fri ${empSeed.shiftStart}–${empSeed.shiftEnd}`,
        is_published: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "employee_id,week_start" }
    );
    if (schedErr) {
      throw new Error(`Failed to upsert schedule for ${empSeed.email}: ${schedErr.message}`);
    }

    // Remote residence for WFH / Hybrid employees
    if (empSeed.remoteCoords) {
      const { data: existingRes } = await admin
        .from("employee_remote_residences")
        .select("id")
        .eq("employee_id", upsertedEmp.id)
        .limit(1)
        .maybeSingle<{ id: string }>();

      if (!existingRes) {
        await admin.from("employee_remote_residences").insert({
          employee_id: upsertedEmp.id,
          address: empSeed.remoteCoords.address,
          latitude: empSeed.remoteCoords.lat,
          longitude: empSeed.remoteCoords.lng,
          radius_meters: 200,
          is_active: true,
        });
      }
    }

    // Annual leave balances (VL: 12, SL: 12, SIL: 5)
    for (const bal of [
      { leave_type: "VL", entitled_days: 12, used_days: 2 },
      { leave_type: "SL", entitled_days: 12, used_days: 1 },
      { leave_type: "SIL", entitled_days: 5, used_days: 0 },
    ]) {
      await admin.from("employee_leave_balances").upsert(
        {
          tenant_id: SG_TENANT_ID,
          employee_id: upsertedEmp.id,
          year: today.year,
          leave_type: bal.leave_type,
          entitled_days: bal.entitled_days,
          used_days: bal.used_days,
          pending_days: 0,
          eligibility: "day_1",
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "employee_id,year,leave_type" }
      );
    }

    // 4 recent completed attendance_logs + attendance_day_segments in current cutoff
    for (let idx = 0; idx < recentWeekdays.length; idx++) {
      const workDate = recentWeekdays[idx];
      const weekday = getWeekdayName(workDate);
      const effectiveMode: "onsite" | "wfh" =
        empSeed.workMode === "remote" || empSeed.dailyWorkModes[weekday] === "wfh"
          ? "wfh"
          : "onsite";
      const isLateSample = idx === 1 && empSeed.jobLevel === "staff" && empSeed.firstName === "Joshua";
      const lateMins = isLateSample ? 12 : 0;

      const [startH, startM] = empSeed.shiftStart.split(":").map(Number);
      const [endH, endM] = empSeed.shiftEnd.split(":").map(Number);
      const clockInTotalM = startH * 60 + startM + lateMins;
      const clockInHhMm = `${String(Math.floor(clockInTotalM / 60)).padStart(2, "0")}:${String(
        clockInTotalM % 60
      ).padStart(2, "0")}`;
      const clockOutHhMm = `${String(endH).padStart(2, "0")}:${String(endM).padStart(2, "0")}`;

      const clockInIso = manilaDateTimeIso(workDate, clockInHhMm);
      const clockOutIso = manilaDateTimeIso(workDate, clockOutHhMm);
      const scheduledStartIso = manilaDateTimeIso(workDate, empSeed.shiftStart);
      const scheduledEndIso = manilaDateTimeIso(workDate, empSeed.shiftEnd);
      const regularMins = Math.max(0, 480 - lateMins);
      const totalHours = Number((regularMins / 60).toFixed(2));
      const lat = effectiveMode === "wfh" && empSeed.remoteCoords ? empSeed.remoteCoords.lat : sgBranchLat;
      const lng = effectiveMode === "wfh" && empSeed.remoteCoords ? empSeed.remoteCoords.lng : sgBranchLng;

      const { data: existingLog } = await admin
        .from("attendance_logs")
        .select("id")
        .eq("employee_id", upsertedEmp.id)
        .eq("date", workDate)
        .limit(1)
        .maybeSingle<{ id: string }>();

      let logId = existingLog?.id;
      if (!logId) {
        const { data: insertedLog, error: logErr } = await admin
          .from("attendance_logs")
          .insert({
            tenant_id: SG_TENANT_ID,
            employee_id: upsertedEmp.id,
            date: workDate,
            target_shift_date: workDate,
            clock_in: clockInIso,
            clock_out: clockOutIso,
            scheduled_start: scheduledStartIso,
            scheduled_end: scheduledEndIso,
            expected_start: scheduledStartIso,
            expected_end: scheduledEndIso,
            effective_work_start: clockInIso,
            effective_work_mode: effectiveMode,
            work_mode: effectiveMode,
            expected_work_mins: 480,
            expected_lunch_mins: 60,
            expected_break_count: 2,
            total_lunch_minutes: 60,
            total_break_minutes: 60,
            regular_work_minutes: regularMins,
            approved_ot_minutes: 0,
            unapproved_ot_minutes: 0,
            total_hours: totalHours,
            is_late: isLateSample,
            late_minutes: lateMins,
            status: isLateSample ? "late" : "present",
            attendance_status: isLateSample ? "late" : "present",
            zone_status: "in_zone",
            geofence_status: effectiveMode === "wfh" ? "not_required" : "in_zone",
            location_used:
              effectiveMode === "wfh"
                ? empSeed.remoteCoords?.address ?? "Approved WFH Residence"
                : sgBranch?.name ?? "Main Office",
            latitude: lat,
            longitude: lng,
            clock_in_lat: lat,
            clock_in_lng: lng,
            clock_out_lat: lat,
            clock_out_lng: lng,
            distance_meters: effectiveMode === "wfh" ? 0 : 18,
            pay_basis: "monthly",
            monthly_divisor: 261,
            shift_kind: "scheduled",
            review_status: "none",
            source: "employee_pwa",
          })
          .select("id")
          .single<{ id: string }>();

        if (logErr || !insertedLog) {
          throw new Error(
            `Failed to insert attendance_log (${empSeed.email} on ${workDate}): ${logErr?.message}`
          );
        }
        logId = insertedLog.id;
      }

      // Upsert matching attendance_day_segments row
      const { error: segErr } = await admin.from("attendance_day_segments").upsert(
        {
          tenant_id: SG_TENANT_ID,
          attendance_log_id: logId,
          employee_id: upsertedEmp.id,
          segment_date: workDate,
          day_type: "REGULAR",
          regular_mins: regularMins,
          approved_ot_mins: 0,
          unapproved_ot_mins: 0,
          nsd_regular_mins: 0,
          nsd_approved_ot_mins: 0,
          nsd_unapproved_ot_mins: 0,
        },
        { onConflict: "attendance_log_id,segment_date" }
      );

      if (segErr) {
        throw new Error(
          `Failed to upsert attendance_day_segments (${empSeed.email} on ${workDate}): ${segErr.message}`
        );
      }
    }

    credentials.push({
      role: empSeed.isLead ? "Employee (Team Lead)" : "Employee",
      company: sgCompanyName,
      name: `${empSeed.firstName} ${empSeed.lastName}`,
      email: empSeed.email,
      password: DEMO_PASSWORD,
      stageOrDept: `${empSeed.departmentName} — ${empSeed.workMode.toUpperCase()}`,
    });
  }

  // Seed 2 pending HR approval requests (1 leave_request + 1 overtime_request)
  const leaveEmp = seededEmployees[1]; // Katrina Villamor
  if (leaveEmp) {
    const leaveStart = getNextWeekdayIso(5);
    const leaveEnd = addDaysToIso(leaveStart, 1);
    const { data: existingLeave } = await admin
      .from("leave_requests")
      .select("id")
      .eq("employee_id", leaveEmp.employeeId)
      .eq("start_date", leaveStart)
      .maybeSingle<{ id: string }>();

    if (!existingLeave) {
      const { error: leaveErr } = await admin.from("leave_requests").insert({
        employee_id: leaveEmp.employeeId,
        leave_type: "vacation",
        status: "pending_hr",
        start_date: leaveStart,
        end_date: leaveEnd,
        reason: "Family trip to Bohol — all sprint deliverables handed over to Team Lead.",
        supervisor_id: teamLeadEmployeeId,
        supervisor_action_at: new Date().toISOString(),
        supervisor_remarks: "Endorsed for HR final approval.",
      });
      if (leaveErr) {
        console.warn(`⚠️  Could not insert demo leave_request: ${leaveErr.message}`);
      }
    }
  }

  const otEmp = seededEmployees[2]; // Mark Anthony Reyes
  if (otEmp) {
    const otDate = getNextWeekdayIso(2);
    const { data: existingOt } = await admin
      .from("overtime_requests")
      .select("id")
      .eq("employee_id", otEmp.employeeId)
      .eq("work_date", otDate)
      .maybeSingle<{ id: string }>();

    if (!existingOt) {
      const { error: otErr } = await admin.from("overtime_requests").insert({
        tenant_id: SG_TENANT_ID,
        employee_id: otEmp.employeeId,
        work_date: otDate,
        start_time: "18:00",
        end_time: "20:00",
        overtime_type: "regular_ot",
        reason: "Pre-release automated regression suite verification before production cutover.",
        status: "pending",
        requested_by: otEmp.profileId,
      });
      if (otErr) {
        console.warn(`⚠️  Could not insert demo overtime_request: ${otErr.message}`);
      }
    }
  }

  console.log(
    `  ✓ Seeded ${seededEmployees.length} active employees, ${recentWeekdays.length} completed attendance logs + segments each, 1 pending leave request, and 1 pending OT request.`
  );

  // --------------------------------------------------------------------------
  // 3. SG Engineering Published Jobs (Reuse Existing + Ensure At Least 3)
  // --------------------------------------------------------------------------
  console.log(`\n💼 Step 3: Ensuring at least 3 active published jobs for ${sgCompanyName}...`);

  const { data: existingSgJobs } = await admin
    .from("job_postings")
    .select("id, title")
    .eq("tenant_id", SG_TENANT_ID)
    .eq("is_published", true)
    .order("created_at", { ascending: true });

  const sgJobs: Array<{ id: string; title: string }> = [
    ...((existingSgJobs ?? []) as Array<{ id: string; title: string }>),
  ];

  for (const fallback of SG_FALLBACK_JOBS) {
    if (sgJobs.length >= 3) break;
    if (sgJobs.some((j) => j.title.toLowerCase() === fallback.title.toLowerCase())) {
      continue;
    }
    const ensured = await ensureJobPosting(admin, {
      tenantId: SG_TENANT_ID,
      createdBy: sgHrProfile.id,
      departmentId: null,
      workLocationId: sgBranch?.id ?? null,
      ...fallback,
    });
    sgJobs.push(ensured);
  }

  console.log(
    `  ✓ Using ${sgJobs.length} published SG Engineering role(s): ${sgJobs
      .slice(0, 3)
      .map((j) => j.title)
      .join(", ")}`
  );

  // --------------------------------------------------------------------------
  // 4. Seed 9 SG Engineering Kanban Candidates + Real PDF Resumes + Live Match
  // --------------------------------------------------------------------------
  console.log(`\n🎯 Step 4: Seeding ${SG_CANDIDATES.length} Kanban candidates for ${sgCompanyName}...`);

  const resumeBucket = getResumeBucketName();
  const resumeVerificationRows: Array<{
    Name: string;
    "Applied Job": string;
    Stage: string;
    "Resume Origin": string;
    "PDF Path": string;
    "Match Score": string;
    "Tech Align": string;
    "Role Fit": string;
  }> = [];

  for (let i = 0; i < SG_CANDIDATES.length; i++) {
    const cand = SG_CANDIDATES[i];
    const defaultTargetJob = sgJobs[cand.sgJobIndex % sgJobs.length];

    const candidateUserId = await ensureDemoUser(admin, usersByEmail, {
      email: cand.email,
      firstName: cand.firstName,
      lastName: cand.lastName,
      phone: cand.phone,
      role: "candidate",
      hrRole: null,
      tenantId: null,
      tenantName: null,
      isTenantOwner: false,
      city: cand.city,
      address: cand.address,
      workSetup: cand.workSetup,
    });

    // Generate & upload a real single-page A4 PDF resume to Supabase Storage
    const pdfBytes = await buildDemoResumePdf(cand);
    const pdfFileName = `${slugifyFileName(`${cand.firstName}-${cand.lastName}`)}-resume.pdf`;
    const storagePath = `${candidateUserId}/${pdfFileName}`;

    const { error: uploadErr } = await admin.storage
      .from(resumeBucket)
      .upload(storagePath, pdfBytes, {
        contentType: "application/pdf",
        upsert: true,
      });

    if (uploadErr) {
      throw new Error(`Failed to upload PDF resume for ${cand.email}: ${uploadErr.message}`);
    }

    const {
      data: { publicUrl: pdfPublicUrl },
    } = admin.storage.from(resumeBucket).getPublicUrl(storagePath);

    // Insert or update primary resume row with real storage path/URL & structured text
    const resumePayload = buildResumePayload(cand, {
      pdfUrl: pdfPublicUrl,
      filePath: storagePath,
      fileName: pdfFileName,
      fileSize: pdfBytes.byteLength,
    });

    const { data: existingResume } = await admin
      .from("resumes")
      .select("id")
      .eq("candidate_id", candidateUserId)
      .eq("is_primary", true)
      .maybeSingle<{ id: string }>();

    let resumeId = existingResume?.id;
    if (!resumeId) {
      const { data: insertedResume, error: resErr } = await admin
        .from("resumes")
        .insert({
          candidate_id: candidateUserId,
          ...resumePayload,
        })
        .select("id")
        .single<{ id: string }>();

      if (resErr || !insertedResume) {
        throw new Error(`Failed to insert resume for ${cand.email}: ${resErr?.message}`);
      }
      resumeId = insertedResume.id;
    } else {
      const { error: updateResErr } = await admin
        .from("resumes")
        .update(resumePayload)
        .eq("id", resumeId);

      if (updateResErr) {
        throw new Error(`Failed to update resume for ${cand.email}: ${updateResErr.message}`);
      }
    }

    // Ensure SG Engineering job_application (reuse existing SG app if present so
    // re-runs after job deduplication stay idempotent and recompute cleanly)
    const { data: existingApp } = await admin
      .from("job_applications")
      .select("id, job_id")
      .eq("tenant_id", SG_TENANT_ID)
      .eq("applicant_id", candidateUserId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string; job_id: string }>();

    let applicationId = existingApp?.id;
    let targetJob = defaultTargetJob;

    if (existingApp) {
      const matchedJob = sgJobs.find((j) => j.id === existingApp.job_id);
      if (matchedJob) {
        targetJob = matchedJob;
      } else {
        const { data: fetchedJob } = await admin
          .from("job_postings")
          .select("id, title")
          .eq("id", existingApp.job_id)
          .maybeSingle<{ id: string; title: string }>();
        if (fetchedJob) {
          targetJob = fetchedJob;
        }
      }
      await admin
        .from("job_applications")
        .update({ resume_id: resumeId, updated_at: new Date().toISOString() })
        .eq("id", existingApp.id);
    } else {
      const { data: insertedApp, error: appErr } = await admin
        .from("job_applications")
        .insert({
          tenant_id: SG_TENANT_ID,
          job_id: targetJob.id,
          applicant_id: candidateUserId,
          resume_id: resumeId,
          status: cand.status,
          cover_letter: cand.coverLetter,
          hr_notes: cand.hrNotes,
          rejection_reason: cand.rejectionReason ?? null,
        })
        .select("id")
        .single<{ id: string }>();

      if (appErr || !insertedApp) {
        throw new Error(
          `Failed to insert job_application for ${cand.email}: ${appErr?.message}`
        );
      }
      applicationId = insertedApp.id;
    }

    if (!applicationId) {
      throw new Error(`Missing applicationId for ${cand.email}`);
    }

    // Compute real Kayod match_score, technical_alignment & role_fit via canonical engine
    const matchRes = await computeAndStoreApplicationMatch(applicationId, true);
    if (!matchRes.success) {
      throw new Error(
        `Failed to compute match score for ${cand.email}: ${matchRes.error ?? "unknown error"}`
      );
    }

    const { data: scoredApp } = await admin
      .from("job_applications")
      .select("match_score, technical_alignment, role_fit")
      .eq("id", applicationId)
      .maybeSingle<{
        match_score: number | null;
        technical_alignment?: number | null;
        role_fit?: number | null;
      }>();

    const liveMatchScore = scoredApp?.match_score ?? matchRes.score ?? 0;
    const liveTechAlign = scoredApp?.technical_alignment ?? null;
    const liveRoleFit = scoredApp?.role_fit ?? null;

    resumeVerificationRows.push({
      Name: `${cand.firstName} ${cand.lastName}`,
      "Applied Job": targetJob.title,
      Stage: cand.stageLabel,
      "Resume Origin": cand.resumeOrigin === "kayod_ai" ? "Kayod AI" : "Self-Uploaded",
      "PDF Path": `${resumeBucket}/${storagePath}`,
      "Match Score": `${liveMatchScore}%`,
      "Tech Align": liveTechAlign !== null ? `${liveTechAlign}%` : "N/A",
      "Role Fit": liveRoleFit !== null ? `${liveRoleFit}%` : "N/A",
    });

    // Stage-specific records: Initial Interview
    if (cand.status === "hr_interview") {
      const { data: existingSched } = await admin
        .from("interview_schedules")
        .select("id")
        .eq("application_id", applicationId)
        .eq("interview_type", "hr_interview")
        .limit(1)
        .maybeSingle<{ id: string }>();

      if (!existingSched) {
        const interviewDate = getNextWeekdayIso(2 + (i % 3));
        const startHhMm = i % 2 === 0 ? "10:00" : "14:00";
        const endHhMm = i % 2 === 0 ? "10:45" : "14:45";
        const scheduledIso = manilaDateTimeIso(interviewDate, startHhMm);
        const endIso = manilaDateTimeIso(interviewDate, endHhMm);
        const slotObj = { start_time: scheduledIso, end_time: endIso };
        const roomName = `kayod-demo-hr-${applicationId.slice(0, 8)}`;

        const { error: schedErr } = await admin.from("interview_schedules").insert({
          tenant_id: SG_TENANT_ID,
          application_id: applicationId,
          applicant_id: candidateUserId,
          job_id: targetJob.id,
          interviewer_id: sgHrProfile.id,
          assigned_by: sgHrProfile.id,
          interview_type: "hr_interview",
          interview_stage: "initial",
          meeting_type: "online",
          modality: "ONLINE",
          status: "confirmed",
          negotiation_status: "CONFIRMED",
          proposed_slots: [slotObj],
          selected_slot: slotObj,
          scheduled_at: scheduledIso,
          confirmed_slot: scheduledIso,
          duration_minutes: 45,
          room_name: roomName,
          meeting_link: `/hr/interviews/${roomName}/room`,
          video_provider: "webrtc",
          interview_notes: "Initial HR & culture fit interview via Kayod Native WebRTC.",
        });

        if (schedErr) {
          throw new Error(
            `Failed to insert HR interview_schedule for ${cand.email}: ${schedErr.message}`
          );
        }
      }
    }

    // Stage-specific records: Technical Interview + Technical Scorecard
    if (cand.status === "technical_interview") {
      const { data: existingTechSched } = await admin
        .from("interview_schedules")
        .select("id")
        .eq("application_id", applicationId)
        .eq("interview_type", "technical_interview")
        .limit(1)
        .maybeSingle<{ id: string }>();

      let techScheduleId = existingTechSched?.id;
      const panelistUserId = teamLeadProfileId ?? sgHrProfile.id;

      if (!techScheduleId) {
        const pastDate = addDaysToIso(today.iso, -1);
        const techScheduledIso = manilaDateTimeIso(pastDate, "15:00");
        const techEndIso = manilaDateTimeIso(pastDate, "16:00");
        const techSlotObj = { start_time: techScheduledIso, end_time: techEndIso };
        const roomName = `kayod-demo-tech-${applicationId.slice(0, 8)}`;

        const { data: insertedTech, error: techErr } = await admin
          .from("interview_schedules")
          .insert({
            tenant_id: SG_TENANT_ID,
            application_id: applicationId,
            applicant_id: candidateUserId,
            job_id: targetJob.id,
            interviewer_id: sgHrProfile.id,
            panelist_user_id: panelistUserId,
            panelist_employee_id: teamLeadEmployeeId,
            assigned_by: sgHrProfile.id,
            interview_type: "technical_interview",
            interview_stage: "technical",
            meeting_type: "online",
            modality: "ONLINE",
            status: "completed",
            negotiation_status: "CONFIRMED",
            proposed_slots: [techSlotObj],
            selected_slot: techSlotObj,
            scheduled_at: techScheduledIso,
            confirmed_slot: techScheduledIso,
            duration_minutes: 60,
            room_name: roomName,
            meeting_link: `/hr/interviews/${roomName}/room`,
            video_provider: "webrtc",
            interview_notes: "Live Playwright architecture & API testing technical panel.",
          })
          .select("id")
          .single<{ id: string }>();

        if (techErr || !insertedTech) {
          throw new Error(
            `Failed to insert technical interview_schedule for ${cand.email}: ${techErr?.message}`
          );
        }
        techScheduleId = insertedTech.id;
      }

      const { error: scorecardErr } = await admin.from("technical_scorecards").upsert(
        {
          interview_schedule_id: techScheduleId,
          application_id: applicationId,
          evaluator_user_id: panelistUserId,
          technical_depth: 5,
          problem_solving: 4,
          communication: 5,
          role_fit: 5,
          recommendation: "strong_hire",
          evaluation_notes:
            "Demonstrated strong Playwright page-object architecture, CI parallelization strategies, and clear defect triage instincts. Strongly recommended for Offer stage.",
        },
        { onConflict: "interview_schedule_id" }
      );

      if (scorecardErr) {
        throw new Error(
          `Failed to upsert technical_scorecard for ${cand.email}: ${scorecardErr.message}`
        );
      }
    }

    // Stage-specific records: Offer (with PH Compensation Breakdown)
    if (cand.status === "offer_sent") {
      const { data: existingOffer } = await admin
        .from("job_offers")
        .select("id")
        .eq("application_id", applicationId)
        .eq("is_active", true)
        .maybeSingle<{ id: string }>();

      if (!existingOffer) {
        const offeredSalary = 78000;
        const compPkg = buildCompensationPackageJson({
          riceAllowance: 2000,
          transportAllowance: 1500,
          internetAllowance: 1500,
          mealAllowance: 1000,
          attendanceIncentive: 2000,
        });
        const monthlyAllowance = 6000;
        const offerStartDate = getNextWeekdayIso(14);
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

        const { error: offerErr } = await admin.from("job_offers").insert({
          tenant_id: SG_TENANT_ID,
          application_id: applicationId,
          job_posting_id: targetJob.id,
          job_id: targetJob.id,
          hr_id: sgHrProfile.id,
          created_by: sgHrProfile.id,
          status: "SENT",
          approval_status: "approved",
          version_id: 1,
          is_active: true,
          salary: offeredSalary,
          start_date: offerStartDate,
          work_setup: "hybrid",
          work_mode: "hybrid",
          work_location_id: sgBranch?.id ?? null,
          shift_start: "09:00",
          shift_end: "18:00",
          work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
          department: "Engineering",
          probation_days: 180,
          offer_validity_days: 7,
          expires_at: expiresAt,
          leave_policy_type: "company_standard",
          vacation_leave_days: 12,
          sick_leave_days: 12,
          service_incentive_leave_days: 5,
          leave_eligibility: "upon_regularization",
          financial_package: {
            offered_salary: offeredSalary,
            monthly_allowance: monthlyAllowance,
            attendance_incentive: 2000,
            performance_bonus: 0,
            compensation_package: compPkg,
          },
          job_metadata: {
            company_name: sgCompanyName,
            start_date: offerStartDate,
            expected_start_date: offerStartDate,
            job_title: targetJob.title,
            target_job_level: "staff",
            reports_to_employee_id: teamLeadEmployeeId,
            monthly_allowance: monthlyAllowance,
            attendance_incentive: 2000,
            compensation_package: compPkg,
            hmo_provider: "Maxicare",
            leave_policy_type: "company_standard",
            vacation_leave_days: 12,
            sick_leave_days: 12,
            service_incentive_leave_days: 5,
            leave_eligibility: "upon_regularization",
            shift_start: "09:00",
            shift_end: "18:00",
            work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
          },
        });

        if (offerErr) {
          throw new Error(
            `Failed to insert job_offer for ${cand.email}: ${offerErr.message}`
          );
        }
      }
    }

    // Multi-company applications for 3 candidates
    if (typeof cand.externalCompanyIndex === "number") {
      const extJobIds = externalJobIdsByCompany[cand.externalCompanyIndex] ?? [];
      const extJobId = extJobIds[0];
      if (extJobId) {
        const { data: extJobRow } = await admin
          .from("job_postings")
          .select("id, tenant_id")
          .eq("id", extJobId)
          .maybeSingle<{ id: string; tenant_id: string }>();

        if (extJobRow) {
          const { data: existingExtApp } = await admin
            .from("job_applications")
            .select("id")
            .eq("job_id", extJobRow.id)
            .eq("applicant_id", candidateUserId)
            .maybeSingle<{ id: string }>();

          let extAppId = existingExtApp?.id;
          if (!extAppId) {
            const { data: insertedExtApp } = await admin
              .from("job_applications")
              .insert({
                tenant_id: extJobRow.tenant_id,
                job_id: extJobRow.id,
                applicant_id: candidateUserId,
                resume_id: resumeId,
                status: "applied",
                cover_letter: `Interested in contributing to ${EXTERNAL_COMPANIES[cand.externalCompanyIndex].name} with my Cebu tech experience.`,
                hr_notes: "Cross-company marketplace application.",
              })
              .select("id")
              .maybeSingle<{ id: string }>();
            extAppId = insertedExtApp?.id;
          } else {
            await admin
              .from("job_applications")
              .update({ resume_id: resumeId, updated_at: new Date().toISOString() })
              .eq("id", extAppId);
          }

          if (extAppId) {
            await computeAndStoreApplicationMatch(extAppId, true);
          }
        }
      }
    }

    credentials.push({
      role: "Candidate",
      company: sgCompanyName,
      name: `${cand.firstName} ${cand.lastName}`,
      email: cand.email,
      password: DEMO_PASSWORD,
      stageOrDept: `${cand.stageLabel} (${liveMatchScore}% — ${targetJob.title})`,
    });
  }

  console.log(`  ✓ Seeded ${SG_CANDIDATES.length} candidates across all Kanban stages with uploaded PDFs & live match scores (plus 3 cross-company applications).`);

  console.log("\n============================================================================");
  console.log("  DEMO CANDIDATE PDF RESUMES & LIVE KAYOD MATCH SCORES");
  console.log("============================================================================");
  console.table(resumeVerificationRows);

  // --------------------------------------------------------------------------
  // 5. Print Clean Credentials Table
  // --------------------------------------------------------------------------
  console.log("\n============================================================================");
  console.log("  KAYOD DEMO CREDENTIALS (All accounts use password: " + DEMO_PASSWORD + ")");
  console.log("============================================================================");
  console.table(
    credentials.map((c) => ({
      Role: c.role,
      Company: c.company,
      Name: c.name,
      Email: c.email,
      Password: c.password,
      "Stage / Department": c.stageOrDept,
    }))
  );
  console.log("✅ Demo seed complete! Re-running this script is safe and idempotent.");
  console.log("   To remove ONLY @demo.kayod.ph accounts & external demo tenants, run:");
  console.log("   npm run seed:demo:clean\n");
}

// ============================================================================
// Entrypoint
// ============================================================================

async function main(): Promise<void> {
  const isCleanup = process.argv.includes("--cleanup");
  const admin = createSupabaseAdmin();

  if (isCleanup) {
    await runCleanup(admin);
  } else {
    await runSeed(admin);
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`\n❌ Demo seed script failed: ${message}`);
  process.exitCode = 1;
});
