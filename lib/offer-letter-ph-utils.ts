/**
 * Utility functions for Philippine-compliant offer letter form handling
 */

import type { OfferLetterPhType, OfferLetterPhFormDataType } from "@/lib/schemas/offer-letter-ph";
import type { PhilippineCompensationPackage } from "@/lib/compensation-package";
import {
  OfferLetterPhSchema,
  OfferLetterPhFormDataSchema,
} from "@/lib/schemas/offer-letter-ph";
import { z } from "zod";

export interface OfferLetterSettings {
  introMessage?: string;
  additionalTerms?: string;
  signingDeadlineDays?: number;
  requireCountersignature?: boolean;
  selectedBenefits?: string[];
  offerExpiryDays?: number;
  negotiationAllowed?: boolean;
  counterOfferAllowed?: boolean;
  offerNotes?: string;
  requirementsToProceed?: string;
  phDepartment?: string;
  phSupervisorName?: string;
  phSupervisorTitle?: string;
  phEmploymentStatus?: string;
  phProbationPeriodDays?: number;
  phStartDate?: string;
  department?: string;
  supervisor_name?: string;
  supervisor_title?: string;
  employment_status?: string;
  probation_days?: number;
  expected_start_date?: string;
  phWorkSchedule?: string;
  phMonthlyBasicSalary?: number;
  phPayFrequency?: string;
  phSigningBonus?: number;
  phTransportAllowance?: number;
  phInternetAllowance?: number;
  phMealAllowance?: number;
  phNightDifferential?: number;
  phServiceIncentiveLeave?: number;
  phVacationLeaveDays?: number;
  phSickLeaveDays?: number;
  leave_policy_type?: string;
  vacation_leave_days?: number;
  sick_leave_days?: number;
  service_incentive_leave_days?: number;
  leave_eligibility?: string;
  leave_credits_summary?: string;
  phHmoProvider?: string;
  phMandatory13thMonth?: boolean;
  phSssEnrolled?: boolean;
  phPhilhealthEnrolled?: boolean;
  phPagibigEnrolled?: boolean;
  compensation_package?: PhilippineCompensationPackage;
  monthly_allowance?: number;
  attendance_incentive?: number;
  role_policies?: unknown;
  policy_tag_ids?: string[];
  hr_policy_request_note?: string;
  schedule_type?: string;
  work_days_per_week?: number;
  rest_days_policy?: string;
  shift_rotation_pattern?: string;
  shift_start?: string;
  shift_end?: string;
  work_days?: string[];
  work_schedule_summary?: string;
}

/**
 * Convert OfferLetterPh form data to nested structure
 * Useful for API submissions
 */
export function flattenOfferLetterPhToFormData(
  data: Partial<OfferLetterPhType>
): Record<string, any> {
  const formData: Record<string, any> = {};

  // Flatten nested sections
  if (data.jobDetails) {
    Object.entries(data.jobDetails).forEach(([key, value]) => {
      formData[`jobDetails.${key}`] = value;
    });
  }

  if (data.employmentTerms) {
    Object.entries(data.employmentTerms).forEach(([key, value]) => {
      formData[`employmentTerms.${key}`] = value;
    });
  }

  if (data.compensation) {
    Object.entries(data.compensation).forEach(([key, value]) => {
      formData[`compensation.${key}`] = value;
    });
  }

  if (data.benefitsPackage) {
    Object.entries(data.benefitsPackage).forEach(([key, value]) => {
      formData[`benefitsPackage.${key}`] = value;
    });
  }

  if (data.conditionsContingencies) {
    Object.entries(data.conditionsContingencies).forEach(([key, value]) => {
      formData[`conditionsContingencies.${key}`] = value;
    });
  }

  if (data.terminationLanguage) {
    Object.entries(data.terminationLanguage).forEach(([key, value]) => {
      formData[`terminationLanguage.${key}`] = value;
    });
  }

  if (data.acceptanceSigning) {
    Object.entries(data.acceptanceSigning).forEach(([key, value]) => {
      formData[`acceptanceSigning.${key}`] = value;
    });
  }

  return formData;
}

/**
 * Validate offer letter form data using Zod
 */
export function validateOfferLetterPhFormData(
  formData: Record<string, any>
): {
  success: boolean;
  data?: Partial<OfferLetterPhType>;
  errors?: Record<string, string>;
} {
  try {
    // Transform FormData-like object into typed structure
    const parsedData = OfferLetterPhFormDataSchema.safeParse(formData);

    if (!parsedData.success) {
      const errors: Record<string, string> = {};
      parsedData.error.issues.forEach((issue) => {
        const path = issue.path.join(".");
        errors[path] = issue.message;
      });
      return { success: false, errors };
    }

    return { success: true, data: parsedData.data as any };
  } catch (error) {
    return {
      success: false,
      errors: {
        general: error instanceof Error ? error.message : "Validation failed",
      },
    };
  }
}

/**
 * Create condensed offer letter summary for preview/confirmation
 */
