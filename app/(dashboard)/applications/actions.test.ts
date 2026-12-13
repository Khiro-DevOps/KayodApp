import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  mockRevalidatePath,
  mockCheckRateLimit,
  mockComputeCanonicalJobMatch,
  mockPersistCanonicalMatchCache,
  mockNotifyJobApplicationSubmitted,
} = vi.hoisted(() => ({
  mockRevalidatePath: vi.fn(),
  mockCheckRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  mockComputeCanonicalJobMatch: vi.fn().mockReturnValue({
    score: 84,
    technical_alignment: 80,
    role_fit: 88,
  }),
  mockPersistCanonicalMatchCache: vi.fn().mockResolvedValue(undefined),
  mockNotifyJobApplicationSubmitted: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mockCheckRateLimit,
}));

vi.mock("@/lib/notifications", () => ({
  notifyJobApplicationSubmitted: mockNotifyJobApplicationSubmitted,
  notifyJobCreator: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/auth-routing", () => ({
  isBlockedFromJobApplication: () => false,
}));

vi.mock("@/lib/match-scoring", () => ({
  computeCanonicalJobMatch: mockComputeCanonicalJobMatch,
  fetchCachedMatchScore: vi.fn().mockResolvedValue(null),
  persistCanonicalMatchCache: mockPersistCanonicalMatchCache,
}));

type DbState = {
  applicationRow: {
    id: string;
    applicant_id: string;
    job_id: string;
    resume_id: string | null;
    status: string | null;
  } | null;
  resumeRow: {
    id: string;
    candidate_id: string;
    title: string | null;
    embedding?: null;
  } | null;
  jobRow: {
    id: string;
    tenant_id: string | null;
    is_published: boolean;
    closes_at: string | null;
    created_by: string | null;
    title: string;
  } | null;
};

let state: DbState;
let adminUpdates: Array<{ table: string; payload: Record<string, unknown> }> = [];
let userInserts: Array<{ table: string; payload: Record<string, unknown> }> = [];

function makeSelectChain(resolveData: () => unknown) {
  const chain: Record<string, unknown> = {
    eq: () => chain,
    is: () => chain,
    neq: () => chain,
    maybeSingle: async () => ({ data: resolveData(), error: null }),
    single: async () => ({ data: resolveData(), error: null }),
    then: (resolve: (v: { data: unknown; error: null }) => void) =>
      Promise.resolve({ data: resolveData(), error: null }).then(resolve),
  };
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: "user-1", email: "applicant@example.com" } },
      }),
    },
    from: (table: string) => {
      if (table === "job_applications") {
        return {
          select: () => makeSelectChain(() => state.applicationRow),
          insert: (payload: Record<string, unknown>) => {
            userInserts.push({ table, payload });
            return {
              select: () => ({
                single: async () => ({ data: { id: "app-new" }, error: null }),
              }),
            };
          },
        };
      }
      if (table === "resumes") {
        return { select: () => makeSelectChain(() => state.resumeRow) };
      }
      if (table === "job_postings") {
        return { select: () => makeSelectChain(() => state.jobRow) };
      }
      if (table === "profiles") {
        return {
          select: () =>
            makeSelectChain(() => ({
              role: "candidate",
              first_name: "Ana",
              last_name: "Reyes",
            })),
        };
      }
      if (table === "employees") {
        return { select: () => makeSelectChain(() => []) };
      }
      throw new Error(`Unexpected user table: ${table}`);
    },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from: (table: string) => ({
      update: (payload: Record<string, unknown>) => {
        adminUpdates.push({ table, payload });
        const chain: Record<string, unknown> = {
          eq: () => chain,
          select: () => ({
            single: async () => ({
              data: { id: state.applicationRow?.id ?? "app-1" },
              error: null,
            }),
          }),
          then: (resolve: (v: { error: null }) => void) =>
            Promise.resolve({ error: null }).then(resolve),
        };
        return chain;
      },
    }),
  }),
}));

import { submitApplication, updateApplicationResume } from "./actions";

const APP_ID = "11111111-1111-4111-8111-111111111111";
const JOB_ID = "22222222-2222-4222-8222-222222222222";
const RESUME_ID = "33333333-3333-4333-8333-333333333333";

