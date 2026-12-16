// ============================================================
// KAYOD HRIS — TypeScript Types
// Matches the full Supabase schema
// ============================================================

import type { JobLevel } from "./rbac/permissions";

export type UserRole = "candidate" | "employee" | "hr_manager" | "admin";

export type ApplicationStatus =
  | "draft"
  | "submitted"
  | "under_review"
  | "shortlisted"
  | "interview_scheduled"
  | "interviewed"
  | "negotiating"
  | "offer_sent"
  | "offer_accepted"
  | "offer_declined"
  | "offer_expired"
  | "pre_employment"
  | "hired"
  | "hire_confirmed"
  | "rejected"
  | "withdrawn";

export type InterviewType = "online" | "in_person";
export type MeetingType = "online" | "in_person" | "hybrid";

export type InterviewStatus =
  | "scheduled"
  | "confirmed"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "rescheduled"
  | "no_show";

export type LeaveType =
  | "vacation"
  | "sick"
  | "emergency"
  | "maternity"
  | "paternity"
  | "unpaid"
  | "other";

export type LeaveStatus =
  | "pending"
  | "pending_supervisor"
  | "pending_hr"
  | "approved"
  | "rejected"
  | "cancelled";

export type PayrollStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "paid"
  | "cancelled";

export type ScheduleShift =
  | "morning"
  | "afternoon"
  | "evening"
  | "night"
  | "custom";

export type NotificationType =
  | "application_submitted"
  | "application_status_changed"
  | "interview_scheduled"
  | "interview_rescheduled"
  | "interview_reminder"
  | "interview_cancelled"
  | "offer_letter"
  | "offer_sent"
  | "offer_accepted"
  | "offer_declined"
  | "offer_negotiation_submitted"
  | "offer_negotiation_responded"
  | "hire_confirmed"
  | "leave_status_changed"
  | "payroll_processed"
  | "schedule_published"
  | "welcome"
  | "general";

export type WorkSetup = "onsite" | "remote" | "hybrid" | "wfh";

export type EmploymentType =
  | "full_time"
  | "part_time"
  | "contract"
  | "intern";

export type EmploymentStatus =
  | "active"
  | "inactive"
  | "onboarding"
  | "on_leave"
  | "suspended"
  | "terminated"
  | "separated";

export type PayFrequency =
  | "weekly"
  | "bi_weekly"
  | "semi_monthly"
  | "monthly";

