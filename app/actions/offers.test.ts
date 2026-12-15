import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetUser,
  mockGetHrSessionContext,
  mockAdminFrom,
  mockSendNotification,
  mockNotifyTenantOfferDecisionMakers,
  state,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockGetHrSessionContext: vi.fn(),
  mockAdminFrom: vi.fn(),
  mockSendNotification: vi.fn(async () => undefined),
  mockNotifyTenantOfferDecisionMakers: vi.fn(async () => []),
  state: {
    jobPostings: new Map<string, Record<string, unknown>>(),
    jobApplications: new Map<string, Record<string, unknown>>(),
    jobOffers: [] as Array<Record<string, unknown>>,
    employees: new Map<string, Record<string, unknown>>(),
    profiles: new Map<string, Record<string, unknown>>(),
    tenant: {
      id: "tenant-1",
      name: "Kayod Tech Inc.",
      company_policies: null,
      role_clause_library: null,
      default_hr_signatory_name: "Maria Santos",
      default_hr_signatory_title: "Head of HR",
      default_hr_signatory_signature_path: "tenant-1/hr-signatory-signature.png" as string | null,
    },
    nextOfferId: 1,
  },
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
  })),
}));

import { buildValidTestSignaturePngDataUrl } from "@/lib/signature-validation.test";

const SAMPLE_PNG_DATA_URL = buildValidTestSignaturePngDataUrl(240, 80);
const SAMPLE_PNG_BASE64 = SAMPLE_PNG_DATA_URL.replace(/^data:image\/png;base64,/, "");

vi.mock("@/lib/supabase/admin", () => ({
  getAdminClient: vi.fn(() => ({
    from: mockAdminFrom,
    storage: {
      getBucket: vi.fn(async () => ({ data: { name: "job-offer-contracts" } })),
      createBucket: vi.fn(async () => ({ error: null })),
      from: vi.fn(() => ({
        upload: vi.fn(async () => ({ error: null })),
        download: vi.fn(async () => ({
          data: {
            arrayBuffer: async () =>
              Uint8Array.from(Buffer.from(SAMPLE_PNG_BASE64, "base64")).buffer,
          },
          error: null,
        })),
        createSignedUrl: vi.fn(async () => ({ data: { signedUrl: "https://example.com/contract.pdf" } })),
      })),
    },
  })),
}));

vi.mock("@/lib/hire-cascade", () => ({
  cascadeCloseSecondaryApplicationsOnHire: vi.fn(async () => undefined),
}));

vi.mock("@/lib/rbac/server", () => ({
  getHrSessionContext: mockGetHrSessionContext,
}));

vi.mock("@/lib/notifications", () => ({
  notifyJobCreator: vi.fn(async () => undefined),
  notifyTenantOfferDecisionMakers: mockNotifyTenantOfferDecisionMakers,
  sendNotification: mockSendNotification,
}));

import {
  acceptAndSignJobOfferAction,
  approveAndSendRevisionAction,
  confirmApplicantToEmployeeTransition,
  countersignAndConfirmHireAction,
  createAndSendJobOfferAction,
  createRevisionDraftAction,
  extendOrReissueOfferAction,
  previewJobOfferBlueprintPdfAction,
  refreshDraftOfferFromJobPostingAction,
  saveJobOfferDraftAction,
  sendBulkZeroTouchOffersAction,
  sendZeroTouchStandardOfferAction,
  updateJobOfferBlueprintAction,
} from "@/app/actions/offers";

