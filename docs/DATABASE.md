# Database Schema, RLS & Storage — Kayod

> **Engine:** Supabase PostgreSQL with Row-Level Security (RLS), Triggers, and Security-Definer RPCs.  
> **Source:** `supabase/schema.sql` + `supabase/migrations/20261009_*.sql` through `20261226_*.sql`.

---

## 1. Entity-Relationship Diagram (Core Tables)

```mermaid
erDiagram
    tenants ||--o{ profiles : "has members"
    tenants ||--o{ tenant_invites : "issues"
    tenants ||--o{ office_branches : "operates"
    tenants ||--o{ job_postings : "publishes"
    tenants ||--o{ employees : "employs"
    tenants ||--o{ payroll_periods : "runs"

    profiles ||--o{ resumes : "owns"
    profiles ||--o{ job_applications : "submits"
    profiles ||--o{ notifications : "receives"

    job_postings ||--o{ job_applications : "receives"
    job_applications ||--o{ interview_schedules : "schedules"
    interview_schedules ||--o{ interview_schedule_proposals : "negotiates"
    interview_schedules ||--o| technical_scorecards : "evaluated by"

    job_applications ||--o{ job_offers : "produces"
    job_offers ||--o{ job_offer_negotiations : "negotiates"

    employees ||--o{ schedules : "assigned"
    employees ||--o{ attendance_logs : "logs"
    employees ||--o{ geofence_exception_requests : "requests"
    employees ||--o{ overtime_requests : "files"
    employees ||--o{ leave_requests : "files"
    employees ||--o{ employee_leave_balances : "tracks"
    employees ||--o{ undertime_requests : "files"
    employees ||--o{ incident_reports : "subject of"
    employees ||--o{ offboarding_cases : "initiates"
    offboarding_cases ||--o{ offboarding_clearance_items : "tracks"
    payroll_periods ||--o{ payslips : "generates"
    employees ||--o{ payslips : "receives"
```

---

## 2. Table-by-Table Data Dictionary

### 2.1 Tenancy, Identity & RBAC
| Table | Primary Key | Tenant Key | Key Columns & Purpose |
| :--- | :--- | :--- | :--- |
| `tenants` | `id` (uuid) | `id` | `name`, `slug`, `company_policies` (jsonb), `default_hr_signatory_name`, `default_hr_signatory_title`, `default_hr_signatory_signature_path`. |
| `profiles` | `id` (uuid, FK `auth.users`) | `tenant_id` | `email`, `first_name`, `last_name`, `role` (`candidate`, `employee`, `hr_manager`, `admin`), `hr_role` (`hr_admin`, `hr_generalist`, `recruiter`, `payroll_officer`), `is_tenant_owner`, `ai_resume_generations_used`, `ai_resume_quota_reset_at`. |
| `tenant_invites` | `id` (uuid) | `tenant_id` | `email`, `hr_role`, `token_hash`, `expires_at`, `accepted_at`, `invited_by`. |

### 2.2 Recruitment, ATS & Interviews
| Table | Primary Key | Tenant Key | Key Columns & Purpose |
| :--- | :--- | :--- | :--- |
| `job_postings` | `id` (uuid) | `tenant_id` | `title`, `department_id`, `work_location_id`, `employment_type`, `work_setup`, `target_job_level`, `headcount`, `hired_count`, `walk_in_hires`, `role_policies` (jsonb), `offer_validity_days`, `status`, `is_published`. |
| `public_job_postings` | View | `tenant_id` | Sanitized public view of open, published jobs (raw `job_postings` `anon` select is revoked). |
| `resumes` | `id` (uuid) | — (user-owned) | `user_id` (FK `profiles`), `file_path`, `parsed_content` (jsonb), `is_default`. |
| `resume_versions` | `id` (uuid) | — | `application_id`, `resume_id`, `tailored_content` (jsonb). |
| `job_applications` | `id` (uuid) | `tenant_id` | `job_id`, `applicant_id`, `resume_id`, `status` (`applied`, `screening`, `interview`, `technical_interview`, `offer`, `hired`, `rejected`, `withdrawn`), `match_score`, `match_breakdown` (jsonb), `hr_notes`, `evaluation_rating`. |
| `interview_schedules` | `id` (uuid) | `tenant_id` | `application_id`, `applicant_id`, `interviewer_id`, `assigned_by`, `panelist_user_id`, `interview_type` (`hr_interview`, `technical_interview`), `mode` (`online`, `in_person`), `scheduled_at`, `duration_minutes`, `video_room_name`, `video_room_url`, `status`, `reminder_sent`, `ai_minutes` (jsonb), `ai_transcript`. |
| `interview_schedule_proposals` | `id` (uuid) | `tenant_id` | `interview_id`, `proposed_by`, `proposed_slots` (jsonb), `status`, `selected_slot`. |
| `technical_scorecards` | `id` (uuid) | `tenant_id` | `interview_id`, `application_id`, `panelist_id`, `technical_depth`, `problem_solving`, `communication`, `role_fit`, `overall_score`, `recommendation`, `evaluation_notes`, `locked_at`. |

