import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Applicants",
};
import { getAdminClient } from "@/lib/supabase/admin";
import { requireHrPermission } from "@/lib/rbac/server";
import { enforceOfferExpirationIfLapsed } from "@/app/actions/offers";
import { resolveOfferExpiresAt } from "@/lib/offer-expiration";
import { ApplicationsHubClient } from "./applications-client";
import type { ApplicationHubCard } from "./applications-kanban-board";
import { getHrJobScope, getTenantTeamNamesMap, resolveOwnerName } from "@/lib/hr-job-scope";
import { getRequiredRequirements } from "@/lib/onboarding-progress";
import { computeAndStoreApplicationMatch } from "@/lib/match-scoring";

function normalizeName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function deriveNamesFromUser(user: {
  email?: string | null;
  user_metadata?: unknown;
  raw_user_meta_data?: unknown;
}): { firstName: string; lastName: string } {
  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const rawMetadata = (user.raw_user_meta_data ?? {}) as Record<string, unknown>;

  const firstName = normalizeName(metadata.first_name ?? rawMetadata.first_name);
  const lastName = normalizeName(metadata.last_name ?? rawMetadata.last_name);
  if (firstName || lastName) {
    return { firstName, lastName };
  }

  const fullName = normalizeName(metadata.full_name ?? rawMetadata.full_name ?? metadata.name ?? rawMetadata.name);
  if (fullName) {
    const [first, ...rest] = fullName.split(/\s+/);
    return {
      firstName: first ?? "",
      lastName: rest.join(" "),
    };
  }

  const handleFallback = normalizeName((user.email ?? "").split("@")[0]).replace(/[._-]+/g, " ").trim();
  return {
    firstName: handleFallback || "User",
    lastName: "",
  };
}

