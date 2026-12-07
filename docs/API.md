# Server Actions & API Reference — Kayod

---

## 1. REST Route Handlers (`app/api/**`)

### 1.1 Recruitment, Resumes & Match Scoring
| Endpoint | Method | Auth / Role | Request / Payload | Response & Side Effects |
| :--- | :--- | :--- | :--- | :--- |
| `/api/create-resume` | `POST` | Authenticated (`candidate`) | Resume form JSON | Persists structured resume in `resumes` and generates `pdf-lib` PDF. |
| `/api/upload-resume` | `POST` | Authenticated (`candidate`) | `multipart/form-data` (PDF) | Validates & uploads PDF to `resumes` bucket, parses text via `unpdf`. |
| `/api/enhance-resume` | `POST` | Authenticated (`candidate`) | `{ resumeId, ... }` | Calls Gemini AI to enhance resume sections within AI generation quota. |
| `/api/tailor-resume` | `POST` | Authenticated (`candidate`) | `{ resumeId, jobId }` | Tailors resume to target job posting via Gemini AI; stores in `resume_versions`. |
| `/api/check-resume` | `GET` | Authenticated | Query params | Checks resume existence/completeness for the authenticated user. |
| `/api/delete-resume` | `DELETE`/`POST` | Authenticated (`candidate`) | `{ resumeId }` | Deletes resume record and storage object. |
| `/api/resume/[resumeId]` | `GET` | Authenticated (Owner or HR) | Path `resumeId` | Returns resume metadata/signed URL. |
| `/api/resume/[resumeId]/download` | `GET` | Authenticated (Owner or HR) | Path `resumeId` | Streams or redirects to signed PDF download. |
| `/api/hr/resume/[resumeId]` | `GET` | HR (`ats:view`) | Path `resumeId` | Tenant-scoped HR signed URL access to applicant resume. |
| `/api/compute-match-score` | `POST` | Authenticated | `{ applicationId, forceRecompute? }` | Runs `computeAndStoreMatchScore()` (`v2-60pdf-40ai` hybrid scorer) and updates `job_applications`. |
| `/api/applications/[applicationId]/status` | `PATCH`/`POST` | HR (`ats:manage`) | `{ status }` | Updates application pipeline stage with headcount/state checks. |
| `/api/save-hr-notes` | `POST` | HR (`ats:manage`) | `{ applicationId, notes }` | Persists HR evaluation notes on `job_applications`. |

### 1.2 Native WebRTC Interviews & AI Minutes
| Endpoint | Method | Auth / Role | Request / Payload | Response & Side Effects |
| :--- | :--- | :--- | :--- | :--- |
| `/api/turn-credentials` | `GET` | Authenticated | None | Returns `{ iceServers }` from `buildIceServers(process.env)` (`Cache-Control: no-store`). |
| `/api/interviews/check-reminders` | `GET`/`POST` | Authenticated / Cron | Optional `userId` | Calls `dispatchDueInterviewReminders()`; sends 10-minute pre-interview notifications to strictly scoped participants. |
| `/api/interviews/set-preference` | `POST` | Authenticated (`candidate`) | `{ interviewId, ... }` | Records applicant interview slot preference. |
| `/api/interviews/[interviewId]/complete` | `POST` | HR / Panelist | `{ notes?, rating? }` | Marks interview completed and records evaluation. |
| `/api/interviews/[interviewId]/generate-minutes` | `POST` | Assigned HR or Supervisor/Panelist (Applicants `403`) | `{ transcript?, manualNotes?, interviewType?, candidateName?, jobTitle? }` | Generates structured AI minutes via Gemini (`@google/genai`) and saves `ai_minutes` + `ai_transcript` on `interview_schedules`. |

**Realtime Signaling Channel (`Supabase Realtime Broadcast`):**
- Channel: `interview-room-${roomId}`
- Events: `join`, `offer` (SDP), `answer` (SDP), `ice-candidate`, `screen-share` (`{ sharing, active }`).

