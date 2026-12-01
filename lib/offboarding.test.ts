import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockState = vi.hoisted(() => ({
  notifications: [] as Array<{
    id: string;
    recipient_id: string;
    portal_scope?: string | null;
    action_url?: string | null;
    type?: string | null;
    title?: string;
    body?: string;
    metadata?: Record<string, unknown> | null;
  }>,
  nextId: 1,
}));

vi.mock("@/lib/supabase/admin", () => {
  const createQuery = (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let mode: "select" | "delete" | "update" | "insert" = "select";
    let insertPayload: Record<string, unknown> | null = null;
    let isSingle = false;

    const execute = async () => {
      if (table === "notifications") {
        if (mode === "insert" && insertPayload) {
          const row = {
            id: `notif-${mockState.nextId++}`,
            ...insertPayload,
          } as (typeof mockState.notifications)[number];
          mockState.notifications.push(row);
          return { data: row, error: null };
        }
        if (mode === "delete") {
          mockState.notifications = mockState.notifications.filter(
            (row) => !filters.every((fn) => fn(row as Record<string, unknown>))
          );
          return { data: null, error: null };
        }
        if (mode === "select") {
          const matched = mockState.notifications.filter((row) =>
            filters.every((fn) => fn(row as Record<string, unknown>))
          );
          return { data: matched, error: null };
        }
      }
      if (table === "profiles") {
        return {
          data: { role: "applicant", hr_role: null, is_tenant_owner: false },
          error: null,
        };
      }
      if (table === "employees") {
        if (isSingle) {
          return {
            data: {
              job_title: "Senior Engineer",
              start_date: "2024-03-01",
              end_date: "2026-11-30",
              tenant_id: "tenant-1",
            },
            error: null,
          };
        }
        return {
          data: [{ id: "emp-row-1", employment_status: "separated" }],
          error: null,
        };
      }
      if (table === "tenants") {
        return { data: { name: "Kayod Corp" }, error: null };
      }
      return { data: null, error: null };
    };

    const builder: Record<string, unknown> = {
      select: () => {
        mode = "select";
        return builder;
      },
      delete: () => {
        mode = "delete";
        return builder;
      },
      update: () => {
        mode = "update";
        return builder;
      },
      insert: (payload: Record<string, unknown>) => {
        mode = "insert";
        insertPayload = payload;
        return execute();
      },
      eq: (col: string, val: unknown) => {
        filters.push((row) => row[col] === val);
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((row) => vals.includes(row[col]));
        return builder;
      },
      like: (col: string, pattern: string) => {
        const prefix = pattern.replace(/%$/, "");
        filters.push((row) => String(row[col] ?? "").startsWith(prefix));
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      maybeSingle: () => {
        isSingle = true;
        return execute();
      },
      then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
        execute().then(resolve, reject),
    };
    return builder;
  };

  const mockAdmin = {
    auth: {
      admin: {
        getUserById: vi.fn().mockResolvedValue({
          data: { user: { user_metadata: { role: "employee", first_name: "Juan" } } },
        }),
        updateUserById: vi.fn().mockResolvedValue({ data: {}, error: null }),
      },
    },
    from: (table: string) => createQuery(table),
  };

  return {
    getAdminClient: () => mockAdmin,
  };
});
import {
  calculateDoleFinalPayDueDate,
  canFinalizeSeparationToday,
  computePhilippineFinalPay,
  getDefaultResignationLastDay,
  isTlAcknowledgmentEscalated,
} from "./offboarding-calculations";
import {
  generateCertificateOfEmploymentPdf,
  generateFinalPayStatementPdf,
  generateResignationLetterPdf,
} from "./offboarding-pdf";
import { resolveEffectivePortalRole } from "./auth-routing";
import { safeNext } from "./safe-redirect";
import {
  buildSeparationTransitionNotification,
  filterNotificationsForPortal,
  inferNotificationPortalScope,
  resolveActivePortalScopeFromPathname,
} from "./notification-scope";

describe("offboarding-calculations", () => {
  it("adds exact 30 calendar days for DOLE Labor Advisory No. 06-20 final pay due date", () => {
    expect(calculateDoleFinalPayDueDate("2026-11-30")).toBe("2026-12-30");
    expect(calculateDoleFinalPayDueDate("2026-01-31")).toBe("2026-03-02");
    expect(calculateDoleFinalPayDueDate("2024-02-01")).toBe("2024-03-02"); // leap year
  });

  it("computes default resignation last working day +30 calendar days in PHT", () => {
    const submitted = new Date("2026-11-30T10:00:00+08:00");
    expect(getDefaultResignationLastDay(submitted)).toBe("2026-12-30");
  });

  it("computes Philippine final pay with P.D. 851 13th-month, SIL cap, deductions, and non-negative floor", () => {
    const breakdown = computePhilippineFinalPay({
      monthlyBasicSalary: 26000,
      unpaidDaysWorked: 10,
      ytdBasicSalaryEarned: 240000,
      unusedSilDays: 8, // capped at 5
      deductionsAmount: 1500,
      deductionNotes: "Unreturned ID & headset",
    });

    expect(breakdown.daily_rate).toBe(1000);
    expect(breakdown.unpaid_salary).toBe(10000);
    expect(breakdown.prorated_13th_month).toBe(20000);
    expect(breakdown.sil_conversion_days).toBe(5);
    expect(breakdown.sil_conversion_amount).toBe(5000);
    expect(breakdown.deductions_amount).toBe(1500);
    expect(breakdown.net_final_pay).toBe(33500);

    // Non-negative net pay floor when deductions exceed gross
    const floored = computePhilippineFinalPay({
      monthlyBasicSalary: 13000,
      unpaidDaysWorked: 1,
      ytdBasicSalaryEarned: 0,
      unusedSilDays: 0,
      deductionsAmount: 5000,
    });
    expect(floored.net_final_pay).toBe(0);
  });

  it("flags unacknowledged resignation notices after 48 hours (SLA safeguard)", () => {
    const submitted = "2026-11-28T08:00:00+08:00";
    const before48h = new Date("2026-11-30T07:59:00+08:00");
    const after48h = new Date("2026-11-30T08:05:00+08:00");

    expect(isTlAcknowledgmentEscalated(submitted, null, before48h)).toBe(false);
    expect(isTlAcknowledgmentEscalated(submitted, null, after48h)).toBe(true);
    expect(isTlAcknowledgmentEscalated(submitted, "2026-11-29T12:00:00+08:00", after48h)).toBe(
      false
    );
  });

  it("enforces Last Working Day separation guardrail in Asia/Manila", () => {
    const beforeLwd = new Date("2026-11-30T23:55:00+08:00");
    const onLwd = new Date("2026-12-01T00:05:00+08:00");
    const afterLwd = new Date("2026-12-05T09:00:00+08:00");

    expect(canFinalizeSeparationToday("2026-12-01", beforeLwd)).toBe(false);
    expect(canFinalizeSeparationToday("2026-12-01", onLwd)).toBe(true);
    expect(canFinalizeSeparationToday("2026-12-01", afterLwd)).toBe(true);
  });
});

describe("offboarding-pdf", () => {
  it("generates valid %PDF- bytes for Certificate of Employment (COE)", async () => {
    const result = await generateCertificateOfEmploymentPdf({
      companyName: "Kayod Tech Corp",
      referenceNumber: "COE-12345678",
      employeeName: "Juan Dela Cruz",
      employeeNumber: "EMP-0042",
      position: "Senior Software Engineer",
      department: "Engineering",
      startDate: "2024-03-01",
      separationDate: "2026-12-30",
      separationType: "voluntary_resignation",
      includeCompensation: true,
      monthlyBasicSalary: 65000,
      hrSignatoryName: "Maria Santos",
    });

    const header = new TextDecoder().decode(result.pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
    expect(result.pdfBytes.length).toBeGreaterThan(500);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("generates valid %PDF- bytes for Final Pay Statement", async () => {
    const breakdown = computePhilippineFinalPay({
      monthlyBasicSalary: 26000,
      unpaidDaysWorked: 5,
      ytdBasicSalaryEarned: 120000,
      unusedSilDays: 3,
      deductionsAmount: 500,
      deductionNotes: "Clearance adjustment",
    });

    const result = await generateFinalPayStatementPdf({
      companyName: "Kayod Tech Corp",
      referenceNumber: "FP-12345678",
      employeeName: "Juan Dela Cruz",
      employeeNumber: "EMP-0042",
      position: "Senior Software Engineer",
      department: "Engineering",
      startDate: "2024-03-01",
      lastWorkingDay: "2026-12-30",
      finalPayDueDate: "2027-01-29",
      separationType: "voluntary_resignation",
      clearanceSummary: "All 4 departmental clearance items verified & cleared.",
      breakdown,
      hrSignatoryName: "Maria Santos",
    });

    const header = new TextDecoder().decode(result.pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
    expect(result.pdfBytes.length).toBeGreaterThan(500);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("generates valid %PDF- bytes for Formal Signed Resignation Letter (Art. 300)", async () => {
    const result = await generateResignationLetterPdf({
      companyName: "Kayod Tech Corp",
      referenceNumber: "RL-12345678",
      submittedAt: "2026-11-30T10:00:00+08:00",
      employeeName: "Juan Dela Cruz",
      employeeNumber: "EMP-0042",
      position: "Senior Software Engineer",
      department: "Engineering",
      lastWorkingDay: "2026-12-30",
      earlyReleaseRequested: false,
      reason: "Pursuing a new career opportunity and ensuring full handover.",
      typedSignatureName: "Juan Dela Cruz",
      signedAt: "2026-11-30T10:00:00+08:00",
    });

    const header = new TextDecoder().decode(result.pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
    expect(result.pdfBytes.length).toBeGreaterThan(500);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("post-separation login & portal routing", () => {
  it("routes separated applicant accounts to Applicant Portal even with stale employee auth metadata", () => {
    const role = resolveEffectivePortalRole({
      profileRole: "applicant",
      authRole: "employee",
      hasActiveEmployee: false,
      hasSeparatedEmployee: true,
    });
    expect(role).toBe("candidate");
    expect(safeNext(null, role)).toBe("/applicant/dashboard");
    expect(safeNext("/employee/dashboard", role)).toBe("/applicant/dashboard");
  });

  it("never treats a separated employee row without active employment as an employee portal redirect", () => {
    const role = resolveEffectivePortalRole({
      profileRole: "employee",
      authRole: "employee",
      hasActiveEmployee: false,
      hasSeparatedEmployee: true,
    });
    expect(role).toBe("candidate");
    expect(safeNext(null, role)).toBe("/applicant/dashboard");
  });

  it("routes re-hired employees with an active employee row to /employee/dashboard", () => {
    const role = resolveEffectivePortalRole({
      profileRole: "applicant",
      authRole: "applicant",
      hasActiveEmployee: true,
      hasSeparatedEmployee: true,
    });
    expect(role).toBe("employee");
    expect(safeNext(null, role)).toBe("/employee/dashboard");
  });
});

describe("portal-scoped notifications & separation transition copy", () => {
  it("infers portal_scope from actionUrl and type when portal_scope is omitted", () => {
    expect(inferNotificationPortalScope({ actionUrl: "/hr/offers/1", type: "offer_letter" })).toBe("hr");
    expect(inferNotificationPortalScope({ actionUrl: "/employee/offboarding", type: "general" })).toBe("employee");
    expect(inferNotificationPortalScope({ actionUrl: "/applicant/profile", type: "general" })).toBe("applicant");
    expect(inferNotificationPortalScope({ actionUrl: null, type: "payroll_processed" })).toBe("employee");
    expect(inferNotificationPortalScope({ portalScope: "applicant", actionUrl: "/employee/offboarding", type: "general" })).toBe("applicant");
  });

  it("isolates Applicant, Employee, and HR notifications in the bell dropdown", () => {
    const all = [
      { id: "1", portal_scope: "employee", action_url: "/employee/offboarding", type: "general" },
      { id: "2", portal_scope: "applicant", action_url: "/applicant/profile", type: "general" },
      { id: "3", portal_scope: "hr", action_url: "/hr/offboarding", type: "general" },
      { id: "4", portal_scope: null, action_url: "/applicant/interviews", type: "interview_scheduled" },
      { id: "5", portal_scope: null, action_url: null, type: "leave_status_changed" },
    ];

    expect(resolveActivePortalScopeFromPathname("/applicant/dashboard", "applicant")).toBe("applicant");
    expect(resolveActivePortalScopeFromPathname("/employee/offboarding", "applicant")).toBe("employee");
    expect(resolveActivePortalScopeFromPathname("/hr/offers", "hr_manager")).toBe("hr");

    expect(filterNotificationsForPortal(all, "applicant").map((n) => n.id)).toEqual(["2", "4"]);
    expect(filterNotificationsForPortal(all, "employee").map((n) => n.id)).toEqual(["1", "5"]);
    expect(filterNotificationsForPortal(all, "hr").map((n) => n.id)).toEqual(["3"]);
  });

  it("generates separation-type-sensitive applicant transition notifications with verified work experience", () => {
    const resign = buildSeparationTransitionNotification({
      separationType: "voluntary_resignation",
      companyName: "Kayod Corp",
      positionTitle: "Senior Engineer",
      startDate: "2024-03-01",
      lastWorkingDay: "2026-11-30",
    });
    expect(resign.category).toBe("voluntary_resignation");
    expect(resign.title).toBe("Applicant Portal Ready & Work Experience Added");
    expect(resign.body).toContain("Kayod Corp");
    expect(resign.body).toContain("Senior Engineer");
    expect(resign.body).toContain("work experience");

    const layoff = buildSeparationTransitionNotification({
      separationType: "authorized_cause",
      reason: "Redundancy",
      companyName: "Kayod Corp",
      positionTitle: "QA Lead",
      startDate: "2024-01-15",
      lastWorkingDay: "2026-11-30",
    });
    expect(layoff.category).toBe("authorized_cause");
    expect(layoff.title).toBe("Career Transition Support & Verified Work Experience");
    expect(layoff.body).toContain("QA Lead");

    const eoc = buildSeparationTransitionNotification({
      separationType: "end_of_contract",
      companyName: "Kayod Corp",
      positionTitle: "Project Consultant",
      startDate: "2026-01-01",
      lastWorkingDay: "2026-11-30",
    });
    expect(eoc.category).toBe("end_of_contract");
    expect(eoc.title).toBe("Contract Completed — Applicant Portal & Experience Updated");

    const justCause = buildSeparationTransitionNotification({
      separationType: "just_cause_termination",
      companyName: "Kayod Corp",
      positionTitle: "Support Agent",
      startDate: "2025-05-01",
      lastWorkingDay: "2026-11-30",
    });
    expect(justCause.category).toBe("just_cause_termination");
    expect(justCause.title).toBe("Account Transitioned to Applicant Portal");
    expect(justCause.body).toContain("Support Agent");
  });

  it("purges prior employee and non-welcome applicant notifications on separation so only the transition notice remains", async () => {
    const { syncSeparatedUserAuthAndMembership } = await import("./offboarding-server");
    const { getAdminClient } = await import("@/lib/supabase/admin");
    const admin = getAdminClient();

    mockState.notifications = [
      {
        id: "emp-1",
        recipient_id: "user-1",
        portal_scope: "employee",
        action_url: "/employee/offboarding",
        type: "general",
        title: "Offboarding Completed",
      },
      {
        id: "app-old-1",
        recipient_id: "user-1",
        portal_scope: "applicant",
        action_url: "/applicant/interviews",
        type: "interview_scheduled",
        title: "Old Pre-Hire Interview",
        metadata: null,
      },
      {
        id: "other-user",
        recipient_id: "user-2",
        portal_scope: "applicant",
        action_url: "/applicant/jobs",
        type: "general",
        title: "Other User Alert",
      },
    ];

    await syncSeparatedUserAuthAndMembership(admin, "user-1", "2026-12-01T00:00:00Z", {
      caseId: "case-123",
      employeeId: "emp-row-1",
      tenantId: "tenant-1",
      separationType: "voluntary_resignation",
      lastWorkingDay: "2026-11-30",
    });

    // Re-run to verify idempotency (should not duplicate the transition notice)
    await syncSeparatedUserAuthAndMembership(admin, "user-1", "2026-12-01T00:05:00Z", {
      caseId: "case-123",
      employeeId: "emp-row-1",
      tenantId: "tenant-1",
      separationType: "voluntary_resignation",
      lastWorkingDay: "2026-11-30",
    });

    const user1Notifs = mockState.notifications.filter((n) => n.recipient_id === "user-1");
    expect(user1Notifs).toHaveLength(1);
    expect(user1Notifs[0].portal_scope).toBe("applicant");
    expect(user1Notifs[0].title).toBe("Applicant Portal Ready & Work Experience Added");
    expect(user1Notifs[0].metadata).toEqual({
      offboarding_case_id: "case-123",
      separation_category: "voluntary_resignation",
    });
    // Ensure unrelated users are untouched
    expect(mockState.notifications.some((n) => n.id === "other-user")).toBe(true);
  });

  it("deduplicates >1 existing transition notices and never inserts duplicates on repeated resolveUserRoutingContext calls", async () => {
    const {
      resolveUserRoutingContext,
      syncSeparatedUserAuthAndMembership,
    } = await import("./offboarding-server");
    const { getAdminClient } = await import("@/lib/supabase/admin");
    const admin = getAdminClient();

    mockState.notifications = [
      {
        id: "dup-1",
        recipient_id: "user-1",
        portal_scope: "applicant",
        action_url: "/applicant/profile",
        type: "general",
        title: "Applicant Portal Ready & Work Experience Added",
        metadata: null,
      },
      {
        id: "dup-2",
        recipient_id: "user-1",
        portal_scope: "applicant",
        action_url: "/applicant/profile",
        type: "general",
        title: "Applicant Portal Ready & Work Experience Added",
        metadata: {},
      },
    ];

    // Calling resolveUserRoutingContext concurrently across RSC layouts never inserts notifications
    const results = await Promise.all([
      resolveUserRoutingContext("user-1", "applicant"),
      resolveUserRoutingContext("user-1", "applicant"),
      resolveUserRoutingContext("user-1", "employee"),
    ]);
    expect(results.every((r) => r.role === "candidate")).toBe(true);
    expect(mockState.notifications.filter((n) => n.recipient_id === "user-1")).toHaveLength(2);

    // Calling syncSeparatedUserAuthAndMembership deduplicates existing duplicates down to 1
    await syncSeparatedUserAuthAndMembership(admin, "user-1", "2026-12-01T00:10:00Z", {
      caseId: "case-123",
      employeeId: "emp-row-1",
      tenantId: "tenant-1",
      separationType: "voluntary_resignation",
      lastWorkingDay: "2026-11-30",
    });

    const afterDedup = mockState.notifications.filter((n) => n.recipient_id === "user-1");
    expect(afterDedup).toHaveLength(1);
    expect(afterDedup[0].id).toBe("dup-1");
  });
});
