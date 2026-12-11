# Kayod — System Context & Single Source of Truth

> **Last Audited:** 2026-12-07 | **Target Market:** Philippine SMEs, BPOs & Multi-Tenant Enterprises  
> **Framework:** Next.js 16.2.3 (App Router, Turbopack), React 19.2.4, TypeScript 6, Tailwind CSS 4, Supabase (PostgreSQL + Auth + Realtime + Storage)

---

## 1. System Identity & Multi-Tenant Architecture

**Kayod** (`kayod-app`) is a multi-tenant Philippine Human Resource Information System (HRIS) and Applicant Tracking System (ATS) built as a B2B SaaS platform. Each employer organization operates as an isolated **tenant** (`public.tenants`) with strict tenant-scoped Row-Level Security (RLS) across all HR, workforce, attendance, payroll, and offboarding tables.

### Role & Portal Topology
1. **Public Portal** (`/`, `/jobs`, `/jobs/[id]`, `/job-offer/[offerId]`, `/login`, `/register/*`):
   - Public job board backed by the `public_job_postings` view (anonymous access to raw `job_postings` is revoked).
   - Separate registration flows for **Applicants** (`/register/applicant`) and **HR Workspaces** (`/register/hr`, supporting both atomic workspace creation via `registerHrWorkspaceAtomic` and `?invite=<token>` acceptance via `acceptHrInviteAtomic`).
2. **Applicant PWA Portal** (`app/(pwa)/applicant/**`):
   - Dashboard, job search, AI resume builder/tailor, application status tracker, interview schedule & negotiation, native WebRTC interview room, and native `pdf-lib` offer signing.
3. **Employee & Supervisor PWA Portal** (`app/(pwa)/employee/**`, `app/(pwa)/team/**`):
   - Dashboard, Leaflet geofenced clock-in/out & break tracking, out-of-zone justifications, leave & undertime filing, payslip viewing, onboarding & offboarding self-service.
   - **Team Lead / Supervisor / Manager** (`job_level` in `team_lead | supervisor | manager`) extensions: team approvals (`/team/approvals`), direct-report schedule & work-mode overrides, technical interview rooms & scorecards (`/employee/team/interviews/[id]`), and team offboarding clearance.
4. **HR Dashboard Portal** (`app/(dashboard)/hr/**` and `app/(hr)/hr/**`):
   - Role-based sub-roles (`profiles.hr_role`): `hr_admin`, `hr_generalist`, `recruiter`, and `payroll_officer` enforced via `lib/rbac/permissions.ts` and `lib/rbac/server.ts`.
   - Job requisitions, ATS Kanban/list pipeline, native WebRTC HR interviews & AI minutes, 2-tier Company & Role Policies, `pdf-lib` contract generation & countersigning, employee directory, branch geofences, attendance/leave/undertime/IR queues, Philippine statutory payroll, and offboarding.

---

## 2. Tech Stack & Strict Dependency Guardrails

| Layer | Technology / Library | Guardrails & Deprecations |
| :--- | :--- | :--- |
| **Core Framework** | Next.js `^16.2.3`, React `19.2.4`, TypeScript `^6` | Uses `proxy.ts` (Next.js 16 middleware convention) calling `updateSession()` from `lib/supabase/middleware.ts`. Always check `node_modules/next/dist/docs/` before changing Next.js APIs. |
| **Styling** | Tailwind CSS `^4` (`@tailwindcss/postcss`), `lucide-react`, `sonner` | **Light-mode only.** Primary anchor `#1E1B4B` (deep navy/royal indigo), crisp `#FFFFFF` surfaces, cool slate/indigo-tinted neutrals (`#F5F6FB` / `#F7F6FC`). **NO `dark:` overrides** or dark-mode themes. |
| **Backend & DB** | Supabase (`@supabase/supabase-js`, `@supabase/ssr`) | Multi-tenant PostgreSQL with RLS, Triggers, Security-Definer RPCs, Realtime Broadcast, and Private Storage Buckets. |
| **Video Interviews** | **Native WebRTC** (`RTCPeerConnection` + Supabase Realtime Broadcast + `/api/turn-credentials`) | **Jitsi and Daily.co are completely dropped/deprecated.** Agents **MUST NOT** install `@jitsi/react-sdk`, Jitsi iframe APIs, or `@daily-co/*`. |
| **Contracts & E-Sign** | **`pdf-lib` + HTML5 Canvas / Image Upload** (`lib/job-offer-contract-pdf.ts`, `lib/signature-validation.ts`) | **DocuSeal is completely dropped/deprecated.** Agents **MUST NOT** re-introduce DocuSeal or paid third-party e-signature SaaS wrappers. |
| **AI & Resume** | `@google/genai` (`^3.6.1`), OpenRouter (`google/gemini-2.5-flash-lite`), `unpdf`, `lib/gemini.ts` | Used for resume parsing/tailoring, 60/40 hybrid match scoring (OpenRouter), and host-only AI interview minutes (`@google/genai`). |
| **Maps & Geofencing** | `leaflet` (`^1.9.4`), `react-leaflet` (`^5.0.0`), Nominatim (`lib/nominatim.ts`) | Haversine distance (`lib/haversine.ts`) against `office_branches` or `employee_remote_residences`. |
| **Testing** | Vitest `^2.1.9`, `@testing-library/react`, `jsdom` | Run via `npm test`. |