### 1.3 Offers, Native `pdf-lib` Contracts & Onboarding
| Endpoint | Method | Auth / Role | Request / Payload | Response & Side Effects |
| :--- | :--- | :--- | :--- | :--- |
| `/api/job-offers/[jobOfferId]/sign` | `POST` | Applicant or HR | `{ signatureDataUrl?, ra8792Attested? }` | Validates PNG signature (`validateSignatureBytes`), embeds in `pdf-lib` contract, computes SHA-256, updates `job_offers` (`CANDIDATE_SIGNED` / `FULLY_SIGNED`). |
| `/api/job-offers/[jobOfferId]/embed-src` | `GET` | Applicant or HR | Path `jobOfferId` | Serves signed URL for native `pdf-lib` contract preview. |
| `/api/offers/[token]/negotiate` | `POST` | Applicant | Negotiation payload | Submits counter-offer terms to `job_offer_negotiations`. |
| `/api/hr/signed-pdf-url` | `GET` | HR (`offers:draft` / `workforce:view`) | Query `path` | Returns short-lived signed URL from `job-offer-contracts` bucket. |
| `/api/hr/confirm-hire/[applicationId]` | `POST` | HR (`hires:confirm`) | Path `applicationId` | Finalizes hire, increments `job_postings.hired_count`, creates `employees` record. |
| `/api/pre-employment/upload` | `POST` | Authenticated (`candidate` / `employee`) | `multipart/form-data` | Uploads NBI, TIN, SSS, PhilHealth, Pag-IBIG, medical docs. |
| `/api/applicant/activate-employee` | `POST` | Authenticated (Hired Applicant) | None | Transitions hired applicant to active `employee` portal access. |
| `/api/webhooks/docuseal` | `POST` | **Deprecated** | — | Legacy DocuSeal webhook handler (flagged for removal). |

### 1.4 Auth, Profile, Geocoding & Workforce
| Endpoint | Method | Auth / Role | Request / Payload | Response & Side Effects |
| :--- | :--- | :--- | :--- | :--- |
| `/api/register/hr` | `POST` | Public | HR registration payload | Registers HR user/workspace. |
| `/api/profile` | `GET`/`PATCH` | Authenticated | Profile fields | Reads or updates authenticated user's `profiles` row. |
| `/api/leaves/approve` | `POST` | Supervisor / HR | `{ leaveId, decision }` | Approves or rejects leave request. |
| `/api/geocode/search` | `GET` | Authenticated | `?q=` | Proxies Nominatim forward geocoding for branch/WFH pin picker. |
| `/api/geocode/reverse` | `GET` | Authenticated | `?lat=&lng=` | Proxies Nominatim reverse geocoding. |
| `/api/dev/*` | `GET`/`POST` | Dev only (`NODE_ENV=development`) | — | `env`, `promote-to-employee`, `reset-application`, `supabase-health`, `debug/applications`, `debug/interviews`. |

---

## 2. Server Actions Inventory

### 2.1 Auth, Registration & Invites
- `app/(auth)/actions.ts`: `login(prevState, formData)`, `register(prevState, formData)`, `logout()`
- `app/(auth)/register/hr/actions.ts`: `hashInviteToken()`, `validateHrInviteToken()`, `registerHrWorkspaceAtomic()`, `acceptHrInviteAtomic()`
- `app/(hr)/hr/profile/invite-actions.ts`: `listPendingHrInvitesAction()`, `generateHrInviteAction()`, `revokeHrInviteAction()`, `listHrTeamMembersAction()`, `updateHrMemberRoleAction()`

### 2.2 Jobs, ATS & Interviews
- `app/(dashboard)/hr/jobs/actions.ts`: `createJob()`, `updateJob()`, `deleteJob()`, `updateWalkInHireCount()`, `closeJobPosting()`
- `app/(dashboard)/applications/actions.ts`: `submitApplication()`, `withdrawApplication()`
- `app/(dashboard)/hr/applicants/actions.ts`: `recalculateMatchScores()`, `submitApplication()`, `withdrawApplication()`
- `app/(dashboard)/hr/applicants/hr-applications-actions.ts`: `updateApplicationStatus()`, `moveToApplied()`
- `app/(dashboard)/hr/applicants/[id]/application-detail-actions.ts`: `updateApplicationEvaluation()`, `configureInterviewAvailability()`, `moveToInterview()`, `rejectCandidate()`, `offerPosition()`, `markAsHired()`, `acceptJobOffer()`, `declineJobOffer()`
- `app/(dashboard)/hr/jobs/[id]/applicants/pipeline-actions.ts`: `moveToScreening()`, `moveToInterview()`, `confirmInterviewScheduled()`, `moveToOffer()`, `confirmOfferSent()`, `moveToHired()`
- `app/(dashboard)/hr/interviews/actions.ts`: `getInterviewRequirements()`, `getOfficeBranches()`, `scheduleInterviewProposal()`, `scheduleInterview()`, `cancelInterview()`, `completeInterview()`, `endInterviewFromRoom()`, `confirmInterviewDone()`, `updateInterviewPreference()`
- `app/actions/interviews.ts`, `app/actions/interview-negotiation.ts`, `app/actions/interview-reminders.ts`, `app/actions/technical-interviews.ts`

