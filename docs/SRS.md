# Software Requirements Specification (SRS) — Kayod

> **System:** Kayod Multi-Tenant Philippine HRIS & ATS  
> **Version:** 2.0 (Native WebRTC & `pdf-lib` Contract Cutover)

---

## 1. Purpose, Scope & Product Perspective

**Kayod** is a multi-tenant B2B SaaS platform tailored for Philippine SMEs, BPOs, and enterprises. It unifies:
1. **Applicant Tracking System (ATS):** Public job board, AI-assisted resume builder & tailoring, 60/40 hybrid resume-to-job match scoring, and multi-stage candidate pipeline.
2. **Native WebRTC Interviews:** In-app video interviewing with Supabase Realtime Broadcast signaling, 10-minute pre-interview reminders, 5-minute room closing warnings, host-only AI minutes, and technical scorecards.
3. **Native `pdf-lib` Contracts & Onboarding:** 2-tier Company & Role Policy engine, 7-section Philippine Labor Code contract PDF generation, HTML5 Canvas / image-upload dual e-signature with RA 8792 attestation, and pre-employment document collection.
4. **Workforce Operations & Geofenced Attendance:** Leaflet + Haversine geofencing for office branches and approved WFH residences, out-of-zone justifications, shift scheduling, overtime, undertime, leave routing, and Incident Reports (NTE).
5. **Philippine Statutory Payroll & Offboarding:** BIR TRAIN, SSS, PhilHealth, Pag-IBIG, De Minimis exemptions, 13th-month & SIL final pay, 4-department clearance, and `pdf-lib` COE generation.

---

## 2. User Classes & RBAC Matrix

Roles are resolved via `profiles.role` (`lib/roles.ts`), `profiles.hr_role` (`lib/rbac/permissions.ts`), and `employees.job_level` (`staff | team_lead | supervisor | manager`).

| User Class | Portal Route(s) | Core Capabilities |
| :--- | :--- | :--- |
| **Public (Unauthenticated)** | `/`, `/jobs`, `/jobs/[id]`, `/login`, `/register/*` | Browse `public_job_postings`, register as Applicant or HR workspace, accept HR invite (`?invite=`). |
| **Applicant (`candidate`)** | `/applicant/**`, `/job-offer/[offerId]` | Build/upload/tailor AI resumes, apply to jobs, negotiate interview slots, join WebRTC rooms, negotiate & e-sign `pdf-lib` offers, upload pre-employment docs. |
| **Employee (`employee`, `staff`)** | `/employee/**` | Geofenced clock-in/out & breaks, out-of-zone justification, WFH residence registration, file leaves/OT/undertime/corrections, view payslips, acknowledge IR/NTE, file resignation. |
| **Supervisor / Team Lead** (`job_level`: `team_lead`, `supervisor`, `manager`) | `/employee/team`, `/team/approvals`, `/employee/team/interviews/[id]` | Approve direct-report leaves, OT, work-mode overrides, undertime, and geofence exceptions; conduct technical interviews & submit locked scorecards; acknowledge team offboarding. |
| **Recruiter** (`hr_role: recruiter`) | `/hr/jobs`, `/hr/applicants`, `/hr/interviews`, `/hr/offers` | Manage job postings (`jobs:manage`), ATS pipeline (`ats:manage`), conduct HR interviews (`interviews:conduct`), draft & send standard offers (`offers:draft`, `offers:send_standard`). |
| **Payroll Officer** (`hr_role: payroll_officer`) | `/hr/payroll`, `/hr/payslips`, `/hr/attendance` | Manage attendance operations (`attendance:manage`), run payroll & publish payslips (`payroll:manage`), read-only workforce/leaves. |
| **HR Generalist** (`hr_role: hr_generalist`) | `/hr/**` | Approve offers (`offers:approve_and_send`), confirm hires (`hires:confirm`), manage workforce (`workforce:manage`), final-approve leaves (`leaves:final_approve`), manage IR (`ir:manage`). |
| **HR Admin (`hr_admin` / Tenant Owner)** | `/hr/**`, `/hr/settings`, `/hr/policies` | Full `ALL_PERMISSIONS` including role management (`settings:manage_roles`), branch geofences, company policy defaults, and reusable HR signatory signature. |

---

## 3. Functional Requirements

### 3.1 Recruitment & ATS
- **FR-01 (Public Job Board):** Anonymous users shall browse published, non-closed jobs via `public_job_postings` with filters for query (`q`), `employment_type`, `work_setup`, `location`, and `job_category`.
- **FR-02 (AI Resume Builder & Tailoring):** Applicants shall create/parse resumes (`/api/create-resume`, `/api/upload-resume`), enhance/tailor them via Gemini (`/api/enhance-resume`, `/api/tailor-resume`) within per-user quota (`20261225_ai_resume_generation_quota.sql`), and export branded PDFs (`lib/kayod-resume-pdf.ts`).
- **FR-03 (60/40 Hybrid Match Scoring):** Upon application or recalculation (`/api/compute-match-score`), the system shall compute `v2-60pdf-40ai` scores (60% deterministic section similarity with PII stripped + 40% Gemini AI reasoning) and persist breakdowns on `job_applications`.
- **FR-04 (ATS Pipeline):** HR/Recruiters shall progress candidates through `applied` → `screening` → `interview` / `technical_interview` → `offer` → `hired` / `rejected`, enforcing job headcount guardrails (`lib/job-headcount.ts`).