describe("updateApplicationResume", () => {
  beforeEach(() => {
    adminUpdates = [];
    userInserts = [];
    mockRevalidatePath.mockClear();
    mockPersistCanonicalMatchCache.mockClear();
  });

  it("blocks changing resume when application is past New & Screening", async () => {
    state = {
      applicationRow: {
        id: APP_ID,
        applicant_id: "user-1",
        job_id: JOB_ID,
        resume_id: "old-resume",
        status: "interview",
      },
      resumeRow: { id: RESUME_ID, candidate_id: "user-1", title: "Updated CV" },
      jobRow: {
        id: JOB_ID,
        tenant_id: "tenant-1",
        is_published: true,
        closes_at: null,
        created_by: "hr-1",
        title: "Frontend Dev",
      },
    };

    const res = await updateApplicationResume({
      applicationId: APP_ID,
      resumeId: RESUME_ID,
    });

    expect(res.success).toBe(false);
    expect(res.error).toContain("New & Screening");
    expect(adminUpdates).toHaveLength(0);
  });

  it("updates resume_id, recomputes match_score, and revalidates paths for applied applications", async () => {
    state = {
      applicationRow: {
        id: APP_ID,
        applicant_id: "user-1",
        job_id: JOB_ID,
        resume_id: "old-resume",
        status: "applied",
      },
      resumeRow: { id: RESUME_ID, candidate_id: "user-1", title: "Updated CV" },
      jobRow: {
        id: JOB_ID,
        tenant_id: "tenant-1",
        is_published: true,
        closes_at: null,
        created_by: "hr-1",
        title: "Frontend Dev",
      },
    };

    const res = await updateApplicationResume({
      applicationId: APP_ID,
      resumeId: RESUME_ID,
    });

    expect(res).toEqual({
      success: true,
      resumeTitle: "Updated CV",
      matchScore: 84,
    });
    expect(adminUpdates).toHaveLength(2);
    expect(adminUpdates[0]).toMatchObject({
      table: "job_applications",
      payload: {
        resume_id: RESUME_ID,
        match_score: 84,
        technical_alignment: 80,
        role_fit: 88,
      },
    });
    expect(adminUpdates[1]).toEqual({
      table: "applications",
      payload: { resume_id: RESUME_ID },
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/applicant/applications/${APP_ID}`);
    expect(mockRevalidatePath).toHaveBeenCalledWith("/applicant/applications");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/hr/applicants");
  });
});

describe("submitApplication withdrawn re-apply", () => {
  beforeEach(() => {
    adminUpdates = [];
    userInserts = [];
    mockRevalidatePath.mockClear();
    mockNotifyJobApplicationSubmitted.mockClear();
  });

  it("reactivates a withdrawn application instead of inserting a duplicate row", async () => {
    state = {
      applicationRow: {
        id: APP_ID,
        applicant_id: "user-1",
        job_id: JOB_ID,
        resume_id: "old-resume",
        status: "withdrawn",
      },
      resumeRow: { id: RESUME_ID, candidate_id: "user-1", title: "New CV" },
      jobRow: {
        id: JOB_ID,
        tenant_id: "tenant-1",
        is_published: true,
        closes_at: null,
        created_by: "hr-1",
        title: "Frontend Dev",
      },
    };

    const formData = new FormData();
    formData.set("job_id", JOB_ID);
    formData.set("resume_id", RESUME_ID);

    const res = await submitApplication(formData);

    expect(res).toEqual({ success: true });
    expect(userInserts).toHaveLength(0);
    expect(adminUpdates).toHaveLength(2);
    expect(adminUpdates[0]).toMatchObject({
      table: "job_applications",
      payload: {
        resume_id: RESUME_ID,
        status: "applied",
        withdrawn_at: null,
        match_score: 84,
      },
    });
    expect(adminUpdates[1]).toEqual({
      table: "applications",
      payload: { resume_id: RESUME_ID },
    });
  });

  it("blocks duplicate submission when existing application is rejected or active", async () => {
    state = {
      applicationRow: {
        id: APP_ID,
        applicant_id: "user-1",
        job_id: JOB_ID,
        resume_id: "old-resume",
        status: "rejected",
      },
      resumeRow: { id: RESUME_ID, candidate_id: "user-1", title: "New CV" },
      jobRow: {
        id: JOB_ID,
        tenant_id: "tenant-1",
        is_published: true,
        closes_at: null,
        created_by: "hr-1",
        title: "Frontend Dev",
      },
    };

    const formData = new FormData();
    formData.set("job_id", JOB_ID);
    formData.set("resume_id", RESUME_ID);

    const res = await submitApplication(formData);

    expect(res).toEqual({
      success: false,
      error: "Already applied",
      alreadyApplied: true,
    });
    expect(userInserts).toHaveLength(0);
    expect(adminUpdates).toHaveLength(0);
  });
});
