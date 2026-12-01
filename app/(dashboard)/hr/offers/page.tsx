import PageContainer from "@/components/ui/page-container";
import { getHrJobScope, getTenantTeamNamesMap, resolveOwnerName } from "@/lib/hr-job-scope";
import {
  isActiveOfferBlueprintJob,
  isJobOwnedByUser,
} from "@/lib/hr-offers-scope";
import { requireHrPermission } from "@/lib/rbac/server";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  computeCompensationTotals,
  parseCompensationPackage,
} from "@/lib/compensation-package";
import {
  DEFAULT_ROLE_CLAUSE_LIBRARY,
  normalizeRoleClauseLibrary,
} from "@/lib/job-offer-contract-pdf";
import {
  buildWorkScheduleSummary,
  clampWorkDaysPerWeek,
  normalizeRestDaysPolicy,
  normalizeScheduleType,
  normalizeShiftRotationPattern,
  normalizeShortWorkDays,
} from "@/lib/schedule-policy";
import {
  enforceOfferExpirationIfLapsed,
} from "@/app/actions/offers";
import { resolveOfferExpiresAt } from "@/lib/offer-expiration";
import HROffersListClient, {
  type HRJobOfferBlueprintItem,
  type HROfferJobOption,
  type HROfferListItem,
  type OfferDirectoryStatus,
} from "./hr-offers-list-client";

type Relation<T> = T | T[] | null | undefined;

interface JoinedProfile {
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
}

interface JoinedJobPosting {
  id: string;
  title?: string | null;
  department_id?: string | null;
  location?: string | null;
  currency?: string | null;
  tenant_id?: string | null;
  created_by?: string | null;
  posted_by?: string | null;
  recruiter_id?: string | null;
  hiring_manager_id?: string | null;
}

interface JoinedJobApplication {
  id: string;
  status?: string | null;
  applicant_id?: string | null;
  job_id?: string | null;
  profiles?: Relation<JoinedProfile>;
  job_postings?: Relation<JoinedJobPosting>;
}

interface RawOfferRow {
  id: string;
  application_id: string;
  job_id?: string | null;
  hr_id?: string | null;
  created_by?: string | null;
  status?: string | null;
  approval_status?: string | null;
  job_metadata?: Record<string, unknown> | null;
  docuseal_submission_id?: string | null;
  salary?: number | null;
  start_date?: string | null;
  work_setup?: string | null;
  work_mode?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  job_applications?: Relation<JoinedJobApplication>;
}

function toSingle<T>(value: Relation<T>): T | null {
  if (!value) {
    return null;
  }
  return Array.isArray(value) ? value[0] ?? null : value;
}

function resolveOfferCategory(
  offerStatus: string,
  applicationStatus: string,
  hasPendingNegotiations: boolean,
  approvalStatus?: string | null
): OfferDirectoryStatus {
  const normalizedOffer = String(offerStatus ?? "").trim().toUpperCase();
  const normalizedApp = String(applicationStatus ?? "").trim().toLowerCase();
  const normalizedApproval = String(approvalStatus ?? "").trim().toLowerCase();

  if (
    normalizedOffer === "FULLY_SIGNED" ||
    normalizedOffer === "ACCEPTED" ||
    normalizedOffer === "SIGNED" ||
    normalizedOffer === "HIRED" ||
    normalizedOffer === "HIRE_CONFIRMED" ||
    normalizedApp === "hired"
  ) {
    return "Hired";
  }

  if (normalizedOffer === "CANDIDATE_SIGNED") {
    return "Candidate Signed";
  }

  if (normalizedOffer === "EXPIRED") {
    return "Expired";
  }

  if (
    normalizedOffer === "DECLINED" ||
    normalizedOffer === "WITHDRAWN" ||
    normalizedApp === "rejected"
  ) {
    return "Declined";
  }

  if (
    normalizedOffer === "NEGOTIATING" ||
    normalizedOffer === "NEGOTIATION" ||
    normalizedOffer === "NEGOTIATION_PENDING" ||
    normalizedApp === "negotiating" ||
    hasPendingNegotiations
  ) {
    return "Negotiating";
  }

  if (
    normalizedOffer === "PENDING_APPROVAL" ||
    normalizedApproval === "pending_approval"
  ) {
    return "Pending Approval";
  }

  if (normalizedOffer === "DRAFT") {
    return "Draft";
  }

  return "Sent";
}