### Cleanup Status
- Deprecated `@docuseal/react`, dead DocuSeal handlers/tests/docs, Jitsi provider branches, `eslint.config.js`, and `dark:` UI overrides have been purged.
- Legacy SQL columns in historical migrations (`supabase/migrations/`) are intentionally preserved for migration replayability.
- `.env.local` may still contain unused `JAAS_*` / `DOCUSEAL_*` keys locally (excluded from `.env.example`).

---

## 3. Annotated Directory Map

- `app/` — Next.js App Router pages, layouts, Server Actions, and Route Handlers:
  - `app/(auth)/` — Login, registration (`/register/applicant`, `/register/hr`), password reset, and `actions/offer-actions.ts`.
  - `app/(dashboard)/hr/` — HR workspace (jobs, applicants, interviews, offers, payroll, payslips, policies, incidents, offboarding, reports, settings, signed-documents).
  - `app/(hr)/hr/` — HR workforce operations (attendance, employees/[id], leaves, notifications, profile, schedules, settings/branches).
  - `app/(pwa)/` — Mobile-first PWA portals for `applicant/`, `employee/`, and `team/` (supervisors/TLs).
  - `app/actions/` — Shared domain Server Actions (`applications.ts`, `company-policies.ts`, `incident-reports.ts`, `interview-negotiation.ts`, `interview-reminders.ts`, `interviews.ts`, `offboarding.ts`, `offer-negotiation.ts`, `offers.ts`, `onboarding-documents.ts`, `payslips.ts`, `promotion.ts`, `technical-interviews.ts`, `undertime.ts`).
  - `app/api/` — REST Route Handlers (resumes, match scoring, geocoding, interviews/minutes/reminders, `/api/turn-credentials`, `/api/job-offers/[jobOfferId]/sign`, pre-employment upload, HR hire confirmation).
- `components/` — Reusable React UI components grouped by domain (`auth/`, `dev/`, `disciplinary/`, `employee/`, `hr/`, `interviews/`, `job-offer/`, `jobs/`, `landing/`, `layout/`, `maps/`, `notifications/`, `offboarding/`, `offer-letter-ph/`, `profile/`, `pwa/`, `schedule/`, `shared/`, `ui/`, `undertime/`).
- `lib/` — Pure business logic, calculators, PDF generators, Supabase clients, and RBAC (`payroll-calculator.ts`, `job-offer-contract-pdf.ts`, `offboarding-calculations.ts`, `offboarding-pdf.ts`, `disciplinary-pdf.ts`, `kayod-resume-pdf.ts`, `matching.ts`, `match-scoring.ts`, `geofence-resolver.ts`, `haversine.ts`, `webrtc-ice.ts`, `signature-validation.ts`, `rbac/permissions.ts`, `rbac/server.ts`, `supabase/*`).
- `context/` — `LayoutContext.tsx` for shell layout state.
- `supabase/` — `schema.sql`, 48+ incremental SQL migrations (`supabase/migrations/`), and `seeds/`.
- `docs/` — Architecture, SRS, Database, API, Compliance/Payroll, Design System, and Testing/Deployment specifications.

---

## 4. Database Schema, RLS Policies & Storage Buckets