function createAdminMock(table: string) {
  const filters: Array<{ col: string; val: unknown }> = [];
  let updatePayload: Record<string, unknown> | null = null;
  let insertPayload: Record<string, unknown> | null = null;
  let isDelete = false;

  const applyFilters = (rows: Array<Record<string, unknown>>) =>
    rows.filter((r) => filters.every((f) => r[f.col] === f.val));

  const execute = async () => {
    if (table === "job_applications") {
      const idFilter = filters.find((f) => f.col === "id")?.val as string | undefined;
      if (updatePayload && idFilter) {
        const existing = state.jobApplications.get(idFilter);
        if (existing) Object.assign(existing, updatePayload);
        return { data: existing ?? null, error: null };
      }
      const row = idFilter ? state.jobApplications.get(idFilter) ?? null : null;
      return { data: row, error: null };
    }

    if (table === "job_postings") {
      const idFilter = filters.find((f) => f.col === "id")?.val as string | undefined;
      if (updatePayload && idFilter) {
        const existing = state.jobPostings.get(idFilter);
        if (existing) Object.assign(existing, updatePayload);
        return { data: existing ?? null, error: null };
      }
      const row = idFilter ? state.jobPostings.get(idFilter) ?? null : null;
      return { data: row, error: null };
    }

    if (table === "job_offers") {
      if (insertPayload) {
        const id = `offer-${state.nextOfferId++}`;
        const created = { id, ...insertPayload };
        state.jobOffers.push(created);
        return { data: created, error: null };
      }
      if (updatePayload) {
        const matched = applyFilters(state.jobOffers);
        for (const row of matched) {
          Object.assign(row, updatePayload);
        }
        return { data: matched[0] ?? null, error: null };
      }
      if (isDelete) {
        const matchedIds = new Set(applyFilters(state.jobOffers).map((r) => r.id));
        state.jobOffers = state.jobOffers.filter((r) => !matchedIds.has(r.id));
        return { data: null, error: null };
      }
      const matched = applyFilters(state.jobOffers);
      return { data: matched[0] ?? null, error: null };
    }

    if (table === "tenants") {
      return {
        data: state.tenant,
        error: null,
      };
    }

    if (table === "profiles") {
      const idFilter = filters.find((f) => f.col === "id")?.val as string | undefined;
      if (updatePayload && idFilter) {
        const existing = state.profiles.get(idFilter);
        if (existing) Object.assign(existing, updatePayload);
        return { data: existing ?? null, error: null };
      }
      if (idFilter && state.profiles.has(idFilter)) {
        return { data: state.profiles.get(idFilter) ?? null, error: null };
      }
      const hrRoleFilter = filters.find((f) => f.col === "hr_role")?.val as string | undefined;
      if (hrRoleFilter) {
        const matched = Array.from(state.profiles.values()).filter(
          (p) => p.hr_role === hrRoleFilter
        );
        return { data: matched, error: null };
      }
      return {
        data: {
          id: "hr-1",
          role: "hr_manager",
          first_name: "Maria",
          last_name: "Santos",
          email: "maria@kayod.ph",
          tenant_id: "tenant-1",
          hr_role: "recruiter",
        },
        error: null,
      };
    }

    if (table === "employees") {
      const idFilter = filters.find((f) => f.col === "id")?.val as string | undefined;
      const profileIdFilter = filters.find((f) => f.col === "profile_id")?.val as
        | string
        | undefined;
      if (updatePayload) {
        const target =
          (idFilter ? state.employees.get(idFilter) : null) ??
          (profileIdFilter
            ? Array.from(state.employees.values()).find(
                (e) => e.profile_id === profileIdFilter
              )
            : null);
        if (target) {
          Object.assign(target, updatePayload);
          return { data: target, error: null };
        }
      }
      if (insertPayload) {
        const key = String(insertPayload.profile_id ?? `emp-${Date.now()}`);
        const created = { id: `emp-${key}`, ...insertPayload };
        state.employees.set(created.id, created);
        return { data: created, error: null };
      }
      const matched = Array.from(state.employees.values()).find(
        (e) =>
          (!idFilter || e.id === idFilter) &&
          (!profileIdFilter || e.profile_id === profileIdFilter)
      );
      return { data: matched ?? null, error: null };
    }

    if (table === "office_branches") {
      return {
        data: { id: "branch-1", name: "BGC HQ", address: "Taguig City" },
        error: null,
      };
    }

    return { data: null, error: null };
  };

  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = vi.fn(self);
  chain.eq = vi.fn((col: string, val: unknown) => {
    filters.push({ col, val });
    return chain;
  });
  chain.order = vi.fn(self);
  chain.limit = vi.fn(self);
  chain.insert = vi.fn((payload: Record<string, unknown>) => {
    insertPayload = payload;
    return chain;
  });
  chain.update = vi.fn((payload: Record<string, unknown>) => {
    updatePayload = payload;
    return chain;
  });
  chain.delete = vi.fn(() => {
    isDelete = true;
    return chain;
  });
  chain.upsert = vi.fn((payload: Record<string, unknown>) => {
    insertPayload = payload;
    return chain;
  });
  chain.neq = vi.fn(self);
  chain.maybeSingle = vi.fn(execute);
  chain.single = vi.fn(execute);
  chain.then = (onFulfilled: (v: unknown) => unknown) => execute().then(onFulfilled);
  return chain;
}

