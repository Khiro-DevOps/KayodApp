# Design System & UI Standards — Kayod

> **Sources:** `DESIGN.md`, `app/globals.css`  
> **Rule:** **Light-mode only.** Dark mode, `dark:` Tailwind classes, and dark-mode theme toggles are strictly prohibited.

---

## 1. Color Tokens

| Token / Role | Hex / Value | Usage |
| :--- | :--- | :--- |
| **Primary Anchor** | `#1E1B4B` | Deep Midnight Indigo / Royal Navy — primary CTAs, brand wordmark, hero panels, active nav anchors |
| **Secondary Brand Navy** | `#272454` / `#343068` | `--color-brand-navy` / `--color-brand-navy-light` in `app/globals.css` |
| **Primary Interactive** | `#595198` (hover `#4A4382`) | `--color-primary` / `--color-primary-hover` buttons, links, active accents |
| **Canvas Background** | `#F5F6FB` / `#F7F6FC` | Cool off-white / indigo-tinted light canvas (`--color-surface-bg`, `--color-background`) |
| **Elevated Card Surface** | `#FFFFFF` | `--color-card-bg` crisp white cards with `border-[#E6E4F0]` or `border-[#1E1B4B]/8` |
| **Secondary Tile / Pill** | `#ECEAF9` / `#EDE9F9` with `#5B5896` text | Icon tiles, active filter pills, tab indicators (`--color-primary-light`) |
| **Text Primary** | `#1B1938` | `--color-text-main` / `--color-text-primary` |
| **Text Muted / Secondary** | `#6B688D` | `--color-text-muted` / `--color-text-secondary` |
| **Semantic Status** | Success `#10B981` (`#ECFDF5`), Warning `#F59E0B` (`#FFFBEB`), Error `#EF4444` (`#FEF2F2`), Info `#3B82F6` | Badges, alerts, status pills |

---

## 2. Typography, Radii & Spacing

- **Fonts:** `Plus Jakarta Sans` (headings) and `DM Sans` (body) imported in `app/globals.css`, plus `Inter` / `JetBrains Mono` CSS variables.
- **Border Radii:**
  - Controls (inputs, buttons, selects): `rounded-[12px]`–`rounded-[14px]` (`--radius-xl`: `0.75rem`)
  - Elevated Cards & Modals: `rounded-[24px]` (`--radius-2xl`: `1rem`, `--radius-3xl`: `1.5rem`)
  - Pills & Badges: `rounded-full`
- **Spacing Tokens (`app/globals.css`):**
  - `--spacing-container-padding: 24px`
  - `--spacing-stack-gap: 16px`
  - `--spacing-card-internal-padding: 20px`
  - `--spacing-grid-gutter: 12px`

---

## 3. Shared UI Component Inventory

- **Shells & Navigation (`components/layout/`):** `AppShell.tsx`, `pwa-shell.tsx`, `bottom-nav.tsx`, `standard-header.tsx`, `PublicNavbar.tsx`, `PublicFooter.tsx`.
- **Surfaces & Primitives (`components/ui/`):** `dashboard-header.tsx`, `match-score-pill.tsx`, `option-b-surfaces.tsx`, `page-container.tsx`, `SignaturePad.tsx`, `WorkspaceSelect.tsx`.
- **Maps (`components/maps/`):** `KayodTileLayer.tsx`, `LocationPinPicker.tsx`, `FitWorkzoneBounds.tsx`.
- **Interviews (`components/interviews/`):** `InterviewRoomPage.tsx`, `MeetingControlBar.tsx`, `NoteTakingPanel.tsx`, `JoinInterviewButton.tsx`, `ApplicantNegotiationCard.tsx`.
- **Contracts & Offers (`components/job-offer/`, `components/offer-letter-ph/`):** `OfferPageClient.tsx`, `ContractPdfPreviewModal.tsx`, `SigningModal.tsx`, `NegotiationPanel.tsx`, `offer-letter-ph-accordion.tsx`.

---

## 4. Strict Light-Mode Enforcement

- **Prohibited:** `dark:*` Tailwind utility classes, `prefers-color-scheme: dark` overrides, or dark-themed dashboard surfaces.
- **Verification:** All `dark:` utility classes in `app/` and `components/` (including `WithdrawModal.tsx`, `CalendarExportButton.tsx`, and `DocumentUploadCard.tsx`) have been removed and replaced with Kayod's light-mode `#1E1B4B` / white / cool slate tokens.
