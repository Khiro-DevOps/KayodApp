<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Kayod Agent Rules (`AGENTS.md`)

**Kayod** is a multi-tenant Philippine HRIS & ATS SaaS built with Next.js 16 (App Router), React 19, TypeScript 6, Tailwind CSS 4, Supabase, `pdf-lib`, Leaflet, and native WebRTC. Read `CONTEXT.md` before making architectural or domain changes.

## Commands
- **Dev:** `npm run dev`
- **Build:** `npm run build`
- **Lint:** `npm run lint`
- **Typecheck:** `npx tsc --noEmit`
- **Test (Vitest):** `npm test` (or `npm run test:watch`)

## Hard Architectural Bans
1. **NO Jitsi or Daily.co:** Video interviews MUST use **native WebRTC** (`RTCPeerConnection` + Supabase Realtime Broadcast + `/api/turn-credentials`). NEVER install or import `@jitsi/react-sdk`, Jitsi iframe APIs, or `@daily-co/*`.
2. **NO DocuSeal or Paid Signing Wrappers:** Offer contracts and e-signatures MUST use **`pdf-lib`** (`lib/job-offer-contract-pdf.ts`) + **HTML5 Canvas / image-upload signatures** (`lib/signature-validation.ts`). NEVER re-introduce DocuSeal or third-party e-signature SaaS wrappers with billing gates.
3. **Strict Multi-Tenant Supabase RLS:** Every tenant-owned table MUST enforce `tenant_id = public.current_tenant_id()` via RLS. Never expose raw `job_postings` to `anon` (use `public_job_postings` view), and never bypass server-side role/tenant checks (`lib/rbac/server.ts`) when using `getAdminClient()`.
4. **Next.js 16 Conventions:** Routing/session middleware lives in `proxy.ts` (not `middleware.ts`). Dynamic route `params` and `searchParams` are async Promises.

## Hard UI / Design System Bans
1. **Light-Mode Only:** NEVER add `dark:` Tailwind classes, dark theme toggles, or dark-mode overlays.
2. **Canonical Palette:** Use `#1E1B4B` (deep navy / royal indigo) as the primary anchor, crisp `#FFFFFF` card surfaces, and cool slate/indigo-tinted neutrals (`#F5F6FB` / `#F7F6FC`).
3. **Preserve Handlers:** When refactoring UI, preserve Server Action signatures, form `name` attributes, and RBAC guards.
4. **Mandatory Pagination for Logs & History:** Every Logs, Audit, or History tab/table/list in Kayod must include pagination (default `10` items per page, page indicator, and filter-reset behavior) to handle daily growing operational records. Use `@/components/ui/Pagination`.

## Philippine Compliance & Domain Guardrails
- **Payroll (`lib/payroll-calculator.ts`):** Preserve BIR TRAIN brackets, SSS (5% EE, ₱5k–₱35k MSC), PhilHealth (2.5% EE, ₱10k–₱100k), Pag-IBIG (2% EE, max ₱200/mo), 22-day divisor, and Labor Code OT/RDOT/NSD multipliers.
- **Privacy (RA 10173):** Strip PII before sending resumes to Gemini AI; keep `job-offer-contracts`, `incident-reports`, and `offboarding-documents` buckets private.
- **Cleanup Note:** Remove any remaining legacy `@docuseal/react` or `jitsi` dead code if touched—never build new features on top of them.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
