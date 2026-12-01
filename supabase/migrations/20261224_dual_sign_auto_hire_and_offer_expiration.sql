-- Dual-Sign Auto-Hire, HR Admin Reusable Signature & Offer Expiration
-- Idempotent migration for tenants (company_policies), job_postings, job_offers,
-- offer_status enum, and notification_type enum.

-- 1. Extend offer_status enum if present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'offer_status') THEN
    ALTER TYPE public.offer_status ADD VALUE IF NOT EXISTS 'CANDIDATE_SIGNED';
    ALTER TYPE public.offer_status ADD VALUE IF NOT EXISTS 'FULLY_SIGNED';
    ALTER TYPE public.offer_status ADD VALUE IF NOT EXISTS 'EXPIRED';
    ALTER TYPE public.offer_status ADD VALUE IF NOT EXISTS 'WITHDRAWN';
  END IF;
END $$;

-- 2. Extend notification_type enum if present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'notification_type') THEN
    ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'offer_candidate_signed';
  END IF;
END $$;

-- 3. Tenants (where company_policies JSONB and default_hr_signatory_* live)
ALTER TABLE IF EXISTS public.tenants
  ADD COLUMN IF NOT EXISTS default_hr_signatory_name text,
  ADD COLUMN IF NOT EXISTS default_hr_signatory_title text,
  ADD COLUMN IF NOT EXISTS default_hr_signatory_signature_path text;

-- Also support standalone company_policies table if present in any environment
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'company_policies'
  ) THEN
    ALTER TABLE public.company_policies
      ADD COLUMN IF NOT EXISTS default_hr_signatory_signature_path text;
  END IF;
END $$;

-- 4. Job Postings: default offer validity days (blueprint setting)
ALTER TABLE IF EXISTS public.job_postings
  ADD COLUMN IF NOT EXISTS offer_validity_days integer DEFAULT 7;

-- 5. Job Offers: expiration, candidate signature, and HR countersignature columns
ALTER TABLE IF EXISTS public.job_offers
  ADD COLUMN IF NOT EXISTS offer_validity_days integer DEFAULT 7,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS candidate_signed_at timestamptz,
  ADD COLUMN IF NOT EXISTS candidate_signer_ip text,
  ADD COLUMN IF NOT EXISTS hr_countersigned_at timestamptz,
  ADD COLUMN IF NOT EXISTS hr_countersigned_by uuid,
  ADD COLUMN IF NOT EXISTS accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS signed_contract_pdf_path text,
  ADD COLUMN IF NOT EXISTS signed_contract_sha256 text;

CREATE INDEX IF NOT EXISTS idx_job_offers_expires_at
  ON public.job_offers (expires_at)
  WHERE expires_at IS NOT NULL;