Core tables (see [docs/DATABASE.md](file:///c:/Projects/KayodApp/docs/DATABASE.md) for full dictionary & ERD):
- **Tenancy & Auth:** `tenants`, `profiles`, `tenant_invites`.
- **Recruitment & ATS:** `job_postings`, `public_job_postings` (view), `resumes`, `resume_versions`, `job_applications` (and legacy `applications`), `interview_schedules` (and `interviews`), `interview_schedule_proposals`, `technical_scorecards`.
- **Offers & Contracts:** `job_offers`, `job_offer_negotiations`.
- **Workforce & Attendance:** `employees`, `office_branches`, `work_locations`, `schedules`, `employee_work_mode_overrides`, `work_mode_requests`, `employee_remote_residences`, `attendance_logs`, `attendance_correction_requests`, `geofence_exception_requests`, `overtime_requests`.
- **Leaves, Undertime & IR:** `leave_requests`, `employee_leave_balances`, `undertime_requests`, `incident_reports`.
- **Payroll & Offboarding:** `payroll_periods`, `payslips`, `offboarding_cases`, `offboarding_clearance_items`, `notifications`.

**Supabase Storage Buckets:**
- `resumes` — Applicant resume PDFs (`lib/supabase/storage.ts`).
- `job-offer-contracts` (private, 15 MB limit) — Draft/signed `pdf-lib` employment contracts and reusable HR signatory signatures.
- `disciplinary-docs` (private, 15 MB limit) — NTE, employee explanation, and Notice of Decision PDFs.
- `offboarding-docs` (private, 15 MB limit) — Resignation letters, Final Pay statements, and Certificates of Employment (COE).

---

## 5. End-to-End Core Domain Workflows

1. **ATS & Hybrid Match Scoring (`lib/matching.ts`, `lib/match-scoring.ts`):**
   - `v2-60pdf-40ai` scorer: 60% deterministic section similarity (skills 35%, experience/OJT/capstone 35%, education 15%, achievements/certs 15%, PII-stripped) + 40% Gemini AI role-scope & seniority reasoning.
2. **Native WebRTC Interviews (`components/interviews/InterviewRoomPage.tsx`, `app/(dashboard)/hr/interviews/[id]/room/interview-room.tsx`):**
   - Signaling over Supabase Realtime Broadcast (`interview-room-${roomId}` channel: `join`, `offer`, `answer`, `ice-candidate`, `screen-share`).
   - ICE config fetched from `/api/turn-credentials` (`lib/webrtc-ice.ts`).
   - **10-minute pre-interview reminders** via `lib/interview-reminders.ts` & `/api/interviews/check-reminders`; **5-minute room closing warning** (`showEndingWarning`) via `closesAt`.
   - **AI Minutes** (`/api/interviews/[interviewId]/generate-minutes`): Host-only Web Speech API live transcription + Gemini structured minutes (`AiMinutesCard.tsx`).
3. **`pdf-lib` Contract & E-Signature (`lib/job-offer-contract-pdf.ts`, `app/api/job-offers/[jobOfferId]/sign/route.ts`):**
   - Generates a 7-section Philippine Labor Code employment contract merging Tier 1 (`tenants.company_policies`) and Tier 2 (`job_postings.role_policies` + clause tags).
   - Candidate draws/uploads PNG signature (`validateSignatureBytes()` in `lib/signature-validation.ts`, min 1,800 bytes, max 512 KB, min 100×40 px) with RA 8792 attestation; HR countersigns using reusable signature or inline pad, triggering SHA-256 hashing and dual-sign auto-hire.
4. **Geofenced Attendance & Leave/Undertime (`lib/geofence-resolver.ts`, `lib/haversine.ts`):**
   - Resolves daily work mode (`onsite` vs `wfh` vs `off`, including supervisor overrides) and validates GPS coordinates via Haversine distance against `office_branches.radius_meters` or approved `employee_remote_residences`. Out-of-zone clock-ins route to `geofence_exception_requests`.
5. **Philippine Statutory Payroll (`lib/payroll-calculator.ts`):**
   - Computes pro-rata basic pay (22-day divisor), OT (+25%), RDOT (+30% first 8h, +69% >8h), NSD (+10% 10PM–6AM, compounded on OT/RDOT), late/undertime/overbreak/absence deductions, De Minimis tax shields, SSS (5% EE on ₱5k–₱35k MSC), PhilHealth (2.5% EE, ₱10k–₱100k), Pag-IBIG (2% EE, max ₱200/mo), and BIR TRAIN withholding tax.
6. **Philippine Offboarding (`lib/offboarding-calculations.ts`, `lib/offboarding-server.ts`):**
   - Resignation filing (30-day Art. 300 notice), TL acknowledgment, 4-department clearance (`Supervisor / Operations`, `IT & Company Assets`, `Finance & Payroll`, `HR Admin`), final pay computation (unpaid salary + pro-rated 13th month + SIL conversion − deductions), and `pdf-lib` COE/clearance PDFs.

---

## 6. Philippine Regulatory & Compliance Rules

- **Labor Code of the Philippines:** Art. 83–87 (8h workday, OT +25%/+30%, NSD +10%), Art. 296 [281] (180-day probationary period & regularization KPIs), Art. 297 [282] (twin-notice due process for Incident Reports/NTE), Art. 300 [285] (30-day resignation notice), Art. 95 (5-day Service Incentive Leave), P.D. 851 (13th Month Pay).
- **Statutory Deductions & Tax:** BIR TRAIN Law (RA 10963) withholding brackets, SSS (2025/2026 5% EE share), PhilHealth (5% total / 2.5% EE), Pag-IBIG (HDMF 2% EE capped at ₱200/mo).
- **RA 10173 (Data Privacy Act of 2012):** Strict tenant isolation via RLS, PII stripping before AI match scoring, private storage buckets with signed URLs, and confidentiality clauses in contracts.
- **RA 8792 (Electronic Commerce Act of 2000):** Explicit electronic signature attestation (`ra8792Attested`), signer IP/timestamp audit trail, and SHA-256 PDF integrity hashes (`contract_sha256`, `signed_contract_sha256`).

---

## 7. UI/UX Standards & Commands

- **Light-Mode Only:** `#1E1B4B` primary navy/indigo, `#FFFFFF` cards, `#F5F6FB` / `#F7F6FC` canvas, slate neutrals. Zero `dark:` classes.
- **Commands:**
  - `npm run dev` — Start Next.js dev server (`node --no-deprecation node_modules/next/dist/bin/next dev`)
  - `npm run build` — Production build
  - `npm run lint` — ESLint (`eslint.config.mjs`)
  - `npx tsc --noEmit` — TypeScript check
  - `npm test` — Run Vitest suite (`vitest run`)
