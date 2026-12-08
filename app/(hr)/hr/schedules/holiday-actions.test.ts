import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetHrSessionContext } = vi.hoisted(() => ({
  mockGetHrSessionContext: vi.fn(),
}));

vi.mock("@/lib/rbac/server", () => ({
  getHrSessionContext: mockGetHrSessionContext,
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClient: vi.fn(() => ({})),
}));

import {
  deleteTenantHolidayAction,
  upsertTenantHolidayAction,
} from "./holiday-actions";

const EXPECTED_ERROR =
  "Only HR Admin and HR Generalist can add, edit, or delete company holidays.";

describe("holiday-actions RBAC guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects upsertTenantHolidayAction for payroll_officer, recruiter, and unauthenticated sessions", async () => {
    for (const session of [
      null,
      {
        id: "user-recruiter",
        role: "hr_manager",
        hr_role: "recruiter",
        raw_hr_role: "recruiter",
        tenant_id: "tenant-1",
        is_tenant_owner: false,
      },
      {
        id: "user-payroll",
        role: "hr_manager",
        hr_role: "payroll_officer",
        raw_hr_role: "payroll_officer",
        tenant_id: "tenant-1",
        is_tenant_owner: false,
      },
    ]) {
      mockGetHrSessionContext.mockResolvedValueOnce(session);
      const res = await upsertTenantHolidayAction({
        holidayDate: "2026-12-26",
        name: "Company Founding Day",
        holidayType: "SPECIAL_NON_WORKING",
        isRecurringAnnual: true,
      });
      expect(res).toEqual({ success: false, error: EXPECTED_ERROR });
    }
  });

  it("rejects deleteTenantHolidayAction for payroll_officer, recruiter, and unauthenticated sessions", async () => {
    for (const session of [
      null,
      {
        id: "user-recruiter",
        role: "hr_manager",
        hr_role: "recruiter",
        raw_hr_role: "recruiter",
        tenant_id: "tenant-1",
        is_tenant_owner: false,
      },
      {
        id: "user-payroll",
        role: "hr_manager",
        hr_role: "payroll_officer",
        raw_hr_role: "payroll_officer",
        tenant_id: "tenant-1",
        is_tenant_owner: false,
      },
    ]) {
      mockGetHrSessionContext.mockResolvedValueOnce(session);
      const res = await deleteTenantHolidayAction("holiday-1");
      expect(res).toEqual({ success: false, error: EXPECTED_ERROR });
    }
  });
});