### 2.3 Offers, Policies & Onboarding
- `app/(auth)/actions/offer-actions.ts`: `sendHydratedOffer()`, `createHydratedOfferDraft()`, `getOfferHierarchyContext()`, `updateOfferDraft()`, `sendDraftOffer()`, `getOfferSummary()`, `submitRecruiterOfferRecommendationAction()`, `declineOfferNegotiationAction()`
- `app/(dashboard)/hr/offers/actions.ts`: `createJobOffer()`, `markOfferViewed()`, `submitNegotiation()`, `declineOffer()`, `respondToNegotiation()`, `revokeOffer()`, `acceptOffer()` *(plus legacy `processDocuSealCompletion`)*
- `app/actions/offers.ts`: `acceptAndSignJobOfferAction()` and native `pdf-lib` dual-sign/countersign actions
- `app/actions/offer-negotiation.ts`, `app/actions/company-policies.ts`, `app/actions/onboarding-documents.ts`
- `app/(dashboard)/hr/jobs/[id]/applicants/[appId]/offer/send-with-docuseal-actions.ts`: `sendOfferWithDocuSeal()` *(deprecated)*

### 2.4 Workforce, Attendance, Leaves, Undertime, IR, Payroll & Offboarding
- `app/(hr)/hr/settings/branches/branch-actions.ts`: `createBranchAction()`, `updateBranchAction()`, `deleteBranchAction()`
- `app/(hr)/hr/employees/[id]/employee-compensation-actions.ts`: `updateEmployeeCompensationAction()`
- `app/(hr)/hr/employees/[id]/employee-hierarchy-actions.ts`: `updateEmployeeHierarchyAction()`
- `app/(hr)/hr/employees/[id]/employee-location-actions.ts`: `updateEmployeeLocationAction()`
- `app/(hr)/hr/schedules/actions.ts`: `saveAndPublishEmployeeSchedule()`
- `app/(pwa)/employee/schedule/actions.ts`: `clockInAction()`, `clockOutAction()`, `toggleLunchAction()`, `toggleShortBreakAction()`, `updateLiveAttendanceLocationAction()`, `reopenShiftAction()`, `submitAttendanceCorrectionAction()`, `submitOvertimeRequestAction()`, `cancelOvertimeRequestAction()`, `submitWorkModeRequestAction()`
- `app/(pwa)/employee/profile/wfh-actions.ts`: `submitWfhLocationAction()`, `reviewWfhLocationAction()`
- `app/(pwa)/employee/leaves/actions.ts`: `fileLeaveRequest()`, `reviewLeaveRequest()`, `cancelLeaveRequest()`
- `app/(pwa)/employee/team/actions.ts`: `saveWorkModeOverrideAction()`, `updateDirectReportScheduleAction()`, `reviewTeamLeaveRequestAction()`, `reviewTeamOvertimeRequestAction()`, `reviewTeamWorkModeRequestAction()`, `assignTeamOvertimeAction()`, `reviewGeofenceExceptionAction()`
- `app/(hr)/hr/attendance/actions.ts`: `reviewAttendanceCorrectionAction()`, `reviewOvertimeRequestAction()`, `createPreApprovedOvertimeAction()`
- `app/(dashboard)/hr/payroll/hr-payroll-actions.ts`: `createPayrollPeriod()`, `generatePayslips()`, `approvePayroll()`, `publishSinglePayslip()`, `rejectPayroll()`
- `app/actions/undertime.ts`, `app/actions/incident-reports.ts`, `app/actions/payslips.ts`, `app/actions/offboarding.ts`, `app/actions/promotion.ts`
