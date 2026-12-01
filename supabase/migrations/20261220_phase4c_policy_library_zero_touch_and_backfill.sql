-- ============================================================================
-- PHASE 4C GOVERNANCE: Tier 2 Role Clause Library (Policy Tags), Default HR
-- Signatory, Zero-Touch vs Exception Offer Approval Columns, and Automatic
-- Position-Matched Backfill for All Pre-Existing Job Listings
-- File: supabase/migrations/20261220_phase4c_policy_library_zero_touch_and_backfill.sql
-- Safe to run multiple times (idempotent)
-- ============================================================================

-- 1. Tier 2 Role Clause Library on public.tenants + Default HR Signatory fields
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS role_clause_library jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS default_hr_signatory_name text,
  ADD COLUMN IF NOT EXISTS default_hr_signatory_title text;

-- Also ensure company_policies jsonb carries default_hr_signatory_name & title when unset
UPDATE public.tenants
SET
  default_hr_signatory_name = COALESCE(
    NULLIF(btrim(default_hr_signatory_name), ''),
    NULLIF(btrim(company_policies->>'default_hr_signatory_name'), ''),
    name || ' HR Administration'
  ),
  default_hr_signatory_title = COALESCE(
    NULLIF(btrim(default_hr_signatory_title), ''),
    NULLIF(btrim(company_policies->>'default_hr_signatory_title'), ''),
    'Authorized HR Signatory'
  ),
  company_policies = COALESCE(company_policies, '{}'::jsonb) || jsonb_build_object(
    'default_hr_signatory_name',
    COALESCE(
      NULLIF(btrim(company_policies->>'default_hr_signatory_name'), ''),
      NULLIF(btrim(default_hr_signatory_name), ''),
      name || ' HR Administration'
    ),
    'default_hr_signatory_title',
    COALESCE(
      NULLIF(btrim(company_policies->>'default_hr_signatory_title'), ''),
      NULLIF(btrim(default_hr_signatory_title), ''),
      'Authorized HR Signatory'
    )
  );

-- Seed default Philippine HR Policy Tags per tenant if role_clause_library is NULL or empty array '[]'
UPDATE public.tenants
SET role_clause_library = jsonb_build_array(
  jsonb_build_object(
    'id', 'tag_clean_desk_no_mobile',
    'label', 'No Mobile Phones on Production Floor (Clean Desk)',
    'contract_section', 'section_2_operations',
    'clause_text', 'Clean Desk & Production Floor Mobile Device Restriction: To protect client data privacy (R.A. 10173) and operational security, personal mobile phones, cameras, smartwatches, and unauthorized recording or storage devices are strictly prohibited on the production floor. Personal devices must be stored in designated employee lockers during active shift hours.',
    'is_active', true
  ),
  jsonb_build_object(
    'id', 'tag_managerial_floor_device_auth',
    'label', 'Managerial Floor Device Authorization',
    'contract_section', 'section_2_operations',
    'clause_text', 'Managerial Floor Device Authorization: As a Managerial, Supervisory, or Team Lead officer, the Employee is authorized to carry registered company or approved communication devices on operational floors strictly for escalation management, workforce coordination, and emergency response, subject to information security compliance.',
    'is_active', true
  ),
  jsonb_build_object(
    'id', 'tag_night_shift_shifting_art86',
    'label', 'Night Shift & Shifting Schedule Compliance (Art. 86)',
    'contract_section', 'section_2_operations',
    'clause_text', 'Rotating Shift & Night Shift Differential Compliance (Art. 86, Labor Code): The Employee acknowledges that operational requirements may require rotating shifts, weekend duty, or night work. Any work performed between 10:00 PM and 6:00 AM shall be compensated with at least ten percent (10%) Night Shift Differential pay on top of the regular hourly rate.',
    'is_active', true
  ),
  jsonb_build_object(
    'id', 'tag_engineering_ip_laptop_custody',
    'label', 'Software/Engineering IP & Company Laptop Custody',
    'contract_section', 'section_5_confidentiality',
    'clause_text', 'Source Code, Engineering IP & Workstation Custody (R.A. 8293): All source code, software architecture, engineering schematics, CAD designs, algorithms, and technical documentation developed during employment belong exclusively to the Employer. The Employee assumes full accountability for the safekeeping and security of their assigned company laptop/workstation and credentials.',
    'is_active', true
  ),
  jsonb_build_object(
    'id', 'tag_ops_field_safety_handover',
    'label', 'Operations Field Safety & Shift Handover',
    'contract_section', 'section_2_operations',
    'clause_text', 'Occupational Safety (R.A. 11058), PPE Custody & Shift Handover: The Employee must strictly observe DOLE Occupational Safety and Health (OSH) standards, wear prescribed Personal Protective Equipment (PPE) at field or project sites, and complete formal shift/endorsement logs prior to clocking out.',
    'is_active', true
  ),
  jsonb_build_object(
    'id', 'tag_finance_payroll_confidentiality',
    'label', 'Finance & Payroll Strict Confidentiality',
    'contract_section', 'section_5_confidentiality',
    'clause_text', 'Financial, Payroll & 201 Personnel Record Confidentiality: The Employee is entrusted with restricted financial ledgers, compensation schedules, tax filings, and employee 201 records. Any unauthorized disclosure, copying, or external transmission of financial or payroll data constitutes a serious breach of trust under Article 297 [282] of the Labor Code.',
    'is_active', true
  ),
  jsonb_build_object(
    'id', 'tag_probation_kpi_standard',
    'label', '3rd & 5th Month Regularization KPI Evaluation (Art. 296)',
    'contract_section', 'section_1_probation',
    'clause_text', 'Probationary Performance Milestones (Art. 296 [281]): Regularization upon or before the sixth (6th) month (180 calendar days) requires achieving passing scores on the 3rd-month and 5th-month performance appraisals covering role deliverables, quality accuracy, attendance reliability, and adherence to company policies.',
    'is_active', true
  ),
  jsonb_build_object(
    'id', 'tag_regulatory_compliance_conduct',
    'label', 'Regulatory License & Professional Conduct Compliance',
    'contract_section', 'section_6_additional',
    'clause_text', 'Professional Standards & Regulatory Compliance: Where applicable to the position, the Employee warrants that all professional licenses, certifications, and statutory clearances submitted for onboarding are authentic and current, and agrees to comply with periodic security and compliance audits.',
    'is_active', true
  )
)
WHERE role_clause_library IS NULL
   OR role_clause_library = '[]'::jsonb;

