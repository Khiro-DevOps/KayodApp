import { beforeEach, describe, expect, it, vi } from "vitest";
import { isBlockedFromJobApplication } from "@/lib/auth-routing";

const { mockGetUser, mockFrom } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockFrom: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}));

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClient: vi.fn(() => ({
    from: mockFrom,
  })),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/notifications", () => ({
  notifyJobCreator: vi.fn(async () => undefined),
  notifyJobApplicationSubmitted: vi.fn(async () => []),
}));

vi.mock("@/lib/match-scoring", () => ({
  computeCanonicalJobMatch: vi.fn(() => ({ score: 85 })),
  computeAndStoreApplicationMatch: vi.fn(async () => undefined),
  persistCanonicalMatchCache: vi.fn(async () => undefined),
}));

import { submitApplication } from "@/app/(dashboard)/hr/applicants/actions";

function createQueryChain(resolved: { data: unknown; error?: unknown }) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = vi.fn(self);
  chain.eq = vi.fn(self);
  chain.is = vi.fn(self);
  chain.in = vi.fn(self);
  chain.limit = vi.fn(self);
  chain.order = vi.fn(self);
  chain.maybeSingle = vi.fn(async () => resolved);
  chain.single = vi.fn(async () => resolved);
  chain.insert = vi.fn(() => ({
    select: vi.fn(() => ({
      single: vi.fn(async () => resolved),
    })),
  }));
  chain.then = (onFulfilled: (val: unknown) => unknown) =>
    Promise.resolve(resolved).then(onFulfilled);
  return chain;
}

describe("isBlockedFromJobApplication", () => {
  it("allows separated employees to re-apply", () => {
    expect(
      isBlockedFromJobApplication({
        profileRole: "applicant",
        employeeRows: [{ employment_status: "separated" }],
      })
    ).toBe(false);

    expect(
      isBlockedFromJobApplication({
        profileRole: "employee",
        employeeRows: [{ employment_status: "separated" }],
      })
    ).toBe(false);
  });

  it("blocks active, probationary, and offboarding employees", () => {
    for (const status of ["active", "probationary", "offboarding"] as const) {
      expect(
        isBlockedFromJobApplication({
          profileRole: "employee",
          employeeRows: [{ employment_status: status }],
        })
      ).toBe(true);

      expect(
        isBlockedFromJobApplication({
          profileRole: "candidate",
          employeeRows: [{ status }],
        })
      ).toBe(true);
    }
  });

  it("blocks when user has both a separated row and a newer active row", () => {
    expect(
      isBlockedFromJobApplication({
        profileRole: "applicant",
        employeeRows: [
          { employment_status: "separated" },
          { employment_status: "active" },
        ],
      })
    ).toBe(true);
  });
});

describe("submitApplication separated employee guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-1" } },
    });
  });

  it("permits a user with employment_status = 'separated' to apply for a job", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return createQueryChain({ data: { role: "applicant" } });
      }
      if (table === "employees") {
        return createQueryChain({
          data: [{ id: "emp-1", employment_status: "separated" }],
        });
      }
      if (table === "job_postings") {
        return createQueryChain({
          data: {
            id: "job-1",
            tenant_id: "tenant-1",
            is_published: true,
            closes_at: null,
            title: "Software Engineer",
          },
        });
      }
      if (table === "job_applications") {
        return {
          select: vi.fn(() => createQueryChain({ data: null })),
          insert: vi.fn(() => ({
            select: vi.fn(() => ({
              single: vi.fn(async () => ({ data: { id: "ja-1" }, error: null })),
            })),
          })),
        };
      }
      if (table === "resumes") {
        return createQueryChain({ data: { id: "resume-1" } });
      }
      return createQueryChain({ data: null });
    });

    const fd = new FormData();
    fd.set("job_id", "11111111-1111-4111-8111-111111111111");
    fd.set("resume_id", "22222222-2222-4222-8222-222222222222");
    fd.set("cover_letter", "Returning applicant");

    const result = await submitApplication(fd);
    expect(result.error).not.toBe("You are already onboarded as an active employee.");
    expect(result.success).toBe(true);
  });

  it("blocks duplicate applications with alreadyApplied: true", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return createQueryChain({ data: { role: "candidate" } });
      }
      if (table === "employees") {
        return createQueryChain({ data: [] });
      }
      if (table === "job_postings") {
        return createQueryChain({
          data: {
            id: "job-1",
            tenant_id: "tenant-1",
            is_published: true,
            closes_at: null,
            title: "Software Engineer",
          },
        });
      }
      if (table === "job_applications") {
        return createQueryChain({ data: { id: "existing-ja-1" } });
      }
      return createQueryChain({ data: null });
    });

    const fd = new FormData();
    fd.set("job_id", "11111111-1111-4111-8111-111111111111");
    fd.set("resume_id", "22222222-2222-4222-8222-222222222222");

    const result = await submitApplication(fd);
    expect(result).toEqual({
      success: false,
      error: "Already applied",
      alreadyApplied: true,
    });
  });

  it.each(["active", "probationary", "offboarding"] as const)(
    "blocks a user with employment_status = '%s' from applying",
    async (status) => {
      mockFrom.mockImplementation((table: string) => {
        if (table === "profiles") {
          return createQueryChain({ data: { role: "employee" } });
        }
        if (table === "employees") {
          return createQueryChain({
            data: [{ id: "emp-1", employment_status: status }],
          });
        }
        return createQueryChain({ data: null });
      });

      const fd = new FormData();
      fd.set("job_id", "11111111-1111-4111-8111-111111111111");
      fd.set("resume_id", "22222222-2222-4222-8222-222222222222");

      const result = await submitApplication(fd);
      expect(result).toEqual({
        success: false,
        error: "You are already onboarded as an active employee.",
      });
    }
  );
});
