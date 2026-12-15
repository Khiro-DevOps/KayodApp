import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

const mockRbacState = vi.hoisted(() => ({
  sessionContext: null as {
    id: string;
    role: string;
    hr_role: "hr_admin" | "hr_generalist" | "recruiter" | "payroll_officer";
    raw_hr_role: string | null;
    tenant_id: string | null;
    is_tenant_owner: boolean;
  } | null,
}));

vi.mock("@/lib/rbac/server", () => ({
  getHrSessionContext: vi.fn(async () => mockRbacState.sessionContext),
  requireHrPermission: vi.fn(async () => {
    if (!mockRbacState.sessionContext) {
      throw new Error("Unauthorized");
    }
    return mockRbacState.sessionContext;
  }),
}));

const mockDb = vi.hoisted(() => ({
  profiles: [] as Array<Record<string, unknown>>,
  tenantMembers: [] as Array<Record<string, unknown>>,
  tenantInvites: [] as Array<Record<string, unknown>>,
  departments: [] as Array<Record<string, unknown>>,
  employees: [] as Array<Record<string, unknown>>,
  schedules: [] as Array<Record<string, unknown>>,
  workLocations: [] as Array<Record<string, unknown>>,
  officeBranches: [] as Array<Record<string, unknown>>,
  compensationAuditLogs: [] as Array<Record<string, unknown>>,
  authUsers: [] as Array<{ id: string; email: string; user_metadata?: Record<string, unknown> }>,
  lastUpsertedProfile: null as Record<string, unknown> | null,
  lastUpsertedEmployee: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/supabase/admin", () => {
  const makeQuery = (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let mode: "select" | "upsert" | "update" | "insert" = "select";
    let payload: Record<string, unknown> | null = null;
    let isSingle = false;

    const getStore = () => {
      if (table === "profiles") return mockDb.profiles;
      if (table === "tenant_members") return mockDb.tenantMembers;
      if (table === "tenant_invites") return mockDb.tenantInvites;
      if (table === "departments") return mockDb.departments;
      if (table === "employees") return mockDb.employees;
      if (table === "schedules") return mockDb.schedules;
      if (table === "work_locations") return mockDb.workLocations;
      if (table === "office_branches") return mockDb.officeBranches;
      if (table === "compensation_audit_logs") return mockDb.compensationAuditLogs;
      return [];
    };

    const execute = async () => {
      const store = getStore();
      if (mode === "insert" && payload) {
        const record = {
          id: `${table}-${store.length + 1}`,
          created_at: "2026-12-15T00:00:00Z",
          ...payload,
        };
        store.push(record);
        return { data: record, error: null };
      }
      if (mode === "upsert" && payload) {
        if (table === "profiles") {
          mockDb.lastUpsertedProfile = payload;
        }
        if (table === "employees") {
          mockDb.lastUpsertedEmployee = payload;
        }
        const conflictKey = table === "employees" ? "profile_id" : "id";
        const idx = store.findIndex((r) => r[conflictKey] === payload![conflictKey]);
        if (idx >= 0) {
          store[idx] = { ...store[idx], ...payload };
          return { data: store[idx], error: null };
        }
        const record = { id: payload.id ?? `${table}-${store.length + 1}`, ...payload };
        store.push(record);
        return { data: record, error: null };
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
      return { data: isSingle ? (matched[0] ?? null) : matched, error: null };
    };

    const builder: Record<string, unknown> = {
      select: () => builder,
      insert: (p: Record<string, unknown>) => {
        mode = "insert";
        payload = p;
        return builder;
      },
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
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]));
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
      returns: () => builder,
      single: () => {
        isSingle = true;
        return execute();
      },
      maybeSingle: () => {
        isSingle = true;
        return execute();
      },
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
        createUser: vi.fn(
          async ({
            email,
            user_metadata,
          }: {
            email: string;
            user_metadata?: Record<string, unknown>;
          }) => {
            const user = {
              id: `user-${mockDb.authUsers.length + 1}`,
              email,
              user_metadata,
            };
            mockDb.authUsers.push(user);
            return { data: { user }, error: null };
          }
        ),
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

import { acceptHrInviteAtomic, registerHrWorkspaceAtomic } from "./actions";
import { generateHrInviteAction } from "@/app/(hr)/hr/profile/invite-actions";
import { updateEmployeeCompensationAction } from "@/app/(hr)/hr/employees/[id]/employee-compensation-actions";

describe("HR invite registration, compensation provisioning & owner self-edit override", () => {
  beforeEach(() => {
    mockRbacState.sessionContext = null;
    mockDb.profiles = [];
    mockDb.tenantMembers = [];
    mockDb.tenantInvites = [
      {
        id: "inv-1",
        tenant_id: "tenant-1",
        token_hash: crypto.createHash("sha256").update("raw-token-123").digest("hex"),
        invited_email: "maria.hr@company.ph",
        invited_by: "owner-hr-profile-1",
        invited_hr_role: "recruiter",
        monthly_base_salary: 42000,
        monthly_allowance: 3000,
        perfect_attendance_incentive: 1500,
        pay_frequency: "semi_monthly",
        expires_at: "2027-01-01T00:00:00Z",
        accepted_at: null,
        tenants: { name: "Kayod Corp" },
      },
    ];
    mockDb.departments = [{ id: "dept-hr-1", name: "Human Resources" }];
    mockDb.employees = [
      {
        id: "emp-owner-1",
        profile_id: "owner-hr-profile-1",
        tenant_id: "tenant-1",
        reports_to: null,
        base_salary: 65000,
        monthly_allowance: 5000,
        attendance_incentive: 2000,
        pay_frequency: "semi_monthly",
        employment_status: "active",
      },
    ];
    mockDb.schedules = [];
    mockDb.workLocations = [{ id: "loc-1", tenant_id: "tenant-1", is_default: true }];
    mockDb.officeBranches = [];
    mockDb.compensationAuditLogs = [];
    mockDb.authUsers = [];
    mockDb.lastUpsertedProfile = null;
    mockDb.lastUpsertedEmployee = null;
  });

  it("persists profile fields and forwards tenant_invites compensation into provisionHrEmployeeRecord on invite acceptance", async () => {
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
      id: "user-1",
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
    expect(mockDb.lastUpsertedEmployee).toMatchObject({
      profile_id: "user-1",
      tenant_id: "tenant-1",
      department_id: "dept-hr-1",
      reports_to: "emp-owner-1",
      job_title: "Talent Acquisition Specialist",
      job_level: "staff",
      employment_status: "active",
      work_location_id: "loc-1",
      salary: 42000,
      base_salary: 42000,
      monthly_allowance: 3000,
      attendance_incentive: 1500,
      pay_frequency: "semi_monthly",
    });
  });

  it("forwards monthly pay_frequency and zero optional incentives from tenant_invites on invite acceptance", async () => {
    mockDb.tenantInvites = [
      {
        id: "inv-2",
        tenant_id: "tenant-1",
        token_hash: crypto.createHash("sha256").update("monthly-invite-token").digest("hex"),
        invited_email: "payroll@company.ph",
        invited_by: "owner-hr-profile-1",
        invited_hr_role: "payroll_officer",
        monthly_base_salary: 50000,
        monthly_allowance: 0,
        perfect_attendance_incentive: 0,
        pay_frequency: "monthly",
        expires_at: "2027-01-01T00:00:00Z",
        accepted_at: null,
        tenants: { name: "Kayod Corp" },
      },
    ];

    const res = await acceptHrInviteAtomic({
      inviteToken: "monthly-invite-token",
      firstName: "Carlo",
      lastName: "Reyes",
      password: "Password123!",
    });

    expect(res.success).toBe(true);
    expect(mockDb.lastUpsertedEmployee).toMatchObject({
      profile_id: "user-1",
      job_title: "HR Payroll Specialist",
      salary: 50000,
      base_salary: 50000,
      monthly_allowance: 0,
      attendance_incentive: 0,
      pay_frequency: "monthly",
    });
  });

  it("forwards optional owner compensation fields in registerHrWorkspaceAtomic when provided", async () => {
    const res = await registerHrWorkspaceAtomic({
      companyName: "Bayanihan Tech Inc.",
      industry: "Software",
      companySize: "11-50",
      address: "BGC, Taguig",
      firstName: "Elena",
      lastName: "Cruz",
      phone: "09181112222",
      email: "elena@bayanihantech.ph",
      password: "Password123!",
      monthlyBaseSalary: 95000,
      monthlyAllowance: 6000,
      perfectAttendanceIncentive: 2500,
      payFrequency: "monthly",
    });

    expect(res.success).toBe(true);
    expect(res.tenantId).toBe("tenant-1");
    expect(mockDb.lastUpsertedEmployee).toMatchObject({
      profile_id: "user-1",
      tenant_id: "tenant-1",
      reports_to: null,
      job_level: "manager",
      job_title: "HR & Operations Director",
      salary: 95000,
      base_salary: 95000,
      monthly_allowance: 6000,
      attendance_incentive: 2500,
      pay_frequency: "monthly",
    });
  });

  it("defaults owner compensation to 0 and semi_monthly in registerHrWorkspaceAtomic when omitted", async () => {
    const res = await registerHrWorkspaceAtomic({
      companyName: "Starter Co.",
      firstName: "Juan",
      lastName: "Dela Cruz",
      email: "juan@starter.ph",
      password: "Password123!",
    });

    expect(res.success).toBe(true);
    expect(mockDb.lastUpsertedEmployee).toMatchObject({
      profile_id: "user-1",
      salary: 0,
      base_salary: 0,
      monthly_allowance: 0,
      attendance_incentive: 0,
      pay_frequency: "semi_monthly",
    });
  });

  it("validates and persists per-invite compensation fields in generateHrInviteAction", async () => {
    mockRbacState.sessionContext = {
      id: "owner-hr-profile-1",
      role: "hr_manager",
      hr_role: "hr_admin",
      raw_hr_role: "hr_admin",
      tenant_id: "tenant-1",
      is_tenant_owner: true,
    };

    const missingSalary = await generateHrInviteAction("new.hr@company.ph", "hr_generalist", {
      monthly_base_salary: 0,
    });
    expect(missingSalary.success).toBe(false);
    expect(missingSalary.error).toMatch(/greater than ₱0/i);

    const invalidFreq = await generateHrInviteAction("new.hr@company.ph", "hr_generalist", {
      monthly_base_salary: 38000,
      pay_frequency: "daily",
    });
    expect(invalidFreq.success).toBe(false);
    expect(invalidFreq.error).toMatch(/pay frequency/i);

    const created = await generateHrInviteAction("new.hr@company.ph", "hr_generalist", {
      monthly_base_salary: 38000,
      monthly_allowance: 2500,
      perfect_attendance_incentive: 1000,
      pay_frequency: "semi_monthly",
    });

    expect(created.success).toBe(true);
    expect(created.invite).toMatchObject({
      invited_email: "new.hr@company.ph",
      invited_hr_role: "hr_generalist",
      monthly_base_salary: 38000,
      monthly_allowance: 2500,
      perfect_attendance_incentive: 1000,
      pay_frequency: "semi_monthly",
    });
  });

  it("blocks invited HR Admins from editing their own compensation while allowing Workspace Owner with audit logging", async () => {
    mockDb.profiles = [
      {
        id: "owner-hr-profile-1",
        email: "owner@company.ph",
        role: "hr_manager",
        hr_role: "hr_admin",
        tenant_id: "tenant-1",
        is_tenant_owner: true,
      },
      {
        id: "invited-admin-profile-2",
        email: "invited.admin@company.ph",
        role: "hr_manager",
        hr_role: "hr_admin",
        tenant_id: "tenant-1",
        is_tenant_owner: false,
      },
    ];
    mockDb.employees.push({
      id: "emp-invited-admin-2",
      profile_id: "invited-admin-profile-2",
      tenant_id: "tenant-1",
      reports_to: "emp-owner-1",
      base_salary: 55000,
      monthly_allowance: 2000,
      attendance_incentive: 1000,
      pay_frequency: "semi_monthly",
      employment_status: "active",
    });

    // 1. Invited HR Admin attempting to edit their own compensation -> BLOCKED
    mockRbacState.sessionContext = {
      id: "invited-admin-profile-2",
      role: "hr_manager",
      hr_role: "hr_admin",
      raw_hr_role: "hr_admin",
      tenant_id: "tenant-1",
      is_tenant_owner: false,
    };

    const invitedForm = new FormData();
    invitedForm.set("employee_id", "emp-invited-admin-2");
    invitedForm.set("base_salary", "99000");
    invitedForm.set("monthly_allowance", "5000");
    invitedForm.set("attendance_incentive", "2000");
    invitedForm.set("pay_frequency", "semi_monthly");

    const blockedRes = await updateEmployeeCompensationAction(invitedForm);
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.error).toMatch(/cannot edit your own compensation/i);
    expect(mockDb.compensationAuditLogs).toHaveLength(0);

    // 2. Workspace Owner editing their own compensation -> ALLOWED + AUDITED
    mockRbacState.sessionContext = {
      id: "owner-hr-profile-1",
      role: "hr_manager",
      hr_role: "hr_admin",
      raw_hr_role: "hr_admin",
      tenant_id: "tenant-1",
      is_tenant_owner: true,
    };

    const ownerForm = new FormData();
    ownerForm.set("employee_id", "emp-owner-1");
    ownerForm.set("base_salary", "80000");
    ownerForm.set("monthly_allowance", "7500");
    ownerForm.set("attendance_incentive", "3000");
    ownerForm.set("pay_frequency", "monthly");

    const ownerRes = await updateEmployeeCompensationAction(ownerForm);
    expect(ownerRes.ok).toBe(true);
    expect(mockDb.employees[0]).toMatchObject({
      id: "emp-owner-1",
      base_salary: 80000,
      monthly_allowance: 7500,
      attendance_incentive: 3000,
      pay_frequency: "monthly",
    });
    expect(mockDb.compensationAuditLogs).toHaveLength(1);
    expect(mockDb.compensationAuditLogs[0]).toMatchObject({
      tenant_id: "tenant-1",
      employee_id: "emp-owner-1",
      actor_profile_id: "owner-hr-profile-1",
      action: "workspace_owner_self_compensation_update",
      is_self_edit: true,
      previous_values: {
        base_salary: 65000,
        monthly_allowance: 5000,
        attendance_incentive: 2000,
        pay_frequency: "semi_monthly",
      },
      new_values: {
        base_salary: 80000,
        monthly_allowance: 7500,
        attendance_incentive: 3000,
        pay_frequency: "monthly",
      },
    });
  });

  it("finds invited HR users case-insensitively in /dev-tools and backfills missing tenant_id", async () => {
    const { findAndSyncDevProfile } = await import("@/lib/dev-profile-sync");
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

  it("mirrors office_branches into work_locations when tenant has no work_locations row yet", async () => {
    mockDb.workLocations = [];
    mockDb.officeBranches = [
      {
        id: "branch-main-1",
        tenant_id: "tenant-1",
        name: "BGC HQ",
        address: "High Street, Taguig",
        latitude: 14.5515,
        longitude: 121.0498,
        radius_meters: 250,
        is_primary: true,
        created_at: "2026-12-01T00:00:00Z",
      },
    ];

    const res = await acceptHrInviteAtomic({
      inviteToken: "raw-token-123",
      firstName: "Maria",
      lastName: "Santos",
      password: "Password123!",
    });

    expect(res.success).toBe(true);
    expect(mockDb.workLocations).toContainEqual(
      expect.objectContaining({
        id: "branch-main-1",
        tenant_id: "tenant-1",
        name: "BGC HQ",
        is_default: false,
      })
    );
    expect(mockDb.lastUpsertedEmployee).toMatchObject({
      profile_id: "user-1",
      tenant_id: "tenant-1",
      work_location_id: "branch-main-1",
      employment_status: "active",
    });
  });
});
