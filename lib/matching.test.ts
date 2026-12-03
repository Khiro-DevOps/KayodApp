import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  CURRENT_MATCH_SCORING_VERSION,
  computeHybridMatchScore,
} from "@/lib/matching";
import {
  generateKayodSignatureHtml,
  generateKayodSignaturePdf,
  stampKayodPdfWatermark,
} from "@/lib/kayod-resume-pdf";

describe("60/40 Domain-Agnostic Hybrid Match Scorer (v2-60pdf-40ai)", () => {
  it("uses scoring version v2-60pdf-40ai and exposes full breakdown", () => {
    const result = computeHybridMatchScore({
      parsedResume: {
        title: "Branch Bookkeeper",
        input_data: {
          skills: ["QuickBooks", "Financial Statements Preparation", "Bank Reconciliation"],
          experience: [
            {
              title: "Bookkeeper",
              company: "Luzon Cooperative",
              dateRange: "Aug 2019 - Mar 2025",
              bullets: [
                "Led the preparation of branch financial statements and monthly close.",
                "Conducted inventory and loan audits across branch accounts.",
              ],
            },
          ],
          education: ["BS Accountancy | Polytechnic University of the Philippines | 2019"],
          certifications: ["Certified Bookkeeper, MICB", "Civil Service Professional Eligibility"],
        },
      },
      jobPosting: {
        title: "Branch Accountant / Bookkeeper",
        industry: "Accounting & Finance",
        required_skills: ["QuickBooks", "Financial Reporting", "Audit"],
        description:
          "Prepare branch financial statements, conduct inventory and loan audits, and reconcile general ledger accounts.",
        requirements: "BS Accountancy graduate. Civil Service or Bookkeeper certification is a plus.",
      },
    });

    expect(result.scoringVersion).toBe("v2-60pdf-40ai");
    expect(CURRENT_MATCH_SCORING_VERSION).toBe("v2-60pdf-40ai");
    expect(result.overallScore).toBe(
      Math.round(result.pdfSimilarityScore * 0.6 + result.aiReasoningScore * 0.4)
    );
    expect(result.sectionBreakdown).toEqual(
      expect.objectContaining({
        skills: expect.any(Number),
        experience: expect.any(Number),
        education: expect.any(Number),
        achievementsAndCerts: expect.any(Number),
      })
    );
    expect(result.matchedSkills).toContain("QuickBooks");
    expect(result.overallScore).toBeGreaterThanOrEqual(65);
  });

  it("strips all PII so demographic fields never affect match scores", () => {
    const baseInput = {
      skills: ["DOLE Compliance", "Philippine Payroll", "HRIS"],
      experience: [
        {
          title: "HR Generalist",
          company: "Metro Services Inc.",
          dateRange: "2021 - 2025",
          bullets: ["Processed semi-monthly payroll and statutory remittances."],
        },
      ],
      education: ["BS Psychology | University of Santo Tomas | 2021"],
    };

    const job = {
      title: "HR & Payroll Specialist",
      required_skills: ["Philippine Payroll", "DOLE Compliance", "HRIS"],
      description: "Handle semi-monthly payroll and DOLE labor compliance.",
    };

    const scoreA = computeHybridMatchScore({
      parsedResume: {
        input_data: {
          ...baseInput,
          personal_info: {
            full_name: "Maria Santos",
            email: "maria.santos@example.com",
            phone: "+63 917 111 2222",
            location: "Makati City, Metro Manila",
          },
        },
      },
      jobPosting: job,
    });

    const scoreB = computeHybridMatchScore({
      parsedResume: {
        input_data: {
          ...baseInput,
          personal_info: {
            full_name: "Juanito Reyes",
            email: "j.reyes99@other.org",
            phone: "+63 999 888 7777",
            location: "Davao City, Davao del Sur",
          },
        },
      },
      jobPosting: job,
    });

    expect(scoreA.overallScore).toBe(scoreB.overallScore);
    expect(scoreA.pdfSimilarityScore).toBe(scoreB.pdfSimilarityScore);
    expect(scoreA.sectionBreakdown).toEqual(scoreB.sectionBreakdown);
  });

  it("applies bidirectional seniority calibration for overqualified candidates", () => {
    const result = computeHybridMatchScore({
      parsedResume: {
        title: "Senior Full-Stack Engineer & Tech Lead",
        total_years_experience: 8,
        input_data: {
          skills: ["React", "TypeScript", "Next.js", "PostgreSQL"],
          experience: [
            {
              title: "Senior Full-Stack Engineer",
              company: "Enterprise Cloud Corp",
              dateRange: "2018 - 2026",
              bullets: [
                "Architected React and TypeScript web applications with PostgreSQL.",
                "Led engineering teams across production releases.",
              ],
            },
          ],
          education: ["BS Computer Science | UP Diliman | 2018"],
        },
      },
      jobPosting: {
        title: "Junior Frontend Developer",
        min_experience: 1,
        target_job_level: "entry",
        required_skills: ["React", "TypeScript", "Next.js"],
        description: "Entry-level developer role building React and TypeScript interfaces.",
      },
    });

    expect(result.seniorityFit).toBe("Overqualified / Seniority Mismatch");
    expect(result.overallScore).toBeLessThanOrEqual(78);
    expect(result.overallScore).toBeGreaterThanOrEqual(60);
  });

  it("does not silently default omitted degrees to bachelor", () => {
    const withDegree = computeHybridMatchScore({
      parsedResume: {
        input_data: {
          skills: ["QuickBooks", "Bookkeeping"],
          experience: [{ title: "Bookkeeper", company: "Co", dateRange: "2022 - 2025", bullets: ["Managed ledger."] }],
          education: ["BS Accountancy | PUP | 2022"],
        },
      },
      jobPosting: {
        title: "Accountant",
        required_skills: ["QuickBooks"],
        requirements: "Bachelor's degree in Accountancy required.",
      },
    });

    const withoutDegree = computeHybridMatchScore({
      parsedResume: {
        input_data: {
          skills: ["QuickBooks", "Bookkeeping"],
          experience: [{ title: "Bookkeeper", company: "Co", dateRange: "2022 - 2025", bullets: ["Managed ledger."] }],
          education: [],
        },
      },
      jobPosting: {
        title: "Accountant",
        required_skills: ["QuickBooks"],
        requirements: "Bachelor's degree in Accountancy required.",
      },
    });

    expect(withDegree.sectionBreakdown.education).toBeGreaterThan(
      withoutDegree.sectionBreakdown.education
    );
  });

  it("quantifies fresh graduate OJT, capstone, and academic achievements", () => {
    const result = computeHybridMatchScore({
      parsedResume: {
        input_data: {
          isFreshGraduate: true,
          skills: ["Excel", "Bookkeeping", "Financial Analysis"],
          academicAchievements: "Cum Laude, Dean's Lister (2022-2025)",
          capstone: {
            title: "Automated Barangay Microfinance Ledger System",
            role: "Lead Analyst",
            deliverables: "Prepared financial statements and loan audit workflows.",
          },
          ojt: {
            company: "BPI Branch Operations",
            role: "Accounting Intern",
            dateRange: "Jan 2025 - Apr 2025",
            tasks: "Assisted in daily branch reconciliation and voucher auditing.",
          },
          education: ["BS Accountancy | FEU | 2025"],
        },
      },
      jobPosting: {
        title: "Junior Accounting Associate",
        min_experience: 0,
        required_skills: ["Excel", "Bookkeeping", "Financial Analysis"],
        description: "Assist in branch reconciliation, financial statements, and audit support.",
      },
    });

    expect(result.sectionBreakdown.achievementsAndCerts).toBeGreaterThanOrEqual(60);
    expect(result.overallScore).toBeGreaterThanOrEqual(65);
  });
});