export default async function HROffersDirectoryPage({
  searchParams,
}: {
  searchParams?: Promise<{ scope?: string }>;
}) {
  const resolvedParams = searchParams ? await searchParams : {};
  const initialScope: "mine" | "all" =
    resolvedParams?.scope === "mine" ? "mine" : "all";

  const ctx = await requireHrPermission("offers:draft");
  const user = { id: ctx.id };

  const admin = getAdminClient();
  const jobScope = await getHrJobScope(admin, user.id);
  const tenantId = jobScope.tenantId ?? ctx.tenant_id ?? null;
  const teamNamesMap = await getTenantTeamNamesMap(admin, tenantId);
  const tenantMemberIds = new Set<string>([
    user.id,
    ...Object.keys(teamNamesMap),
  ]);
  const tenantMemberIdList = Array.from(tenantMemberIds).filter(Boolean);

  // 1. Fetch all tenant/user job postings first using select("*") so optional columns never break PostgREST
  let jobsQuery = admin
    .from("job_postings")
    .select("*")
    .order("updated_at", { ascending: false });

  if (tenantId && tenantMemberIdList.length > 0) {
    jobsQuery = jobsQuery.or(
      `tenant_id.eq.${tenantId},created_by.in.(${tenantMemberIdList.join(",")})`
    );
  } else if (tenantId) {
    jobsQuery = jobsQuery.or(`tenant_id.eq.${tenantId},created_by.eq.${user.id}`);
  } else {
    jobsQuery = jobsQuery.eq("created_by", user.id);
  }

  const [{ data: rawJobs, error: jobsError }, { data: tenantRow }] = await Promise.all([
    jobsQuery,
    tenantId
      ? admin
          .from("tenants")
          .select("role_clause_library, default_hr_signatory_signature_path, company_policies")
          .eq("id", tenantId)
          .maybeSingle<{
            role_clause_library?: unknown;
            default_hr_signatory_signature_path?: string | null;
            company_policies?: Record<string, unknown> | null;
          }>()
      : Promise.resolve({ data: null }),
  ]);

  if (jobsError) {
    console.error("[HR Offers] job_postings query error:", jobsError.message);
  }

  const allScopedJobs = (rawJobs ?? []) as Array<Record<string, unknown>>;
  const scopedJobById = new Map<string, Record<string, unknown>>();
  for (const job of allScopedJobs) {
    if (job?.id) {
      scopedJobById.set(String(job.id), job);
    }
  }
  const allTenantJobIds = Array.from(scopedJobById.keys());

  // 2. Fetch job_offers using select("*") and scope in JS via tenant_id, job_id, application.job_id, and owner
  const { data: baseOffers, error: offersErr } = await admin
    .from("job_offers")
    .select("*")
    .order("updated_at", { ascending: false });

  if (offersErr) {
    console.error("[HR Offers] job_offers query error:", offersErr.message);
  }

  // Deduplicate by application_id: prefer is_active === true, otherwise keep the most recent offer per application
  const offerByAppMap = new Map<string, Record<string, unknown>>();
  for (const row of baseOffers ?? []) {
    const appId = typeof row.application_id === "string" ? row.application_id : String(row.id ?? "");
    const existing = offerByAppMap.get(appId);
    if (!existing) {
      offerByAppMap.set(appId, row);
      continue;
    }
    const existingActive = (existing as { is_active?: boolean | null }).is_active === true;
    const rowActive = (row as { is_active?: boolean | null }).is_active === true;
    if (!existingActive && rowActive) {
      offerByAppMap.set(appId, row);
    }
  }
  const offerRowsList = Array.from(offerByAppMap.values());

  // Enforce real-time expiration on any lapsed SENT/NEGOTIATION offers
  await Promise.all(
    offerRowsList.map((row) => enforceOfferExpirationIfLapsed(row, admin))
  );

  const appIds = Array.from(
    new Set(
      offerRowsList
        .map((r) => (typeof r.application_id === "string" ? r.application_id : ""))
        .filter(Boolean)
    )
  );

  const appById = new Map<string, JoinedJobApplication>();
  const profileById = new Map<string, JoinedProfile>();
  if (appIds.length > 0) {
    const { data: appRows } = await admin
      .from("job_applications")
      .select("id, status, applicant_id, job_id")
      .in("id", appIds);

    const applicantIds = Array.from(
      new Set(
        (appRows ?? [])
          .map((a) => (typeof a.applicant_id === "string" ? a.applicant_id : ""))
          .filter(Boolean)
      )
    );

    if (applicantIds.length > 0) {
      const { data: profRows } = await admin
        .from("profiles")
        .select("id, first_name, last_name, email")
        .in("id", applicantIds);
      for (const p of profRows ?? []) {
        if (p?.id) {
          profileById.set(String(p.id), p);
        }
      }
    }

    for (const a of appRows ?? []) {
      if (a?.id) {
        const prof = a.applicant_id ? profileById.get(String(a.applicant_id)) : undefined;
        appById.set(String(a.id), {
          id: String(a.id),
          status: a.status as string | null,
          applicant_id: a.applicant_id as string | null,
          job_id: a.job_id as string | null,
          profiles: prof ?? null,
        });
      }
    }
  }

  const rawOffers: RawOfferRow[] = offerRowsList.map((row) => {
    const appId = String(row.application_id ?? "");
    const app = appById.get(appId) ?? null;
    const jobId = String(app?.job_id ?? row.job_id ?? "");
    const job = jobId ? (scopedJobById.get(jobId) as JoinedJobPosting | undefined) ?? null : null;
    return {
      ...(row as unknown as RawOfferRow),
      job_applications: app
        ? {
            ...app,
            job_postings: job,
          }
        : null,
    };
  });
  const activeJobs = allScopedJobs.filter((job) =>
    isActiveOfferBlueprintJob({
      status: job.status as string | null,
      is_active: job.is_active as boolean | null,
      is_published: job.is_published as boolean | null,
    })
  );

  const scopedOffers = rawOffers.filter((offer) => {
    const app = toSingle(offer.job_applications);
    const joinedJob = toSingle(app?.job_postings);
    const fallbackJobId = String(joinedJob?.id ?? app?.job_id ?? offer.job_id ?? "");
    const scopedJob = fallbackJobId ? scopedJobById.get(fallbackJobId) : undefined;
    const job = joinedJob ?? (scopedJob as JoinedJobPosting | undefined) ?? null;

    if (
      isJobOwnedByUser(job, user.id) ||
      offer.created_by === user.id ||
      offer.hr_id === user.id ||
      (offer.created_by && tenantMemberIds.has(offer.created_by)) ||
      (offer.hr_id && tenantMemberIds.has(offer.hr_id)) ||
      (job?.created_by && tenantMemberIds.has(job.created_by))
    ) {
      return true;
    }
    if (
      tenantId &&
      ((offer as { tenant_id?: string | null }).tenant_id === tenantId ||
        job?.tenant_id === tenantId ||
        Boolean(scopedJob))
    ) {
      return true;
    }
    return false;
  });

  const applicationIds = Array.from(
    new Set(scopedOffers.map((offer) => offer.application_id).filter(Boolean))
  );

  const negotiationsByApplication = new Map<
    string,
    { total: number; pending: number }
  >();

  if (applicationIds.length > 0) {
    const { data: negotiationRows } = await admin
      .from("job_offer_negotiations")
      .select("id, application_id, status")
      .in("application_id", applicationIds);

    for (const row of negotiationRows ?? []) {
      const appId = String(row.application_id ?? "");
      if (!appId) continue;
      const current = negotiationsByApplication.get(appId) ?? { total: 0, pending: 0 };
      current.total += 1;
      if (String(row.status ?? "").toLowerCase() === "pending") {
        current.pending += 1;
      }
      negotiationsByApplication.set(appId, current);
    }
  }

  const distinctJobsMap = new Map<string, HROfferJobOption>();

  const mappedOffers: HROfferListItem[] = scopedOffers.map((offer) => {
    const app = toSingle(offer.job_applications);
    const candidate = toSingle(app?.profiles);
    const joinedJob = toSingle(app?.job_postings);
    const jobId = joinedJob?.id ?? app?.job_id ?? offer.job_id ?? "";
    const scopedJob = jobId ? scopedJobById.get(String(jobId)) : undefined;
    const job = joinedJob ?? (scopedJob as JoinedJobPosting | undefined) ?? null;

    const jobTitle = job?.title?.trim() || "Job Offer";

    if (jobId && !distinctJobsMap.has(jobId)) {
      distinctJobsMap.set(jobId, { id: jobId, title: jobTitle });
    }

    const candidateName =
      [candidate?.first_name?.trim(), candidate?.last_name?.trim()]
        .filter(Boolean)
        .join(" ")
        .trim() || "Candidate";
    const candidateEmail = candidate?.email?.trim() || "";
    const rawOfferStatus = String(offer.status ?? "DRAFT");
    const rawApplicationStatus = String(app?.status ?? "");
    const negCounts = negotiationsByApplication.get(offer.application_id) ?? {
      total: 0,
      pending: 0,
    };

    const rawApprovalStatus =
      offer.approval_status ??
      (typeof offer.job_metadata?.approval_status === "string"
        ? offer.job_metadata.approval_status
        : null);

    const normalizedCategory = resolveOfferCategory(
      rawOfferStatus,
      rawApplicationStatus,
      negCounts.pending > 0,
      rawApprovalStatus
    );

    const isRecruiterLockedSalary =
      ctx.hr_role === "recruiter" &&
      !ctx.is_tenant_owner &&
      (normalizedCategory === "Candidate Signed" ||
        normalizedCategory === "Hired");

    return {
      id: offer.id,
      applicationId: offer.application_id,
      jobId,
      jobTitle,
      jobCreatedBy: job?.created_by ?? offer.created_by ?? offer.hr_id ?? null,
      jobPostedBy: (scopedJob?.posted_by as string | null) ?? job?.posted_by ?? null,
      jobRecruiterId: (scopedJob?.recruiter_id as string | null) ?? job?.recruiter_id ?? null,
      jobHiringManagerId:
        (scopedJob?.hiring_manager_id as string | null) ?? job?.hiring_manager_id ?? null,
      offerCreatedBy: offer.created_by ?? null,
      offerHrId: offer.hr_id ?? null,
      ownerName: resolveOwnerName(teamNamesMap, job?.created_by ?? offer.created_by ?? offer.hr_id, "full"),
      candidateName,
      candidateEmail,
      rawOfferStatus,
      rawApplicationStatus,
      normalizedCategory,
      approvalStatus: rawApprovalStatus,
      salaryLocked: isRecruiterLockedSalary,
      pendingNegotiationsCount: negCounts.pending,
      totalNegotiationsCount: negCounts.total,
      salary: isRecruiterLockedSalary ? null : offer.salary != null ? Number(offer.salary) : null,
      currency: job?.currency?.trim() || "PHP",
      startDate: offer.start_date ?? null,
      expiresAt: resolveOfferExpiresAt({
        expires_at: (offer as unknown as { expires_at?: string | null }).expires_at ?? null,
        job_metadata: offer.job_metadata ?? null,
      }),
      candidateSignedAt:
        ((offer as unknown as { candidate_signed_at?: string | null }).candidate_signed_at ??
          (typeof offer.job_metadata?.candidate_signed_at === "string"
            ? offer.job_metadata.candidate_signed_at
            : null)) ||
        null,
      hrCountersignedAt:
        ((offer as unknown as { hr_countersigned_at?: string | null }).hr_countersigned_at ??
          (typeof offer.job_metadata?.hr_countersigned_at === "string"
            ? offer.job_metadata.hr_countersigned_at
            : null)) ||
        null,
      workSetup: offer.work_setup ?? offer.work_mode ?? null,
      updatedAt: offer.updated_at ?? offer.created_at ?? new Date().toISOString(),
    };
  });

  const roleClauseLibrary = normalizeRoleClauseLibrary(
    tenantRow?.role_clause_library ?? DEFAULT_ROLE_CLAUSE_LIBRARY
  );
  const tagLabelMap = new Map(
    roleClauseLibrary.map((t) => [t.id, t.label] as const)
  );

  const activeJobIds = (activeJobs ?? []).map((j) => String(j.id));

  // Find candidates currently in the 'offer' stage awaiting a non-draft offer
  const nonDraftSentAppIds = new Set(
    mappedOffers
      .filter((o) => o.normalizedCategory !== "Draft")
      .map((o) => o.applicationId)
  );

  const awaitingByJobId = new Map<string, string[]>();
  if (activeJobIds.length > 0) {
    const { data: offerStageApps } = await admin
      .from("job_applications")
      .select("id, job_id, status")
      .in("job_id", activeJobIds)
      .eq("status", "offer");

    for (const appRow of offerStageApps ?? []) {
      const appId = String(appRow.id ?? "");
      const jId = String(appRow.job_id ?? "");
      if (!appId || !jId || nonDraftSentAppIds.has(appId)) continue;
      const list = awaitingByJobId.get(jId) ?? [];
      list.push(appId);
      awaitingByJobId.set(jId, list);
    }
  }

  const blueprints: HRJobOfferBlueprintItem[] = (activeJobs ?? []).map((job) => {
    const settings = ((job.offer_letter_settings ?? {}) || {}) as Record<
      string,
      unknown
    >;
    const basicSalary =
      Number(settings.phMonthlyBasicSalary || job.salary_min || 0) || 0;
    const compPkg = parseCompensationPackage(
      settings.compensation_package,
      settings
    );
    const compTotals = computeCompensationTotals(compPkg, basicSalary);
    const monthlyAllowanceTotal =
      compTotals.monthlyAllowancesTotal > 0
        ? compTotals.monthlyAllowancesTotal
        : Math.max(
            0,
            Number(
              settings.monthly_allowance ?? settings.phMonthlyAllowance ?? 0
            ) || 0
          );

    const scheduleType = normalizeScheduleType(
      settings.schedule_type ?? job.schedule_type
    );
    const shiftStart =
      (typeof job.shift_start === "string" && job.shift_start) ||
      (typeof settings.shift_start === "string" && settings.shift_start) ||
      "08:00";
    const shiftEnd =
      (typeof job.shift_end === "string" && job.shift_end) ||
      (typeof settings.shift_end === "string" && settings.shift_end) ||
      "17:00";
    const rawWorkDays = normalizeShortWorkDays(
      Array.isArray(job.work_days) && job.work_days.length > 0
        ? job.work_days
        : settings.work_days
    );
    const workDays =
      rawWorkDays.length > 0 ? rawWorkDays : ["Mon", "Tue", "Wed", "Thu", "Fri"];
    const workDaysPerWeek = clampWorkDaysPerWeek(
      settings.work_days_per_week,
      workDays.length
    );
    const restDaysPolicy = normalizeRestDaysPolicy(
      settings.rest_days_policy ?? job.rest_days_type,
      scheduleType
    );
    const shiftRotationPattern = normalizeShiftRotationPattern(
      settings.shift_rotation_pattern,
      scheduleType
    );
    const scheduleSummary = buildWorkScheduleSummary({
      scheduleType,
      workDaysPerWeek,
      restDaysPolicy,
      shiftRotationPattern,
      shiftStart,
      shiftEnd,
      workDays,
    });

    const rawTagIds = Array.isArray(job.policy_tag_ids)
      ? (job.policy_tag_ids as string[])
      : Array.isArray(settings.policy_tag_ids)
        ? (settings.policy_tag_ids as string[])
        : [];
    const policyTags = rawTagIds.map((tagId) => ({
      id: tagId,
      label: tagLabelMap.get(tagId) ?? tagId,
    }));

    const jId = String(job.id);
    if (!distinctJobsMap.has(jId)) {
      distinctJobsMap.set(jId, {
        id: jId,
        title: String(job.title ?? "Role"),
      });
    }

    const awaitingIds = awaitingByJobId.get(jId) ?? [];

    return {
      jobId: jId,
      title: String(job.title ?? "Untitled Role"),
      department:
        (typeof settings.department === "string" && settings.department) ||
        (typeof settings.phDepartment === "string" && settings.phDepartment) ||
        "General Operations",
      workSetup: String(job.work_setup ?? job.work_mode ?? "onsite"),
      scheduleSummary,
      basicSalary,
      monthlyAllowanceTotal,
      currency: String(job.currency ?? "PHP"),
      policyTags,
      awaitingApplicationIds: awaitingIds,
      awaitingCount: awaitingIds.length,
      createdBy: (job.created_by as string | null) ?? null,
      postedBy: (job.posted_by as string | null) ?? null,
      recruiterId: (job.recruiter_id as string | null) ?? null,
      hiringManagerId: (job.hiring_manager_id as string | null) ?? null,
      ownerName: resolveOwnerName(
        teamNamesMap,
        (job.created_by as string | null) ?? null,
        "full"
      ),
    };
  });

  const jobOptions = Array.from(distinctJobsMap.values());
  const hasHrSignatureOnFile = Boolean(
    (typeof tenantRow?.default_hr_signatory_signature_path === "string" &&
      tenantRow.default_hr_signatory_signature_path.trim()) ||
      (typeof tenantRow?.company_policies?.default_hr_signatory_signature_path ===
        "string" &&
        tenantRow.company_policies.default_hr_signatory_signature_path.trim())
  );

  return (
    <PageContainer>
      <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4">
        <HROffersListClient
          offers={mappedOffers}
          blueprints={blueprints}
          jobOptions={jobOptions}
          currentUserId={user.id}
          currentHrRole={ctx.hr_role ?? "recruiter"}
          hasHrSignatureOnFile={hasHrSignatureOnFile}
          initialScope={initialScope}
        />
      </div>
    </PageContainer>
  );
}
