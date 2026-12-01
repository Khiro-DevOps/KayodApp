"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  createHydratedOfferDraft,
  declineOfferNegotiationAction,
  getOfferHierarchyContext,
  submitRecruiterOfferRecommendationAction,
  updateOfferDraft,
  sendDraftOffer,
  type RecruiterOfferRecommendation,
} from "@/app/(auth)/actions/offer-actions";
import PhilippineCompensationChecklist from "@/components/jobs/PhilippineCompensationChecklist";
import {
  computeCompensationTotals,
  parseCompensationPackage,
  type PhilippineCompensationPackage,
} from "@/lib/compensation-package";
import {
  filterAndSortSupervisorCandidates,
  formatSupervisorDisplayLabel,
  JOB_LEVEL_LABELS,
  normalizeJobLevel,
  type JobLevel,
  type SupervisorCandidate,
} from "@/lib/workforce-hierarchy";
import {
  buildWorkScheduleSummary,
  clampWorkDaysPerWeek,
  formatRestDaysPolicyLabel,
  formatScheduleTime12h,
  formatScheduleTypeLabel,
  formatShiftRotationPatternLabel,
  normalizeRestDaysPolicy,
  normalizeScheduleType,
  normalizeShiftRotationPattern,
  REST_DAYS_POLICY_OPTIONS,
  SHIFT_ROTATION_PATTERN_OPTIONS,
  type RestDaysPolicy,
  type ScheduleType,
  type ShiftRotationPattern,
} from "@/lib/schedule-policy";
import {
  DEFAULT_PH_COMPANY_POLICIES,
  DEFAULT_ROLE_CLAUSE_LIBRARY,
  DEFAULT_ROLE_POLICIES,
  evaluateOfferApprovalRequirement,
  normalizeCompanyPolicies,
  normalizeRolePolicies,
  normalizeWorkDays,
  validateProbationaryPeriodCap,
  type CompanyPoliciesConfig,
  type RolePoliciesConfig,
  type RolePolicyClauseTag,
} from "@/lib/job-offer-contract-pdf";
import {
  approveAndIssueExceptionOfferAction,
  previewJobOfferBlueprintPdfAction,
  refreshDraftOfferFromJobPostingAction,
  updateJobOfferBlueprintAction,
} from "@/app/actions/offers";
import Link from "next/link";
import { ArrowLeft, Layers, RefreshCw, ShieldCheck, UserCheck } from "lucide-react";
import ContractPdfPreviewModal from "@/components/job-offer/ContractPdfPreviewModal";

export interface OfficeBranchItem {
  id: string;
  name: string;
  address?: string | null;
}

export interface OfferDraftRecord {
  id: string;
  application_id: string;
  job_id?: string | null;
  status: string;
  salary?: number | string | null;
  start_date?: string | null;
  work_setup?: string | null;
  work_mode?: string | null;
  work_location_id?: string | null;
  department?: string | null;
  probation_days?: number | string | null;
  shift_start?: string | null;
  shift_end?: string | null;
  work_days?: string[] | null;
  financial_package?: Record<string, unknown> | null;
  job_metadata?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}

export interface OfferDraftFormProps {
  mode?: "candidate" | "blueprint";
  applicationId: string;
  jobId: string;
  candidateName: string;
  jobTitle: string;
  initialOffer: OfferDraftRecord | null;
  branches?: OfficeBranchItem[];
  defaultWorkSetup?: string | null;
  defaultWorkLocationId?: string | null;
  onClose?: () => void;
  onSent?: (offerId: string) => void;
}

const STANDARD_WORK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function formatBenefitsValue(offer: OfferDraftRecord | null): string {
  const meta = (offer?.job_metadata ?? offer?.metadata ?? {}) as Record<string, unknown>;
  const raw = meta.benefits;
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean).join(", ");
  }
  if (typeof raw === "string") {
    return raw;
  }
  return "";
}

function readPackageNumber(
  offer: OfferDraftRecord | null,
  key: "monthly_allowance" | "attendance_incentive"
): string {
  const pkg = (offer?.financial_package ?? {}) as Record<string, unknown>;
  const meta = (offer?.job_metadata ?? offer?.metadata ?? {}) as Record<string, unknown>;
  const raw = pkg[key] ?? meta[key];
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : "0";
}