-- 2. Extend public.job_postings with policy_tag_ids and hr_policy_request_note
ALTER TABLE public.job_postings
  ADD COLUMN IF NOT EXISTS policy_tag_ids text[] DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS hr_policy_request_note text;

-- 3. Extend public.job_offers with approval_status and requires_hr_approval
ALTER TABLE public.job_offers
  ADD COLUMN IF NOT EXISTS approval_status text DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS requires_hr_approval boolean DEFAULT false;

DO $$
BEGIN
  IF to_regclass('public.job_offers') IS NOT NULL THEN
    ALTER TABLE public.job_offers
      DROP CONSTRAINT IF EXISTS chk_job_offers_approval_status;
    ALTER TABLE public.job_offers
      ADD CONSTRAINT chk_job_offers_approval_status
      CHECK (approval_status IN ('not_required', 'pending_approval', 'approved'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_job_offers_approval_status
  ON public.job_offers (approval_status)
  WHERE approval_status = 'pending_approval';

-- 4. Automatic Position-Matched Backfill for All Pre-Existing Job Listings
--    Populates role_policies and policy_tag_ids for any job_postings row where
--    role_policies IS NULL or empty ('{}'::jsonb) or all fields are blank.
UPDATE public.job_postings jp
SET
  role_policies = CASE
    -- A) Manager / Lead / Supervisor / Head / Director
    WHEN COALESCE(jp.title, '') ~* '(manager|lead|supervisor|head|director|principal|chief|vp)'
      OR COALESCE(jp.target_job_level, '') IN ('manager', 'supervisor', 'team_lead')
    THEN jsonb_build_object(
      'role_probationary_kpis',
      'Achieve departmental SLA and team productivity targets, complete 3rd-month and 5th-month leadership & operational reviews, and maintain team attendance and compliance standards under Art. 296 [281].',
      'role_work_and_equipment_policy',
      'Managerial Floor Device Authorization: Authorized to carry registered company communication devices and laptops on operational floors for team coordination, client escalation, and workforce supervision.',
      'role_confidentiality_and_ip',
      'Strict non-disclosure of executive strategies, departmental budgets, personnel evaluations, and proprietary business plans under R.A. 8293 and R.A. 10173.',
      'role_additional_clauses',
      'Exercise supervisory accountability over direct reports, including timely timekeeping approvals, coaching, and adherence to Philippine twin-notice procedural due process.'
    )

    -- B) Engineering / Developer / Software / Data / IT / Technical
    WHEN COALESCE(jp.title, '') ~* '(engineer|developer|software|frontend|backend|fullstack|full-stack|data|devops|qa|cyber|architect|it |tech|programmer|analyst)'
      OR COALESCE(jp.job_category, '') ~* '(engineer|tech|it|software)'
    THEN jsonb_build_object(
      'role_probationary_kpis',
      'Deliver sprint/project milestones with >= 95% code and technical quality accuracy, pass 3rd-month and 5th-month architecture & peer reviews, and uphold system reliability SLAs (Art. 296 [281]).',
      'role_work_and_equipment_policy',
      'Custody and care of company-issued engineering workstation/laptop, security tokens, and development environments. Observe approved Hybrid/On-Site/Remote timekeeping and repository security controls.',
      'role_confidentiality_and_ip',
      'All source code, algorithms, technical specifications, databases, and engineering designs created in the course of employment are the exclusive intellectual property of the Employer under R.A. 8293.',
      'role_additional_clauses',
      'Comply with information security, vulnerability disclosure, and change-management protocols across all production and staging environments.'
    )

    -- C) BPO / CSR / Support / Call Center / Customer Service
    WHEN COALESCE(jp.title, '') ~* '(csr|bpo|customer|support|agent|call center|representative|concierge|helpdesk|telemarketing)'
      OR COALESCE(jp.industry, '') ~* '(bpo|customer)'
    THEN jsonb_build_object(
      'role_probationary_kpis',
      'Maintain >= 90% Quality Assurance (QA) & CSAT scores, meet First-Contact Resolution (FCR) and Average Handle Time (AHT) benchmarks, and maintain >= 98% shift attendance reliability during the 180-day probationary period.',
      'role_work_and_equipment_policy',
      'Clean Desk & No Mobile Phones on Production Floor: Personal mobile phones, cameras, and recording devices are strictly prohibited on the production floor and must be secured in designated lockers. Must comply with rotating/shifting schedules and Art. 86 Night Shift Differential rules.',
      'role_confidentiality_and_ip',
      'Strict protection of customer PII, payment credentials, and call/chat transcripts in accordance with the Data Privacy Act of 2012 (R.A. 10173) and client security mandates.',
      'role_additional_clauses',
      'Adhere to headset/workstation custody rules and scheduled break/aux adherence windows.'
    )

    -- D) Operations / Field / Logistics / Warehouse / Site / Driver / Technician
    WHEN COALESCE(jp.title, '') ~* '(operations|field|logistics|warehouse|supply|driver|dispatcher|technician|maintenance|facility|site|safety)'
    THEN jsonb_build_object(
      'role_probationary_kpis',
      'Achieve 100% safety and dispatch compliance, accurate inventory/field order fulfillment, and satisfactory 3rd-month and 5th-month operational evaluations (Art. 296 [281]).',
      'role_work_and_equipment_policy',
      'Mandatory compliance with DOLE Occupational Safety and Health (R.A. 11058) rules, proper wearing of issued PPE, tool/equipment custody accountability, and formal shift handover endorsements.',
      'role_confidentiality_and_ip',
      'Maintain confidentiality of logistics routes, vendor pricing, warehouse inventory records, and site security procedures.',
      'role_additional_clauses',
      'Report any field incident, equipment damage, or safety hazard immediately to the duty supervisor.'
    )

    -- E) Finance / Accounting / Payroll / HR / Admin / Legal
    WHEN COALESCE(jp.title, '') ~* '(finance|accountant|accounting|payroll|auditor|bookkeeper|treasury|billing|hr|human resource|recruiter|admin|legal|compliance)'
    THEN jsonb_build_object(
      'role_probationary_kpis',
      'Ensure 100% accuracy and statutory timeliness across financial/payroll/HR filings (BIR, SSS, PhilHealth, Pag-IBIG, DOLE), audit reconciliations, and 3rd/5th-month performance reviews.',
      'role_work_and_equipment_policy',
      'Strict workstation locking, clean-desk handling of physical vouchers and 201 personnel folders, and adherence to cutoff processing schedules.',
      'role_confidentiality_and_ip',
      'Absolute confidentiality over company financial statements, payroll registers, tax records, and employee 201 files under R.A. 10173 and Art. 297 [282] fiduciary trust standards.',
      'role_additional_clauses',
      'Observe maker-checker internal controls and segregation of duties on all disbursements and personnel actions.'
    )

    -- F) Default / General Corporate
    ELSE jsonb_build_object(
      'role_probationary_kpis',
      'Satisfactorily complete all assigned role deliverables, quality benchmarks, and attendance standards evaluated at the 3rd and 5th month of the probationary period pursuant to Art. 296 [281] of the Labor Code.',
      'role_work_and_equipment_policy',
      'Exercise due care and custody over all company-issued equipment, ID badges, and digital credentials, and observe designated office branch or approved work setup timekeeping rules.',
      'role_confidentiality_and_ip',
      'Protect all proprietary company documents, client data, and work products in compliance with R.A. 8293 and the Data Privacy Act of 2012 (R.A. 10173).',
      'role_additional_clauses',
      'Comply with departmental standard operating procedures (SOPs) and professional conduct guidelines.'
    )
  END,
  policy_tag_ids = CASE
    WHEN COALESCE(jp.title, '') ~* '(manager|lead|supervisor|head|director|principal|chief|vp)'
      OR COALESCE(jp.target_job_level, '') IN ('manager', 'supervisor', 'team_lead')
    THEN ARRAY['tag_probation_kpi_standard', 'tag_managerial_floor_device_auth', 'tag_regulatory_compliance_conduct']
    WHEN COALESCE(jp.title, '') ~* '(engineer|developer|software|frontend|backend|fullstack|full-stack|data|devops|qa|cyber|architect|it |tech|programmer|analyst)'
    THEN ARRAY['tag_probation_kpi_standard', 'tag_engineering_ip_laptop_custody']
    WHEN COALESCE(jp.title, '') ~* '(csr|bpo|customer|support|agent|call center|representative|concierge|helpdesk|telemarketing)'
    THEN ARRAY['tag_probation_kpi_standard', 'tag_clean_desk_no_mobile', 'tag_night_shift_shifting_art86']
    WHEN COALESCE(jp.title, '') ~* '(operations|field|logistics|warehouse|supply|driver|dispatcher|technician|maintenance|facility|site|safety)'
    THEN ARRAY['tag_probation_kpi_standard', 'tag_ops_field_safety_handover']
    WHEN COALESCE(jp.title, '') ~* '(finance|accountant|accounting|payroll|auditor|bookkeeper|treasury|billing|hr|human resource|recruiter|admin|legal|compliance)'
    THEN ARRAY['tag_probation_kpi_standard', 'tag_finance_payroll_confidentiality']
    ELSE ARRAY['tag_probation_kpi_standard', 'tag_regulatory_compliance_conduct']
  END
