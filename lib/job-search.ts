import type { JobPosting } from "@/lib/types";

export type SearchableJob = Partial<
  Pick<
    JobPosting,
    | "title"
    | "companyName"
    | "description"
    | "location"
    | "work_setup"
    | "employment_type"
    | "job_category"
    | "industry"
    | "required_skills"
    | "departments"
    | "tenant"
  >
> & {
  company_name?: string | null;
};

export function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeSearchText(input: string): string[] {
  const normalized = normalizeSearchText(input);
  return normalized ? normalized.split(" ") : [];
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
    }
    for (let j = 0; j <= b.length; j++) {
      prev[j] = curr[j];
    }
  }

  return prev[b.length];
}

function getWorkSetupKeywords(workSetup?: string | null): string {
  if (workSetup === "remote" || workSetup === "wfh") {
    return "remote wfh work from home";
  }
  if (workSetup === "hybrid") {
    return "hybrid";
  }
  if (workSetup === "onsite") {
    return "onsite on site in person";
  }
  return workSetup ?? "";
}

export function buildJobSearchHaystack(job: SearchableJob): string {
  const tenantRel = Array.isArray(job.tenant) ? job.tenant[0] : job.tenant;
  const company =
    job.companyName?.trim() ||
    job.company_name?.trim() ||
    tenantRel?.name?.trim() ||
    "";
  const dept = job.departments?.name ?? "";
  const skills = Array.isArray(job.required_skills) ? job.required_skills.join(" ") : "";
  const workSetup = getWorkSetupKeywords(job.work_setup);

  const rawFields = [
    company,
    job.title ?? "",
    skills,
    job.location ?? "",
    workSetup,
    job.employment_type ?? "",
    job.job_category ?? "",
    job.industry ?? "",
    dept,
    job.description ?? "",
  ].join(" ");

  const collapsedHyphens = rawFields.replace(/([a-z0-9])[-/]([a-z0-9])/gi, "$1$2");

  return normalizeSearchText(`${rawFields} ${collapsedHyphens}`);
}

function maxEditTolerance(tokenLength: number): number {
  if (tokenLength >= 7) return 2;
  if (tokenLength >= 4) return 1;
  return 0;
}

export function matchesJobSearch(job: SearchableJob, query: string): boolean {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;

  const haystack = buildJobSearchHaystack(job);
  if (!haystack) return false;

  if (haystack.includes(normalizedQuery)) {
    return true;
  }

  const queryTokens = normalizedQuery.split(" ").filter(Boolean);
  const haystackTokens = haystack.split(" ").filter(Boolean);

  return queryTokens.every((token) => {
    if (haystack.includes(token)) {
      return true;
    }

    const tolerance = maxEditTolerance(token.length);
    if (tolerance === 0) {
      return false;
    }

    return haystackTokens.some((word) => {
      if (Math.abs(word.length - token.length) > tolerance) {
        return false;
      }
      return levenshteinDistance(token, word) <= tolerance;
    });
  });
}