### 3.2 Native WebRTC Interviews & AI Minutes
- **FR-05 (Interview Scheduling & Negotiation):** HR shall schedule HR interviews and assign Supervisors/TLs to technical interviews; applicants may propose alternative slots via `interview_schedule_proposals`. Strict onsite interviews enforce branch location (`enforce_strict_onsite_interview()`).
- **FR-06 (Native WebRTC Room):** Online interviews shall connect HR/Supervisor and Applicant peer-to-peer using `RTCPeerConnection`, `/api/turn-credentials`, and Supabase Realtime Broadcast (`interview-room-${roomId}`). Jitsi and Daily.co are strictly prohibited.
- **FR-07 (10-Minute Reminders & Closing Warning):** `/api/interviews/check-reminders` shall dispatch scoped notifications 10 minutes before `scheduled_at` (`INTERVIEW_REMINDER_WINDOW_MS = 600_000`). Active rooms shall display a 5-minute `showEndingWarning` banner prior to `closesAt`.
- **FR-08 (Host-Only AI Minutes & Technical Scorecards):** Hosts (HR/Supervisors) may capture live Web Speech API transcripts and generate structured AI minutes (`/api/interviews/[interviewId]/generate-minutes`). Technical interviewers submit 4-dimension scorecards (`technical_scorecards`), locked once the application leaves `technical_interview`.

### 3.3 Onboarding & `pdf-lib` Contracts
- **FR-09 (2-Tier Policy Engine):** HR Admins configure Tier 1 company policies (`tenants.company_policies`) and Tier 2 role policies + clause tags (`job_postings.role_policies`), snapshotted onto `job_offers` upon send.
- **FR-10 (Native `pdf-lib` Contract & Dual E-Signature):** `lib/job-offer-contract-pdf.ts` renders a 7-section Philippine Labor Code contract. Candidates sign via HTML5 Canvas (`SignaturePad.tsx`) with RA 8792 attestation (`validateSignatureBytes()`), and HR countersigns to trigger SHA-256 hashing and auto-hire (`20261224_dual_sign_auto_hire_and_offer_expiration.sql`).
- **FR-11 (Offer Negotiation & Expiration):** Candidates may counter-propose salary/start date (`job_offer_negotiations`); offers auto-expire after `offer_validity_days` (default 7).
- **FR-12 (Pre-Employment & Employee Activation):** Hired candidates upload pre-employment requirements (`/api/pre-employment/upload`) and activate their employee profile (`/api/applicant/activate-employee`).

### 3.4 Geofenced Attendance, Leave, Undertime & IR
- **FR-13 (Geofenced Clock-In/Out):** `lib/geofence-resolver.ts` resolves daily work mode (`onsite`, `wfh`, `off`) and verifies GPS coordinates via Haversine distance (`lib/haversine.ts`). Out-of-zone attempts require a `geofence_exception_requests` justification routed to Supervisor/HR.
- **FR-14 (Leaves, Undertime & Overtime):** Employees file leave requests (VL/SL/SIL/etc. against `employee_leave_balances`), undertime requests (half-day or early-out with payroll deduction or leave offset), and overtime requests (`verify_and_consume_overtime_request()`), routed hierarchically to Supervisor → HR.
- **FR-15 (Incident Reports & Twin-Notice NTE):** HR/Supervisors file Incident Reports (`incident_reports`) generating `pdf-lib` NTE and Notice of Decision PDFs (`lib/disciplinary-pdf.ts`) with employee acknowledgment signatures.

### 3.5 Statutory Payroll & Offboarding
- **FR-16 (Philippine Statutory Payroll):** HR/Payroll Officers create `payroll_periods`, compute `payslips` via `lib/payroll-calculator.ts` (BIR TRAIN, SSS, PhilHealth, Pag-IBIG, OT/RDOT/NSD, deductions, De Minimis), and publish payslips to employees.
- **FR-17 (Philippine Offboarding):** Employees or HR initiate `offboarding_cases` (voluntary resignation with 30-day notice, just/authorized cause, end of contract). Supervisors acknowledge, 4 departments clear `offboarding_clearance_items`, HR computes final pay (`lib/offboarding-calculations.ts`), and `pdf-lib` generates COE & clearance PDFs (`lib/offboarding-pdf.ts`).

---

## 4. Non-Functional Requirements

- **NFR-01 (Multi-Tenant Isolation):** All tenant tables enforce Supabase RLS using `current_tenant_id()`. Cross-tenant reads/writes are denied at the database layer.
- **NFR-02 (RA 10173 Data Privacy):** Resume PII is stripped prior to Gemini AI scoring; contracts, IR PDFs, and offboarding documents are stored in private buckets accessed only via short-lived signed URLs.
- **NFR-03 (Auditability & Integrity):** Signed contracts store `contract_sha256`, `signed_contract_sha256`, `candidate_signer_ip`, and timestamps.
- **NFR-04 (UI Consistency):** Light-mode only (`#1E1B4B` primary, `#FFFFFF` surfaces, slate neutrals); zero `dark:` overrides.
- **NFR-05 (Performance & Responsiveness):** Next.js App Router with Server Components, Turbopack, and mobile-first PWA shells for Applicants and Employees.
