-- ============================================================================
-- PHASE 4C: 2-Tier Company & Role-Specific Policies, Job Listing Carry-Over
-- Alignment, Native 7-Section Philippine Employment Contract PDF Generator,
-- and In-App E-Signature Cutover replacing DocuSeal
-- File: supabase/migrations/20261219_phase4c_company_and_role_policies_native_contracts.sql
-- Safe to run multiple times (idempotent)
-- ============================================================================

-- 1. Tier 1 — Tenant-Wide Company Policies (public.tenants)
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS company_policies jsonb DEFAULT '{}'::jsonb;

-- Backfill sensible Philippine Labor Code-compliant defaults for existing tenants
-- whose company_policies is NULL or empty object '{}'
UPDATE public.tenants
SET company_policies = jsonb_build_object(
  'working_hours_and_ot_policy',
  'Pursuant to Articles 83 to 87 of the Labor Code of the Philippines, the normal hours of work shall not exceed eight (8) hours a day or forty (40) to forty-eight (48) hours per workweek depending on the operational schedule, exclusive of a one (1) hour unpaid meal break and inclusive of two (2) fifteen-minute paid rest periods. Any work rendered beyond eight (8) hours per day requires prior written supervisor approval and shall be compensated with the statutory Overtime premium (+25% on ordinary working days; +30% on rest days and holidays). Work performed between 10:00 PM and 6:00 AM shall earn at least ten percent (10%) Night Shift Differential (Art. 86).',
  'attendance_and_work_setup_policy',
  'Employees are expected to observe punctual attendance and log time-in and time-out accurately via the Kayod HRIS attendance portal within their designated geofence or approved remote/hybrid work arrangement. Unauthorized absences (AWOL), habitual tardiness, or undertime are subject to administrative review. Changes in work setup (On-Site, Hybrid, or Remote/WFH) remain subject to management prerogative and operational requirements.',
  'probationary_standards_policy',
  'In accordance with Article 296 [281] of the Labor Code of the Philippines, probationary employment shall not exceed six (6) months (180 calendar days) from the employee''s start date. Regularization is contingent upon meeting the company''s baseline standards of work quality, attendance reliability, professional conduct, teamwork, and compliance with company rules, evaluated prior to the fifth (5th) and sixth (6th) month of service.',
  'confidentiality_and_ip_policy',
  'During and after employment, the Employee shall hold in strict confidence all proprietary information, trade secrets, client lists, financial records, and business processes of the Employer. All inventions, software, designs, documentation, and work products created by the Employee in the course of employment or using company resources shall be the exclusive intellectual property of the Employer under the Intellectual Property Code of the Philippines (R.A. 8293).',
  'code_of_conduct_policy',
  'The Employee agrees to uphold the Employer''s Code of Conduct, ethical standards, workplace safety regulations, anti-sexual harassment policies (R.A. 7877 & R.A. 11313 Safe Spaces Act), and disciplinary rules. Any administrative infraction shall be governed by Philippine statutory twin-notice procedural due process (Notice to Explain and Notice of Decision) under Article 297 [282] of the Labor Code.',
  'updated_at',
  now()
)
WHERE company_policies IS NULL
   OR company_policies = '{}'::jsonb;

-- Allow HR Admins and HR Generalists in the tenant to update company_policies on tenants
DROP POLICY IF EXISTS "tenants_hr_policy_update" ON public.tenants;
CREATE POLICY "tenants_hr_policy_update"
  ON public.tenants
  FOR UPDATE
  TO authenticated
  USING (
    id = (SELECT public.current_tenant_id())
    AND (SELECT public.current_user_is_hr_manager())
  )
  WITH CHECK (
    id = (SELECT public.current_tenant_id())
    AND (SELECT public.current_user_is_hr_manager())
  );

-- 2. Tier 2 — Role-Specific Policies (public.job_postings)
ALTER TABLE public.job_postings
  ADD COLUMN IF NOT EXISTS role_policies jsonb DEFAULT '{}'::jsonb;

-- 3. Native Contract & Policy Snapshots (public.job_offers)
ALTER TABLE public.job_offers
  ADD COLUMN IF NOT EXISTS contract_pdf_path text,
  ADD COLUMN IF NOT EXISTS signed_contract_pdf_path text,
  ADD COLUMN IF NOT EXISTS contract_sha256 text,
  ADD COLUMN IF NOT EXISTS signed_contract_sha256 text,
  ADD COLUMN IF NOT EXISTS hr_signed_at timestamptz,
  ADD COLUMN IF NOT EXISTS hr_signer_name text,
  ADD COLUMN IF NOT EXISTS candidate_signed_at timestamptz,
  ADD COLUMN IF NOT EXISTS candidate_signer_ip text,
  ADD COLUMN IF NOT EXISTS company_policies_snapshot jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS role_policies_snapshot jsonb DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_job_offers_contract_pdf_path
  ON public.job_offers (contract_pdf_path)
  WHERE contract_pdf_path IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_job_offers_signed_contract_pdf_path
  ON public.job_offers (signed_contract_pdf_path)
  WHERE signed_contract_pdf_path IS NOT NULL;

-- 4. Private Supabase Storage Bucket: 'job-offer-contracts'
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('job-offer-contracts', 'job-offer-contracts', false, 15728640)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = COALESCE(storage.buckets.file_size_limit, 15728640);

-- Storage RLS policies on storage.objects for 'job-offer-contracts'
-- Path convention: {tenant_id}/{offer_id}/{filename}.pdf
DROP POLICY IF EXISTS "job_offer_contracts_hr_select" ON storage.objects;
CREATE POLICY "job_offer_contracts_hr_select"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'job-offer-contracts'
    AND (
      (storage.foldername(name))[1] = ((SELECT public.current_tenant_id())::text)
      AND (SELECT public.current_user_is_hr_manager())
    )
  );

DROP POLICY IF EXISTS "job_offer_contracts_hr_insert" ON storage.objects;
CREATE POLICY "job_offer_contracts_hr_insert"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'job-offer-contracts'
    AND (
      (storage.foldername(name))[1] = ((SELECT public.current_tenant_id())::text)
      AND (SELECT public.current_user_is_hr_manager())
    )
  );

DROP POLICY IF EXISTS "job_offer_contracts_hr_update" ON storage.objects;
CREATE POLICY "job_offer_contracts_hr_update"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'job-offer-contracts'
    AND (
      (storage.foldername(name))[1] = ((SELECT public.current_tenant_id())::text)
      AND (SELECT public.current_user_is_hr_manager())
    )
  );

DROP POLICY IF EXISTS "job_offer_contracts_candidate_select" ON storage.objects;
CREATE POLICY "job_offer_contracts_candidate_select"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'job-offer-contracts'
    AND EXISTS (
      SELECT 1
      FROM public.job_offers jo
      JOIN public.job_applications ja ON ja.id = jo.application_id
      WHERE (
        jo.contract_pdf_path = storage.objects.name
        OR jo.signed_contract_pdf_path = storage.objects.name
        OR jo.id::text = (storage.foldername(storage.objects.name))[2]
      )
      AND ja.applicant_id = auth.uid()
    )
  );

NOTIFY pgrst, 'reload schema';
