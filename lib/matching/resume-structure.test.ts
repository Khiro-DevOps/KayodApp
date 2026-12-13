import { describe, expect, it } from "vitest";
import { computeCanonicalJobMatch } from "@/lib/match-scoring";
import { buildResumeEmbeddingText } from "@/lib/matching/embeddings";
import {
  countPopulatedSections,
  parseResumeSections,
  shouldTriggerGeminiFallback,
} from "@/lib/matching/resume-structure";

describe("parseResumeSections", () => {
  it("parses case-insensitive headers and tolerates single-line and multi-line role formats", () => {
    const plainText = [
      "JUAN DELA CRUZ",
      "juan@example.com | +63 917 555 1234",
      "",
      "Profile",
      "Experienced analyst specializing in SQL and BI reporting.",
      "",
      "Work Experience",
      "Senior Data Analyst - Visayas Digital Systems 2022 - Present",
      "• Architected SQL and BigQuery pipelines for executive dashboards",
      "- Built Python forecasting models with Pandas and Scikit-learn",
      "",
      "Data Analyst / Mactan Retail Group",
      "Mactan Retail Group | 2019 - 2022",
      "• Automated weekly KPI reporting in Power BI",
      "",
      "Technical Skills",
      "SQL, PostgreSQL | Python • Pandas",
      "Power BI, sql, Tableau",
      "",
      "Certifications",
      "Google Data Analytics Professional Certificate | Microsoft Power BI Data Analyst",
      "",
      "Education",
      "BS Statistics — University of the Philippines Cebu (2019)",
    ].join("\n");

    const parsed = parseResumeSections(plainText);

    expect(parsed.professionalSummary).toContain("Experienced analyst specializing in SQL");
    expect(parsed.experience).toHaveLength(2);
    expect(parsed.experience[0]).toEqual({
      title: "Senior Data Analyst",
      company: "Visayas Digital Systems",
      dateRange: "2022 - Present",
      bullets: [
        "Architected SQL and BigQuery pipelines for executive dashboards",
        "Built Python forecasting models with Pandas and Scikit-learn",
      ],
    });
    expect(parsed.experience[1].title).toBe("Data Analyst");
    expect(parsed.experience[1].dateRange).toBe("2019 - 2022");
    expect(parsed.experience[1].bullets).toEqual([
      "Automated weekly KPI reporting in Power BI",
    ]);

    expect(parsed.skills).toEqual([
      "SQL",
      "PostgreSQL",
      "Python",
      "Pandas",
      "Power BI",
      "Tableau",
    ]);
    expect(parsed.certifications).toEqual([
      "Google Data Analytics Professional Certificate",
      "Microsoft Power BI Data Analyst",
    ]);
    expect(parsed.education[0]).toMatchObject({
      degree: "BS Statistics",
      institution: "University of the Philippines Cebu",
      graduationYear: "2019",
    });
    expect(countPopulatedSections(parsed)).toBe(5);
    expect(shouldTriggerGeminiFallback(parsed)).toBe(false);
  });

  it("produces section scores within 2 points for identical content as builder vs self-uploaded resume", () => {
    const seniorDataAnalystJob = {
      id: "job-senior-data-analyst",
      title: "Senior Data Analyst",
      industry: "Technology & Data",
      job_category: "Data & Analytics",
      target_job_level: "senior",
      min_experience: 4,
      required_skills: [
        "SQL",
        "PostgreSQL",
        "BigQuery",
        "Python",
        "Pandas",
        "Power BI",
        "Tableau",
        "Data Warehousing",
      ],
      description:
        "Lead enterprise analytics, build SQL/PostgreSQL/BigQuery ETL pipelines, develop Python predictive models, and deliver Power BI & Tableau executive dashboards.",
      requirements:
        "4+ years of experience as a Senior Data Analyst. BS in Statistics, Mathematics, or Computer Science. Strong SQL, Python (Pandas, NumPy, Scikit-learn), and BI visualization skills.",
    };

    const sharedSummary =
      "Senior Data Analyst with 5+ years of experience building SQL, PostgreSQL, and BigQuery ETL pipelines, Python predictive models, and Power BI / Tableau executive dashboards.";
    const sharedExperience = [
      {
        title: "Senior Data Analyst",
        company: "Visayas Digital Systems Cebu",
        dateRange: "2022 - Present",
        bullets: [
          "Architected SQL, PostgreSQL, and BigQuery ETL pipelines and data warehousing schemas supporting Tableau and Power BI executive suites",
          "Built Python (Pandas, NumPy, Scikit-learn) predictive churn and revenue forecasting models",
        ],
      },
      {
        title: "Data Analyst",
        company: "Cebu Commerce Analytics",
        dateRange: "2020 - 2022",
        bullets: [
          "Developed automated SQL reporting views and Power BI dashboards for operations and finance",
        ],
      },
    ];
    const sharedSkills = [
      "SQL",
      "PostgreSQL",
      "BigQuery",
      "Python",
      "Pandas",
      "NumPy",
      "Scikit-learn",
      "Power BI",
      "Tableau",
      "Data Warehousing",
    ];
    const sharedCerts = ["Google Data Analytics Professional Certificate"];
    const sharedEdu = [
      {
        degree: "BS Statistics",
        institution: "University of San Carlos",
        graduationYear: "2019",
      },
    ];

    const builderResume = {
      title: "Bianca Ocampo — Kayod Resume",
      total_years_experience: 5,
      input_data: {
        source: "kayod_ai_builder",
        personal_info: {
          full_name: "Bianca Ocampo",
          email: "bianca.ocampo@demo.kayod.ph",
          phone: "+63 917 310 1101",
          location: "Cebu City, Philippines",
        },
        summary: sharedSummary,
        experience: sharedExperience,
        education: sharedEdu,
        skills: sharedSkills,
        certifications: sharedCerts,
      },
      generated_content: {
        template: "kayod-signature",
        summary: sharedSummary,
        experience: sharedExperience,
        education: sharedEdu,
        skills: sharedSkills,
        certifications: sharedCerts,
        ai_sections: {
          professionalSummary: sharedSummary,
          experience: sharedExperience,
          education: sharedEdu,
          skills: sharedSkills,
          certifications: sharedCerts,
        },
      },
    };

    const uploadedPlainText = [
      "GABRIEL DEL ROSARIO",
      "Senior Data Analyst",
      "Cebu City, Philippines | gabriel.delrosario@demo.kayod.ph | +63 917 310 1107",
      "",
      "PROFESSIONAL SUMMARY",
      sharedSummary,
      "",
      "WORK EXPERIENCE",
      "Senior Data Analyst | Visayas Digital Systems Cebu | 2022 - Present",
      `• ${sharedExperience[0].bullets[0]}`,
      `• ${sharedExperience[0].bullets[1]}`,
      "",
      "Data Analyst | Cebu Commerce Analytics | 2020 - 2022",
      `• ${sharedExperience[1].bullets[0]}`,
      "",
      "SKILLS",
      sharedSkills.join(" | "),
      "",
      "CERTIFICATIONS",
      sharedCerts.join(" | "),
      "",
      "EDUCATION",
      "BS Statistics — University of San Carlos (2019)",
    ].join("\n");

    const parsed = parseResumeSections(uploadedPlainText);
    const uploadedResume = {
      title: "Gabriel Del Rosario Resume",
      content_text: uploadedPlainText,
      input_data: {
        source: "static_upload",
        structured_by: "parser",
      },
      generated_content: {
        summary: parsed.professionalSummary,
        experience: parsed.experience,
        education: parsed.education,
        skills: parsed.skills,
        certifications: parsed.certifications,
        ai_sections: parsed,
      },
    };

    const alignedEmbedding = [1, 0, 0, 0];
    const builderMatch = computeCanonicalJobMatch({
      resume: builderResume,
      job: seniorDataAnalystJob,
      jobEmbedding: alignedEmbedding,
      resumeEmbedding: alignedEmbedding,
    });
    const uploadedMatch = computeCanonicalJobMatch({
      resume: uploadedResume,
      job: seniorDataAnalystJob,
      jobEmbedding: alignedEmbedding,
      resumeEmbedding: alignedEmbedding,
    });

    expect(
      Math.abs(builderMatch.pdf_similarity_score - uploadedMatch.pdf_similarity_score)
    ).toBeLessThanOrEqual(2);
    expect(Math.abs(builderMatch.score - uploadedMatch.score)).toBeLessThanOrEqual(2);

    // Embedding text for both origins follows the exact same structured shape
    const builderEmbText = buildResumeEmbeddingText(builderResume);
    const uploadedEmbText = buildResumeEmbeddingText(uploadedResume);
    expect(uploadedEmbText).toContain("Skills: SQL, PostgreSQL");
    expect(uploadedEmbText).toContain("Experience & Roles:");
    expect(builderEmbText).toContain("Skills: SQL, PostgreSQL");
    expect(builderEmbText).toContain("Experience & Roles:");
  });
});
