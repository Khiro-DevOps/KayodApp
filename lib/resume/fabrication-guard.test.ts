import { describe, expect, it } from "vitest";
import { verifyResumeAgainstSource } from "@/lib/resume/fabrication-guard";
import type { ResumeOutput } from "@/lib/gemini";

describe("verifyResumeAgainstSource", () => {
  it("passes cleanly when resume is strictly grounded in uploaded PDF text and manual fields", () => {
    const sourceResumeText = `
MARIA CLARA SANTOS
Senior Bookkeeper
Makati City, Philippines

EXPERIENCE
Senior Bookkeeper | Ayala Retail Corp | Aug 2019 - Mar 2025
- Prepared monthly financial statements and general ledger reconciliations for 12 branches.
- Managed accounts payable and BIR tax filings using QuickBooks and Microsoft Excel.

EDUCATION
BS Accountancy | Polytechnic University of the Philippines | 2019
Cum Laude

CERTIFICATIONS
Certified Bookkeeper, Civil Service Professional Eligibility
    `.trim();

    const manualFields = {
      fullName: "Maria Clara Santos",
      summary: "Detail-oriented bookkeeper experienced in financial reporting and BIR compliance.",
      skills: "QuickBooks, Microsoft Excel, Bank Reconciliation, BIR Tax Filing",
    };

    const generatedResume: ResumeOutput = {
      credentialTitle: "Certified Bookkeeper",
      professionalSummary:
        "Detail-oriented bookkeeper with hands-on experience in financial statements, general ledger reconciliation across 12 branches, and BIR tax filings.",
      experience: [
        {
          title: "Senior Bookkeeper",
          company: "Ayala Retail Corp",
          dateRange: "Aug 2019 – Mar 2025",
          bullets: [
            "Prepared monthly financial statements and general ledger reconciliations for 12 branches.",
            "Managed accounts payable and BIR tax filings utilizing QuickBooks and Microsoft Excel.",
          ],
        },
      ],
      education: [
        {
          degree: "BS Accountancy",
          institution: "Polytechnic University of the Philippines",
          graduationYear: "2019",
          honors: "Cum Laude",
        },
      ],
      academicAchievements: ["Cum Laude"],
      skills: ["QuickBooks", "Microsoft Excel", "Bank Reconciliation", "BIR Tax Filing"],
      certifications: ["Certified Bookkeeper", "Civil Service Professional Eligibility"],
      atsScore: 92,
      matchedKeywords: ["QuickBooks", "BIR Tax Filing"],
    };

    const result = verifyResumeAgainstSource({
      sourceResumeText,
      manualFields,
      generatedResume,
    });

    expect(result.passed).toBe(true);
    expect(result.score).toBe(100);
    expect(result.violations).toEqual([]);
  });

  it("flags high-severity violations when AI fabricates company, 45% metric, AWS cert, or tools for a fresh graduate", () => {
    const manualFields = {
      fullName: "Juan Dela Cruz",
      isFreshGraduate: true,
      summary: "Computer Science fresh graduate seeking an entry-level web developer role.",
      ojt: {
        company: "LGU Makati IT Office",
        role: "IT Intern",
        dateRange: "Jan 2025 - Apr 2025",
        tasks: "Assisted in maintaining internal ticketing records and updating HTML pages.",
      },
      capstone: {
        title: "Barangay Document Request Portal",
        role: "Frontend Developer",
        deliverables: "Built responsive forms using React and Tailwind CSS.",
      },
      academicAchievements: "Dean's Lister 2024",
      education: "BS Computer Science | Technological University of the Philippines | 2025",
      skills: "React, Tailwind CSS, HTML, CSS",
      certifications: "",
      // Job description should NOT be treated as candidate source material
      jobDescription: "Looking for AWS Certified developer with Kubernetes and Docker experience.",
    };

    const fabricatedResume: ResumeOutput = {
      credentialTitle: null,
      professionalSummary:
        "Results-driven software engineer who boosted system throughput by 45% and served 50k users.",
      experience: [
        {
          title: "Senior Full-Stack Engineer",
          company: "Apex Cloud Systems Inc.",
          dateRange: "Jan 2023 – Present",
          bullets: [
            "Reduced deployment latency by 45% across microservices.",
            "Led a team of 10+ engineers managing $100k in cloud infrastructure.",
          ],
        },
      ],
      education: [
        {
          degree: "BS Computer Science",
          institution: "Technological University of the Philippines",
          graduationYear: "2025",
          honors: "Summa Cum Laude",
        },
      ],
      academicAchievements: ["Dean's Lister 2024"],
      skills: ["React", "Tailwind CSS", "Kubernetes", "Docker"],
      certifications: ["AWS Certified Solutions Architect"],
      atsScore: 88,
      matchedKeywords: ["React", "AWS"],
    };

    const result = verifyResumeAgainstSource({
      sourceResumeText: null,
      manualFields,
      generatedResume: fabricatedResume,
    });

    expect(result.passed).toBe(false);
    expect(result.score).toBeLessThan(50);

    const highViolations = result.violations.filter((v) => v.severity === "high");
    expect(highViolations.length).toBeGreaterThanOrEqual(6);

    // Fake company
    expect(
      highViolations.some(
        (v) => v.section === "experience" && v.field === "experience[0].company" && v.generatedValue.includes("Apex Cloud")
      )
    ).toBe(true);

    // Fake job title
    expect(
      highViolations.some(
        (v) => v.section === "experience" && v.field === "experience[0].title"
      )
    ).toBe(true);

    // Fake year (2023 not in source)
    expect(
      highViolations.some(
        (v) => v.section === "experience" && v.field === "experience[0].dateRange"
      )
    ).toBe(true);

    // Fake 45% metric
    expect(
      highViolations.some((v) => v.generatedValue === "45%")
    ).toBe(true);

    // Fake 10+ and $100k metrics
    expect(
      highViolations.some((v) => v.generatedValue === "10+")
    ).toBe(true);
    expect(
      highViolations.some((v) => v.generatedValue === "$100k")
    ).toBe(true);

    // Fake AWS certification
    expect(
      highViolations.some(
        (v) =>
          v.section === "certifications" &&
          v.generatedValue === "AWS Certified Solutions Architect"
      )
    ).toBe(true);

    // Fake honors
    expect(
      highViolations.some(
        (v) => v.section === "education" && v.field === "education[0].honors"
      )
    ).toBe(true);

    // Fake technical tools absent from candidate input (even though in jobDescription)
    expect(
      highViolations.some(
        (v) => v.section === "skills" && v.generatedValue === "Kubernetes"
      )
    ).toBe(true);
    expect(
      highViolations.some(
        (v) => v.section === "skills" && v.generatedValue === "Docker"
      )
    ).toBe(true);
  });

  it("produces no false positives for case, punctuation, and standard abbreviation variations", () => {
    const sourceResumeText = `
    sr. software developer | acme corp., inc. | jan 2021 - present
    built apis using node.js, postgres, and react.js. handled php 50,000 monthly cloud budget and 10+ enterprise accounts.
    b.s. information technology | univ. of santo tomas | 2020
    skills: quickbooks, ms excel, node.js, postgresql, react.js, typescript
    `.trim();

    const generatedResume: ResumeOutput = {
      credentialTitle: null,
      professionalSummary:
        "Experienced Senior Software Developer building APIs with NodeJS, PostgreSQL, and React.",
      experience: [
        {
          title: "Senior Software Developer",
          company: "Acme Corp",
          dateRange: "Jan 2021 – Present",
          bullets: [
            "Engineered backend APIs using NodeJS and PostgreSQL for 10+ enterprise accounts.",
            "Managed ₱50,000 monthly cloud budget.",
          ],
        },
      ],
      education: [
        {
          degree: "Bachelor of Science in Information Technology",
          institution: "University of Santo Tomas",
          graduationYear: "2020",
        },
      ],
      academicAchievements: [],
      skills: ["QuickBooks", "Microsoft Excel", "NodeJS", "PostgreSQL", "React", "TypeScript"],
      certifications: [],
      atsScore: null,
      matchedKeywords: [],
    };

    const result = verifyResumeAgainstSource({
      sourceResumeText,
      manualFields: null,
      generatedResume,
    });

    expect(result.violations).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.score).toBe(100);
  });
});