export default async function HRApplicantsHubPage({
  searchParams,
}: {
  searchParams?: Promise<{ scope?: string; job?: string }>;
}) {
  const resolvedParams = searchParams ? await searchParams : {};
  const initialScope: "mine" | "all" =
    resolvedParams?.scope === "all" ? "all" : "mine";
  const initialJobParam =
    typeof resolvedParams?.job === "string" ? resolvedParams.job.trim() : "";

  const ctx = await requireHrPermission("ats:view");
  const supabase = await createClient();
  const user = { id: ctx.id };

  const admin = getAdminClient();
  const jobScope = await getHrJobScope(admin, user.id);
  const tenantId = jobScope.tenantId;
  const teamNamesMap = await getTenantTeamNamesMap(supabase, tenantId);

  // ── Fetch job postings scoped to the HR user's tenant ────────────────────────
  // Allow both published and unpublished (HR should see their own drafts too).
  const jobQuery = admin
    .from("job_postings")
    .select("id, title, created_by, created_at")
    .or(jobScope.filter)
    .order("created_at", { ascending: false });
  const { data: jobs, error: jobsError } = await jobQuery;
  const rawJobs = (jobs ?? []) as Array<{
    id: string;
    title: string;
    created_by?: string | null;
    created_at?: string | null;
  }>;
  const missingCreatorIds = Array.from(
    new Set(
      rawJobs
        .map((j) => j.created_by)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
        .filter((id) => !teamNamesMap[id])
    )
  );
  if (missingCreatorIds.length > 0) {
    const { data: missingProfiles } = await admin
      .from("profiles")
      .select("id, first_name, last_name, email")
      .in("id", missingCreatorIds);
    for (const row of missingProfiles ?? []) {
      const first = (row.first_name ?? "").trim();
      const last = (row.last_name ?? "").trim();
      const emailFallback = (row.email ?? "").split("@")[0]?.trim() || "";
      const full = [first, last].filter(Boolean).join(" ").trim() || emailFallback;
      if (row.id && full) {
        teamNamesMap[row.id] = {
          id: row.id,
          firstName: first || full,
          lastName: last,
          fullName: full,
        };
      }
    }
  }
  const activeJobs = rawJobs.map((j) => ({
    id: j.id,
    title: j.title,
    created_by: j.created_by ?? null,
    ownerFirstName: resolveOwnerName(teamNamesMap, j.created_by, "first"),
    ownerFullName: resolveOwnerName(teamNamesMap, j.created_by, "full"),
  }));
  const tenantJobIds = activeJobs.map((j) => j.id);

  if (jobsError) {
    console.error("Applicants jobs fetch error:", jobsError);
  }
  if (process.env.DEBUG_APPLICANTS === "1") {
    console.log("[applicants-debug] tenant id used", tenantId);
    console.log("[applicants-debug] number of jobs returned", activeJobs.length);
  }

  // ── Fetch job_applications for the tenant's jobs ─────────────────────────────
  // Uses admin client scoped to tenantJobIds so RLS on job_applications / profiles
  // never hides newly submitted candidate applications.
  let applications: ApplicationHubCard[] = [];

  if (tenantJobIds.length > 0) {
    const { data: rawApps, error: applicationsError } = await admin
      .from("job_applications")
      .select(`
        id,
        job_id,
        applicant_id,
        resume_id,
        status,
        cover_letter,
        match_score,
        hr_notes,
        rejection_reason,
        created_at,
        updated_at,
        candidate:profiles ( id, first_name, last_name, email, phone, avatar_url, city, country ),
        job:job_postings ( id, title, location, tenant_id )
      `)
      .in("job_id", tenantJobIds)
      .order("created_at", { ascending: false });

    if (applicationsError) {
      console.error("Applicants applications fetch error:", applicationsError);
    }

    if (process.env.DEBUG_APPLICANTS === "1") {
      console.log("[applicants-debug] number of job_applications returned before mapping", rawApps?.length ?? 0);
      console.log("[applicants-debug] application status values", (rawApps ?? []).map((app) => app.status));
    }

    // Map to ApplicationHubCard — use created_at as submitted_at
    const mapped = (rawApps ?? []).map((app: Record<string, unknown>): ApplicationHubCard => ({
      id: String(app.id ?? ""),
      job_id: String(app.job_id ?? ""),
      applicant_id: typeof app.applicant_id === "string" ? app.applicant_id : undefined,
      resume_id: typeof app.resume_id === "string" ? app.resume_id : "",
      status: typeof app.status === "string" ? app.status : "applied",
      cover_letter: typeof app.cover_letter === "string" ? app.cover_letter : null,
      match_score: typeof app.match_score === "number" ? app.match_score : null,
      hr_notes: typeof app.hr_notes === "string" ? app.hr_notes : null,
      rejection_reason: typeof app.rejection_reason === "string" ? app.rejection_reason : null,
      submitted_at: typeof app.created_at === "string" ? app.created_at : new Date().toISOString(),
      updated_at: typeof app.updated_at === "string" ? app.updated_at : new Date().toISOString(),
      candidate: (app.candidate as ApplicationHubCard["candidate"]) ?? null,
      job: (app.job as ApplicationHubCard["job"]) ?? null,
    }));

    applications = mapped;

    const appIds = applications.map((a) => a.id).filter(Boolean);
    if (appIds.length > 0) {
      const { data: offerRows } = await admin
        .from("job_offers")
        .select(
          "id, application_id, status, expires_at, candidate_signed_at, hr_countersigned_at, job_metadata, is_active, updated_at"
        )
        .in("application_id", appIds)
        .order("is_active", { ascending: false })
        .order("updated_at", { ascending: false });

      const offerByAppId = new Map<
        string,
        {
          id: string;
          status: string;
          expiresAt: string | null;
          candidateSignedAt: string | null;
          hrCountersignedAt: string | null;
        }
      >();
      for (const row of offerRows ?? []) {
        const r = row as Record<string, unknown>;
        const appId = typeof r.application_id === "string" ? r.application_id : null;
        if (!appId || offerByAppId.has(appId)) continue;
        await enforceOfferExpirationIfLapsed(r, admin);
        const status = typeof r.status === "string" ? r.status : "";
        const meta =
          r.job_metadata && typeof r.job_metadata === "object"
            ? (r.job_metadata as Record<string, unknown>)
            : null;
        const expiresAt = resolveOfferExpiresAt({
          expires_at: typeof r.expires_at === "string" ? r.expires_at : null,
          job_metadata: meta,
        });
        const candidateSignedAt =
          (typeof r.candidate_signed_at === "string" ? r.candidate_signed_at : null) ??
          (typeof meta?.candidate_signed_at === "string" ? meta.candidate_signed_at : null);
        const hrCountersignedAt =
          (typeof r.hr_countersigned_at === "string" ? r.hr_countersigned_at : null) ??
          (typeof meta?.hr_countersigned_at === "string" ? meta.hr_countersigned_at : null);
        if (status) {
          offerByAppId.set(appId, {
            id: String(r.id ?? ""),
            status,
            expiresAt,
            candidateSignedAt,
            hrCountersignedAt,
          });
        }
      }
      for (const app of applications) {
        const info = offerByAppId.get(app.id);
        app.offer_status = info?.status ?? null;
        (app as unknown as { offer_id?: string | null }).offer_id = info?.id ?? null;
        (app as unknown as { offer_expires_at?: string | null }).offer_expires_at =
          info?.expiresAt ?? null;
        (app as unknown as { offer_candidate_signed_at?: string | null }).offer_candidate_signed_at =
          info?.candidateSignedAt ?? null;
        (app as unknown as { offer_hr_countersigned_at?: string | null }).offer_hr_countersigned_at =
          info?.hrCountersignedAt ?? null;
      }
    }

    // Attach onboarding document progress for Hired candidates
    const hiredApps = applications.filter(
      (a) => a.status === "hired" || a.status === "hire_confirmed"
    );
    if (hiredApps.length > 0) {
      const hiredProfileIds = Array.from(
        new Set(
          hiredApps
            .map((a) => {
              const cand = Array.isArray(a.candidate) ? a.candidate[0] : a.candidate;
              return a.applicant_id ?? cand?.id ?? null;
            })
            .filter(Boolean)
        )
      ) as string[];

      if (hiredProfileIds.length > 0) {
        let empQuery = admin
          .from("employees")
          .select("id, profile_id")
          .in("profile_id", hiredProfileIds);
        if (tenantId) {
          empQuery = empQuery.eq("tenant_id", tenantId);
        }
        const { data: empRows } = await empQuery;
        const empByProfileId = new Map<string, string>();
        for (const emp of empRows ?? []) {
          if (emp.profile_id && emp.id) {
            empByProfileId.set(emp.profile_id, emp.id);
          }
        }

        const effectiveTenant = tenantId || "00000000-0000-0000-0000-000000000001";
        let { data: reqRows } = await admin
          .from("onboarding_document_requirements")
          .select("id, is_required")
          .eq("tenant_id", effectiveTenant);

        if ((!reqRows || reqRows.length === 0) && effectiveTenant !== "00000000-0000-0000-0000-000000000001") {
          const fallbackRes = await admin
            .from("onboarding_document_requirements")
            .select("id, is_required")
            .eq("tenant_id", "00000000-0000-0000-0000-000000000001");
          reqRows = fallbackRes.data;
        }

        const targetReqIds = new Set(
          getRequiredRequirements(reqRows ?? []).map((r) => r.id)
        );

        const empIds = Array.from(new Set(Array.from(empByProfileId.values())));
        const approvedByEmpId = new Map<string, Set<string>>();

        if (empIds.length > 0 && targetReqIds.size > 0) {
          const { data: docRows } = await admin
            .from("employee_onboarding_documents")
            .select("employee_id, requirement_id, status")
            .in("employee_id", empIds)
            .eq("status", "approved");

          for (const d of docRows ?? []) {
            if (!d.employee_id || !d.requirement_id || !targetReqIds.has(d.requirement_id)) {
              continue;
            }
            if (!approvedByEmpId.has(d.employee_id)) {
              approvedByEmpId.set(d.employee_id, new Set());
            }
            approvedByEmpId.get(d.employee_id)!.add(d.requirement_id);
          }
        }

        for (const app of hiredApps) {
          const cand = Array.isArray(app.candidate) ? app.candidate[0] : app.candidate;
          const profileId = app.applicant_id ?? cand?.id ?? null;
          const empId = app.employee_id ?? (profileId ? empByProfileId.get(profileId) ?? null : null);
          if (empId) {
            app.employee_id = empId;
            app.onboarding_approved_count = approvedByEmpId.get(empId)?.size ?? 0;
            app.onboarding_total_count = targetReqIds.size;
          }
        }
      }
    }

    // Auto-compute any unscored applications using canonical scoring engine
    const unscoredApps = applications.filter((a) => a.match_score === null || Number(a.match_score) === 0);
    if (unscoredApps.length > 0) {
      await Promise.all(
        unscoredApps.map(async (app) => {
          try {
            const res = await computeAndStoreApplicationMatch(app.id, true);
            if (res.success && typeof res.score === "number") {
              app.match_score = res.score;
            }
          } catch {
            // Non-blocking
          }
        })
      );
    }

    if (process.env.DEBUG_APPLICANTS === "1") {
      console.log("[applicants-debug] number after stage mapping", applications.length);
      console.log("[applicants-debug] rows dropped by mapping", []);
    }

    // ── Repair candidate profile names if missing (best-effort) ──────────────
    try {
      const admin = getAdminClient();
      const uniqueApplicantIds = Array.from(
        new Set(applications.map((a) => {
          const c = Array.isArray(a.candidate) ? a.candidate[0] : a.candidate;
          return c?.id ?? null;
        }).filter(Boolean))
      ) as string[];

      for (const applicantId of uniqueApplicantIds) {
        const { data: authData } = await admin.auth.admin.getUserById(applicantId);
        const authUser = authData?.user;
        if (!authUser) continue;

        const { firstName, lastName } = deriveNamesFromUser(authUser);
        if (!firstName && !lastName) continue;

        let needsUpdate = false;
        for (const app of applications) {
          const p = Array.isArray(app.candidate) ? app.candidate[0] : app.candidate;
          if (!p || p.id !== applicantId) continue;
          if (normalizeName(p.first_name) !== firstName || normalizeName(p.last_name) !== lastName) {
            needsUpdate = true;
            p.first_name = firstName;
            p.last_name = lastName;
          }
        }

        if (needsUpdate) {
          await admin
            .from("profiles")
            .update({ first_name: firstName, last_name: lastName })
            .eq("id", applicantId);
        }
      }
    } catch {
      // Non-blocking
    }
  } else if (process.env.DEBUG_APPLICANTS === "1") {
    console.log("[applicants-debug] number of job_applications returned before mapping", 0);
    console.log("[applicants-debug] number after stage mapping", 0);
    console.log("[applicants-debug] rows dropped by mapping", []);
  }

  let hasHrSignatureOnFile = false;
  let companyName = "Company";
  if (tenantId) {
    const { data: tNameRow } = await admin
      .from("tenants")
      .select("name")
      .eq("id", tenantId)
      .maybeSingle<{ name?: string | null }>();
    companyName = tNameRow?.name?.trim() || companyName;
  }
  const currentUserName =
    teamNamesMap[user.id]?.fullName ||
    (await admin
      .from("profiles")
      .select("first_name, last_name")
      .eq("id", user.id)
      .maybeSingle<{ first_name?: string | null; last_name?: string | null }>()
      .then(({ data }) =>
        [data?.first_name, data?.last_name].filter(Boolean).join(" ").trim()
      )) ||
    "HR Team";
  if (tenantId) {
    const { data: tSig } = await admin
      .from("tenants")
      .select("default_hr_signatory_signature_path, company_policies")
      .eq("id", tenantId)
      .maybeSingle<{
        default_hr_signatory_signature_path?: string | null;
        company_policies?: Record<string, unknown> | null;
      }>();
    hasHrSignatureOnFile = Boolean(
      (typeof tSig?.default_hr_signatory_signature_path === "string" &&
        tSig.default_hr_signatory_signature_path.trim()) ||
        (typeof tSig?.company_policies?.default_hr_signatory_signature_path ===
          "string" &&
          tSig.company_policies.default_hr_signatory_signature_path.trim())
    );
  }

  return (
    <ApplicationsHubClient
      applications={applications}
      activeJobs={activeJobs}
      currentCompanyId={tenantId ?? ""}
      currentUserId={user.id}
      currentUserName={currentUserName}
      companyName={companyName}
      currentHrRole={ctx.hr_role ?? "recruiter"}
      hasHrSignatureOnFile={hasHrSignatureOnFile}
      initialScope={initialScope}
      initialJobId={initialJobParam}
    />
  );
}