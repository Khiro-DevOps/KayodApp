-- ============================================================================
-- PHASE 4B UPGRADE: Formal Signed Resignation Letter PDF & Audit Trail
-- File: supabase/migrations/20261217_phase4b_resignation_letter_pdf.sql
-- Safe to run multiple times (idempotent)
-- ============================================================================

ALTER TABLE public.offboarding_cases
  ADD COLUMN IF NOT EXISTS resignation_letter_pdf_path text,
  ADD COLUMN IF NOT EXISTS resignation_letter_hash text,
  ADD COLUMN IF NOT EXISTS resignation_signed_at timestamptz,
  ADD COLUMN IF NOT EXISTS resignation_signer_ip text;

NOTIFY pgrst, 'reload schema';
