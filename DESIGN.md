# Kayod UI v2 Design System (`refactor/ui-v2`)

## 1. Core Visual Tokens

| Token | Value | Usage |
| --- | --- | --- |
| Primary Anchor | `#1E1B4B` | Deep Midnight Indigo — dark chapter backgrounds, primary CTAs, brand wordmark, split-screen hero panels |
| Canvas Background | `#F5F6FB` | Cool off-white canvas — light chapter backgrounds, auth form canvas, job board surface |
| Elevated Card | `#FFFFFF` | `rounded-[24px]` elevated cards with subtle border (`border-[#1E1B4B]/8`) and soft indigo shadow |
| Secondary Tile / Pill | `#ECEAF9` / `#5B5896` | Secondary icon tiles (`bg-[#ECEAF9] text-[#5B5896]`), active filter pills, tab indicators |
| Control Radius | `rounded-[12px]`–`rounded-[14px]` | Inputs, buttons, selects, and compact interactive controls |
| Card Radius | `rounded-[24px]` | Feature cards, auth cards, job detail panel, floating search bar |
| Headings Font | `Plus Jakarta Sans` | Mapped via `var(--font-poppins)` (`font-[family-name:var(--font-poppins)]`) |
| Body Font | `DM Sans` | Mapped via `var(--font-inter)` (`font-sans`) |

## 2. Layout & Utility Classes (`app/globals.css`)

- **`.snap-container`**: Full-viewport vertical scroll-snap container (`height: 100svh; overflow-y: auto; scroll-snap-type: y proximity; scroll-behavior: smooth;`).
- **`.snap-section`**: Full-viewport chapter (`min-height: 100svh; scroll-snap-align: start; scroll-snap-stop: always;`). Alternates `#1E1B4B` dark chapters and `#F5F6FB` light chapters.
- **`.glass-card`**: Translucent dark-surface card (`background: rgba(255, 255, 255, 0.08); backdrop-filter: blur(16px); border: 1px solid rgba(255, 255, 255, 0.14);`).

## 3. Adaptive Navigation (`components/PublicNavbar.tsx`)

- Sticky/fixed top navigation bar that observes `[data-nav-theme="dark" | "light"]` sections via `IntersectionObserver`.
- Automatically switches between `#1E1B4B` dark surface (white wordmark, `white/80` links, white CTA pill) and `#F5F6FB` light surface (`#1E1B4B` wordmark, `#1E1B4B/75` links, `#1E1B4B` CTA pill).

## 4. Strict Handler-Preservation Rules (Wire, Don't Rewrite)

1. **Audit First, Edit Second**: Never modify UI files without first auditing Server Actions, Supabase queries, OAuth callbacks, and routing helpers.
2. **Preserve Server Action Signatures**:
   - `login(prevState, formData)` in `app/(auth)/actions.ts`
   - `register(prevState, formData)` in `app/(auth)/actions.ts`
   - `validateHrInviteToken`, `registerHrWorkspaceAtomic`, `acceptHrInviteAtomic` in `app/(auth)/register/hr/actions.ts`
3. **Preserve Auth & Invite Flows**:
   - Keep `?invite=<token>` URL parameter handling intact: invalid/expired tokens must block workspace creation and display the expired-invite state; valid URL tokens must lock to the invite acceptance flow.
   - Keep `?next=` redirect handling and `safeNext` / `resolveUserRoutingContext` role-based redirects (`hr_admin`/`hr_manager` -> `/hr`, `employee` -> `/employee/dashboard`, `applicant`/`candidate` -> `/applicant/dashboard`).
   - Keep all form field `name` attributes, validation, error banners, and `useActionState` / `onSubmit` handlers intact.
4. **Preserve Public Job Board Queries**:
   - Keep `public_job_postings` Supabase query, `q`, `employment_type`, `work_setup`, `location`, `job_category`, and `page` URL query parameters intact.
5. **Scope Isolation**:
   - Phase 1 covers only `DESIGN.md`, `app/globals.css`, `components/PublicNavbar.tsx`, `app/page.tsx`, `app/jobs/page.tsx`, and `app/(auth)/*` public/auth routes. Do not modify `/hr` or `/applicant` or `/employee` PWA routes in Phase 1.