export function createOfferLetterSummary(
  data: Partial<OfferLetterPhType>
): Record<string, any> {
  return {
    position: {
      title: data.jobDetails?.officialTitle,
      department: data.jobDetails?.department,
      supervisor: data.jobDetails?.supervisorName,
    },
    employment: {
      status: data.employmentTerms?.employmentStatus,
      probation: data.employmentTerms?.probationPeriod,
      startDate: data.employmentTerms?.startDate,
      workLocation: data.employmentTerms?.workLocation,
    },
    compensation: {
      baseSalary: data.compensation?.monthlyBasicSalary,
      payFrequency: data.compensation?.payFrequency,
      thirteenthMonth: data.compensation?.mandatory13thMonth,
      allowances: {
        transport: data.compensation?.transportAllowance,
        meal: data.compensation?.mealAllowance,
      },
    },
    benefits: {
      mandatory: {
        sss: data.benefitsPackage?.sssEnrolled,
        philhealth: data.benefitsPackage?.philhealthEnrolled,
        pagibig: data.benefitsPackage?.pagibigEnrolled,
      },
      optional: {
        hmo: data.benefitsPackage?.hmoProvider,
        lifeInsurance: data.benefitsPackage?.lifeInsurance,
      },
    },
    contingencies: {
      nbiClearance: data.conditionsContingencies?.nbiClearance,
      policeClearance: data.conditionsContingencies?.policeClearance,
      preEmploymentMedical: data.conditionsContingencies?.preEmploymentMedical,
      drugTest: data.conditionsContingencies?.drugTest,
    },
  };
}

/**
 * Format offer letter as DocuSeal template payload
 * Integrates with the existing DocuSeal integration
 */
export function formatOfferLetterPhForDocuSeal(
  data: Partial<OfferLetterPhType>
): Record<string, any> {
  const compensation = (data.compensation || {}) as any;
  const employmentTerms = (data.employmentTerms || {}) as any;
  const acceptanceSigning = (data.acceptanceSigning || {}) as any;
  const terminationLanguage = (data.terminationLanguage || {}) as any;
  const benefits = (data.benefitsPackage || {}) as any;

  return {
    // Basic job info
    jobTitle: data.jobDetails?.officialTitle,
    department: data.jobDetails?.department,
    jobDescription: data.jobDetails?.jobResponsibilities,

    // Employment terms
    employmentStatus: employmentTerms.employmentStatus,
    probationPeriod: employmentTerms.probationPeriod,
    startDate: employmentTerms.startDate,
    workSchedule: employmentTerms.workSchedule,
    workLocation: employmentTerms.workLocation,

    // Compensation (PHP)
    currency: "PHP",
    baseSalary: compensation.monthlyBasicSalary,
    payFrequency: compensation.payFrequency,
    thirteenthMonthPay: compensation.mandatory13thMonth,
    performanceBonus: compensation.performanceBonus,
    signingBonus: compensation.signingBonus,
    commissionStructure: compensation.commissionStructure,
    transportAllowance: compensation.transportAllowance,
    mealAllowance: compensation.mealAllowance,
    nightDifferential: compensation.nightDifferential,

    // Benefits
    sssMandatory: benefits.sssEnrolled,
    philhealthMandatory: benefits.philhealthEnrolled,
    pagibigMandatory: benefits.pagibigEnrolled,
    serviceIncentiveLeave: benefits.serviceIncentiveLeave,
    hmoProvider: benefits.hmoProvider,
    lifeInsurance: benefits.lifeInsurance,
    vacationLeaveDays: benefits.vacationLeaveDays,
    sickLeaveDays: benefits.sickLeaveDays,
    otherPerks: benefits.otherPerks,

    // Conditions
    conditions: {
      nbiClearance: data.conditionsContingencies?.nbiClearance,
      policeClearance: data.conditionsContingencies?.policeClearance,
      preEmploymentMedical: data.conditionsContingencies?.preEmploymentMedical,
      drugTest: data.conditionsContingencies?.drugTest,
      torDiplomaVerification: data.conditionsContingencies?.torDiplomaVerification,
      ndaRequired: data.conditionsContingencies?.ndaRequired,
      nonCompeteRequired: data.conditionsContingencies?.nonCompeteRequired,
      additionalConditions: data.conditionsContingencies?.additionalConditions,
    },

    // Termination
    terminationLanguage: terminationLanguage.useStandardLaborCode
      ? terminationLanguage.standardLanguagePreview
      : terminationLanguage.customTerminationClause,

    // Acceptance
    acceptanceDeadlineDays: acceptanceSigning.acceptanceDeadlineDays,
    hrSignatoryName: acceptanceSigning.hrSignatoryName,
    hrSignatoryTitle: acceptanceSigning.hrSignatoryTitle,
    requireHrCountersignature: acceptanceSigning.requireHrCountersignature,
    introParagraph: acceptanceSigning.introParagraph,
    closingParagraph: acceptanceSigning.closingParagraph,

    // Metadata
    type: "philippine_compliant_offer_letter",
    version: "1.0",
    complianceNotes: [
      "Art. 281: Probation period capped at 180 days",
      "P.D. 851: 13th month pay is mandatory",
      "RA 7875: SSS, PhilHealth, Pag-IBIG are mandatory",
      "RA 11165: Night differential minimum 10%",
      "PH Labor Code: Termination only for just or authorized cause",
    ],
  };
}

/**
 * Map offer letter fields to job_postings table columns
 * For database storage
 */
export function mapOfferLetterPhToJobPosting(
  data: Partial<OfferLetterPhType>
): Record<string, any> {
  // Some incoming section shapes can be partial or untyped; coerce where needed
  const compensation = (data.compensation || {}) as any;

  return {
    // Basic employment info
    title: data.jobDetails?.officialTitle,
    description: data.jobDetails?.jobResponsibilities,
    location: data.employmentTerms?.workLocation,

    // Salary info
    salary_min: compensation.monthlyBasicSalary,
    salary_max: compensation.monthlyBasicSalary,
    currency: "PHP",

    // Employment type mapping
    employment_type: data.employmentTerms?.employmentStatus === "regular" ? "full_time" : "contract",

    // Store full settings as JSONB
    offer_letter_settings: formatOfferLetterPhForDocuSeal(data),
  };
}