export interface WorkLocation {
  id: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  radius_meters: number;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface Profile {
  id: string;
  role: UserRole;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  avatar_url: string | null;
  date_of_birth: string | null;
  age: number | null;
  address: string | null;
  city: string | null;
  country: string;
  work_setup?: WorkSetup | null;
  work_location_id?: string | null;
  city_id?: string | null;
  province_id?: string | null;
  tenant_id?: string | null;
  email_notifications?: boolean;
  push_notifications?: boolean;
  ai_resume_generations_used?: number;
  created_at: string;
  updated_at: string;
  full_name?: string;
  work_locations?: WorkLocation;
}

export interface Resume {
  id: string;
  candidate_id: string;
  input_data: Record<string, unknown>;
  generated_content: Record<string, unknown>;
  content_text: string | null;
  pdf_url: string | null;
  file_path?: string | null;
  title: string | null;
  is_primary: boolean;
  gemini_model: string | null;
  deleted_at?: string | null;
  embedding?: number[] | string | null;
  created_at: string;
  updated_at: string;
  profiles?: Profile;
}

export interface Department {
  id: string;
  name: string;
  description: string | null;
  manager_id: string | null;
  created_at: string;
  manager?: Profile;
}

export interface JobPosting {
  id: string;
  department_id: string | null;
  created_by: string;
  tenant_id: string;
  title: string;
  description: string;
  requirements: string | null;
  responsibilities: string | null;
  location: string | null;
  work_setup: WorkSetup;
  is_remote: boolean;
  city_id?: string | null;
  province_id?: string | null;
  industry: string | null;
  job_category: string | null;
  employment_type: EmploymentType;
  salary_min: number | null;
  salary_max: number | null;
  currency: string;
  slots: number;
  hired_walkin_count?: number;
  default_supervisor_id?: string | null;
  target_job_level?: JobLevel;
  is_published: boolean;
  published_at: string | null;
  closes_at: string | null;
  required_skills: string[];
  embedding?: number[] | string | null;
  schedule_type?: 'fixed' | 'flexible' | 'rotating';
  rest_days_type?: 'fixed' | 'rotating' | 'flexible';
  created_at: string;
  updated_at: string;
  departments?: Department;
  tenant?: { name: string | null } | Array<{ name: string | null }> | null;
  companyName?: string;
  creator?: Profile;
}

export type PreEmpSubmissionType = "digital" | "in_person";

export interface JobRequiredDocument {
  id: string;
  job_posting_id: string;
  name: string;
  is_required: boolean;
  created_at: string;
  updated_at?: string;
}

export interface ApplicantDocument {
  id: string;
  application_id: string;
  applicant_id: string;
  document_id: string;
  file_url: string | null;
  submission_type: PreEmpSubmissionType | null;
  submitted_at: string | null;
  hr_verified: boolean;
  hr_verified_at: string | null;
  hr_verified_by: string | null;
  notes: string | null;
  created_at: string;
  updated_at?: string;
  document?: JobRequiredDocument;
}

export interface JobListing {
  id: string;
  tenant_id: string;
  title: string;
  description: string;
  requirements: string | null;
  skills: string[] | null;
  location: string | null;
  work_setup: WorkSetup;
  employment_type: EmploymentType;
  salary_range: string | null;
  status: string;
  employers?: { company_name: string } | null;
}

export interface TailoredResume {
  id: string;
  tailored_text: string;
  keywords: string[];
  created_at: string;
}

export interface Application {
  id: string;
  job_posting_id: string;
  candidate_id: string;
  resume_id: string;
  contract_offer_id?: string | null;
  status: ApplicationStatus;
  cover_letter: string | null;
  match_score: number | null;
  hr_notes: string | null;
  interview_preference?: InterviewType | null;
  interview_preference_set_at?: string | null;
  interview_qualified_at?: string | null;
  hr_offered_modes?: InterviewType[] | null;
  hr_office_address?: string | null;
  selected_mode?: InterviewType | null;
  selected_mode_set_at?: string | null;
  submitted_at: string;
  updated_at: string;
  job_postings?: JobPosting;
  profiles?: Profile;
  resumes?: Resume;
}

export interface Interview {
  id: string;
  application_id: string;
  scheduled_by: string;
  interview_type: InterviewType;
  available_modes?: InterviewType[] | null;
  location_details?: string | null;
  applicant_selection?: InterviewType | null;
  status: InterviewStatus;
  scheduled_at: string;
  duration_minutes: number;
  timezone: string;
  // In-person
  location_address: string | null;
  location_notes: string | null;
  // Online — Native WebRTC
  video_room_url: string | null;
  video_room_name: string | null;
  video_provider: string | null;
  room_not_before: string | null;  // ← NEW: ISO timestamp, 15 min before scheduled_at
  room_expires_at: string | null;  // ← NEW: ISO timestamp, 2 hrs after scheduled_at
  // After interview
  interviewer_notes: string | null;
  interview_score: number | null;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
  // Joined
  applications?: Application;
  panelists?: InterviewPanelist[];
}

export interface InterviewPanelist {
  id: string;
  interview_id: string;
  panelist_id: string;
  profiles?: Profile;
}

export interface Employee {
  id: string;
  tenant_id?: string | null;
  profile_id: string;
  application_id: string | null;
  department_id: string | null;
  reports_to: string | null;
  job_level?: "staff" | "team_lead" | "supervisor" | "manager";
  employee_number: string;
  job_title: string;
  employment_type: EmploymentType;
  employment_status: EmploymentStatus;
  start_date: string;
  probation_end_date?: string | null;
  end_date: string | null;
  base_salary: number;
  salary?: number;
  pay_frequency: PayFrequency;
  currency: string;
  sss_number: string | null;
  philhealth_number: string | null;
  pagibig_number: string | null;
  tin_number: string | null;
  work_location_id?: string | null;
  work_mode?: "onsite" | "hybrid" | "remote";
  work_model?: "onsite" | "wfh" | "hybrid";
  hybrid_onsite_days?: string[];
  shift_start?: string;
  shift_end?: string;
  work_days?: string[];
  created_at: string;
  updated_at: string;
  profiles?: Profile;
  departments?: Department;
  manager?: Employee;
  work_locations?: WorkLocation;
}

export interface Schedule {
  id: string;
  employee_id: string;
  created_by: string;
  week_start: string;
  shift: ScheduleShift;
  custom_start: string | null;
  custom_end: string | null;
  shift_start: string;
  shift_end: string;
  location: string | null;
  notes: string | null;
  is_published: boolean;
  created_at: string;
  updated_at: string;
  employees?: Employee;
}

export interface LeaveRequest {
  id: string;
  employee_id: string;
  reviewed_by: string | null;
  leave_type: LeaveType;
  status: LeaveStatus;
  start_date: string;
  end_date: string;
  total_days: number;
  reason: string | null;
  hr_remarks: string | null;
  filed_at: string;
  reviewed_at: string | null;
  updated_at: string;
  employees?: Employee;
  reviewer?: Profile;
}

export interface LeaveBalance {
  id: string;
  employee_id: string;
  leave_type: LeaveType;
  year: number;
  total_credits: number;
  used_credits: number;
  remaining: number;
  updated_at: string;
}

export interface PayrollPeriod {
  id: string;
  period_start: string;
  period_end: string;
  pay_date: string;
  status: PayrollStatus;
  created_by: string;
  approved_by: string | null;
  created_at: string;
  creator?: Profile;
  approver?: Profile;
}

export interface Payslip {
  id: string;
  payroll_period_id: string;
  employee_id: string;
  basic_pay: number;
  overtime_pay: number;
  allowances: number;
  bonuses: number;
  gross_pay: number;
  sss_contribution: number;
  philhealth_contrib: number;
  pagibig_contrib: number;
  withholding_tax: number;
  other_deductions: number;
  total_deductions: number;
  net_pay: number;
  status: PayrollStatus;
  remarks: string | null;
  pdf_url: string | null;
  created_at: string;
  updated_at: string;
  employees?: Employee;
  payroll_periods?: PayrollPeriod;
}

export interface Notification {
  id: string;
  recipient_id: string;
  sender_id: string | null;
  type: NotificationType;
  portal_scope?: "applicant" | "employee" | "hr" | null;
  metadata?: Record<string, unknown> | null;
  title: string;
  body: string;
  action_url: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export type PunchType = "in" | "out";

export interface TimeLog {
  id: string;
  employee_id: string;
  punch_type: PunchType;
  punched_at: string;
  location_data: { lat: number; lng: number; accuracy: number } | null;
  total_hours: number | null;
  paired_log_id: string | null;
  created_at: string;
}

export type NewApplication = Omit<Application,
  "id" | "submitted_at" | "updated_at" | "match_score" |
  "job_postings" | "profiles" | "resumes"
>;

export type NewLeaveRequest = Omit<LeaveRequest,
  "id" | "total_days" | "filed_at" | "reviewed_at" |
  "updated_at" | "employees" | "reviewer"
>;

export type NewInterview = Omit<Interview,
  "id" | "created_at" | "updated_at" | "applications" | "panelists"
>;

export type NewPayslip = Omit<Payslip,
  "id" | "gross_pay" | "total_deductions" | "net_pay" |
  "created_at" | "updated_at" | "employees" | "payroll_periods"
>;

export const APPLICATION_STATUS_COLORS: Record<ApplicationStatus, string> = {
  draft: "bg-gray-100 text-gray-700",
  submitted: "bg-blue-100 text-blue-700",
  under_review: "bg-yellow-100 text-yellow-700",
  shortlisted: "bg-purple-100 text-purple-700",
  interview_scheduled: "bg-indigo-100 text-indigo-700",
  interviewed: "bg-cyan-100 text-cyan-700",
  negotiating: "bg-purple-100 text-purple-700",
  offer_sent: "bg-orange-100 text-orange-700",
  offer_accepted: "bg-emerald-100 text-emerald-700",
  offer_declined: "bg-red-100 text-red-700",
  offer_expired: "bg-amber-100 text-amber-700",
  pre_employment: "bg-sky-100 text-sky-700",
  hired: "bg-green-100 text-green-700",
  hire_confirmed: "bg-emerald-100 text-emerald-700",
  rejected: "bg-red-100 text-red-700",
  withdrawn: "bg-gray-100 text-gray-500",
};

export const LEAVE_STATUS_COLORS: Record<LeaveStatus, string> = {
  pending: "bg-yellow-100 text-yellow-700",
  pending_supervisor: "bg-amber-100 text-amber-800",
  pending_hr: "bg-indigo-100 text-indigo-700",
  approved: "bg-green-100 text-green-700",
  rejected: "bg-red-100 text-red-700",
  cancelled: "bg-gray-100 text-gray-500",
};

export const PAYROLL_STATUS_COLORS: Record<PayrollStatus, string> = {
  draft: "bg-gray-100 text-gray-700",
  pending_approval: "bg-yellow-100 text-yellow-700",
  approved: "bg-blue-100 text-blue-700",
  paid: "bg-green-100 text-green-700",
  cancelled: "bg-red-100 text-red-700",
};

// ============================================================
// JOB OFFER TYPES
// ============================================================

export type JobOfferStatus = "pending" | "accepted" | "negotiating" | "declined" | "expired";

export type NegotiationIntent = "counter" | "question";

export interface NegotiationPayload {
  intent: NegotiationIntent;
  counterSalary?: string;
  note?: string;
}

export type NegotiationStatus = "pending" | "approved" | "countered" | "declined";

export interface JobOfferTerms {
  salary: number;
  currency: string;
  employmentType: EmploymentType;
  startDate: string;
  workArrangement: WorkSetup;
  department: string;
  manager: string;
  benefits: string[];
  notes?: string;
}

export interface OfficeBranch {
  id: string;
  tenant_id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  radius_meters: number;
  created_at: string;
  updated_at: string;
}

export interface EmployeeRemoteResidence {
  id: string;
  employee_id: string;
  tenant_id: string;
  address: string;
  latitude: number;
  longitude: number;
  geofence_radius_meters: number;
  is_active?: boolean;
  approval_status?: "pending" | "approved" | "rejected" | string | null;
  pending_address?: string | null;
  pending_latitude?: number | null;
  pending_longitude?: number | null;
  pending_radius_meters?: number | null;
  relocation_reason?: string | null;
  rejection_reason?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AttendanceLog {
  id: string;
  employee_id: string;
  tenant_id?: string;
  clock_in?: string | null;
  clock_out?: string | null;
  status?: string | null;
  verification_type?: string | null;
  break_status?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  accuracy_meters?: number | null;
  distance_meters?: number | null;
  zone_status?:
    | "onsite_verified"
    | "remote_verified"
    | "outside_zone"
    | "location_unverified"
    | "not_required"
    | null;
  location_used?: "office_branch" | "remote_residence" | "unconfigured" | null;
  flag_reason?: string | null;
  overtime_request_id?: string | null;
  outside_approved_window?: boolean;
  server_timestamp?: string;
  created_at?: string;
  updated_at?: string;
}

export type OvertimeRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "cancelled"
  | "expired";

export interface OvertimeRequest {
  id: string;
  tenant_id: string | null;
  employee_id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  reason: string;
  status: OvertimeRequestStatus;
  requested_by: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  used_at: string | null;
  created_at: string;
}

export type AttendanceCorrectionType =
  | "Accidental Clock-Out"
  | "Missed Clock-Out"
  | "Wrong Clock-In/Out Time"
  | "Missing Shift";

export type AttendanceCorrectionStatus = "pending" | "approved" | "rejected";

export interface AttendanceCorrectionRequest {
  id: string;
  tenant_id: string | null;
  employee_id: string;
  attendance_log_id: string | null;
  target_date: string;
  correction_type: AttendanceCorrectionType | string;
  original_clock_in: string | null;
  original_clock_out: string | null;
  requested_clock_in: string;
  requested_clock_out: string | null;
  reason: string;
  status: AttendanceCorrectionStatus;
  review_notes: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface JobOffer {
  id: string;
  application_id: string;
  applicant_id: string;
  hr_id: string;
  template_id: string;
  submission_id: string | null;
  signed_pdf_url: string | null;
  status: JobOfferStatus;
  version: number;
  terms: JobOfferTerms;
  expires_at: string;
  issued_at: string;
  viewed_at: string | null;
  accepted_at: string | null;
  negotiation_round: number;
  work_location_id?: string | null;
  work_mode?: "onsite" | "remote" | "hybrid" | null;
  shift_start?: string | null;
  shift_end?: string | null;
  work_days?: string[] | null;
  schedule_type?: 'fixed' | 'flexible' | 'rotating';
  rest_days_type?: 'fixed' | 'rotating' | 'flexible';
  created_at: string;
  updated_at: string;
}

export interface NegotiationItem {
  term: "salary" | "start_date" | "work_arrangement" | "benefits" | "other";
  currentValue: string;
  requestedValue: string;
  reason: string;
}

export interface NegotiationResponse {
  [itemIndex: number]: {
    action: "approve" | "counter" | "decline";
    counterValue?: string;
    notes?: string;
  };
}

export interface NegotiationRequest {
  id: string;
  offer_id: string;
  round: number;
  submitted_by: string;
  items: NegotiationItem[];
  status: NegotiationStatus;
  hr_response: NegotiationResponse | null;
  submitted_at: string;
  responded_at: string | null;
  created_at: string;
  updated_at: string;
}

export const JOB_OFFER_STATUS_COLORS: Record<JobOfferStatus, string> = {
  pending: "bg-amber-100 text-amber-700",
  accepted: "bg-green-100 text-green-700",
  negotiating: "bg-blue-100 text-blue-700",
  declined: "bg-red-100 text-red-700",
  expired: "bg-gray-100 text-gray-500",
};

// ============================================================
// ONBOARDING DOCUMENTS TYPES (Sprint 2.5)
// ============================================================

export type OnboardingDocumentStatus = "pending" | "submitted" | "approved" | "rejected";

export interface OnboardingDocumentRequirement {
  id: string;
  tenant_id: string;
  document_code: string;
  document_name: string;
  description: string | null;
  is_required: boolean;
  created_at: string;
}

export interface EmployeeOnboardingDocument {
  id: string;
  tenant_id: string;
  employee_id: string;
  requirement_id: string;
  file_path: string;
  file_name: string;
  file_size_bytes: number | null;
  mime_type: string | null;
  status: OnboardingDocumentStatus;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
  requirement?: OnboardingDocumentRequirement;
  reviewer?: Profile;
}

export interface OnboardingDocumentItem {
  requirement: OnboardingDocumentRequirement;
  document: EmployeeOnboardingDocument | null;
  status: OnboardingDocumentStatus;
}

export interface EmployeeOnboardingProgress {
  items: OnboardingDocumentItem[];
  completionPercentage: number;
  totalRequirements: number;
  approvedCount: number;
  counts: {
    pending: number;
    submitted: number;
    approved: number;
    rejected: number;
  };
  employee: Employee | null;
}

// ============================================================
// EMPLOYEE PAYSLIPS TYPES (Sprint 2.6)
// ============================================================

export type PayslipRecordStatus = "draft" | "published";

export interface EmployeePayslip {
  id: string;
  tenant_id: string;
  employee_id: string;
  payroll_period_start: string;
  payroll_period_end: string;
  pay_date: string;
  gross_pay: number;
  basic_pay: number;
  allowances: number;
  overtime_pay: number;
  bonuses?: number;
  sss_deduction: number;
  philhealth_deduction: number;
  pagibig_deduction: number;
  withholding_tax: number;
  other_deductions: number;
  total_deductions: number;
  net_pay: number;
  status: PayslipRecordStatus;
  remarks?: string | null;
  pdf_storage_path: string | null;
  created_at: string;
  updated_at: string;
  employees?: Employee;
}

export interface EmployeePayslipDetails {
  payslip: EmployeePayslip;
  breakdown: {
    grossPay: number;
    basicPay: number;
    allowances: number;
    overtimePay: number;
    statutoryDeductions: {
      sss: number;
      philhealth: number;
      pagibig: number;
      withholdingTax: number;
      other: number;
      total: number;
    };
    netPay: number;
  };
}

