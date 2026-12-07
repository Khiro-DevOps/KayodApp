import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = {
  title: "Offer Blueprint",
};
import PageContainer from "@/components/ui/page-container";
import OfferDraftForm, {
  type OfferDraftRecord,
} from "@/components/job-offer/OfferDraftForm";
import { requireHrPermission } from "@/lib/rbac/server";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  computeCompensationTotals,
  parseCompensationPackage,
} from "@/lib/compensation-package";
import {
  normalizeCompanyPolicies,
  normalizeRolePolicies,
} from "@/lib/job-offer-contract-pdf";
import {
  clampWorkDaysPerWeek,
  normalizeRestDaysPolicy,
  normalizeScheduleType,
  normalizeShiftRotationPattern,
  normalizeShortWorkDays,
} from "@/lib/schedule-policy";

export default async function JobOfferBlueprintPage({
  params,
}: {
  params: Promise<{ jobId: string }>;
}) {
  const { jobId } = await params;
  const ctx = await requireHrPermission("offers:draft");
  const admin = getAdminClient();

  const { data: jobPosting, error } = await admin
    .from("job_postings")
    .select("*")
    .eq("id", jobId)
    .maybeSingle<Record<string, unknown>>();

  if (error || !jobPosting) {
    notFound();
  }

  const tenantId =
    (jobPosting.tenant_id as string | null) ?? ctx.tenant_id ?? null;

  const [{ data: branchRows }, { data: tenantRow }] = await Promise.all([
    tenantId
      ? admin
          .from("office_branches")
          .select("id, name, address")
          .eq("tenant_id", tenantId)
          .order("name")
      : Promise.resolve({ data: null }),
    tenantId
      ? admin
          .from("tenants")
          .select("name, company_policies")
          .eq("id", tenantId)
          .maybeSingle<{ name?: string | null; company_policies?: unknown }>()
      : Promise.resolve({ data: null }),
  ]);

  const offerSettings = ((jobPosting.offer_letter_settings ?? {}) ||
    {}) as Record<string, unknown>;
  const baseSalary =
    Number(offerSettings.phMonthlyBasicSalary || jobPosting.salary_min || 0) ||
    0;
  const compPkg = parseCompensationPackage(
    offerSettings.compensation_package,
    offerSettings
  );
  const compTotals = computeCompensationTotals(compPkg, baseSalary);
  const monthlyAllowance =
    compTotals.monthlyAllowancesTotal > 0
      ? compTotals.monthlyAllowancesTotal
      : Math.max(
          0,
          Number(
            offerSettings.monthly_allowance ??
              offerSettings.phMonthlyAllowance ??
              0
          ) || 0
        );
  const attendanceIncentive =
    compTotals.attendanceIncentiveAmount > 0
      ? compTotals.attendanceIncentiveAmount
      : Math.max(
          0,
          Number(
            offerSettings.attendance_incentive ??
              offerSettings.phAttendanceIncentive ??
              0
          ) || 0
        );

  const scheduleType = normalizeScheduleType(
    offerSettings.schedule_type ?? jobPosting.schedule_type
  );
  const shiftStart =
    (typeof jobPosting.shift_start === "string" && jobPosting.shift_start) ||
    (typeof offerSettings.shift_start === "string" &&
      offerSettings.shift_start) ||
    "08:00";
  const shiftEnd =
    (typeof jobPosting.shift_end === "string" && jobPosting.shift_end) ||
    (typeof offerSettings.shift_end === "string" && offerSettings.shift_end) ||
    "17:00";
  const rawWorkDays = normalizeShortWorkDays(
    Array.isArray(jobPosting.work_days) && jobPosting.work_days.length > 0
      ? jobPosting.work_days
      : offerSettings.work_days
  );
  const workDays =
    rawWorkDays.length > 0 ? rawWorkDays : ["Mon", "Tue", "Wed", "Thu", "Fri"];
  const workDaysPerWeek = clampWorkDaysPerWeek(
    offerSettings.work_days_per_week,
    workDays.length
  );
  const restDaysPolicy = normalizeRestDaysPolicy(
    offerSettings.rest_days_policy ?? jobPosting.rest_days_type,
    scheduleType
  );
  const shiftRotationPattern = normalizeShiftRotationPattern(
    offerSettings.shift_rotation_pattern,
    scheduleType
  );

  const initialBlueprintOffer: OfferDraftRecord = {
    id: `blueprint-${jobId}`,
    application_id: "",
    job_id: jobId,
    status: "BLUEPRINT",
    salary: baseSalary,
    start_date:
      (typeof offerSettings.expected_start_date === "string" &&
        offerSettings.expected_start_date) ||
      (typeof offerSettings.phStartDate === "string" &&
        offerSettings.phStartDate) ||
      null,
    work_setup:
      (jobPosting.work_setup as string | null) ??
      (jobPosting.work_mode as string | null) ??
      "onsite",
    work_mode:
      (jobPosting.work_mode as string | null) ??
      (jobPosting.work_setup as string | null) ??
      "onsite",
    work_location_id:
      (jobPosting.work_location_id as string | null) ??
      (typeof offerSettings.work_location_id === "string"
        ? offerSettings.work_location_id
        : null),
    department:
      (typeof offerSettings.department === "string" &&
        offerSettings.department) ||
      (typeof offerSettings.phDepartment === "string" &&
        offerSettings.phDepartment) ||
      null,
    probation_days:
      Number(
        offerSettings.probation_days ??
          offerSettings.phProbationPeriodDays ??
          180
      ) || 180,
    shift_start: shiftStart,
    shift_end: shiftEnd,
    work_days: workDays,
    financial_package: {
      offered_salary: baseSalary,
      monthly_allowance: monthlyAllowance,
      attendance_incentive: attendanceIncentive,
      performance_bonus: compTotals.performanceBonusAmount,
      compensation_package: compPkg,
    },
    job_metadata: {
      company_name: tenantRow?.name ?? null,
      benefits:
        compTotals.selectedBenefitLabels.length > 0
          ? compTotals.selectedBenefitLabels
          : offerSettings.selectedBenefits ?? null,
      monthly_allowance: monthlyAllowance,
      attendance_incentive: attendanceIncentive,
      performance_bonus: compTotals.performanceBonusAmount,
      compensation_package: compPkg,
      schedule_type: scheduleType,
      work_days_per_week: workDaysPerWeek,
      rest_days_policy: restDaysPolicy,
      shift_rotation_pattern: shiftRotationPattern,
      shift_start: shiftStart,
      shift_end: shiftEnd,
      work_days: workDays,
      offer_notes:
        typeof offerSettings.offer_notes === "string"
          ? offerSettings.offer_notes
          : null,
      company_policies_snapshot: normalizeCompanyPolicies(
        tenantRow?.company_policies
      ),
      role_policies_snapshot: normalizeRolePolicies(
        jobPosting.role_policies ?? offerSettings.role_policies
      ),
    },
  };

  return (
    <PageContainer>
      <OfferDraftForm
        mode="blueprint"
        applicationId=""
        jobId={jobId}
        candidateName="[Role Standard Blueprint]"
        jobTitle={String(jobPosting.title ?? "Job Offer Blueprint")}
        initialOffer={initialBlueprintOffer}
        branches={branchRows ?? []}
        defaultWorkSetup={
          (jobPosting.work_setup as string | null) ??
          (jobPosting.work_mode as string | null) ??
          "onsite"
        }
        defaultWorkLocationId={
          (jobPosting.work_location_id as string | null) ?? null
        }
      />
    </PageContainer>
  );
}
