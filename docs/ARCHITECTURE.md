# System Architecture — Kayod

---

## 1. Tech Stack Breakdown

| Category | Technology | Role in Kayod |
| :--- | :--- | :--- |
| **Framework** | Next.js `16.2.3` (App Router, Turbopack) | Server Components, Server Actions, Route Handlers, `proxy.ts` session middleware |
| **UI & Styling** | React `19.2.4`, TypeScript `6`, Tailwind CSS `4`, `lucide-react`, `sonner` | Light-mode-only UI (`#1E1B4B` primary, `#FFFFFF` cards, `#F5F6FB` / `#F7F6FC` canvas) |
| **Database & Auth** | Supabase (PostgreSQL, Auth, SSR cookies) | Multi-tenant relational data, RLS policies, Security-Definer RPCs, DB triggers |
| **Realtime & Video** | Supabase Realtime Broadcast + **Native WebRTC** (`RTCPeerConnection`) | Peer-to-peer interview video/audio/screen-share + `/api/turn-credentials` ICE config |
| **PDF & E-Sign** | `pdf-lib` `1.17.1`, `unpdf` `1.6.0`, HTML5 Canvas | 7-section contracts, resumes, NTE/IR PDFs, COE/clearance PDFs, PNG signature embedding |
| **AI** | `@google/genai` `3.6.1`, `@google/generative-ai` `0.24.1` | Resume parsing/tailoring, 40% semantic match scoring, host-only interview minutes |
| **Geolocation** | `leaflet` `1.9.4`, `react-leaflet` `5.0.0`, Nominatim | Interactive branch/WFH pin picker, geofence radius circles, Haversine validation |
| **Testing** | Vitest `2.1.9`, `@testing-library/react`, `jsdom` | Unit & integration tests (`npm test`) |

---

## 2. Multi-Tenant Request Lifecycle & Auth Flow

1. **Edge / Proxy (`proxy.ts` → `lib/supabase/middleware.ts`):**
   - Intercepts all non-static requests via `updateSession(request)`.
   - Refreshes Supabase SSR auth cookies (`@supabase/ssr`).
   - Redirects unauthenticated users on protected routes to `/login` (allowing `/`, `/jobs*`, `/register*`, `/api/register*`, `/api/webhooks*`, and dev routes in `development`).
   - Redirects authenticated users away from `/login` and `/register` (unless `?invite=` is present) to `/dashboard`.
2. **Role & Tenant Resolution (`lib/roles.ts`, `lib/rbac/server.ts`, `lib/auth-routing.ts`):**
   - Server Components and Server Actions authenticate via `createClient()` (`lib/supabase/server.ts`), then resolve `profiles.role`, `profiles.hr_role`, and `profiles.tenant_id`.
   - Administrative cross-table operations use `getAdminClient()` (`lib/supabase/admin.ts`) **only after** verifying caller identity, role/permission (`requireHrPermission`), and tenant ownership.
3. **Database Enforcement:**
   - RLS helper functions (`current_tenant_id()`, `current_user_is_hr_manager()`, `has_hr_role()`, `is_direct_supervisor()`) isolate every query to the caller's tenant or direct-report tree.

---

## 3. Architecture & Workflow Diagrams

### (a) High-Level System Architecture

```mermaid
flowchart TD
    Client["Browser / Mobile PWA (Next.js App Router + React 19)"]
    Proxy["proxy.ts -> updateSession (Supabase SSR Auth)"]
    AppServer["Next.js Server Components, Server Actions & API Routes"]
    WebRTC["Native WebRTC PeerConnection (STUN/TURN + MediaStream)"]
    SupaAuth["Supabase Auth"]
    SupaDB["Supabase PostgreSQL (Multi-Tenant RLS + Triggers + RPCs)"]
    SupaRT["Supabase Realtime (Broadcast Signaling & Notifications)"]
    SupaStorage["Supabase Private Storage (resumes, job-offer-contracts, incident-reports, offboarding-documents)"]
    Gemini["Google Gemini AI (Match Scoring, Resume Tailor, Interview Minutes)"]
    PdfLib["pdf-lib Engine (Contracts, COE, NTE, Resumes)"]
    Leaflet["Leaflet + Nominatim (Branch & WFH Geofencing)"]

    Client --> Proxy --> AppServer
    Client <--> WebRTC
    Client <--> SupaRT
    Client --> Leaflet
    AppServer --> SupaAuth
    AppServer --> SupaDB
    AppServer --> SupaStorage
    AppServer --> Gemini
    AppServer --> PdfLib
    PdfLib --> SupaStorage
```

### (b) ATS-to-`pdf-lib`-Contract-to-Onboarding State Flow

```mermaid
stateDiagram-v2
    [*] --> Applied: Candidate submits application (60/40 Hybrid Match)
    Applied --> Screening: HR moves to Screening
    Screening --> HRInterview: Schedule HR Interview (WebRTC / Onsite)
    HRInterview --> TechnicalInterview: Assign Supervisor/TL + Scorecard
    TechnicalInterview --> OfferDraft: Scorecard Submitted & Approved
    OfferDraft --> OfferSent: Generate 7-Section pdf-lib Contract + Snapshot Policies
    OfferSent --> Negotiating: Candidate Counter-Proposes
    Negotiating --> OfferSent: HR Revises & Re-Generates PDF
    OfferSent --> CandidateSigned: Candidate Canvas E-Sign (RA 8792)
    CandidateSigned --> FullySigned: HR Countersigns (Dual-Sign + SHA-256)
    FullySigned --> Hired: Auto-Hire Trigger + Employee Record Created
    Hired --> PreEmployment: Upload NBI, TIN, SSS, PhilHealth, Pag-IBIG
    PreEmployment --> ActiveEmployee: Activate Employee Portal
    Applied --> Rejected: HR Rejects
    OfferSent --> Expired: Past offer_validity_days
```

### (c) Native WebRTC Signaling & Payroll Calculation Sequence

```mermaid
sequenceDiagram
    autonumber
    participant Host as HR / Supervisor Host
    participant API as Next.js API (/api/turn-credentials & /generate-minutes)
    participant RT as Supabase Realtime (interview-room-roomId)
    participant App as Applicant Peer
    participant Pay as Payroll Engine (lib/payroll-calculator.ts)

    Host->>API: GET /api/turn-credentials
    API-->>Host: ICE Servers (STUN + TURN)
    App->>API: GET /api/turn-credentials
    API-->>App: ICE Servers (STUN + TURN)
    Host->>RT: Broadcast "join"
    App->>RT: Broadcast "join"
    Host->>RT: Broadcast "offer" (SDP)
    RT-->>App: Deliver "offer"
    App->>RT: Broadcast "answer" (SDP)
    RT-->>Host: Deliver "answer"
    Host<-->RT: Exchange "ice-candidate" & "screen-share"
    Host<-->App: Direct Peer-to-Peer Audio/Video/Screen MediaStream
    Host->>API: POST /api/interviews/[id]/generate-minutes (Transcript + Notes)
    API-->>Host: Structured AI Minutes JSON

    Note over Host,Pay: Monthly / Semi-Monthly Payroll Run
    Host->>Pay: computeEmployeeDemoPayslip(attendance, OT, UT, leaves, salary)
    Pay-->>Host: Gross Pay - (SSS + PhilHealth + Pag-IBIG + BIR TRAIN + Deductions) = Net Pay
```
