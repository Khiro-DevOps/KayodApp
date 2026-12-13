import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockInvalidate } = vi.hoisted(() => ({
  mockInvalidate: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/matching-cache", () => ({
  invalidateStaleMatchScores: mockInvalidate,
}));

vi.mock("@/lib/supabase/storage", () => ({
  getResumeBucketName: () => "resumes",
  getObjectPathFromPublicUrl: (url: string) => {
    const marker = "/resumes/";
    const idx = url.indexOf(marker);
    return idx >= 0 ? url.slice(idx + marker.length) : null;
  },
}));

type MockConfig = {
  resume: {
    id: string;
    candidate_id: string;
    pdf_url: string | null;
    file_path?: string | null;
    is_primary: boolean;
    deleted_at: string | null;
  } | null;
  legacyAppsCount: number;
  jobAppsCount: number;
  nextActiveResume: { id: string } | null;
};

let mockConfig: MockConfig;
let recordedOps: Array<{ table: string; op: string; payload?: unknown }> = [];
let removedStoragePaths: string[] = [];

function createMockAdmin() {
  return {
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          removedStoragePaths.push(...paths);
          return { error: null };
        },
      }),
    },
    from: (table: string) => {
      if (table === "resumes") {
        return {
          select: (_cols: string) => {
            const filters: Record<string, unknown> = {};
            const builder: Record<string, unknown> = {
              eq: (col: string, val: unknown) => {
                filters[col] = val;
                return builder;
              },
              is: (col: string, val: unknown) => {
                filters[col] = val;
                return builder;
              },
              order: () => builder,
              limit: () => builder,
              maybeSingle: async () => {
                if (filters.id) {
                  return { data: mockConfig.resume, error: null };
                }
                return { data: mockConfig.nextActiveResume, error: null };
              },
            };
            return builder;
          },
          update: (payload: unknown) => {
            recordedOps.push({ table: "resumes", op: "update", payload });
            const builder: Record<string, unknown> = {
              eq: () => builder,
              then: (resolve: (v: { error: null }) => void) =>
                Promise.resolve({ error: null }).then(resolve),
            };
            return builder;
          },
          delete: () => {
            recordedOps.push({ table: "resumes", op: "delete" });
            const builder: Record<string, unknown> = {
              eq: () => builder,
              then: (resolve: (v: { error: null }) => void) =>
                Promise.resolve({ error: null }).then(resolve),
            };
            return builder;
          },
        };
      }

      if (table === "applications" || table === "job_applications") {
        return {
          select: () => ({
            eq: async () => ({
              count:
                table === "applications"
                  ? mockConfig.legacyAppsCount
                  : mockConfig.jobAppsCount,
              error: null,
            }),
          }),
        };
      }

      if (table === "resume_versions") {
        return {
          delete: () => ({
            eq: async () => {
              recordedOps.push({ table: "resume_versions", op: "delete" });
              return { error: null };
            },
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClient: () => createMockAdmin(),
}));

import { smartDeleteResume } from "./resume-delete";

describe("smartDeleteResume", () => {
  beforeEach(() => {
    recordedOps = [];
    removedStoragePaths = [];
    mockInvalidate.mockClear();
  });

  it("hard-deletes DB rows and storage file when unlinked from applications", async () => {
    mockConfig = {
      resume: {
        id: "res-1",
        candidate_id: "user-1",
        pdf_url: "https://example.supabase.co/storage/v1/object/public/resumes/user-1/cv.pdf",
        file_path: "user-1/cv.pdf",
        is_primary: false,
        deleted_at: null,
      },
      legacyAppsCount: 0,
      jobAppsCount: 0,
      nextActiveResume: null,
    };

    const result = await smartDeleteResume({
      resumeId: "res-1",
      candidateId: "user-1",
    });

    expect(result).toEqual({ status: "hard_deleted", promotedResumeId: null });
    expect(recordedOps).toEqual([
      { table: "resume_versions", op: "delete" },
      { table: "resumes", op: "delete" },
    ]);
    expect(removedStoragePaths).toEqual(["user-1/cv.pdf"]);
    expect(mockInvalidate).toHaveBeenCalledWith({
      applicantId: "user-1",
      clearApplicationScores: true,
    });
  });

  it("soft-deletes linked resume, keeps storage file, and promotes next active primary", async () => {
    mockConfig = {
      resume: {
        id: "res-primary",
        candidate_id: "user-1",
        pdf_url: "https://example.supabase.co/storage/v1/object/public/resumes/user-1/linked.pdf",
        file_path: "user-1/linked.pdf",
        is_primary: true,
        deleted_at: null,
      },
      legacyAppsCount: 0,
      jobAppsCount: 2,
      nextActiveResume: { id: "res-2" },
    };

    const result = await smartDeleteResume({
      resumeId: "res-primary",
      candidateId: "user-1",
    });

    expect(result).toEqual({ status: "soft_deleted", promotedResumeId: "res-2" });
    expect(removedStoragePaths).toEqual([]);
    expect(recordedOps).toHaveLength(2);
    expect(recordedOps[0]).toMatchObject({
      table: "resumes",
      op: "update",
      payload: { is_primary: false },
    });
    expect(
      (recordedOps[0].payload as { deleted_at?: string }).deleted_at
    ).toBeTruthy();
    expect(recordedOps[1]).toEqual({
      table: "resumes",
      op: "update",
      payload: { is_primary: true },
    });
  });
});
