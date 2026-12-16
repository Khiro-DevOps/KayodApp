import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  computeCanonicalJobMatch,
  detectSeniorityRank,
  estimateYearsOfExperience,
  evaluateSeniorityFit,
  normalizeCandidateSeniorityTier,
} from "@/lib/match-scoring";
import {
  buildCanonicalEmbeddingText,
  buildResumeEmbeddingText,
  computeRescaledEmbeddingScore,
  parsePgVector,
} from "@/lib/matching/embeddings";
import { postProcessTailoredResume } from "@/lib/gemini";
import { parseResumeSections } from "@/lib/matching/resume-structure";
import {
  generateKayodSignatureHtml,
  generateKayodSignaturePdf,
  stampKayodPdfWatermark,
} from "@/lib/kayod-resume-pdf";

describe("60/40 Domain-Agnostic Hybrid Match Scorer (v2-60pdf-40ai)", () => {
  it("applies smooth seniority penalty for overqualified candidates without a hard 76% cap", () => {
    const resume = {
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
    };
    const job = {
      title: "Junior Frontend Developer",
      min_experience: 1,
      target_job_level: "entry",
      required_skills: ["React", "TypeScript", "Next.js"],
      description: "Entry-level developer role building React and TypeScript interfaces.",
    };

    // High vector embedding alignment (cosine = 1.0 -> 100) lets strong overqualified candidates
    // clear the old artificial 76% ceiling while still receiving a lighter -5..-10 pt deduction.
    const alignedUnitVec = [1, 0, 0, 0];
    const result = computeCanonicalJobMatch({
      resume,
      job,
      jobEmbedding: alignedUnitVec,
      resumeEmbedding: alignedUnitVec,
    });

    const seniority = evaluateSeniorityFit(resume, "", job, 8, 1);
    expect(result.seniority_fit).toBe("Overqualified / Seniority Mismatch");
    expect(seniority.candidateTier).toBe(4);
    expect(seniority.jobTier).toBe(1);
    expect(seniority.tierGap).toBe(3);
    expect(seniority.penaltyPoints).toBe(10);
    expect(seniority.scoreDelta).toBe(-10);
    expect(result.score).toBeGreaterThanOrEqual(75);
    expect(result.score).toBe(
      Math.max(
        1,
        Math.min(
          98,
          Math.round(result.pdf_similarity_score * 0.6 + result.ai_reasoning_score * 0.4) +
            seniority.scoreDelta
        )
      )
    );
  });

  it("applies asymmetric bidirectional seniority tiers and penalizes project-only resumes applying to Senior roles", () => {
    const projectOnlyResume = {
      title: "Full-Stack Developer",
      total_years_experience: 0,
      input_data: {
        skills: ["Next.js", "React", "TypeScript", "PostgreSQL"],
        projects: [
          {
            name: "Capstone SaaS",
            bullets: ["Built Next.js and TypeScript app with PostgreSQL."],
          },
        ],
        education: ["BS Computer Science | 2025"],
      },
    };
    const seniorJob = {
      title: "Senior Full-Stack Engineer",
      min_experience: 5,
      target_job_level: "senior",
      required_skills: ["Next.js", "React", "TypeScript", "PostgreSQL"],
      description: "Architect production Next.js and PostgreSQL systems.",
    };

    // 0 formal years -> Tier 1; Senior job -> Tier 3 => tierGap = -2 (-24) + years gap (-10) = -34
    const zeroYearsEval = evaluateSeniorityFit(projectOnlyResume, "", seniorJob, 0, 5);
    expect(zeroYearsEval.candidateTier).toBe(1);
    expect(zeroYearsEval.jobTier).toBe(3);
    expect(zeroYearsEval.tierGap).toBe(-2);
    expect(zeroYearsEval.seniorityFit).toBe("Underqualified / Experience Gap");
    expect(zeroYearsEval.scoreDelta).toBe(-34);

    // null formal years -> still resolves explicitly to Tier 1 (never bypassed)
    const nullYearsEval = evaluateSeniorityFit(projectOnlyResume, "", seniorJob, null, 5);
    expect(nullYearsEval.candidateTier).toBe(1);
    expect(nullYearsEval.scoreDelta).toBe(-34);

    // Intern/Fresh Grad -> Tier 0 vs Senior (Tier 3) => tierGap = -3 (-36) + years gap (-10) = -46
    const internEval = evaluateSeniorityFit(
      { title: "Software Engineering Intern", input_data: { isFreshGraduate: true } },
      "",
      seniorJob,
      null,
      5
    );
    expect(internEval.candidateTier).toBe(0);
    expect(internEval.tierGap).toBe(-3);
    expect(internEval.scoreDelta).toBe(-46);

    // Exact match -> +5 alignment boost
    const exactMatchEval = evaluateSeniorityFit(
      { title: "Senior Full-Stack Engineer", total_years_experience: 6 },
      "",
      seniorJob,
      6,
      5
    );
    expect(exactMatchEval.candidateTier).toBe(3);
    expect(exactMatchEval.jobTier).toBe(3);
    expect(exactMatchEval.tierGap).toBe(0);
    expect(exactMatchEval.seniorityFit).toBe("Aligned");
    expect(exactMatchEval.scoreDelta).toBe(5);

    // Overqualified -> -5 per tier above, capped at -10
    const midJob = { title: "Mid-Level Full-Stack Engineer", min_experience: 3 };
    const oneTierAbove = evaluateSeniorityFit(
      { title: "Senior Full-Stack Engineer", total_years_experience: 6 },
      "",
      midJob,
      6,
      3
    );
    expect(oneTierAbove.tierGap).toBe(1);
    expect(oneTierAbove.scoreDelta).toBe(-5);
  });

  it("rescales cosine similarity accurately across [0.50, 0.80] including pgvector strings", () => {
    const makePair = (targetCosine: number): [number[], number[]] => [
      [1, 0],
      [targetCosine, Math.sqrt(Math.max(0, 1 - targetCosine * targetCosine))],
    ];

    expect(computeRescaledEmbeddingScore([1, 0], [0, 1])).toBe(0);
    expect(computeRescaledEmbeddingScore(...makePair(0.5))).toBe(0);
    expect(computeRescaledEmbeddingScore(...makePair(0.65))).toBe(50);
    expect(computeRescaledEmbeddingScore(...makePair(0.8))).toBe(100);
    expect(computeRescaledEmbeddingScore([1, 0], [1, 0])).toBe(100);

    // String-serialized pgvector arrays from Supabase
    const [vecA, vecB] = makePair(0.65);
    expect(computeRescaledEmbeddingScore(JSON.stringify(vecA), JSON.stringify(vecB))).toBe(50);
    expect(parsePgVector("[0.1, 0.2, 0.3]")).toEqual([0.1, 0.2, 0.3]);
  });

  it("does not falsely penalize Senior candidates when Senior job has DB default min_experience=0", () => {
    const resume = {
      title: "Senior Data Analyst",
      total_years_experience: 8,
      input_data: {
        skills: ["SQL", "Python", "PostgreSQL", "Tableau", "Power BI"],
        experience: [
          {
            title: "Senior Data Analyst",
            company: "Analytics Corp",
            dateRange: "2019 - 2026",
            bullets: ["Led SQL, Python, and Tableau analytics pipelines."],
          },
        ],
        education: ["BS Statistics | UP Diliman | 2018"],
      },
    };
    const job = {
      title: "Senior Data Analyst",
      min_experience: 0,
      target_job_level: "staff",
      required_skills: ["SQL", "Python", "PostgreSQL", "Tableau", "Power BI"],
      description: "Lead analytics and dashboarding with SQL, Python, and Tableau.",
    };

    const match = computeCanonicalJobMatch({
      resume,
      job,
      jobEmbedding: [1, 0],
      resumeEmbedding: [0.8, 0.6],
    });
    expect(match.seniority_fit).toBe("Aligned");
    expect(match.score).toBeGreaterThanOrEqual(85);
  });

  it("merges overlapping date ranges in estimateYearsOfExperience", () => {
    const overlappingResume = {
      input_data: {
        experience: [
          {
            title: "Frontend Developer",
            company: "Company A",
            dateRange: "Jan 2020 - Jan 2023",
            bullets: ["Built UI components."],
          },
          {
            title: "Freelance Engineer",
            company: "Company B",
            dateRange: "Jan 2021 - Jan 2024",
            bullets: ["Delivered web apps."],
          },
        ],
      },
    };
    // Merged span is Jan 2020 - Jan 2024 = 4 years (not 3 + 3 = 6)
    expect(estimateYearsOfExperience(overlappingResume)).toBe(4);

    const nonOverlappingResume = {
      input_data: {
        experience: [
          {
            title: "Developer",
            company: "Company A",
            dateRange: "Jan 2018 - Jan 2020",
            bullets: ["Built apps."],
          },
          {
            title: "Senior Developer",
            company: "Company B",
            dateRange: "Jan 2022 - Jan 2024",
            bullets: ["Led builds."],
          },
        ],
      },
    };
    expect(estimateYearsOfExperience(nonOverlappingResume)).toBe(4);
  });

  it("fuses 60/40 deterministic and embedding scores and falls back cleanly without embeddings", () => {
    const resume = {
      title: "Full-Stack Engineer",
      total_years_experience: 4,
      input_data: {
        skills: ["Next.js", "React", "TypeScript", "PostgreSQL", "Supabase"],
        experience: [
          {
            title: "Full-Stack Engineer",
            company: "Tech Corp",
            dateRange: "2022 - 2026",
            bullets: [
              "Built Next.js and TypeScript SaaS applications with Supabase and PostgreSQL.",
            ],
          },
        ],
        education: ["BS Computer Science | UP | 2022"],
      },
    };

    const job = {
      title: "Full-Stack Engineer",
      min_experience: 3,
      required_skills: ["Next.js", "React", "TypeScript", "PostgreSQL"],
      description: "Build full-stack web apps with Next.js, TypeScript, and PostgreSQL.",
    };

    // Without embeddings: clean fallback to pdfSimilarityScore (+5 exact seniority tier alignment boost)
    const withoutEmb = computeCanonicalJobMatch({ resume, job });
    expect(withoutEmb.ai_reasoning_score).toBe(withoutEmb.pdf_similarity_score);
    expect(withoutEmb.score).toBe(Math.min(98, withoutEmb.pdf_similarity_score + 5));

    // With embeddings (cosine = 0.65 -> rescaled 50 under [0.50, 0.80] band) + 5 exact-tier boost
    const vecA = [1, 0];
    const vecB = [0.65, Math.sqrt(1 - 0.65 * 0.65)];
    const withEmb = computeCanonicalJobMatch({
      resume,
      job,
      jobEmbedding: vecA,
      resumeEmbedding: vecB,
    });
    expect(withEmb.ai_reasoning_score).toBe(50);
    expect(withEmb.score).toBe(
      Math.max(1, Math.min(98, Math.round(withEmb.pdf_similarity_score * 0.6 + 50 * 0.4) + 5))
    );

    // Domain-mismatch gate still blocks high embeddings on unrelated roles
    const unrelatedJob = {
      title: "Senior CPA & Tax Compliance Officer",
      industry: "Accounting & Finance",
      required_skills: ["CPA", "BIR Tax Compliance", "PFRS", "General Ledger"],
      description: "Prepare BIR tax filings, PFRS financial statements, and audit schedules.",
    };
    const mismatchWithHighEmb = computeCanonicalJobMatch({
      resume,
      job: unrelatedJob,
      jobEmbedding: [1, 0],
      resumeEmbedding: [1, 0],
    });
    expect(mismatchWithHighEmb.is_domain_mismatch).toBe(true);
    expect(mismatchWithHighEmb.score).toBeLessThanOrEqual(24);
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
    expect(html).toContain("WORK EXPERIENCE");
    expect(html).toContain("#1E1B4B");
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

describe("Signal Quality, Section Isolation, Tailoring & Parity", () => {
  it("(a) keeps project-only static PDFs with 'Lead Developer' in Projects/Capstone/Hackathon at Tier 1", () => {
    const projectOnlyStaticPdfText = [
      "JUAN DELA CRUZ",
      "Software Developer",
      "",
      "SUMMARY",
      "Computer Science student building full-stack web apps with React and PostgreSQL.",
      "",
      "PROJECTS",
      "Lead Developer — Kayod Capstone System (2024 - 2025)",
      "- Built Next.js and TypeScript web app with Supabase and PostgreSQL.",
      "",
      "HACKATHON",
      "Senior Systems Architect & Team Lead — Philippine Dev Hackathon (2024)",
      "- Designed real-time dashboard prototype in 48 hours.",
      "",
      "EDUCATION",
      "BS Computer Science — University of the Philippines (2021 - 2025)",
    ].join("\n");

    const staticResume = {
      title: "Juan Dela Cruz Resume",
      content_text: projectOnlyStaticPdfText,
      input_data: { source: "static_upload" },
      generated_content: {},
    };

    const detectedRank = detectSeniorityRank(projectOnlyStaticPdfText, {
      hasFormalEmployment: false,
    });
    expect(detectedRank).not.toBe(4);
    expect(detectedRank).not.toBe(3);

    const years = estimateYearsOfExperience(staticResume, projectOnlyStaticPdfText);
    const tier = normalizeCandidateSeniorityTier(staticResume, projectOnlyStaticPdfText, years);
    expect(tier).toBe(1);
  });

  it("(b) retains 100% of verified source skills plus grounded additions during resume tailoring", () => {
    const sourceResumeText = [
      "SUMMARY",
      "Backend developer experienced in Postgres, Node.js, TypeScript, and Docker.",
      "",
      "EXPERIENCE",
      "Backend Developer | Manila Tech | 2022 - 2025",
      "- Built REST APIs with Node.js, TypeScript, and Postgres.",
      "",
      "SKILLS",
      "Postgres, Node.js, TypeScript, Docker, Git",
    ].join("\n");

    const llmTailoredDraft = [
      "SUMMARY",
      "Backend developer experienced in PostgreSQL, Node.js, and TypeScript.",
      "",
      "EXPERIENCE",
      "Backend Developer | Manila Tech | 2022 - 2025",
      "- Architected REST APIs with Node.js, TypeScript, and PostgreSQL.",
      "",
      "SKILLS",
      "PostgreSQL, TypeScript",
    ].join("\n");

    const result = postProcessTailoredResume({
      sourceResumeText,
      tailoredResumeText: llmTailoredDraft,
      llmSkills: ["PostgreSQL", "TypeScript", "Kubernetes", "Rust"],
      keywords: ["PostgreSQL", "TypeScript"],
      missingSkills: ["Kubernetes", "Rust"],
    });

    const lowerMerged = result.mergedSkills.map((s) => s.toLowerCase());
    // 100% of verified source skills retained
    expect(lowerMerged).toContain("postgres");
    expect(lowerMerged).toContain("node.js");
    expect(lowerMerged).toContain("typescript");
    expect(lowerMerged).toContain("docker");
    expect(lowerMerged).toContain("git");
    // Grounded JD equivalent added
    expect(lowerMerged).toContain("postgresql");
    // Ungrounded hallucinations rejected
    expect(lowerMerged).not.toContain("kubernetes");
    expect(lowerMerged).not.toContain("rust");
  });

  it("(c) achieves unbiased scoring parity between static and Kayod resumes with identical structured inputs", () => {
    const sharedSummary =
      "Full-stack engineer with 3 years of experience building Next.js, TypeScript, and PostgreSQL applications.";
    const sharedExperience = [
      {
        title: "Full-Stack Developer",
        company: "Metro Digital Corp",
        dateRange: "2022 - 2025",
        bullets: [
          "Developed Next.js and TypeScript web applications backed by PostgreSQL.",
          "Implemented REST APIs and automated CI/CD deployments with Docker.",
        ],
      },
    ];
    const sharedSkills = ["Next.js", "TypeScript", "PostgreSQL", "Docker", "Git"];
    const sharedEducation = ["BS Computer Science | Ateneo de Manila | 2022"];

    const kayodResume = {
      title: "Kayod Resume",
      input_data: {
        source: "kayod_ai_builder",
        summary: sharedSummary,
        experience: sharedExperience,
        skills: sharedSkills,
        education: sharedEducation,
      },
      generated_content: {
        ai_sections: {
          professionalSummary: sharedSummary,
          experience: sharedExperience,
          skills: sharedSkills,
          education: sharedEducation,
          certifications: [],
        },
      },
    };

    const staticResume = {
      title: "Static Upload Resume",
      input_data: {
        source: "static_upload",
        structured_by: "parser",
      },
      generated_content: {
        ai_sections: {
          professionalSummary: sharedSummary,
          experience: sharedExperience,
          skills: sharedSkills,
          education: sharedEducation,
          certifications: [],
        },
      },
    };

    const targetJob = {
      title: "Full-Stack Engineer",
      min_experience: 3,
      target_job_level: "mid",
      required_skills: ["Next.js", "TypeScript", "PostgreSQL", "Docker"],
      description: "Build and maintain Next.js, TypeScript, and PostgreSQL services.",
    };

    const alignedVec = [1, 0, 0, 0];
    const kayodMatch = computeCanonicalJobMatch({
      resume: kayodResume,
      job: targetJob,
      jobEmbedding: alignedVec,
      resumeEmbedding: alignedVec,
    });
    const staticMatch = computeCanonicalJobMatch({
      resume: staticResume,
      job: targetJob,
      jobEmbedding: alignedVec,
      resumeEmbedding: alignedVec,
    });

    expect(staticMatch.score).toBe(kayodMatch.score);
    expect(staticMatch.pdf_similarity_score).toBe(kayodMatch.pdf_similarity_score);
    expect(staticMatch.sub_scores).toEqual(kayodMatch.sub_scores);

    const canonicalFromJson = buildCanonicalEmbeddingText({
      summary: sharedSummary,
      skills: sharedSkills,
      experience: sharedExperience,
      projects: [],
      education: sharedEducation,
    });
    expect(buildResumeEmbeddingText(kayodResume)).toBe(canonicalFromJson);
    expect(buildResumeEmbeddingText(staticResume)).toBe(canonicalFromJson);
  });

  it("(d) re-hydrates contact info, keeps PROJECTS separate, and renders grouped skills in Kayod styled HTML/PDF", async () => {
    const sourceText = [
      "JD BACKYARD",
      "jd@backyard.com | 09123456789 | Manila",
      "",
      "SUMMARY",
      "CS graduate building React and PostgreSQL apps.",
      "",
      "PROJECTS",
      "Kayod Capstone — Lead Developer (2024 - 2025)",
      "- Built Next.js and TypeScript web app.",
      "",
      "SKILLS",
      "React, Next.js, TypeScript, PostgreSQL",
      "",
      "EDUCATION",
      "BS Computer Science — Manila University (2025)",
    ].join("\n");

    const llmRedactedDraft = [
      "[REDACTED_NAME]",
      "[REDACTED_EMAIL] | [REDACTED_PHONE] | [REDACTED_ADDRESS]",
      "",
      "SUMMARY",
      "CS graduate building React and PostgreSQL apps.",
      "",
      "PROJECTS",
      "Kayod Capstone — Lead Developer (2024 - 2025)",
      "- Built Next.js and TypeScript web app.",
      "",
      "SKILLS",
      "React, TypeScript",
      "",
      "EDUCATION",
      "BS Computer Science — Manila University (2025)",
    ].join("\n");

    const tailored = postProcessTailoredResume({
      sourceResumeText: sourceText,
      tailoredResumeText: llmRedactedDraft,
      contact: {
        fullName: "JD Backyard",
        email: "jd@backyard.com",
        phone: "09123456789",
        location: "Manila",
      },
    });

    expect(tailored.tailoredResume).not.toContain("[REDACTED_");
    expect(tailored.tailoredResume).toContain("jd@backyard.com");
    expect(tailored.tailoredResume).toContain("09123456789");

    const parsed = parseResumeSections(tailored.tailoredResume);
    expect(parsed.experience).toHaveLength(0);
    expect(parsed.projects?.length).toBeGreaterThan(0);

    const html = generateKayodSignatureHtml({
      fullName: "JD Backyard",
      email: "jd@backyard.com",
      phone: "09123456789",
      location: "Manila",
      summary: parsed.professionalSummary,
      experience: parsed.experience,
      projects: parsed.projects,
      skills: tailored.mergedSkills,
      certifications: parsed.certifications,
      education: parsed.education,
    });

    expect(html).toContain("#1E1B4B");
    expect(html).toContain("jd@backyard.com");
    expect(html).toContain("09123456789");
    expect(html).toContain("PROJECTS");
    expect(html).not.toContain("WORK EXPERIENCE");
    expect(html).toContain('class="skills-inline"');

    const pdfBytes = await generateKayodSignaturePdf({
      fullName: "JD Backyard",
      email: "jd@backyard.com",
      phone: "09123456789",
      location: "Manila",
      summary: parsed.professionalSummary,
      experience: parsed.experience,
      projects: parsed.projects,
      skills: tailored.mergedSkills,
      certifications: parsed.certifications,
      education: parsed.education,
    });
    const loaded = await PDFDocument.load(pdfBytes);
    expect(loaded.getPageCount()).toBeGreaterThanOrEqual(1);
  });
});
