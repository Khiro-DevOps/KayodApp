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