WHERE jp.role_policies IS NULL
   OR jp.role_policies = '{}'::jsonb
   OR (
     COALESCE(btrim(jp.role_policies->>'role_probationary_kpis'), '') = ''
     AND COALESCE(btrim(jp.role_policies->>'role_work_and_equipment_policy'), '') = ''
     AND COALESCE(btrim(jp.role_policies->>'role_confidentiality_and_ip'), '') = ''
     AND COALESCE(btrim(jp.role_policies->>'role_additional_clauses'), '') = ''
   );

-- Also backfill existing active job_offers that have empty role_policies_snapshot or company_policies_snapshot
UPDATE public.job_offers jo
SET
  company_policies_snapshot = COALESCE(
    NULLIF(jo.company_policies_snapshot, '{}'::jsonb),
    t.company_policies,
    '{}'::jsonb
  ),
  role_policies_snapshot = COALESCE(
    NULLIF(jo.role_policies_snapshot, '{}'::jsonb),
    jp.role_policies,
    '{}'::jsonb
  )
FROM public.job_postings jp
LEFT JOIN public.tenants t ON t.id = jp.tenant_id
WHERE jo.job_id = jp.id
  AND (
    jo.company_policies_snapshot IS NULL
    OR jo.company_policies_snapshot = '{}'::jsonb
    OR jo.role_policies_snapshot IS NULL
    OR jo.role_policies_snapshot = '{}'::jsonb
  );

NOTIFY pgrst, 'reload schema';