describe("Zero-Touch Standard Offer Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.jobPostings.clear();
    state.jobApplications.clear();
    state.jobOffers = [];
    state.employees.clear();
    state.profiles.clear();
    state.tenant.default_hr_signatory_signature_path =
      "tenant-1/hr-signatory-signature.png";
    state.nextOfferId = 1;

    mockGetUser.mockResolvedValue({ data: { user: { id: "hr-1" } } });
    mockGetHrSessionContext.mockResolvedValue({
      id: "hr-1",
      tenant_id: "tenant-1",
      hr_role: "recruiter",
      is_tenant_owner: false,
    });
    mockAdminFrom.mockImplementation((table: string) => createAdminMock(table));

    state.jobPostings.set("job-valid", {
      id: "job-valid",
      title: "Senior Fullstack Engineer",
      tenant_id: "tenant-1",
      created_by: "hr-1",
      salary_min: 60000,
      salary_max: 90000,
      work_setup: "hybrid",
      work_mode: "hybrid",
      shift_start: "09:00",
      shift_end: "18:00",
      work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      policy_tag_ids: ["tag_eng_ip_and_laptop_custody"],
      offer_letter_settings: {
        phMonthlyBasicSalary: 75000,
        phMonthlyAllowance: 5000,
        phProbationPeriodDays: 180,
      },
    });

    state.jobPostings.set("job-no-salary", {
      id: "job-no-salary",
      title: "Unpriced Role",
      tenant_id: "tenant-1",
      created_by: "hr-1",
      salary_min: null,
      salary_max: null,
      offer_letter_settings: null,
    });

    state.jobApplications.set("app-1", {
      id: "app-1",
      job_id: "job-valid",
      applicant_id: "cand-1",
      status: "offer",
      profiles: { first_name: "Juan", last_name: "Dela Cruz", email: "juan@example.com" },
    });

    state.jobApplications.set("app-2", {
      id: "app-2",
      job_id: "job-valid",
      applicant_id: "cand-2",
      status: "offer",
      profiles: { first_name: "Ana", last_name: "Reyes", email: "ana@example.com" },
    });

    state.jobApplications.set("app-bad", {
      id: "app-bad",
      job_id: "job-no-salary",
      applicant_id: "cand-3",
      status: "offer",
      profiles: { first_name: "No", last_name: "Salary", email: "nosalary@example.com" },
    });
  });

  it("sendZeroTouchStandardOfferAction creates a 'sent' offer directly from job posting defaults without manual draft edits", async () => {
    const res = await sendZeroTouchStandardOfferAction("app-1");

    expect(res.success).toBe(true);
    expect(res.status).toBe("sent");
    expect(res.baseSalary).toBe(75000);
    expect(res.candidateName).toBe("Juan Dela Cruz");
    expect(res.offerId).toBeTruthy();

    const savedOffer = state.jobOffers.find((o) => o.id === res.offerId);
    expect(savedOffer).toBeDefined();
    expect(savedOffer?.status).toBe("SENT");
    expect(savedOffer?.job_id).toBe("job-valid");
    expect(savedOffer?.job_posting_id).toBe("job-valid");
    expect(savedOffer?.salary).toBe(75000);
    expect(savedOffer?.contract_pdf_path).toContain("tenant-1");

    const updatedApp = state.jobApplications.get("app-1");
    expect(updatedApp?.status).toBe("offer");
    expect(mockSendNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: "cand-1",
        type: "offer_letter",
        actionUrl: "/applicant/offer/app-1",
      })
    );
  });

  it("sendZeroTouchStandardOfferAction returns a clear validation error when job posting has no valid salary", async () => {
    const res = await sendZeroTouchStandardOfferAction("app-bad");

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/no valid basic salary/i);
    expect(state.jobOffers).toHaveLength(0);
  });

  it("sendBulkZeroTouchOffersAction processes multiple candidates and reports sentCount + per-candidate failures", async () => {
    const result = await sendBulkZeroTouchOffersAction(["app-1", "app-2", "app-bad"]);

    expect(result.sentCount).toBe(2);
    expect(result.sentOfferIds).toHaveLength(2);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]?.applicationId).toBe("app-bad");
    expect(result.failed[0]?.reason).toMatch(/no valid basic salary/i);
  });

  it("refreshDraftOfferFromJobPostingAction syncs an unedited DRAFT offer when job_postings salary and work_days change", async () => {
    state.jobPostings.set("job-1", {
      id: "job-1",
      tenant_id: "tenant-1",
      title: "Senior Engineer",
      salary_min: 65000,
      salary_max: 85000,
      work_setup: "hybrid",
      work_location_id: "branch-1",
      shift_start: "09:00",
      shift_end: "18:00",
      work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      updated_at: "2026-12-01T12:00:00.000Z",
      offer_letter_settings: {
        phMonthlyBasicSalary: 65000,
        monthly_allowance: 3000,
        work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      },
    });

    state.jobOffers.push({
      id: "draft-1",
      application_id: "app-1",
      job_posting_id: "job-1",
      status: "DRAFT",
      salary: 75000,
      shift_start: "08:00",
      shift_end: "17:00",
      work_days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
      contract_pdf_path: "tenant-1/draft-1/offer-draft.pdf",
      financial_package: { offered_salary: 75000, monthly_allowance: 2000 },
      job_metadata: { monthly_allowance: 2000 },
      created_at: "2026-12-01T10:00:00.000Z",
      updated_at: "2026-12-01T10:00:00.000Z",
    });

    const res = await refreshDraftOfferFromJobPostingAction({
      offerIdOrApplicationId: "draft-1",
      force: false,
    });

    expect(res.success).toBe(true);
    expect(res.synced).toBe(true);
    expect(res.offer?.salary).toBe(65000);
    expect(res.offer?.work_days).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);
    expect(res.offer?.shift_start).toBe("09:00");
    expect(res.offer?.shift_end).toBe("18:00");
    expect((res.offer?.financial_package as Record<string, unknown>)?.monthly_allowance).toBe(3000);
    expect(res.contractUrl).toBe("https://example.com/contract.pdf");
  });

  it("refreshDraftOfferFromJobPostingAction skips auto-sync when draft_manually_edited is true unless forced, and never modifies SENT offers", async () => {
    state.jobPostings.set("job-1", {
      id: "job-1",
      tenant_id: "tenant-1",
      title: "Senior Engineer",
      salary_min: 65000,
      work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      updated_at: "2026-12-01T12:00:00.000Z",
      offer_letter_settings: { phMonthlyBasicSalary: 65000 },
    });

    state.jobOffers.push({
      id: "draft-manual",
      application_id: "app-1",
      job_posting_id: "job-1",
      status: "DRAFT",
      salary: 72000,
      work_days: ["Mon", "Tue", "Wed", "Thu"],
      job_metadata: { draft_manually_edited: true },
      created_at: "2026-12-01T10:00:00.000Z",
      updated_at: "2026-12-01T10:30:00.000Z",
    });

    const autoRes = await refreshDraftOfferFromJobPostingAction({
      offerIdOrApplicationId: "draft-manual",
      force: false,
    });
    expect(autoRes.success).toBe(true);
    expect(autoRes.synced).toBe(false);
    expect(autoRes.offer?.salary).toBe(72000);

    const forcedRes = await refreshDraftOfferFromJobPostingAction({
      offerIdOrApplicationId: "draft-manual",
      force: true,
    });
    expect(forcedRes.success).toBe(true);
    expect(forcedRes.synced).toBe(true);
    expect(forcedRes.offer?.salary).toBe(65000);

    state.jobOffers.push({
      id: "sent-1",
      application_id: "app-2",
      job_posting_id: "job-1",
      status: "SENT",
      salary: 75000,
      work_days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
      created_at: "2026-12-01T10:00:00.000Z",
      updated_at: "2026-12-01T10:00:00.000Z",
    });

    const sentRes = await refreshDraftOfferFromJobPostingAction({
      offerIdOrApplicationId: "sent-1",
      force: true,
    });
    expect(sentRes.success).toBe(true);
    expect(sentRes.synced).toBe(false);
    expect(sentRes.offer?.salary).toBe(75000);
  });

  it("sendZeroTouchStandardOfferAction reuses an existing DRAFT offer, populates job_id, updates from latest job_postings, and transitions to SENT", async () => {
    state.jobOffers.push({
      id: "existing-draft-1",
      application_id: "app-1",
      job_id: null,
      status: "DRAFT",
      is_active: true,
      salary: 50000,
      work_days: ["Mon", "Tue"],
      created_at: "2026-12-01T08:00:00.000Z",
      updated_at: "2026-12-01T08:00:00.000Z",
    });

    const res = await sendZeroTouchStandardOfferAction("app-1");

    expect(res.success).toBe(true);
    expect(res.offerId).toBe("existing-draft-1");
    expect(res.status).toBe("sent");
    expect(state.jobOffers).toHaveLength(1);

    const updatedOffer = state.jobOffers[0];
    expect(updatedOffer?.id).toBe("existing-draft-1");
    expect(updatedOffer?.job_id).toBe("job-valid");
    expect(updatedOffer?.job_posting_id).toBe("job-valid");
    expect(updatedOffer?.salary).toBe(75000);
    expect(updatedOffer?.status).toBe("SENT");
    expect(updatedOffer?.is_active).toBe(true);
  });

  it("previewJobOfferBlueprintPdfAction generates a sample blueprint contract PDF URL for a job posting", async () => {
    const res = await previewJobOfferBlueprintPdfAction("job-valid");

    expect(res.success).toBe(true);
    expect(res.isSigned).toBe(false);
    expect(res.url).toBe("https://example.com/contract.pdf");
    expect(res.sha256).toMatch(/^[a-f0-9]{64}$/i);
    expect(res.fileName).toContain("Offer-Blueprint-");
  });

  it("updateJobOfferBlueprintAction updates compensation & schedule defaults while preserving HR Admin governance over Tier 2 policies", async () => {
    // Recruiter (non-approver) can update salary/schedule, but policy_tag_ids & role_policies are preserved
    mockGetHrSessionContext.mockResolvedValue({
      id: "hr-1",
      tenant_id: "tenant-1",
      hr_role: "recruiter",
      is_tenant_owner: false,
    });

    const recruiterRes = await updateJobOfferBlueprintAction("job-valid", {
      basicSalary: 68000,
      monthlyAllowance: 4000,
      workSetup: "onsite",
      shiftStart: "08:30",
      shiftEnd: "17:30",
      workDays: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      policyTagIds: ["tag_should_be_ignored"],
    });

    expect(recruiterRes.success).toBe(true);
    const afterRecruiter = state.jobPostings.get("job-valid");
    expect(afterRecruiter?.salary_min).toBe(68000);
    expect(afterRecruiter?.work_setup).toBe("onsite");
    expect(afterRecruiter?.shift_start).toBe("08:30");
    expect(afterRecruiter?.policy_tag_ids).toEqual(["tag_eng_ip_and_laptop_custody"]);

    // HR Admin (approver) can update policy_tag_ids and role_policies
    mockGetHrSessionContext.mockResolvedValue({
      id: "hr-admin-1",
      tenant_id: "tenant-1",
      hr_role: "hr_admin",
      is_tenant_owner: true,
    });

    const adminRes = await updateJobOfferBlueprintAction("job-valid", {
      basicSalary: 70000,
      policyTagIds: ["tag_eng_ip_and_laptop_custody", "tag_hybrid_remote_work_setup"],
      probationDays: 180,
    });

    expect(adminRes.success).toBe(true);
    const afterAdmin = state.jobPostings.get("job-valid");
    expect(afterAdmin?.salary_min).toBe(70000);
    expect(afterAdmin?.policy_tag_ids).toEqual([
      "tag_eng_ip_and_laptop_custody",
      "tag_hybrid_remote_work_setup",
    ]);
  });
});