describe("Kayod Signature Resume Layout & Download-Only Watermark", () => {
  const sampleData = {
    fullName: "Juan Dela Cruz",
    credentialTitle: "Certified Bookkeeper, MICB",
    location: "Manila, Philippines",
    email: "juan@example.com",
    phone: "+63 912 345 6789",
    summary: "Detail-oriented bookkeeper experienced in branch financial reporting.",
    experience: [
      {
        title: "Branch Bookkeeper",
        company: "Luzon Cooperative",
        dateRange: "Aug 2017 – Mar 2026",
        bullets: [
          "Led the preparation of branch financial statements and monthly reconciliations.",
          "Conducted inventory and loan audits across branch accounts.",
        ],
      },
    ],
    skills: ["QuickBooks Online", "Financial Statements Preparation", "Loan & Inventory Audits"],
    certifications: ["Civil Service Professional Eligibility", "Certified Bookkeeper (MICB)"],
    education: [
      {
        degree: "BS Accountancy",
        institution: "Polytechnic University of the Philippines",
        graduationYear: "2017",
        honors: "Cum Laude",
      },
    ],
    academicAchievements: ["Cum Laude", "Dean's Lister"],
  };

  it("keeps in-app HTML preview clean with zero watermark or footer stamp", () => {
    const html = generateKayodSignatureHtml(sampleData);
    expect(html).toContain("WORK EXPERIENCES");
    expect(html).toContain("Certified Bookkeeper, MICB");
    expect(html).toContain("Aug 2017 – Mar 2026");
    expect(html).not.toContain("Formatted via Kayod");
  });

  it("generates a valid PDF and stamps watermark + signature across every page on download", async () => {
    const cleanPdf = await generateKayodSignaturePdf(sampleData);
    const stampedPdf = await stampKayodPdfWatermark(cleanPdf);

    const loadedClean = await PDFDocument.load(cleanPdf);
    const loadedStamped = await PDFDocument.load(stampedPdf);

    expect(loadedClean.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(loadedStamped.getPageCount()).toBe(loadedClean.getPageCount());
    // Stamped PDF has additional content stream bytes for watermark + signature
    expect(stampedPdf.byteLength).toBeGreaterThan(cleanPdf.byteLength);
  });
});
