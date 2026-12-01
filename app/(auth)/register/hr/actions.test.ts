import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

const mockDb = vi.hoisted(() => ({
  profiles: [] as Array<Record<string, unknown>>,
  tenantMembers: [] as Array<Record<string, unknown>>,
  tenantInvites: [] as Array<Record<string, unknown>>,
  authUsers: [] as Array<{ id: string; email: string; user_metadata?: Record<string, unknown> }>,
  lastUpsertedProfile: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/supabase/admin", () => {
  const makeQuery = (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let mode: "select" | "upsert" | "update" = "select";
    let payload: Record<string, unknown> | null = null;

    const getStore = () => {
      if (table === "profiles") return mockDb.profiles;
      if (table === "tenant_members") return mockDb.tenantMembers;
      if (table === "tenant_invites") return mockDb.tenantInvites;
      return [];
    };

    const execute = async () => {
      const store = getStore();
      if (mode === "upsert" && payload) {
        mockDb.lastUpsertedProfile = payload;
        const idx = store.findIndex((r) => r.id === payload!.id);
        if (idx >= 0) {
          store[idx] = { ...store[idx], ...payload };
          return { data: store[idx], error: null };
        }
        store.push(payload);
        return { data: payload, error: null };
      }
      if (mode === "update" && payload) {
        let updated: Record<string, unknown> | null = null;
        for (let i = 0; i < store.length; i++) {
          if (filters.every((fn) => fn(store[i]))) {
            store[i] = { ...store[i], ...payload };
            updated = store[i];
          }
        }
        return { data: updated, error: null };
      }
      const matched = store.filter((r) => filters.every((fn) => fn(r)));
      return { data: matched[0] ?? null, error: null };
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      upsert: (p: Record<string, unknown>) => {
        mode = "upsert";
        payload = p;
        return builder;
      },
      update: (p: Record<string, unknown>) => {
        mode = "update";
        payload = p;
        return builder;
      },
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return builder;
      },
      ilike: (col: string, val: string) => {
        filters.push(
          (r) => String(r[col] ?? "").toLowerCase() === val.toLowerCase()
        );
        return builder;
      },
      is: (col: string, val: unknown) => {
        filters.push((r) => (val === null ? r[col] == null : r[col] === val));
        return builder;
      },
      not: (col: string, op: string, val: unknown) => {
        if (op === "is" && val === null) {
          filters.push((r) => r[col] != null);
        }
        return builder;
      },
      gt: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: () => execute(),
      then: (
        onFulfilled?: (value: { data: unknown; error: null }) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) => execute().then(onFulfilled, onRejected),
    };
    return builder;
  };

  const mockAdmin = {
    auth: {
      admin: {
        createUser: vi.fn(async ({ email, user_metadata }: { email: string; user_metadata?: Record<string, unknown> }) => {
          const user = { id: "invited-hr-1", email, user_metadata };
          mockDb.authUsers.push(user);
          return { data: { user }, error: null };
        }),
        deleteUser: vi.fn(async () => ({ data: {}, error: null })),
        listUsers: vi.fn(async () => ({ data: { users: mockDb.authUsers }, error: null })),
      },
    },
    rpc: vi.fn(async () => ({ data: "tenant-1", error: null })),
    from: (table: string) => makeQuery(table),
  };

  return {
    getAdminClient: () => mockAdmin,
  };
});

import { acceptHrInviteAtomic } from "./actions";

describe("HR invite registration & /dev-tools profile resolution", () => {
  beforeEach(() => {
    mockDb.profiles = [];
    mockDb.tenantMembers = [];
    mockDb.tenantInvites = [
      {
        id: "inv-1",
        tenant_id: "tenant-1",
        token_hash: crypto.createHash("sha256").update("raw-token-123").digest("hex"),
        invited_email: "maria.hr@company.ph",
        invited_hr_role: "recruiter",
        expires_at: "2027-01-01T00:00:00Z",
        accepted_at: null,
        tenants: { name: "Kayod Corp" },
      },
    ];
    mockDb.authUsers = [];
    mockDb.lastUpsertedProfile = null;
  });

  it("persists tenant_id, hr_role, and complete personal profile fields into public.profiles on invite acceptance", async () => {
    const res = await acceptHrInviteAtomic({
      inviteToken: "raw-token-123",
      firstName: "Maria",
      lastName: "Santos",
      phone: "09171234567",
      dateOfBirth: "1994-05-12",
      address: "123 Ayala Ave",
      city: "Makati City",
      country: "Philippines",
      password: "Password123!",
    });

    expect(res.success).toBe(true);
    expect(res.tenantId).toBe("tenant-1");
    expect(mockDb.lastUpsertedProfile).toMatchObject({
      id: "invited-hr-1",
      email: "maria.hr@company.ph",
      tenant_id: "tenant-1",
      role: "hr_manager",
      hr_role: "recruiter",
      first_name: "Maria",
      last_name: "Santos",
      full_name: "Maria Santos",
      phone: "09171234567",
      date_of_birth: "1994-05-12",
      address: "123 Ayala Ave",
      city: "Makati City",
      country: "Philippines",
    });
  });

  it("finds invited HR users case-insensitively in /dev-tools and backfills missing tenant_id", async () => {
    const { findAndSyncDevProfile } = await import("@/app/actions/dev-role-toggle");
    const { getAdminClient } = await import("@/lib/supabase/admin");
    const admin = getAdminClient();

    mockDb.profiles = [
      {
        id: "invited-hr-2",
        email: "recruiter@kayod.ph",
        role: "hr_manager",
        hr_role: null,
        is_tenant_owner: false,
        tenant_id: null,
      },
    ];
    mockDb.tenantMembers = [
      {
        user_id: "invited-hr-2",
        tenant_id: "tenant-99",
        role: "hr_generalist",
        is_active: true,
      },
    ];

    const { profile, error } = await findAndSyncDevProfile(
      admin as unknown as Parameters<typeof findAndSyncDevProfile>[0],
      { email: "Recruiter@Kayod.ph" }
    );

    expect(error).toBeUndefined();
    expect(profile).toMatchObject({
      id: "invited-hr-2",
      tenant_id: "tenant-99",
      hr_role: "hr_generalist",
    });
  });
});
