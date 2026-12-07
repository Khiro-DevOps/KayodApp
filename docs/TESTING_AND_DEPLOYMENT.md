# Testing & Deployment Guide — Kayod

---

## 1. Environment Variables

> **Template:** See `.env.example` at the repository root for all required variable names. Below are the **required** variable names and descriptions.

### Required Variables
| Variable | Scope | Description |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_SITE_URL` | Public | Canonical site URL for redirects & metadata |
| `NEXT_PUBLIC_APP_URL` | Public | Application base URL for invite/offer links |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | Supabase anonymous/publishable key |
| `NEXT_PUBLIC_SUPABASE_BUCKET_NAME` | Public | Resume storage bucket name (defaults to `resumes`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only | Supabase service role key for `getAdminClient()` |
| `GEMINI_API_KEY` | Server-only | Google Gemini API key (match scoring, resume AI, interview minutes) |
| `OPENROUTER_API_KEY` | Server-only | OpenRouter API key (fallback/auxiliary AI) |
| `NEXT_PUBLIC_STUN_URL` | Public | STUN server URL for WebRTC (defaults to `stun:stun.l.google.com:19302`) |
| `TURN_URL` | Server-only | TURN relay URL served via `/api/turn-credentials` |
| `TURN_USERNAME` | Server-only | TURN relay username |
| `TURN_CREDENTIAL` | Server-only | TURN relay credential |

### Deprecated Variables Flagged for Removal in `.env.local`
- **Jitsi / JaaS (Dropped):** `NEXT_PUBLIC_JAAS_APP_ID`, `JAAS_APP_ID`, `JAAS_KEY_ID`, `JAAS_PRIVATE_KEY`
- **DocuSeal (Dropped):** `DOCUSEAL_API_KEY`, `DOCUSEAL_BASE_URL`, `DOCUSEAL_WEBHOOK_SECRET`

---

## 2. Vitest Suite & Critical Test Scenarios

Configured in `vitest.config.ts` (`environment: "jsdom"`, `setupFiles: ["./vitest.setup.ts"]`, `@` alias).

### Existing Test Files (27 files)
- **RBAC & Auth:** `lib/rbac/permissions.test.ts`, `lib/auth-routing.test.ts`, `lib/safe-redirect.test.ts`, `app/(auth)/register/hr/actions.test.ts`
- **ATS & Matching:** `lib/matching.test.ts`, `lib/applicant-jobs.test.ts`, `lib/job-headcount.test.ts`
- **WebRTC & Interviews:** `lib/webrtc-ice.test.ts`, `lib/interview-negotiation.test.ts`, `lib/interview-reminders.test.ts`, `lib/technical-interviews.test.ts`
- **Contracts & Signatures:** `lib/job-offer-contract.test.ts`, `lib/signature-validation.test.ts`, `lib/offer-status.test.ts`, `lib/hr-offers-scope.test.ts`, `lib/role-policy-matching.test.ts`, `app/(auth)/actions/offer-actions.test.ts`, `app/actions/offers.test.ts`
- **Attendance, Leave, Undertime & IR:** `lib/geofence-exceptions.test.ts`, `lib/schedule-policy.test.ts`, `lib/phase2-leave-and-shift.test.ts`, `lib/undertime.test.ts`, `lib/incident-reports.test.ts`, `lib/workforce-hierarchy.test.ts`
- **Payroll, Offboarding & Notifications:** `lib/payroll-calculator.test.ts`, `lib/offboarding.test.ts`, `lib/notifications.test.ts`

### Commands
```powershell
npm run lint
npx tsc --noEmit
npm test
npm run build
```

---

## 3. Pre-Deployment Checklist

1. **Database Migrations:** Apply all migrations in `supabase/migrations/` in chronological order (`20261009_*` → `20261226_*`), verifying RLS is enabled on all tenant tables and private buckets (`job-offer-contracts`, `incident-reports`, `offboarding-documents`) exist.
2. **Environment Hygiene:** Verify all required Supabase, Gemini, and TURN/STUN env vars are set in production; remove deprecated `JAAS_*` and `DOCUSEAL_*` secrets.
3. **Quality Gates:** Confirm `npm run lint`, `npx tsc --noEmit`, `npm test`, and `npm run build` pass with zero errors.
4. **Security Verification:** Confirm `anon` has no direct `SELECT` on `job_postings` (uses `public_job_postings`), `/api/dev/*` is gated to `development`, and `proxy.ts` enforces session checks.
