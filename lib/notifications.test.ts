import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFrom, insertedNotifications } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  insertedNotifications: [] as Array<Record<string, unknown>>,
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClient: vi.fn(() => ({
    from: mockFrom,
  })),
}));

import {
  notifyJobApplicationSubmitted,
  resolveHrNotificationRecipients,
} from "@/lib/notifications";

const TENANT_MEMBERS_FIXTURE = [
  {
    user_id: "recruiter-1",
    is_active: true,
    profiles: { id: "recruiter-1", hr_role: "recruiter", is_tenant_owner: false },
  },
  {
    user_id: "generalist-1",
    is_active: true,
    profiles: { id: "generalist-1", hr_role: "hr_generalist", is_tenant_owner: false },
  },
  {
    user_id: "admin-1",
    is_active: true,
    profiles: { id: "admin-1", hr_role: "hr_admin", is_tenant_owner: true },
  },
];

function createTenantMembersQuery(rows: typeof TENANT_MEMBERS_FIXTURE) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = vi.fn(self);
  chain.eq = vi.fn(self);
  chain.in = vi.fn(self);
  chain.maybeSingle = vi.fn(async () => ({ data: rows[0] ?? null, error: null }));
  chain.then = (onFulfilled: (val: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null }).then(onFulfilled);
  return chain;
}

describe("resolveHrNotificationRecipients & HR sub-role notification scoping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insertedNotifications.length = 0;

    mockFrom.mockImplementation((table: string) => {
      if (table === "tenant_members") {
        return createTenantMembersQuery(TENANT_MEMBERS_FIXTURE);
      }
      if (table === "job_postings") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({
                data: { tenant_id: "tenant-1", created_by: "recruiter-1" },
                error: null,
              })),
            })),
          })),
        };
      }
      if (table === "notifications") {
        return {
          insert: vi.fn(async (payload: Record<string, unknown>) => {
            insertedNotifications.push(payload);
            return { error: null };
          }),
        };
      }
      return createTenantMembersQuery([]);
    });
  });

  it("routes recruitment alerts to job creator, recruiter, and hr_admin — excluding hr_generalist-only staff", async () => {
    const recipients = await resolveHrNotificationRecipients({
      tenantId: "tenant-1",
      domain: "recruitment",
      jobId: "job-1",
      jobCreatorId: "recruiter-1",
    });

    expect(recipients).toContain("recruiter-1");
    expect(recipients).toContain("admin-1");
    expect(recipients).not.toContain("generalist-1");
  });

  it("includes an hr_generalist in recruitment alerts only if they created the job posting", async () => {
    const recipients = await resolveHrNotificationRecipients({
      tenantId: "tenant-1",
      domain: "recruitment",
      jobId: "job-2",
      jobCreatorId: "generalist-1",
    });

    expect(recipients).toContain("generalist-1");
    expect(recipients).toContain("recruiter-1");
    expect(recipients).toContain("admin-1");
  });

  it("routes offboarding, resignation, incident report, leave, attendance, and payroll alerts to hr_admin & hr_generalist ONLY (never recruiter)", async () => {
    for (const domain of [
      "offboarding",
      "incident_report",
      "employee_relations",
      "attendance",
      "leave",
      "payroll",
    ] as const) {
      const recipients = await resolveHrNotificationRecipients({
        tenantId: "tenant-1",
        domain,
      });

      expect(recipients).toContain("admin-1");
      expect(recipients).toContain("generalist-1");
      expect(recipients).not.toContain("recruiter-1");
    }
  });

  it("routes offer_pending_approval specifically to hr_admin", async () => {
    const recipients = await resolveHrNotificationRecipients({
      tenantId: "tenant-1",
      domain: "offer_pending_approval",
    });

    expect(recipients).toEqual(["admin-1"]);
  });

  it("emits portal_scope='hr' application_submitted notifications with applicant name, job title, and match score", async () => {
    const recipients = await notifyJobApplicationSubmitted({
      jobId: "job-1",
      jobTitle: "Senior Engineer",
      tenantId: "tenant-1",
      jobCreatorId: "recruiter-1",
      applicantId: "applicant-1",
      applicantName: "Juan Dela Cruz",
      applicationId: "app-1",
      matchScore: 91,
    });

    expect(recipients).toEqual(["recruiter-1", "admin-1"]);
    expect(insertedNotifications).toHaveLength(2);
    for (const notif of insertedNotifications) {
      expect(notif.portal_scope).toBe("hr");
      expect(notif.type).toBe("application_submitted");
      expect(notif.action_url).toBe("/hr/applicants?job=job-1&scope=all");
      expect(notif.body).toBe("Juan Dela Cruz applied for Senior Engineer (91% match).");
      expect(notif.recipient_id).not.toBe("generalist-1");
    }
  });
});
