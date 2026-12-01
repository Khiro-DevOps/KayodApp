import { describe, expect, it } from "vitest";
import {
  buildSuggestedRolePolicies,
  DEFAULT_ROLE_CLAUSE_LIBRARY,
  normalizeRoleClauseLibrary,
  type RolePolicyClauseTag,
} from "@/lib/job-offer-contract-pdf";

describe("Auto-Match Role Policies (buildSuggestedRolePolicies)", () => {
  it("matches Hybrid, IP/Engineering, and Confidentiality tags from custom role_clause_library", () => {
    const customLibrary: RolePolicyClauseTag[] = [
      {
        id: "custom_hybrid_tag",
        label: "Hybrid Work & Remote Equipment Policy",
        category: "Work Setup",
        keywords: ["hybrid", "remote", "laptop"],
        contract_section: "section_2_operations",
        clause_text:
          "Employees on a Hybrid work arrangement must report onsite twice a week and safeguard company equipment.",
        is_active: true,
      },
      {
        id: "custom_eng_ip_tag",
        label: "Source Code & Intellectual Property Assignment",
        category: "Engineering",
        keywords: ["software", "ip", "typescript"],
        contract_section: "section_5_confidentiality",
        clause_text:
          "All software, source code, and architectures created during employment belong exclusively to the Employer.",
        is_active: true,
      },
      {
        id: "custom_general_nda",
        label: "General Confidentiality & Data Privacy (R.A. 10173)",
        contract_section: "section_5_confidentiality",
        clause_text:
          "Strict non-disclosure of company proprietary information and personal data.",
        is_active: true,
      },
      {
        id: "custom_warehouse_ppe",
        label: "Warehouse PPE & Forklift Safety",
        contract_section: "section_2_operations",
        clause_text:
          "Mandatory steel-toe boots and high-visibility vest inside warehouse zones.",
        is_active: true,
      },
    ];

    const result = buildSuggestedRolePolicies({
      title: "Senior Fullstack Engineer",
      workMode: "hybrid",
      employmentType: "full_time",
      department: "Product Engineering",
      industry: "Information Technology",
      skills: "TypeScript, React, Node.js",
      library: customLibrary,
    });

    expect(result.matchedByKeywordCount).toBeGreaterThan(0);
    expect(result.suggestedTagIds).toContain("custom_hybrid_tag");
    expect(result.suggestedTagIds).toContain("custom_eng_ip_tag");
    expect(result.suggestedTagIds).toContain("custom_general_nda");
    expect(result.suggestedTagIds).not.toContain("custom_warehouse_ppe");
  });

  it("matches starter DEFAULT_ROLE_CLAUSE_LIBRARY tags for a Hybrid Software Engineer", () => {
    const result = buildSuggestedRolePolicies({
      title: "Software Developer",
      workMode: "hybrid",
      department: "Engineering",
      skills: "Next.js, PostgreSQL",
      library: DEFAULT_ROLE_CLAUSE_LIBRARY,
    });

    expect(result.suggestedTagIds).toContain("tag_eng_technical_probation_kpis");
    expect(result.suggestedTagIds).toContain("tag_eng_ip_and_laptop_custody");
    expect(result.suggestedTagIds).toContain("tag_hybrid_remote_work_setup");
    expect(result.suggestedTagIds).toContain("tag_general_confidentiality_privacy");
  });

  it("returns 0 tags when tenant role_clause_library is empty or all tags are inactive", () => {
    const emptyResult = buildSuggestedRolePolicies({
      title: "Software Engineer",
      workMode: "hybrid",
      library: [],
    });
    expect(emptyResult.suggestedTagIds).toEqual([]);
    expect(emptyResult.matchedByKeywordCount).toBe(0);

    const inactiveOnly: RolePolicyClauseTag[] = [
      {
        ...DEFAULT_ROLE_CLAUSE_LIBRARY[0],
        is_active: false,
      },
    ];
    const inactiveResult = buildSuggestedRolePolicies({
      title: "CSR Agent",
      library: inactiveOnly,
    });
    expect(inactiveResult.suggestedTagIds).toEqual([]);
    expect(inactiveResult.matchedByKeywordCount).toBe(0);
  });

  it("returns 0 tags when library has tags but none match the job keywords", () => {
    const unrelatedLibrary: RolePolicyClauseTag[] = [
      {
        id: "tag_forklift_only",
        label: "Forklift Certification & Cold Storage Protocol",
        contract_section: "section_2_operations",
        clause_text:
          "Operator must hold a valid forklift license and wear thermal gear in cold storage.",
        is_active: true,
      },
    ];

    const result = buildSuggestedRolePolicies({
      title: "Graphic Designer",
      workMode: "onsite",
      employmentType: "full_time",
      department: "Creative",
      industry: "Media",
      skills: "Figma, Illustrator",
      library: unrelatedLibrary,
    });

    expect(result.suggestedTagIds).toEqual([]);
    expect(result.matchedByKeywordCount).toBe(0);
  });

  it("preserves explicit empty array in normalizeRoleClauseLibrary when fallbackToDefault is false", () => {
    expect(normalizeRoleClauseLibrary([], { fallbackToDefault: false })).toEqual([]);
    expect(normalizeRoleClauseLibrary([])).toHaveLength(
      DEFAULT_ROLE_CLAUSE_LIBRARY.length
    );
  });
});