describe("2-Step Dual-Sign Auto-Hire & Offer Expiration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.jobPostings.clear();
    state.jobApplications.clear();
    state.jobOffers = [];
    state.employees.clear();
    state.profiles.clear();
    state.tenant.default_hr_signatory_signature_path =
      "tenant-1/hr-signatory-signature.png";
    state.nextOfferId = 1;

    mockAdminFrom.mockImplementation((table: string) => createAdminMock(table));

    state.profiles.set("hr-admin-1", {
      id: "hr-admin-1",
      role: "hr_manager",
      hr_role: "hr_admin",
      tenant_id: "tenant-1",
      first_name: "Maria",
      last_name: "Santos",
      email: "maria@kayod.ph",
    });

    state.profiles.set("cand-1", {
      id: "cand-1",
      role: "applicant",
      tenant_id: null,
      first_name: "Juan",
      last_name: "Dela Cruz",
      email: "juan@example.com",
    });

    state.jobPostings.set("job-1", {
      id: "job-1",
      title: "Senior Fullstack Engineer",
      tenant_id: "tenant-1",
      created_by: "hr-recruiter-1",
      recruiter_id: "hr-recruiter-1",
      salary_min: 60000,
      salary_max: 80000,
      work_setup: "hybrid",
      shift_start: "09:00",
      shift_end: "18:00",
      work_days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
      offer_validity_days: 7,
      offer_letter_settings: {
        phMonthlyBasicSalary: 65000,
        vacation_leave_days: 15,
        sick_leave_days: 15,
      },
    });

    state.jobApplications.set("app-1", {
      id: "app-1",
      job_id: "job-1",
      applicant_id: "cand-1",
      status: "offer",
      profiles: {
        first_name: "Juan",
        last_name: "Dela Cruz",
        email: "juan@example.com",
      },
    });
  });

  it("transitions SENT -> CANDIDATE_SIGNED without promoting applicant, then HR Admin countersign -> FULLY_SIGNED + hired + reactivates separated employee", async () => {
    // Seed a previously 'separated' employee record for cand-1 to verify re-hire reactivation
    state.employees.set("emp-cand-1", {
      id: "emp-cand-1",
      profile_id: "cand-1",
      tenant_id: "tenant-1",
      employment_status: "separated",
      separation_date: "2026-01-15",
      separation_reason: "resigned",
    });

    state.jobOffers.push({
      id: "offer-dual-1",
      application_id: "app-1",
      job_id: "job-1",
      tenant_id: "tenant-1",
      status: "SENT",
      is_active: true,
      salary: 65000,
      expires_at: new Date(Date.now() + 5 * 86400 * 1000).toISOString(),
      job_metadata: {
        job_title: "Senior Fullstack Engineer",
      },
    });

    // Step A: Candidate signs
    mockGetUser.mockResolvedValue({ data: { user: { id: "cand-1", email: "juan@example.com" } } });
    const signRes = await acceptAndSignJobOfferAction({
      offerIdOrApplicationId: "offer-dual-1",
      signatureDataUrl: SAMPLE_PNG_DATA_URL,
      ra8792Attested: true,
    });

    expect(signRes.success).toBe(true);
    expect(state.jobOffers[0].status).toBe("CANDIDATE_SIGNED");
    expect(state.jobApplications.get("app-1")?.status).toBe("offer");
    expect(state.profiles.get("cand-1")?.role).toBe("applicant");
    expect(state.employees.get("emp-cand-1")?.employment_status).toBe("separated");

    // Step B (RBAC): Non-hr_admin (recruiter) is rejected
    mockGetHrSessionContext.mockResolvedValue({
      id: "hr-recruiter-1",
      tenant_id: "tenant-1",
      hr_role: "recruiter",
      is_tenant_owner: false,
    });
    const recruiterAttempt = await countersignAndConfirmHireAction("offer-dual-1");
    expect(recruiterAttempt.success).toBe(false);
    expect(recruiterAttempt.error).toMatch(/hr_admin/i);

    // Step B (HR Admin): Countersign succeeds without immediately mutating role/employee
    mockGetHrSessionContext.mockResolvedValue({
      id: "hr-admin-1",
      tenant_id: "tenant-1",
      hr_role: "hr_admin",
      is_tenant_owner: true,
    });
    const countersignRes = await countersignAndConfirmHireAction("offer-dual-1");

    expect(countersignRes.success).toBe(true);
    expect(state.jobOffers[0].status).toBe("FULLY_SIGNED");
    expect(state.jobOffers[0].hr_countersigned_by).toBe("hr-admin-1");
    expect(state.jobApplications.get("app-1")?.status).toBe("offer");
    expect(state.profiles.get("cand-1")?.role).toBe("applicant");
    expect(state.employees.get("emp-cand-1")?.employment_status).toBe("separated");

    // Step C (Applicant): Explicit confirmation promotes role, marks hired, and reactivates employee
    mockGetUser.mockResolvedValue({ data: { user: { id: "cand-1" } } });
    const confirmRes = await confirmApplicantToEmployeeTransition("offer-dual-1");
    expect(confirmRes.success).toBe(true);
    expect(confirmRes.redirectTo).toBe("/employee/onboarding");
    expect(state.jobApplications.get("app-1")?.status).toBe("hired");
    expect(state.profiles.get("cand-1")?.role).toBe("employee");

    const reactivatedEmp = state.employees.get("emp-cand-1");
    expect(reactivatedEmp?.employment_status).toBe("active");
    expect(reactivatedEmp?.separation_date).toBeNull();
    expect(reactivatedEmp?.base_salary).toBe(65000);
  });

  it("rejects countersignature if HR Admin signature is not uploaded on /hr/policies", async () => {
    state.tenant.default_hr_signatory_signature_path = null;
    state.jobOffers.push({
      id: "offer-nosig-1",
      application_id: "app-1",
      job_id: "job-1",
      tenant_id: "tenant-1",
      status: "CANDIDATE_SIGNED",
      candidate_signed_at: new Date().toISOString(),
      is_active: true,
      salary: 65000,
      job_metadata: {},
    });

    mockGetHrSessionContext.mockResolvedValue({
      id: "hr-admin-1",
      tenant_id: "tenant-1",
      hr_role: "hr_admin",
      is_tenant_owner: true,
    });

    const res = await countersignAndConfirmHireAction("offer-nosig-1");
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/HR Policies/i);
  });

  it("enforces automatic EXPIRED status when expires_at < now() and recovers via extendOrReissueOfferAction", async () => {
    state.jobOffers.push({
      id: "offer-exp-1",
      application_id: "app-1",
      job_id: "job-1",
      tenant_id: "tenant-1",
      status: "SENT",
      is_active: true,
      salary: 65000,
      expires_at: "2020-01-01T15:59:59.000Z",
      job_metadata: {},
    });

    mockGetUser.mockResolvedValue({ data: { user: { id: "cand-1" } } });
    const expiredSignAttempt = await acceptAndSignJobOfferAction({
      offerIdOrApplicationId: "offer-exp-1",
      signatureDataUrl: SAMPLE_PNG_DATA_URL,
      ra8792Attested: true,
    });

    expect(expiredSignAttempt.success).toBe(false);
    expect(expiredSignAttempt.error).toMatch(/expired/i);
    expect(state.jobOffers[0].status).toBe("EXPIRED");

    // Recruiter extends / re-issues offer for +5 days
    mockGetHrSessionContext.mockResolvedValue({
      id: "hr-recruiter-1",
      tenant_id: "tenant-1",
      hr_role: "recruiter",
      is_tenant_owner: false,
    });

    const extendRes = await extendOrReissueOfferAction("offer-exp-1", 5);
    expect(extendRes.success).toBe(true);
    expect(state.jobOffers[0].status).toBe("SENT");
    expect(new Date(String(state.jobOffers[0].expires_at)).getTime()).toBeGreaterThan(
      Date.now()
    );
  });

  it("enforces immutability on issued SENT offers and restricts approveAndSendRevisionAction strictly to hr_admin", async () => {
    state.jobOffers.push({
      id: "offer-v1",
      application_id: "app-1",
      job_id: "job-1",
      tenant_id: "tenant-1",
      version_id: 1,
      status: "SENT",
      is_active: true,
      salary: 65000,
      job_metadata: {},
    });

    mockGetHrSessionContext.mockResolvedValue({
      id: "hr-recruiter-1",
      tenant_id: "tenant-1",
      hr_role: "recruiter",
      is_tenant_owner: false,
    });
    mockGetUser.mockResolvedValue({ data: { user: { id: "hr-recruiter-1" } } });

    // Issued offer cannot be mutated in-place
    const mutateDraftRes = await saveJobOfferDraftAction("offer-v1", { salary: 99000 });
    expect(mutateDraftRes.success).toBe(false);
    expect(mutateDraftRes.error).toMatch(/Issued Contract Locked/i);

    const resendSameOfferRes = await createAndSendJobOfferAction({
      jobId: "job-1",
      applicationId: "app-1",
      offerId: "offer-v1",
    });
    expect(resendSameOfferRes.success).toBe(false);
    expect(resendSameOfferRes.error).toMatch(/Issued Contract Locked/i);

    // Recruiter can draft a PENDING_APPROVAL v2 revision
    const revDraftRes = await createRevisionDraftAction({
      parentOfferId: "offer-v1",
      proposedSalary: 72000,
      notes: "Candidate requested salary bump",
    });
    expect(revDraftRes.success).toBe(true);
    expect(revDraftRes.version).toBe(2);
    const revId = revDraftRes.revisionOfferId!;

    // Recruiter & HR Generalist cannot approve/send v2
    const recruiterSendRev = await approveAndSendRevisionAction(revId);
    expect(recruiterSendRev.success).toBe(false);
    expect(recruiterSendRev.error).toMatch(/Only HR Admin/i);

    mockGetHrSessionContext.mockResolvedValue({
      id: "hr-gen-1",
      tenant_id: "tenant-1",
      hr_role: "hr_generalist",
      is_tenant_owner: false,
    });
    const generalistSendRev = await approveAndSendRevisionAction(revId);
    expect(generalistSendRev.success).toBe(false);
    expect(generalistSendRev.error).toMatch(/Only HR Admin/i);

    // HR Admin approves & sends v2: supersedes v1 and activates v2
    mockGetHrSessionContext.mockResolvedValue({
      id: "hr-admin-1",
      tenant_id: "tenant-1",
      hr_role: "hr_admin",
      is_tenant_owner: true,
    });
    const adminSendRev = await approveAndSendRevisionAction(revId);
    expect(adminSendRev.success).toBe(true);

    const v1 = state.jobOffers.find((o) => o.id === "offer-v1");
    const v2 = state.jobOffers.find((o) => o.id === revId);
    expect(v1?.status).toBe("WITHDRAWN");
    expect(v1?.is_active).toBe(false);
    expect(v2?.status).toBe("SENT");
    expect(v2?.is_active).toBe(true);
    expect(v2?.expires_at).toBeTruthy();
  });
});