### 2.3 Job Offers & Native `pdf-lib` Contracts
| Table | Primary Key | Tenant Key | Key Columns & Purpose |
| :--- | :--- | :--- | :--- |
| `job_offers` | `id` (uuid) | `tenant_id` | `application_id`, `job_id`, `status` (`DRAFT`, `SENT`, `NEGOTIATING`, `CANDIDATE_SIGNED`, `FULLY_SIGNED`, `HIRED`, `EXPIRED`, `WITHDRAWN`, `DECLINED`), `base_salary`, `pay_frequency`, `start_date`, `offer_validity_days`, `expires_at`, `contract_pdf_path`, `signed_contract_pdf_path`, `contract_sha256`, `signed_contract_sha256`, `candidate_signed_at`, `candidate_signer_ip`, `hr_countersigned_at`, `hr_countersigned_by`, `company_policies_snapshot` (jsonb), `role_policies_snapshot` (jsonb). |
| `job_offer_negotiations` | `id` (uuid) | `tenant_id` | `job_offer_id`, `proposed_salary`, `proposed_start_date`, `candidate_notes`, `hr_response`, `status`. |

### 2.4 Workforce, Geofencing, Leaves & Incident Reports
| Table | Primary Key | Tenant Key | Key Columns & Purpose |
| :--- | :--- | :--- | :--- |
| `employees` | `id` (uuid) | `tenant_id` | `user_id`, `employee_number`, `job_title`, `department_id`, `work_location_id`, `reports_to_employee_id`, `job_level` (`staff`, `team_lead`, `supervisor`, `manager`), `work_mode` (`onsite`, `hybrid`, `wfh`), `monthly_salary`, `pay_frequency`, `hire_date`, `employment_status`. |
| `office_branches` | `id` (uuid) | `tenant_id` | `name`, `address`, `latitude`, `longitude`, `radius_meters`. |
| `schedules` | `id` (uuid) | `tenant_id` | `employee_id`, `shift_start`, `shift_end`, `work_days` (text[]), `daily_work_modes` (jsonb). |
| `employee_work_mode_overrides` | `id` (uuid) | `tenant_id` | `employee_id`, `override_date`, `work_mode`, `reason`, `approved_by`. |
| `work_mode_requests` | `id` (uuid) | `tenant_id` | `employee_id`, `requested_date`, `requested_mode`, `reason`, `status`. |
| `employee_remote_residences` | `id` (uuid) | `tenant_id` | `employee_id`, `address`, `latitude`, `longitude`, `radius_meters`, `status` (`pending`, `approved`, `rejected`). |
| `attendance_logs` | `id` (uuid) | `tenant_id` | `employee_id`, `date`, `clock_in`, `clock_out`, `clock_in_lat`, `clock_in_lng`, `late_minutes`, `undertime_minutes`, `night_diff_minutes`, `overbreak_minutes`, `total_lunch_minutes`, `total_break_minutes`, `is_rest_day_work`. |
| `geofence_exception_requests` | `id` (uuid) | `tenant_id` | `employee_id`, `attendance_log_id`, `work_date`, `distance_meters`, `justification`, `status` (`pending`, `approved`, `rejected`), `reviewed_by`. |
| `attendance_correction_requests` | `id` (uuid) | `tenant_id` | `employee_id`, `attendance_log_id`, `work_date`, `requested_clock_in`, `requested_clock_out`, `reason`, `status`. |
| `overtime_requests` | `id` (uuid) | `tenant_id` | `employee_id`, `work_date`, `start_time`, `end_time`, `overtime_type` (`regular`, `rdot`), `reason`, `status`. |
| `leave_requests` | `id` (uuid) | `tenant_id` | `employee_id`, `leave_type`, `start_date`, `end_date`, `days_count`, `reason`, `supervisor_status`, `hr_status`, `status`. |
| `employee_leave_balances` | `id` (uuid) | `tenant_id` | `employee_id`, `year`, `leave_type`, `entitled_days`, `used_days`, `remaining_days`. |
| `undertime_requests` | `id` (uuid) | `tenant_id` | `employee_id`, `work_date`, `undertime_type`, `requested_in`, `requested_out`, `undertime_minutes`, `deduction_mode` (`payroll_deduction`, `leave_offset`), `status`. |
| `incident_reports` | `id` (uuid) | `tenant_id` | `case_number`, `employee_id`, `reported_by`, `category`, `description`, `status`, `nte_pdf_path`, `decision_pdf_path`, `employee_acknowledged_at`, `employee_signature_path`. |