export default function OfferDraftForm({
  mode = "candidate",
  applicationId,
  jobId,
  candidateName,
  jobTitle,
  initialOffer,
  branches = [],
  defaultWorkSetup,
  defaultWorkLocationId,
  onClose,
  onSent,
}: OfferDraftFormProps) {
  const router = useRouter();
  const [offer, setOffer] = useState<OfferDraftRecord | null>(initialOffer);
  const [startingDraft, setStartingDraft] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [salary, setSalary] = useState<string>(String(initialOffer?.salary ?? 0));
  const [monthlyAllowance, setMonthlyAllowance] = useState<string>(
    readPackageNumber(initialOffer, "monthly_allowance")
  );
  const [attendanceIncentive, setAttendanceIncentive] = useState<string>(
    readPackageNumber(initialOffer, "attendance_incentive")
  );
  const [startDate, setStartDate] = useState<string>(initialOffer?.start_date ?? "");
  const [workSetup, setWorkSetup] = useState<string>(
    initialOffer?.work_setup ?? initialOffer?.work_mode ?? defaultWorkSetup ?? "onsite"
  );
  const [workLocationId, setWorkLocationId] = useState<string>(
    initialOffer?.work_location_id ?? defaultWorkLocationId ?? ""
  );
  const [department, setDepartment] = useState<string>(initialOffer?.department ?? "");
  const [probationDays, setProbationDays] = useState<string>(
    String(initialOffer?.probation_days ?? 180)
  );
  const initialMeta = (initialOffer?.job_metadata ?? initialOffer?.metadata ?? {}) as Record<string, unknown>;
  const [offerValidityDays, setOfferValidityDays] = useState<string>(
    String(
      (initialOffer as { offer_validity_days?: number | null } | null)?.offer_validity_days ??
        initialMeta.offer_validity_days ??
        7
    )
  );
  const [shiftStart, setShiftStart] = useState<string>(initialOffer?.shift_start ?? "08:00");
  const [shiftEnd, setShiftEnd] = useState<string>(initialOffer?.shift_end ?? "17:00");
  const [workDays, setWorkDays] = useState<string[]>(() =>
    initialOffer?.work_days ? normalizeWorkDays(initialOffer.work_days).days : []
  );
  const [scheduleType, setScheduleType] = useState<ScheduleType>(() =>
    normalizeScheduleType(initialMeta.schedule_type)
  );
  const [workDaysPerWeek, setWorkDaysPerWeek] = useState<string>(() => {
    const normalizedDays = initialOffer?.work_days ? normalizeWorkDays(initialOffer.work_days).days : [];
    return String(
      clampWorkDaysPerWeek(
        initialMeta.work_days_per_week,
        normalizedDays.length > 0 ? normalizedDays.length : 5
      )
    );
  });
  const [restDaysPolicy, setRestDaysPolicy] = useState<RestDaysPolicy>(() =>
    normalizeRestDaysPolicy(
      initialMeta.rest_days_policy,
      normalizeScheduleType(initialMeta.schedule_type)
    )
  );
  const [shiftRotationPattern, setShiftRotationPattern] = useState<ShiftRotationPattern>(() =>
    normalizeShiftRotationPattern(
      initialMeta.shift_rotation_pattern,
      normalizeScheduleType(initialMeta.schedule_type)
    )
  );
  const [benefits, setBenefits] = useState<string>(formatBenefitsValue(initialOffer));
  const [targetJobLevel, setTargetJobLevel] = useState<JobLevel>(() =>
    normalizeJobLevel(
      typeof initialMeta.target_job_level === "string" ? initialMeta.target_job_level : undefined
    )
  );
  const [reportsToEmployeeId, setReportsToEmployeeId] = useState<string>(() =>
    typeof initialMeta.reports_to_employee_id === "string"
      ? initialMeta.reports_to_employee_id
      : ""
  );
  const [reportsToFallbackLabel, setReportsToFallbackLabel] = useState<string>(() =>
    typeof initialMeta.reports_to_label === "string"
      ? initialMeta.reports_to_label
      : typeof initialMeta.reports_to === "string"
        ? initialMeta.reports_to
        : ""
  );
  const [supervisorCandidates, setSupervisorCandidates] = useState<SupervisorCandidate[]>([]);
  const [hierarchyDeptId, setHierarchyDeptId] = useState<string | null>(null);
  const [hierarchyTenantId, setHierarchyTenantId] = useState<string | null>(null);
  const [canSendStandardOffer, setCanSendStandardOffer] = useState<boolean>(true);
  const [canApproveAndSendOffers, setCanApproveAndSendOffers] = useState<boolean>(true);
  const [canSubmitRecommendation, setCanSubmitRecommendation] = useState<boolean>(false);
  const [recSalaryInput, setRecSalaryInput] = useState<string>(() => {
    const rec = initialMeta.recruiter_recommendation as RecruiterOfferRecommendation | undefined;
    return rec?.recommended_base_salary ? String(rec.recommended_base_salary) : "";
  });
  const [recJustification, setRecJustification] = useState<string>(() => {
    const rec = initialMeta.recruiter_recommendation as RecruiterOfferRecommendation | undefined;
    return rec?.justification ?? "";
  });
  const [submittingRec, setSubmittingRec] = useState<boolean>(false);
  const [showDeclineBox, setShowDeclineBox] = useState<boolean>(false);
  const [declineNote, setDeclineNote] = useState<string>("");
  const [decliningNegotiation, setDecliningNegotiation] = useState<boolean>(false);
  const [jobSalaryMin, setJobSalaryMin] = useState<number | null>(null);
  const [jobSalaryMax, setJobSalaryMax] = useState<number | null>(null);
  const [companyPolicies, setCompanyPolicies] = useState<CompanyPoliciesConfig>(() =>
    normalizeCompanyPolicies(
      (initialOffer as { company_policies_snapshot?: unknown } | null)?.company_policies_snapshot ??
      initialMeta.company_policies_snapshot ??
      DEFAULT_PH_COMPANY_POLICIES
    )
  );
  const [rolePolicies, setRolePolicies] = useState<RolePoliciesConfig>(() =>
    normalizeRolePolicies(
      (initialOffer as { role_policies_snapshot?: unknown } | null)?.role_policies_snapshot ??
      initialMeta.role_policies_snapshot ??
      DEFAULT_ROLE_POLICIES
    )
  );
  const [offerNotes, setOfferNotes] = useState<string>(() =>
    typeof initialMeta.offer_notes === "string" ? initialMeta.offer_notes : ""
  );
  const [policyTagIds, setPolicyTagIds] = useState<string[]>([]);
  const [roleClauseLibrary, setRoleClauseLibrary] = useState<RolePolicyClauseTag[]>(
    DEFAULT_ROLE_CLAUSE_LIBRARY
  );
  const [customClauseRequest, setCustomClauseRequest] = useState<string>(() =>
    typeof initialMeta.custom_clause_request === "string"
      ? initialMeta.custom_clause_request
      : ""
  );
  const [viewerHrRole, setViewerHrRole] = useState<string>("hr_admin");
  const [approvalStatus, setApprovalStatus] = useState<string | null>(() => {
    const raw =
      (initialOffer as { approval_status?: string | null } | null)?.approval_status ??
      (typeof initialMeta.approval_status === "string" ? initialMeta.approval_status : null);
    return raw ?? null;
  });
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [approvingException, setApprovingException] = useState(false);
  const [refreshingFromJob, setRefreshingFromJob] = useState(false);

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    void getOfferHierarchyContext(jobId)
      .then((ctx) => {
        if (!active) return;
        setSupervisorCandidates(ctx.supervisorCandidates);
        setHierarchyDeptId(ctx.departmentId);
        setHierarchyTenantId(ctx.tenantId);
        setTargetJobLevel(ctx.targetJobLevel);
        setCanSendStandardOffer(ctx.canSendStandardOffer);
        setCanApproveAndSendOffers(ctx.canApproveAndSendOffers);
        setCanSubmitRecommendation(ctx.canSubmitRecommendation);
        setViewerHrRole(ctx.hrRole || "hr_admin");
        if (Array.isArray(ctx.policyTagIds)) {
          setPolicyTagIds(ctx.policyTagIds);
        }
        if (Array.isArray(ctx.roleClauseLibrary) && ctx.roleClauseLibrary.length > 0) {
          setRoleClauseLibrary(ctx.roleClauseLibrary);
        }
        if (!initialMeta.custom_clause_request && ctx.hrPolicyRequestNote) {
          setCustomClauseRequest((prev) => prev || ctx.hrPolicyRequestNote || "");
        }
        setReportsToEmployeeId((prev) => prev || ctx.defaultSupervisorId || "");
        if (ctx.expectedStartDate) {
          setStartDate((prev) => prev || ctx.expectedStartDate || "");
        }
        if (ctx.department) {
          setDepartment((prev) => prev || ctx.department || "");
        }
        if (ctx.probationDays != null) {
          setProbationDays((prev) => prev || String(ctx.probationDays));
        }
        if (typeof initialMeta.schedule_type !== "string" && ctx.scheduleType) {
          setScheduleType(ctx.scheduleType);
        }
        if (initialMeta.work_days_per_week == null && ctx.workDaysPerWeek) {
          setWorkDaysPerWeek(String(ctx.workDaysPerWeek));
        }
        if (typeof initialMeta.rest_days_policy !== "string" && ctx.restDaysPolicy) {
          setRestDaysPolicy(ctx.restDaysPolicy);
        }
        if (typeof initialMeta.shift_rotation_pattern !== "string" && ctx.shiftRotationPattern) {
          setShiftRotationPattern(ctx.shiftRotationPattern);
        }
        if (!initialOffer?.shift_start && ctx.shiftStart) {
          setShiftStart((prev) => prev || ctx.shiftStart);
        }
        if (!initialOffer?.shift_end && ctx.shiftEnd) {
          setShiftEnd((prev) => prev || ctx.shiftEnd);
        }
        if ((!initialOffer?.work_days || initialOffer.work_days.length === 0) && ctx.workDays?.length) {
          setWorkDays((prev) => (prev.length > 0 ? prev : ctx.workDays));
        }
        const fallbackSup =
          ctx.defaultSupervisorLabel ||
          (ctx.supervisorName
            ? ctx.supervisorTitle
              ? `${ctx.supervisorName} — ${ctx.supervisorTitle}`
              : ctx.supervisorName
            : "");
        if (fallbackSup) {
          setReportsToFallbackLabel((prev) => prev || fallbackSup);
        }
        setJobSalaryMin(ctx.salaryMin ?? null);
        setJobSalaryMax(ctx.salaryMax ?? null);
        if (!initialMeta.company_policies_snapshot && ctx.companyPolicies) {
          setCompanyPolicies(ctx.companyPolicies);
        }
        if (!initialMeta.role_policies_snapshot && ctx.rolePolicies) {
          setRolePolicies(ctx.rolePolicies);
        }
        if (!initialMeta.offer_notes && ctx.offerNotes) {
          setOfferNotes((prev) => prev || ctx.offerNotes || "");
        }
      })
      .catch(() => {
        // Non-blocking fallback
      });
    return () => {
      active = false;
    };
  }, [jobId]);

  const sortedSupervisorOptions = useMemo(
    () =>
      filterAndSortSupervisorCandidates(supervisorCandidates, {
        currentEmployeeId: "",
        tenantId: hierarchyTenantId,
        departmentId: hierarchyDeptId,
      }),
    [supervisorCandidates, hierarchyTenantId, hierarchyDeptId]
  );

  const resolvedReportsToLabel = useMemo(() => {
    if (reportsToEmployeeId) {
      const match = sortedSupervisorOptions.find((c) => c.id === reportsToEmployeeId);
      if (match) return formatSupervisorDisplayLabel(match);
    }
    return reportsToFallbackLabel;
  }, [reportsToEmployeeId, sortedSupervisorOptions, reportsToFallbackLabel]);

  const [compensationPackage, setCompensationPackage] = useState<PhilippineCompensationPackage>(() => {
    const pkg = (initialOffer?.financial_package ?? {}) as Record<string, unknown>;
    const meta = (initialOffer?.job_metadata ?? initialOffer?.metadata ?? {}) as Record<string, unknown>;
    return parseCompensationPackage(pkg.compensation_package ?? meta.compensation_package, {
      ...meta,
      ...pkg,
    });
  });

  const handleCompensationPackageChange = (nextPkg: PhilippineCompensationPackage) => {
    setCompensationPackage(nextPkg);
    const totals = computeCompensationTotals(nextPkg, Number(salary) || 0);
    setMonthlyAllowance(String(totals.monthlyAllowancesTotal));
    setAttendanceIncentive(String(totals.attendanceIncentiveAmount));
    setBenefits(totals.selectedBenefitLabels.join(", "));
  };

  const syncFormFromOffer = (nextOffer: OfferDraftRecord) => {
    setOffer(nextOffer);
    setSalary(String(nextOffer.salary ?? 0));
    setMonthlyAllowance(readPackageNumber(nextOffer, "monthly_allowance"));
    setAttendanceIncentive(readPackageNumber(nextOffer, "attendance_incentive"));
    setStartDate(nextOffer.start_date ?? "");
    setWorkSetup(nextOffer.work_setup ?? nextOffer.work_mode ?? defaultWorkSetup ?? "onsite");
    setWorkLocationId(nextOffer.work_location_id ?? defaultWorkLocationId ?? "");
    setDepartment(nextOffer.department ?? "");
    setProbationDays(String(nextOffer.probation_days ?? 180));
    setShiftStart(nextOffer.shift_start ?? "");
    setShiftEnd(nextOffer.shift_end ?? "");
    setWorkDays(Array.isArray(nextOffer.work_days) ? nextOffer.work_days : []);
    setBenefits(formatBenefitsValue(nextOffer));
    const pkg = (nextOffer.financial_package ?? {}) as Record<string, unknown>;
    const meta = (nextOffer.job_metadata ?? nextOffer.metadata ?? {}) as Record<string, unknown>;
    const nextScheduleType = normalizeScheduleType(meta.schedule_type);
    setScheduleType(nextScheduleType);
    setWorkDaysPerWeek(
      String(
        clampWorkDaysPerWeek(
          meta.work_days_per_week,
          Array.isArray(nextOffer.work_days) && nextOffer.work_days.length > 0
            ? nextOffer.work_days.length
            : 5
        )
      )
    );
    setRestDaysPolicy(normalizeRestDaysPolicy(meta.rest_days_policy, nextScheduleType));
    setShiftRotationPattern(
      normalizeShiftRotationPattern(meta.shift_rotation_pattern, nextScheduleType)
    );
    setCompensationPackage(
      parseCompensationPackage(pkg.compensation_package ?? meta.compensation_package, {
        ...meta,
        ...pkg,
      })
    );
    if (
      (nextOffer as { company_policies_snapshot?: unknown }).company_policies_snapshot ||
      meta.company_policies_snapshot
    ) {
      setCompanyPolicies(
        normalizeCompanyPolicies(
          (nextOffer as { company_policies_snapshot?: unknown }).company_policies_snapshot ??
          meta.company_policies_snapshot
        )
      );
    }
    if (
      (nextOffer as { role_policies_snapshot?: unknown }).role_policies_snapshot ||
      meta.role_policies_snapshot
    ) {
      setRolePolicies(
        normalizeRolePolicies(
          (nextOffer as { role_policies_snapshot?: unknown }).role_policies_snapshot ??
          meta.role_policies_snapshot
        )
      );
    }
    if (typeof meta.offer_notes === "string") {
      setOfferNotes(meta.offer_notes);
    }
  };

  const handleStartDraft = async () => {
    try {
      setStartingDraft(true);
      setActionError(null);
      setActionSuccess(null);

      const result = await createHydratedOfferDraft(applicationId);
      if (!result?.success || !result.offer) {
        const message = result?.error || "Failed to create offer draft";
        setActionError(message);
        toast.error(message);
        return;
      }

      syncFormFromOffer(result.offer as OfferDraftRecord);
      toast.success("Offer draft created");
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to create offer draft";
      setActionError(message);
      toast.error(message);
    } finally {
      setStartingDraft(false);
    }
  };

  const buildUpdatesPayload = () => {
    const existingMeta = (offer?.job_metadata ?? offer?.metadata ?? {}) as Record<string, unknown>;
    const existingPackage = (offer?.financial_package ?? {}) as Record<string, unknown>;
    const parsedMonthlyAllowance = Math.max(0, Number(monthlyAllowance) || 0);
    const parsedAttendanceIncentive = Math.max(0, Number(attendanceIncentive) || 0);
    const parsedBenefits = benefits
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const resolvedDaysPerWeek = clampWorkDaysPerWeek(
      workDaysPerWeek,
      workDays.length > 0 ? workDays.length : 5
    );
    const workScheduleSummary = buildWorkScheduleSummary({
      scheduleType,
      workDaysPerWeek: resolvedDaysPerWeek,
      restDaysPolicy,
      shiftRotationPattern,
      shiftStart: shiftStart || "08:00",
      shiftEnd: shiftEnd || "17:00",
      workDays,
    });

    return {
      salary: Number(salary) || 0,
      start_date: startDate || null,
      work_setup: workSetup || "onsite",
      work_mode: (workSetup || "onsite").toLowerCase(),
      work_location_id: workLocationId || null,
      department: department.trim() || null,
      probation_days: Math.min(180, Math.max(0, Number(probationDays) || 0)),
      shift_start: shiftStart || null,
      shift_end: shiftEnd || null,
      work_days: workDays.length > 0 ? workDays : null,
      company_policies_snapshot: companyPolicies,
      role_policies_snapshot: rolePolicies,
      financial_package: {
        ...existingPackage,
        offered_salary: Number(salary) || 0,
        monthly_allowance: parsedMonthlyAllowance,
        attendance_incentive: parsedAttendanceIncentive,
        performance_bonus: compensationPackage.performance_bonus.enabled
          ? compensationPackage.performance_bonus.amount
          : 0,
        compensation_package: compensationPackage,
      },
      job_metadata: {
        ...existingMeta,
        start_date: startDate || null,
        target_job_level: targetJobLevel,
        reports_to_employee_id: reportsToEmployeeId || null,
        reports_to_label: resolvedReportsToLabel || null,
        reports_to: resolvedReportsToLabel || null,
        benefits: parsedBenefits,
        monthly_allowance: parsedMonthlyAllowance,
        attendance_incentive: parsedAttendanceIncentive,
        performance_bonus: compensationPackage.performance_bonus.enabled
          ? compensationPackage.performance_bonus.amount
          : 0,
        compensation_package: compensationPackage,
        schedule_type: scheduleType,
        work_days_per_week: resolvedDaysPerWeek,
        rest_days_policy: restDaysPolicy,
        shift_rotation_pattern: shiftRotationPattern,
        shift_start: shiftStart || "08:00",
        shift_end: shiftEnd || "17:00",
        work_days: workDays.length > 0 ? workDays : null,
        work_schedule_summary: workScheduleSummary,
        offer_notes: offerNotes.trim() || null,
        custom_clause_request: customClauseRequest.trim() || null,
        company_policies_snapshot: companyPolicies,
        role_policies_snapshot: rolePolicies,
        draft_manually_edited: true,
      },
    };
  };

  const handleSaveBlueprint = async () => {
    if (!jobId) return;
    if (canApproveAndSendOffers) {
      const probCheck = validateProbationaryPeriodCap({
        employmentStatus: "probationary",
        probationDays,
      });
      if (!probCheck.valid) {
        setActionError(probCheck.error ?? "Invalid probation period");
        toast.error(probCheck.error ?? "Invalid probation period");
        return;
      }
    }

    try {
      setSaving(true);
      setActionError(null);
      setActionSuccess(null);

      const resolvedDaysPerWeek = clampWorkDaysPerWeek(
        workDaysPerWeek,
        workDays.length > 0 ? workDays.length : 5
      );
      const res = await updateJobOfferBlueprintAction(jobId, {
        basicSalary: Number(salary) || 0,
        expectedStartDate: startDate || null,
        department: department.trim() || null,
        workSetup: workSetup || "onsite",
        workLocationId: workLocationId || null,
        shiftStart: shiftStart || "08:00",
        shiftEnd: shiftEnd || "17:00",
        workDays: workDays.length > 0 ? workDays : null,
        scheduleType,
        workDaysPerWeek: resolvedDaysPerWeek,
        restDaysPolicy,
        shiftRotationPattern,
        probationDays: Math.min(180, Math.max(0, Number(probationDays) || 0)),
        compensationPackage,
        monthlyAllowance: Math.max(0, Number(monthlyAllowance) || 0),
        attendanceIncentive: Math.max(0, Number(attendanceIncentive) || 0),
        performanceBonus: compensationPackage.performance_bonus.enabled
          ? compensationPackage.performance_bonus.amount
          : 0,
        rolePolicies,
        policyTagIds,
        offerNotes: offerNotes.trim() || null,
        offerValidityDays: Math.min(90, Math.max(1, Number(offerValidityDays) || 7)),
      });

      if (!res.success) {
        const message = res.error || "Failed to save job offer blueprint.";
        setActionError(message);
        toast.error(message);
        return;
      }

      setActionSuccess(
        "Job-wide offer blueprint saved. Future standard offers for this role will inherit these terms."
      );
      toast.success("Offer blueprint saved");
      router.refresh();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to save offer blueprint.";
      setActionError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const handleRefreshFromJobPosting = async () => {
    if (!offer) return;
    try {
      setRefreshingFromJob(true);
      setActionError(null);
      setActionSuccess(null);

      const res = await refreshDraftOfferFromJobPostingAction({
        offerIdOrApplicationId: offer.id,
        force: true,
      });

      if (!res.success) {
        const message = res.error || "Failed to refresh draft from job posting.";
        setActionError(message);
        toast.error(message);
        return;
      }

      if (res.offer) {
        syncFormFromOffer(res.offer as unknown as OfferDraftRecord);
      }
      setActionSuccess(
        "Draft synced with latest job posting salary, allowances, and work schedule."
      );
      toast.success("Refreshed from job posting");
      router.refresh();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to refresh draft from job posting.";
      setActionError(message);
      toast.error(message);
    } finally {
      setRefreshingFromJob(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!offer) return;
    const probCheck = validateProbationaryPeriodCap({
      employmentStatus: "probationary",
      probationDays,
    });
    if (!probCheck.valid) {
      setActionError(probCheck.error ?? "Invalid probation period");
      toast.error(probCheck.error ?? "Invalid probation period");
      return;
    }
    try {
      setSaving(true);
      setActionError(null);
      setActionSuccess(null);

      const updates = buildUpdatesPayload();
      const result = await updateOfferDraft(offer.id, updates);
      if (!result?.success) {
        const message = result?.error || "Failed to save draft";
        setActionError(message);
        toast.error(message);
        return;
      }

      if (result.offer) {
        syncFormFromOffer(result.offer as OfferDraftRecord);
      }
      setActionSuccess("Draft saved.");
      toast.success("Draft saved");
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save draft";
      setActionError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const handleSendOffer = async () => {
    if (!offer) return;
    const probCheck = validateProbationaryPeriodCap({
      employmentStatus: "probationary",
      probationDays,
    });
    if (!probCheck.valid) {
      setActionError(probCheck.error ?? "Invalid probation period");
      toast.error(probCheck.error ?? "Invalid probation period");
      return;
    }
    try {
      setSending(true);
      setActionError(null);
      setActionSuccess(null);

      if (canApproveAndSendOffers || canSendStandardOffer) {
        const updates = buildUpdatesPayload();
        const saveRes = await updateOfferDraft(offer.id, updates);
        if (!saveRes?.success) {
          const message = saveRes?.error || "Failed to save offer terms before sending";
          setActionError(message);
          toast.error(message);
          return;
        }
      }

      const resolvedJobId = String(offer.job_id || jobId).trim();
      const result = await sendDraftOffer(resolvedJobId, applicationId, offer.id);
      if (!result?.success) {
        const message = result?.error || "Failed to send offer";
        setActionError(message);
        toast.error(message);
        return;
      }

      if ((result as { pendingApproval?: boolean }).pendingApproval) {
        setApprovalStatus("pending_approval");
        setActionSuccess("Submitted for HR Admin approval.");
        toast.success("Submitted for HR Admin approval");
      } else {
        setApprovalStatus("not_required");
        setActionSuccess("Offer & 7-section contract sent to candidate.");
        toast.success("Offer & Contract sent");
        onSent?.(offer.id);
      }
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to send offer";
      setActionError(message);
      toast.error(message);
    } finally {
      setSending(false);
    }
  };

  const handleApproveAndIssue = async () => {
    if (!offer) return;
    try {
      setApprovingException(true);
      setActionError(null);
      const updates = buildUpdatesPayload();
      const saveRes = await updateOfferDraft(offer.id, updates);
      if (!saveRes?.success) {
        toast.error(saveRes?.error || "Failed to save offer before approving.");
        return;
      }
      const res = await approveAndIssueExceptionOfferAction(offer.id);
      if (!res.success) {
        setActionError(res.error || "Failed to approve and issue contract.");
        toast.error(res.error || "Failed to approve and issue contract.");
        return;
      }
      setApprovalStatus("approved");
      setActionSuccess("Exception approved. 7-section contract issued to candidate.");
      toast.success("Exception approved & contract issued");
      onSent?.(offer.id);
      router.refresh();
    } finally {
      setApprovingException(false);
    }
  };

  const toggleWorkDay = (day: string) => {
    setWorkDays((prev) =>
      prev.includes(day) ? prev.filter((item) => item !== day) : [...prev, day]
    );
  };

  if (!offer) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-border bg-surface p-6 shadow-sm space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            Job Offer Preparation
          </p>
          <h1 className="mt-1 text-xl font-bold text-text-primary">{candidateName}</h1>
          <p className="text-sm text-text-secondary">{jobTitle}</p>
        </div>

        <p className="text-sm text-text-secondary">
          No offer draft exists for this application yet. Start a draft to review and customize the offer terms before sending.
        </p>

        {actionError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-3 text-sm font-medium text-red-700">
            {actionError}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleStartDraft}
            disabled={startingDraft}
            className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary-dark disabled:opacity-60"
          >
            {startingDraft ? "Starting draft..." : "Start offer draft"}
          </button>
        </div>
      </div>
    );
  }

  const currentMeta = (offer?.job_metadata ?? offer?.metadata ?? {}) as Record<string, unknown>;
  const recruiterRec = (currentMeta.recruiter_recommendation ?? null) as
    | RecruiterOfferRecommendation
    | null;
  const negotiationDecision = (currentMeta.negotiation_decision ?? null) as {
    status?: string;
    decision_note?: string | null;
    decided_by_name?: string | null;
    decided_at?: string | null;
  } | null;
  const normalizedOfferStatus = String(offer?.status ?? "").trim().toUpperCase();
  const hasActiveNegotiationOrPendingRec =
    normalizedOfferStatus === "NEGOTIATION_PENDING" ||
    normalizedOfferStatus === "NEGOTIATING" ||
    recruiterRec?.status === "pending";
  const isDeclinedDecision =
    recruiterRec?.status === "declined" || negotiationDecision?.status === "declined";
  const declinedNoteText =
    negotiationDecision?.decision_note ?? recruiterRec?.decision_note ?? null;
  const declinedByName =
    negotiationDecision?.decided_by_name ?? recruiterRec?.decided_by_name ?? null;

  const handleSubmitRecommendation = async () => {
    if (!offer) return;
    const parsed = Number(recSalaryInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toast.error("Enter a valid recommended basic salary.");
      return;
    }
    if (!recJustification.trim()) {
      toast.error("Enter a justification note for HR review.");
      return;
    }
    setSubmittingRec(true);
    try {
      const res = await submitRecruiterOfferRecommendationAction({
        offerId: offer.id,
        recommendedBaseSalary: parsed,
        justification: recJustification,
      });
      if (!res.success) {
        toast.error(res.error || "Failed to submit recommendation");
        return;
      }
      if (res.offer) {
        syncFormFromOffer(res.offer as unknown as OfferDraftRecord);
      }
      toast.success("Salary recommendation sent to HR Admin / Generalist");
      router.refresh();
    } finally {
      setSubmittingRec(false);
    }
  };

  const handleDeclineNegotiation = async () => {
    if (!offer) return;
    setDecliningNegotiation(true);
    try {
      const res = await declineOfferNegotiationAction({
        offerId: offer.id,
        decisionNote: declineNote,
      });
      if (!res.success) {
        toast.error(res.error || "Failed to decline negotiation");
        return;
      }
      if (res.offer) {
        syncFormFromOffer(res.offer as unknown as OfferDraftRecord);
      }
      setShowDeclineBox(false);
      toast.success("Negotiation declined — standing offer maintained");
      router.refresh();
    } finally {
      setDecliningNegotiation(false);
    }
  };

  const approvalEval = evaluateOfferApprovalRequirement({
    basicSalary: Number(salary) || 0,
    salaryMin: jobSalaryMin,
    salaryMax: jobSalaryMax,
    customClauseNote: customClauseRequest,
  });

  const normalizedDraftStatus = String(offer.status ?? "DRAFT").trim().toUpperCase();
  const isPostSigningForRecruiter =
    viewerHrRole === "recruiter" &&
    !canApproveAndSendOffers &&
    ["SIGNED", "ACCEPTED", "HIRED", "HIRE_CONFIRMED"].includes(normalizedDraftStatus);

  if (isPostSigningForRecruiter) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm space-y-3">
        <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
          Hired — Contract Locked in HRIS 201 File
        </span>
        <h2 className="text-xl font-bold text-[#1C1A4E]">{candidateName}</h2>
        <p className="text-sm text-slate-600">
          {candidateName} has accepted and e-signed the employment contract for {jobTitle}.
          Signed contracts and final compensation are restricted to HR Admin and HR Generalist.
        </p>
      </div>
    );
  }

  const isBlueprintMode = mode === "blueprint";
  const basicNum = Math.max(0, Number(salary) || 0);
  const allowanceNum = Math.max(0, Number(monthlyAllowance) || 0);
  const attendanceNum = Math.max(0, Number(attendanceIncentive) || 0);
  const perfBonusNum = compensationPackage.performance_bonus.enabled
    ? Math.max(0, Number(compensationPackage.performance_bonus.amount) || 0)
    : 0;
  const totalMonthlyCashPackage = basicNum + allowanceNum + attendanceNum + perfBonusNum;

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
      <ContractPdfPreviewModal
        open={previewModalOpen}
        onClose={() => setPreviewModalOpen(false)}
        offerIdOrApplicationId={isBlueprintMode ? jobId : offer.id || applicationId}
        preferSigned={false}
        title={
          isBlueprintMode
            ? `Offer Blueprint Contract — ${jobTitle}`
            : `Draft Employment Contract — ${candidateName}`
        }
        loader={
          isBlueprintMode
            ? (id) => previewJobOfferBlueprintPdfAction(id)
            : undefined
        }
      />

      {/* Mode Context Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-4 rounded-3xl border px-5 py-4 shadow-xs ${
          isBlueprintMode
            ? "border-indigo-200 bg-gradient-to-r from-indigo-50/90 via-white to-white"
            : "border-amber-200 bg-gradient-to-r from-amber-50/80 via-white to-white"
        }`}
      >
        <div className="flex items-start gap-3">
          <Link
            href="/hr/offers"
            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 shadow-2xs hover:bg-slate-50"
            aria-label="Back to Job Offers"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
                  isBlueprintMode
                    ? "bg-[#1E1B4B] text-white"
                    : "bg-amber-100 text-amber-900 border border-amber-300"
                }`}
              >
                {isBlueprintMode ? (
                  <>
                    <Layers className="h-3 w-3" />
                    Job-Wide Offer Blueprint
                  </>
                ) : (
                  <>
                    <UserCheck className="h-3 w-3" />
                    Candidate-Specific Offer Exception
                  </>
                )}
              </span>
              <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#1E1B4B]">
                Role Tier: {JOB_LEVEL_LABELS[targetJobLevel]}
              </span>
            </div>
            <h1 className="mt-1 text-xl font-bold text-[#1E1B4B]">
              {isBlueprintMode ? jobTitle : candidateName}
            </h1>
            <p className="text-xs text-slate-600">
              {isBlueprintMode
                ? "Editing the standard role package. Saved changes apply to all future standard offers and unedited drafts for this job listing."
                : `Customizing individual offer terms for ${candidateName} — ${jobTitle}.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isBlueprintMode && approvalStatus === "pending_approval" && (
            <span className="rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
              Pending Approval
            </span>
          )}
          <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700">
            {isBlueprintMode ? "Role Standard" : offer.status || "Draft"}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (lg:col-span-8): Structured Offer Form Sections */}
        <div className="lg:col-span-8 rounded-3xl border border-slate-200/80 bg-white p-6 shadow-xs space-y-5">

      {isDeclinedDecision && (
        <div className="rounded-xl border border-slate-300 bg-slate-50 p-4 text-xs space-y-1">
          <p className="font-bold text-slate-900">Declined — Standing Offer Maintained</p>
          {declinedNoteText && <p className="text-slate-700">{declinedNoteText}</p>}
          {declinedByName && (
            <p className="text-[11px] text-text-secondary">Decision by {declinedByName}</p>
          )}
        </div>
      )}

      {canApproveAndSendOffers && hasActiveNegotiationOrPendingRec && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-4 space-y-3">
          <div className="space-y-1">
            <p className="text-xs font-bold uppercase tracking-wider text-amber-900">
              Maker-Checker Offer Review Required
            </p>
            {recruiterRec?.status === "pending" ? (
              <div className="text-xs text-amber-900 space-y-0.5">
                <p>
                  <span className="font-semibold">{recruiterRec.recommended_by_name}</span>{" "}
                  recommended basic salary{" "}
                  <span className="font-bold">
                    ₱{Number(recruiterRec.recommended_base_salary).toLocaleString("en-PH")}
                  </span>
                </p>
                <p className="text-amber-800">Justification: {recruiterRec.justification}</p>
              </div>
            ) : (
              <p className="text-xs text-amber-900">
                Candidate requested offer negotiation. Revise terms below or maintain the standing offer.
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {recruiterRec?.status === "pending" && (
              <button
                type="button"
                onClick={() => {
                  setSalary(String(recruiterRec.recommended_base_salary));
                  toast.info("Applied recommended salary to form — review and save/send when ready.");
                }}
                className="rounded-lg bg-indigo-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800"
              >
                Accept &amp; Apply Recommended Salary
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowDeclineBox((prev) => !prev)}
              className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              Decline Negotiation / Maintain Standing Offer
            </button>
          </div>

          {showDeclineBox && (
            <div className="space-y-2 border-t border-amber-200 pt-3">
              <textarea
                rows={2}
                value={declineNote}
                onChange={(e) => setDeclineNote(e.target.value)}
                placeholder="Optional decision note (e.g., Exceeds approved budget cap for this tier; original offer stands)"
                className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowDeclineBox(false)}
                  disabled={decliningNegotiation}
                  className="rounded-lg border border-border bg-white px-3 py-1.5 text-xs font-medium text-text-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeclineNegotiation()}
                  disabled={decliningNegotiation}
                  className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
                >
                  {decliningNegotiation ? "Declining..." : "Confirm Decline & Maintain Offer"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {!canApproveAndSendOffers && canSubmitRecommendation && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#1E1B4B]">
              Recruiter Salary &amp; Compensation Recommendation
            </p>
            <p className="text-xs text-slate-600">
              Standard offer terms from the job posting are pre-approved and ready to send. To request custom compensation overrides, submit a recommendation for HR Admin / Generalist approval.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Recommended Basic Salary (₱)</span>
              <input
                type="number"
                min="1"
                value={recSalaryInput}
                onChange={(e) => setRecSalaryInput(e.target.value)}
                placeholder="e.g. 42000"
                className="w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-700">Justification Note</span>
              <textarea
                rows={2}
                value={recJustification}
                onChange={(e) => setRecJustification(e.target.value)}
                placeholder="Explain candidate experience, market benchmark, or negotiation context..."
                className="w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void handleSubmitRecommendation()}
              disabled={submittingRec}
              className="rounded-lg bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-900 disabled:opacity-60"
            >
              {submittingRec ? "Submitting..." : "Submit Recommendation to HR"}
            </button>
          </div>
        </div>
      )}

      <fieldset disabled={!canApproveAndSendOffers && !canSendStandardOffer} className="space-y-5">
        <div className="rounded-xl border border-border bg-white/60 p-4 space-y-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            Philippine Allowances &amp; Incentives
          </p>
          <PhilippineCompensationChecklist
            value={compensationPackage}
            onChange={handleCompensationPackageChange}
            allowCustomItems
            baseSalary={Number(salary) || 0}
          />
        </div>

        <div className="rounded-xl border border-border bg-white/60 p-4 space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
            Compensation &amp; Incentives
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-secondary">
                Monthly Basic Salary (PHP)
              </span>
              <input
                type="number"
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
                value={salary}
                onChange={(e) => setSalary(e.target.value)}
              />
              {(() => {
                const numSal = Number(salary) || 0;
                if (jobSalaryMin && numSal > 0 && numSal < jobSalaryMin) {
                  return (
                    <span className="block text-[11px] font-semibold text-amber-700">
                      Below posting min (PHP {jobSalaryMin.toLocaleString("en-PH")})
                    </span>
                  );
                }
                if (jobSalaryMax && numSal > 0 && numSal > jobSalaryMax) {
                  return (
                    <span className="block text-[11px] font-semibold text-amber-700">
                      Above posting max (PHP {jobSalaryMax.toLocaleString("en-PH")})
                    </span>
                  );
                }
                if (jobSalaryMin || jobSalaryMax) {
                  return (
                    <span className="block text-[11px] text-text-secondary">
                      Band: PHP {(jobSalaryMin ?? 0).toLocaleString("en-PH")} –{" "}
                      {(jobSalaryMax ?? jobSalaryMin ?? 0).toLocaleString("en-PH")}
                    </span>
                  );
                }
                return null;
              })()}
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-secondary">
                Monthly Allowance (₱)
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder="0"
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
                value={monthlyAllowance}
                onChange={(e) => setMonthlyAllowance(e.target.value)}
              />
              <span className="block text-[11px] text-text-secondary">
                Internet / Rice / Transport allowance
              </span>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-text-secondary">
                Perfect Attendance Incentive (₱)
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder="0"
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
                value={attendanceIncentive}
                onChange={(e) => setAttendanceIncentive(e.target.value)}
              />
              <span className="block text-[11px] text-text-secondary">
                Awarded when 0 lates &amp; 0 absences
              </span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">Start date</span>
            <input
              type="date"
              className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">Work setup</span>
            <select
              className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
              value={workSetup}
              onChange={(e) => setWorkSetup(e.target.value)}
            >
              <option value="Remote">Remote</option>
              <option value="Hybrid">Hybrid</option>
              <option value="On-site">On-site</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">Branch</span>
            <select
              className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
              value={workLocationId}
              onChange={(e) => setWorkLocationId(e.target.value)}
            >
              <option value="">None / Default location</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.address ? ` — ${b.address}` : ""}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">Department</span>
            <input
              type="text"
              className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Reports To / Direct Supervisor
            </span>
            <select
              className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
              value={reportsToEmployeeId}
              onChange={(e) => setReportsToEmployeeId(e.target.value)}
            >
              <option value="">
                {reportsToFallbackLabel && !reportsToEmployeeId
                  ? reportsToFallbackLabel
                  : "None / Assign during hire"}
              </option>
              {sortedSupervisorOptions.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {formatSupervisorDisplayLabel(candidate)}
                  {candidate.department_name ? ` · ${candidate.department_name}` : ""}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Probation days (Art. 296 max 180 days / 6 mos)
            </span>
            <input
              type="number"
              min={0}
              max={180}
              className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
              value={probationDays}
              onChange={(e) => setProbationDays(e.target.value)}
            />
            {Number(probationDays) > 180 && (
              <span className="block text-[11px] font-semibold text-rose-600">
                Art. 296 [281] cap: Probationary period cannot exceed 180 days (6 months).
              </span>
            )}
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-text-secondary">
              Offer Validity Window (calendar days before expiry)
            </span>
            <input
              type="number"
              min={1}
              max={90}
              className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
              value={offerValidityDays}
              onChange={(e) => setOfferValidityDays(e.target.value)}
            />
            <span className="block text-[11px] text-slate-500">
              Default: 7 days (expires at 11:59 PM PHT on the final day).
            </span>
          </label>

          <div className="sm:col-span-2 rounded-xl border border-indigo-100 bg-indigo-50/40 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#1E1B4B]">
                  Work Schedule &amp; Shift Rotation
                </p>
                <p className="text-[11px] text-slate-600">
                  {buildWorkScheduleSummary({
                    scheduleType,
                    workDaysPerWeek: clampWorkDaysPerWeek(
                      workDaysPerWeek,
                      workDays.length > 0 ? workDays.length : 5
                    ),
                    restDaysPolicy,
                    shiftRotationPattern,
                    shiftStart: shiftStart || "08:00",
                    shiftEnd: shiftEnd || "17:00",
                    workDays,
                  })}
                </p>
              </div>
              <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#1E1B4B]">
                {formatScheduleTypeLabel(scheduleType)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">Schedule Type</span>
                <select
                  className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
                  value={scheduleType}
                  onChange={(e) => {
                    const nextType = normalizeScheduleType(e.target.value);
                    setScheduleType(nextType);
                    if (nextType === "fixed") {
                      setRestDaysPolicy("fixed_weekends");
                      setShiftRotationPattern("fixed_shift_hours");
                    } else {
                      if (restDaysPolicy === "fixed_weekends") {
                        setRestDaysPolicy("rotating_rest_days");
                      }
                      if (shiftRotationPattern === "fixed_shift_hours") {
                        setShiftRotationPattern("weekly_rotation");
                      }
                    }
                  }}
                >
                  <option value="fixed">Fixed Schedule</option>
                  <option value="rotating">Rotating / Shifting Schedule</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">Work Days / Week</span>
                <input
                  type="number"
                  min={1}
                  max={7}
                  className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
                  value={workDaysPerWeek}
                  onChange={(e) => setWorkDaysPerWeek(e.target.value)}
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">Rest Days Policy</span>
                <select
                  className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
                  value={restDaysPolicy}
                  onChange={(e) =>
                    setRestDaysPolicy(normalizeRestDaysPolicy(e.target.value, scheduleType))
                  }
                >
                  {REST_DAYS_POLICY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">Shift Rotation Pattern</span>
                <select
                  className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
                  value={shiftRotationPattern}
                  onChange={(e) =>
                    setShiftRotationPattern(
                      normalizeShiftRotationPattern(e.target.value, scheduleType)
                    )
                  }
                >
                  {SHIFT_ROTATION_PATTERN_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  {scheduleType === "rotating" ? "Initial Shift Start" : "Shift Start"}
                </span>
                <input
                  type="time"
                  className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
                  value={shiftStart}
                  onChange={(e) => setShiftStart(e.target.value)}
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-text-secondary">
                  {scheduleType === "rotating" ? "Initial Shift End" : "Shift End"}
                </span>
                <input
                  type="time"
                  className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
                  value={shiftEnd}
                  onChange={(e) => setShiftEnd(e.target.value)}
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-lg border border-indigo-100 bg-white px-3 py-2.5 text-xs sm:grid-cols-3">
              <div>
                <span className="text-[10px] font-semibold uppercase text-slate-400">Shift Hours</span>
                <p className="font-semibold text-slate-800">
                  {formatScheduleTime12h(shiftStart || "08:00")} – {formatScheduleTime12h(shiftEnd || "17:00")}
                </p>
              </div>
              <div>
                <span className="text-[10px] font-semibold uppercase text-slate-400">Rest Policy</span>
                <p className="font-semibold text-slate-800">{formatRestDaysPolicyLabel(restDaysPolicy)}</p>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <span className="text-[10px] font-semibold uppercase text-slate-400">Rotation</span>
                <p className="font-semibold text-slate-800">
                  {formatShiftRotationPatternLabel(shiftRotationPattern)}
                </p>
              </div>
            </div>

            <div className="space-y-1">
              <span className="block text-xs font-medium text-text-secondary">
                {scheduleType === "rotating" ? "Default / Initial Work Days" : "Work Days"}
              </span>
              <div className="flex flex-wrap gap-2">
                {STANDARD_WORK_DAYS.map((day) => {
                  const selected = workDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleWorkDay(day)}
                      className={`rounded-lg border px-3 py-1 text-xs font-semibold transition-colors ${selected
                          ? "border-primary bg-primary text-white"
                          : "border-border bg-white text-text-secondary hover:bg-surface"
                        }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <label className="block space-y-1 sm:col-span-2">
            <span className="text-xs font-medium text-text-secondary">
              Benefits (comma separated)
            </span>
            <input
              type="text"
              className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-text-primary"
              value={benefits}
              onChange={(e) => setBenefits(e.target.value)}
            />
          </label>

          {/* Phase 4C: Merged Tier 1 (Company) & Tier 2 (Role-Specific) Contract Policies Preview & Offer Notes */}
          <div className="sm:col-span-2 rounded-2xl border border-indigo-200/80 bg-indigo-50/30 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="inline-flex items-center rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">
                  7-Section PH Employment Contract Preview
                </span>
                <h3 className="mt-1 text-sm font-bold text-[#1C1A4E]">
                  Merged Tier 1 (Company) &amp; Tier 2 (Role-Specific) Policies
                </h3>
                <p className="text-[11px] text-slate-600">
                  Both policy tiers are snapshotted immutably into <code className="font-mono">job_offers</code> and rendered into the 7-section PDF upon sending.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">
                  Tier 1 — Company Baseline Policies (Settings)
                </p>
                <p className="text-[11px] text-slate-600 line-clamp-3">
                  <strong className="text-slate-800">Working Hours &amp; OT:</strong>{" "}
                  {companyPolicies.working_hours_and_ot_policy}
                </p>
                <p className="text-[11px] text-slate-600 line-clamp-2">
                  <strong className="text-slate-800">Probationary Standards:</strong>{" "}
                  {companyPolicies.probationary_standards_policy}
                </p>
                <p className="text-[11px] text-slate-600 line-clamp-2">
                  <strong className="text-slate-800">NDA &amp; IP / Code of Conduct:</strong>{" "}
                  {companyPolicies.confidentiality_and_ip_policy}
                </p>
              </div>

              <div className="rounded-xl border border-indigo-200 bg-white p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">
                    Tier 2 — Role-Specific Clauses (Job Listing)
                  </p>
                  {!canApproveAndSendOffers && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                      Legal Text Locked
                    </span>
                  )}
                </div>
                {policyTagIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pb-1">
                    {policyTagIds.map((tagId) => {
                      const tag = roleClauseLibrary.find((c) => c.id === tagId);
                      return (
                        <span
                          key={tagId}
                          className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-[#1C1A4E]"
                        >
                          {tag?.label ?? tagId}
                        </span>
                      );
                    })}
                  </div>
                )}
                <label className="block space-y-0.5">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Role Regularization KPIs (Art. 296)
                  </span>
                  <textarea
                    rows={2}
                    readOnly={!canApproveAndSendOffers}
                    value={rolePolicies.role_probationary_kpis}
                    onChange={(e) =>
                      setRolePolicies((prev) => ({
                        ...prev,
                        role_probationary_kpis: e.target.value,
                      }))
                    }
                    placeholder="Role-specific probationary KPIs..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs text-slate-900 read-only:opacity-80"
                  />
                </label>
                <label className="block space-y-0.5">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Role Work, Equipment &amp; Field Rules
                  </span>
                  <textarea
                    rows={2}
                    readOnly={!canApproveAndSendOffers}
                    value={rolePolicies.role_work_and_equipment_policy}
                    onChange={(e) =>
                      setRolePolicies((prev) => ({
                        ...prev,
                        role_work_and_equipment_policy: e.target.value,
                      }))
                    }
                    placeholder="Equipment custody, field, or WFH rules..."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs text-slate-900 read-only:opacity-80"
                  />
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  Role Confidentiality &amp; IP Clause
                </span>
                <textarea
                  rows={2}
                  readOnly={!canApproveAndSendOffers}
                  value={rolePolicies.role_confidentiality_and_ip}
                  onChange={(e) =>
                    setRolePolicies((prev) => ({
                      ...prev,
                      role_confidentiality_and_ip: e.target.value,
                    }))
                  }
                  placeholder="Role-specific NDA / source-code / client data clause..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 read-only:bg-slate-50"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  Offer-Specific Notes / Additional Role Clauses
                </span>
                <textarea
                  rows={2}
                  readOnly={!canApproveAndSendOffers}
                  value={offerNotes}
                  onChange={(e) => setOfferNotes(e.target.value)}
                  placeholder="Optional offer-specific notes rendered into Section 6 of the contract PDF..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 read-only:bg-slate-50"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">
                Request Custom One-Off Clause (Requires HR Admin Approval)
              </span>
              <textarea
                rows={2}
                value={customClauseRequest}
                onChange={(e) => setCustomClauseRequest(e.target.value)}
                placeholder="Leave blank for Zero-Touch standard issuance. Entering a custom clause here routes the offer to HR Admin approval."
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              />
            </label>
          </div>
        </div>
      </fieldset>
        </div>

        {/* RIGHT STICKY COLUMN (lg:col-span-4): Package Summary, Gate Status & Primary Actions */}
        <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-4">
          <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {isBlueprintMode ? "Blueprint Package Summary" : "Monthly Package Summary"}
                </p>
                <h2 className="text-base font-bold text-[#1E1B4B]">
                  Philippine Compensation
                </h2>
              </div>
              <ShieldCheck className="h-5 w-5 text-indigo-600" />
            </div>

            <div className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between text-slate-600">
                <span>Monthly Basic Salary</span>
                <span className="font-semibold text-slate-900">
                  ₱{basicNum.toLocaleString("en-PH")}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>De Minimis Allowances</span>
                <span className="font-semibold text-slate-900">
                  ₱{allowanceNum.toLocaleString("en-PH")}
                </span>
              </div>
              {attendanceNum > 0 && (
                <div className="flex items-center justify-between text-slate-600">
                  <span>Attendance Incentive</span>
                  <span className="font-semibold text-slate-900">
                    ₱{attendanceNum.toLocaleString("en-PH")}
                  </span>
                </div>
              )}
              {perfBonusNum > 0 && (
                <div className="flex items-center justify-between text-slate-600">
                  <span>Performance Bonus</span>
                  <span className="font-semibold text-slate-900">
                    ₱{perfBonusNum.toLocaleString("en-PH")}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between border-t border-slate-200/80 pt-2.5 text-base font-bold text-[#1E1B4B]">
                <span>Total Monthly Cash</span>
                <span>₱{totalMonthlyCashPackage.toLocaleString("en-PH")}</span>
              </div>
              <p className="text-[11px] text-slate-500">
                Plus statutory 13th-Month Pay (P.D. 851) and SSS / PhilHealth / Pag-IBIG employer shares.
              </p>
            </div>

            {/* Zero-Touch vs. Exception Approval Status Banner */}
            {!approvalEval.requiresApproval ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 px-3.5 py-3 text-xs text-emerald-950">
                <span className="font-bold">Zero-Touch Standard Offer — Ready:</span>{" "}
                Basic salary is within the approved job listing band and uses pre-approved Tier 1 &amp; Tier 2 Policy Tags.
              </div>
            ) : (
              <div className="rounded-xl border border-amber-300 bg-amber-50/90 px-3.5 py-3 text-xs text-amber-950 space-y-1">
                <p className="font-bold">Exception Approval Required (HR Admin / Generalist):</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {approvalEval.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}

            {actionError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-700">
                {actionError}
              </div>
            )}

            {actionSuccess && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-700">
                {actionSuccess}
              </div>
            )}

            {!isBlueprintMode &&
              [
                "SENT",
                "CANDIDATE_SIGNED",
                "FULLY_SIGNED",
                "SIGNED",
                "ACCEPTED",
                "HIRED",
                "HIRE_CONFIRMED",
                "EXPIRED",
              ].includes(String(offer?.status ?? "").trim().toUpperCase()) && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs font-semibold text-amber-900">
                  Issued Contract Locked — Any adjustments require an HR Admin–approved Revision (v2)
                </div>
              )}

            <div className="space-y-2.5 border-t border-slate-200/80 pt-3">
              <button
                type="button"
                onClick={() => setPreviewModalOpen(true)}
                className="w-full rounded-xl border border-[#1C1A4E] bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#1C1A4E] hover:bg-indigo-50"
              >
                Preview Contract PDF
              </button>

              {!isBlueprintMode && offer?.status?.toUpperCase() === "DRAFT" && (
                <button
                  type="button"
                  onClick={handleRefreshFromJobPosting}
                  disabled={refreshingFromJob || saving || sending || approvingException}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${refreshingFromJob ? "animate-spin" : ""}`}
                  />
                  {refreshingFromJob ? "Refreshing..." : "Refresh from Job Posting"}
                </button>
              )}

              {isBlueprintMode ? (
                <button
                  type="button"
                  onClick={handleSaveBlueprint}
                  disabled={saving}
                  className="w-full rounded-xl bg-[#1C1A4E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-950 disabled:opacity-60"
                >
                  {saving ? "Saving Blueprint..." : "Save Offer Blueprint"}
                </button>
              ) : [
                  "SENT",
                  "CANDIDATE_SIGNED",
                  "FULLY_SIGNED",
                  "SIGNED",
                  "ACCEPTED",
                  "HIRED",
                  "HIRE_CONFIRMED",
                  "EXPIRED",
                ].includes(String(offer?.status ?? "").trim().toUpperCase()) ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-center text-xs font-medium text-slate-600">
                  Terms locked after issuance.
                </div>
              ) : (
                <div className="space-y-2">
                  {canApproveAndSendOffers ? (
                    <>
                      <button
                        type="button"
                        onClick={handleSaveDraft}
                        disabled={saving || sending || approvingException}
                        className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-text-primary hover:bg-slate-50 disabled:opacity-60"
                      >
                        {saving ? "Saving..." : "Save Draft"}
                      </button>
                      {approvalStatus === "pending_approval" ? (
                        <button
                          type="button"
                          onClick={handleApproveAndIssue}
                          disabled={saving || sending || approvingException}
                          className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                        >
                          {approvingException ? "Approving & Issuing..." : "Approve & Issue Contract"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleSendOffer}
                          disabled={saving || sending}
                          className="w-full rounded-xl bg-[#1C1A4E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-950 disabled:opacity-60"
                        >
                          {sending ? "Sending..." : "Send Offer & Contract"}
                        </button>
                      )}
                    </>
                  ) : (
                    canSendStandardOffer &&
                    !hasActiveNegotiationOrPendingRec &&
                    !["SENT", "SIGNED", "HIRED", "HIRE_CONFIRMED"].includes(normalizedOfferStatus) && (
                      <button
                        type="button"
                        onClick={handleSendOffer}
                        disabled={sending}
                        className={`w-full rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60 ${
                          approvalEval.requiresApproval
                            ? "bg-amber-600 hover:bg-amber-700"
                            : "bg-[#1C1A4E] hover:bg-indigo-950"
                        }`}
                      >
                        {sending
                          ? approvalEval.requiresApproval
                            ? "Submitting for Approval..."
                            : "Sending Offer & Contract..."
                          : approvalEval.requiresApproval
                            ? "Submit for HR Admin Approval"
                            : "Send Offer & Contract"}
                      </button>
                    )
                  )}
                  {onClose && (
                    <button
                      type="button"
                      onClick={onClose}
                      className="w-full rounded-xl border border-border bg-white px-4 py-2 text-sm font-medium text-text-primary hover:bg-surface"
                    >
                      {canApproveAndSendOffers ? "Cancel" : "Close"}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
