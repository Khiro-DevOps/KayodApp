import { describe, expect, it } from "vitest";
import { matchesJobSearch } from "./job-search";

describe("matchesJobSearch", () => {
  const sgRole = {
    title: "Senior Full-Stack Engineer",
    companyName: "SG Engineering",
    location: "Makati City",
    work_setup: "hybrid" as const,
    required_skills: ["TypeScript", "Next.js", "PostgreSQL"],
    employment_type: "full_time" as const,
    job_category: "Engineering",
  };

  it("matches partial company name queries like 'sg'", () => {
    expect(matchesJobSearch(sgRole, "sg")).toBe(true);
    expect(matchesJobSearch(sgRole, "SG")).toBe(true);
  });

  it("matches typo-tolerant queries like 'SG engineeing'", () => {
    expect(matchesJobSearch(sgRole, "SG engineeing")).toBe(true);
    expect(matchesJobSearch(sgRole, "fullstck engneer")).toBe(true);
  });

  it("matches skills, location, and work setup", () => {
    expect(matchesJobSearch(sgRole, "typescript")).toBe(true);
    expect(matchesJobSearch(sgRole, "makati")).toBe(true);
    expect(matchesJobSearch(sgRole, "hybrid")).toBe(true);
  });

  it("returns false for non-matching queries", () => {
    expect(matchesJobSearch(sgRole, "xyznonexistentrole")).toBe(false);
    expect(matchesJobSearch(sgRole, "accountant davao")).toBe(false);
  });
});