### 2.5 Payroll, Offboarding & Notifications
| Table | Primary Key | Tenant Key | Key Columns & Purpose |
| :--- | :--- | :--- | :--- |
| `payroll_periods` | `id` (uuid) | `tenant_id` | `period_start`, `period_end`, `pay_date`, `frequency`, `status` (`draft`, `pending_approval`, `approved`, `rejected`). |
| `payslips` | `id` (uuid) | `tenant_id` | `payroll_period_id`, `employee_id`, `basic_pay`, `overtime_pay`, `allowances`, `bonuses`, `gross_pay`, `sss_contribution`, `philhealth_contrib`, `pagibig_contrib`, `withholding_tax`, `other_deductions`, `total_deductions`, `net_pay`, `remarks`, `is_published`. |
| `offboarding_cases` | `id` (uuid) | `tenant_id` | `employee_id`, `separation_type`, `status` (`pending_review`, `clearance_in_progress`, `final_pay_ready`, `completed`, `cancelled`), `notice_date`, `last_working_day`, `tl_acknowledged_at`, `final_pay_breakdown` (jsonb), `resignation_letter_path`, `coe_pdf_path`, `clearance_pdf_path`. |
| `offboarding_clearance_items` | `id` (uuid) | `tenant_id` | `offboarding_case_id`, `department`, `item_title`, `status` (`pending`, `cleared`, `flagged`), `cleared_by`, `cleared_at`. |
| `notifications` | `id` (uuid) | `tenant_id` | `user_id`, `type`, `title`, `body`, `action_url`, `portal_scope`, `read_at`. |

---

## 3. Row-Level Security (RLS) & PostgreSQL RPCs

### Key Security-Definer Helpers & RPCs
- `current_tenant_id()` — Resolves authenticated user's `tenant_id` without RLS recursion.
- `current_user_is_owner()` / `current_user_is_hr_manager()` / `has_hr_role(roles)` — Tenant-scoped HR role checks.
- `is_direct_supervisor(p_employee_id)` — Checks `reports_to_employee_id` hierarchy.
- `can_hr_view_profile(p_profile_id)` / `can_panelist_view_profile(p_profile_id)` / `can_panelist_view_application(p_application_id)` — Recursion-safe RLS helpers for ATS & technical panelists.
- `create_tenant_for_hr(...)` / `accept_hr_invite(...)` — Atomic HR workspace onboarding & invite acceptance.
- `handle_new_user()` — Auth trigger creating `profiles` on signup.
- `handle_hire_finalization()` — Trigger synchronizing hired status and employee creation.
- `verify_and_consume_overtime_request()` — Guards overtime approval/consumption.
- `enforce_technical_scorecard_lock()` — Prevents editing scorecards after leaving `technical_interview`.
- `enforce_strict_onsite_interview()` — Enforces branch location on onsite interviews.
- `guard_incident_report_employee_update()` / `guard_offboarding_case_employee_update()` — Restricts employee updates to acknowledgment/explanation fields only.

---

## 4. Supabase Storage Buckets

| Bucket ID | Visibility | Size Limit | Purpose & Access Control |
| :--- | :--- | :--- | :--- |
| `resumes` | Private / Bucket-configured | — | Applicant resume PDFs (`getResumeBucketName()` in `lib/supabase/storage.ts`). |
| `job-offer-contracts` | Private (`public: false`) | 15 MB | Draft & signed `pdf-lib` contracts, plus reusable HR signatory PNGs (`job_offer_contracts_*` RLS). |
| `incident-reports` | Private (`public: false`) | 10 MB | NTE PDFs, employee explanations, and Notice of Decision PDFs. |
| `offboarding-documents` | Private (`public: false`) | 10 MB | Resignation letters, clearance forms, and Certificates of Employment (COE). |
