-- =============================================================================
-- Migration: 20261231_security_hardening_rls_and_quotas.sql
-- Purpose:
--   Idempotent security hardening pass (safe to re-run in Supabase SQL Editor):
--   1. Enable RLS & tenant-scoped policies on unprotected public tables.
--   2. Drop surviving legacy global `is_hr()` / `USING (true)` policies and
--      replace with strict `public.current_tenant_id()` scoped policies.
--   3. Prevent candidates from tampering with HR-owned columns via PostgREST.
--   4. Set `security_invoker = true` on `public.tenant_team_names`.
--   5. Harden Storage buckets (`employee-documents`, `resumes`, `pre-employment-docs`).
--   6. Add self-contained Postgres RPCs:
--      - `public.check_rate_limit(p_key, p_limit, p_window_seconds)`
--      - `public.consume_ai_resume_generation(p_user_id, p_limit)`
--      - `public.refund_ai_resume_generation(p_user_id)`
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Enable RLS on previously unprotected public tables
-- ---------------------------------------------------------------------------

-- 1a. public.applicant_documents
DO $$
BEGIN
  IF to_regclass('public.applicant_documents') IS NOT NULL THEN
    ALTER TABLE public.applicant_documents ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS applicant_documents_owner_select ON public.applicant_documents;
    DROP POLICY IF EXISTS applicant_documents_owner_insert ON public.applicant_documents;
    DROP POLICY IF EXISTS applicant_documents_owner_update ON public.applicant_documents;
    DROP POLICY IF EXISTS applicant_documents_hr_all ON public.applicant_documents;

    CREATE POLICY applicant_documents_owner_select ON public.applicant_documents
      FOR SELECT TO authenticated
      USING (applicant_id = auth.uid());

    CREATE POLICY applicant_documents_owner_insert ON public.applicant_documents
      FOR INSERT TO authenticated
      WITH CHECK (applicant_id = auth.uid() AND COALESCE(hr_verified, false) = false);

    CREATE POLICY applicant_documents_owner_update ON public.applicant_documents
      FOR UPDATE TO authenticated
      USING (applicant_id = auth.uid())
      WITH CHECK (applicant_id = auth.uid() AND COALESCE(hr_verified, false) = false);

    CREATE POLICY applicant_documents_hr_all ON public.applicant_documents
      FOR ALL TO authenticated
      USING (
        (SELECT public.current_user_is_hr_manager())
        AND (
          EXISTS (
            SELECT 1 FROM public.job_applications ja
            WHERE ja.id = applicant_documents.application_id
              AND ja.tenant_id = (SELECT public.current_tenant_id())
          )
          OR EXISTS (
            SELECT 1 FROM public.applications a
            JOIN public.job_postings jp ON jp.id = a.job_posting_id
            WHERE a.id = applicant_documents.application_id
              AND jp.tenant_id = (SELECT public.current_tenant_id())
          )
        )
      )
      WITH CHECK (
        (SELECT public.current_user_is_hr_manager())
        AND (
          EXISTS (
            SELECT 1 FROM public.job_applications ja
            WHERE ja.id = applicant_documents.application_id
              AND ja.tenant_id = (SELECT public.current_tenant_id())
          )
          OR EXISTS (
            SELECT 1 FROM public.applications a
            JOIN public.job_postings jp ON jp.id = a.job_posting_id
            WHERE a.id = applicant_documents.application_id
              AND jp.tenant_id = (SELECT public.current_tenant_id())
          )
        )
      );
  END IF;
END $$;

-- 1b. public.job_required_documents
DO $$
BEGIN
  IF to_regclass('public.job_required_documents') IS NOT NULL THEN
    ALTER TABLE public.job_required_documents ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS job_required_documents_select ON public.job_required_documents;
    DROP POLICY IF EXISTS job_required_documents_hr_write ON public.job_required_documents;

    CREATE POLICY job_required_documents_select ON public.job_required_documents
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.job_postings jp
          WHERE jp.id = job_required_documents.job_posting_id
            AND (
              jp.is_published = true
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND jp.tenant_id = (SELECT public.current_tenant_id())
              )
            )
        )
      );

    CREATE POLICY job_required_documents_hr_write ON public.job_required_documents
      FOR ALL TO authenticated
      USING (
        (SELECT public.current_user_is_hr_manager())
        AND EXISTS (
          SELECT 1 FROM public.job_postings jp
          WHERE jp.id = job_required_documents.job_posting_id
            AND jp.tenant_id = (SELECT public.current_tenant_id())
        )
      )
      WITH CHECK (
        (SELECT public.current_user_is_hr_manager())
        AND EXISTS (
          SELECT 1 FROM public.job_postings jp
          WHERE jp.id = job_required_documents.job_posting_id
            AND jp.tenant_id = (SELECT public.current_tenant_id())
        )
      );
  END IF;
END $$;

-- 1c. public.companies
DO $$
BEGIN
  IF to_regclass('public.companies') IS NOT NULL THEN
    ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS companies_tenant_select ON public.companies;
    DROP POLICY IF EXISTS companies_tenant_hr_write ON public.companies;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'companies' AND column_name = 'tenant_id'
    ) THEN
      CREATE POLICY companies_tenant_select ON public.companies
        FOR SELECT TO authenticated
        USING (tenant_id = (SELECT public.current_tenant_id()));

      CREATE POLICY companies_tenant_hr_write ON public.companies
        FOR ALL TO authenticated
        USING (
          (SELECT public.current_user_is_hr_manager())
          AND tenant_id = (SELECT public.current_tenant_id())
        )
        WITH CHECK (
          (SELECT public.current_user_is_hr_manager())
          AND tenant_id = (SELECT public.current_tenant_id())
        );
    ELSE
      CREATE POLICY companies_tenant_select ON public.companies
        FOR SELECT TO authenticated
        USING (id = (SELECT public.current_tenant_id()));
    END IF;
  END IF;
END $$;

-- 1d. public.work_locations
DO $$
BEGIN
  IF to_regclass('public.work_locations') IS NOT NULL THEN
    ALTER TABLE public.work_locations ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS work_locations_tenant_select ON public.work_locations;
    DROP POLICY IF EXISTS work_locations_hr_write ON public.work_locations;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'work_locations' AND column_name = 'tenant_id'
    ) THEN
      CREATE POLICY work_locations_tenant_select ON public.work_locations
        FOR SELECT TO authenticated
        USING (tenant_id = (SELECT public.current_tenant_id()));

      CREATE POLICY work_locations_hr_write ON public.work_locations
        FOR ALL TO authenticated
        USING (
          (SELECT public.current_user_is_hr_manager())
          AND tenant_id = (SELECT public.current_tenant_id())
        )
        WITH CHECK (
          (SELECT public.current_user_is_hr_manager())
          AND tenant_id = (SELECT public.current_tenant_id())
        );
    ELSE
      CREATE POLICY work_locations_tenant_select ON public.work_locations
        FOR SELECT TO authenticated
        USING ((SELECT public.current_user_is_hr_manager()));
    END IF;
  END IF;
END $$;

-- 1e. public.locations (reference lookup table — read-only)
DO $$
BEGIN
  IF to_regclass('public.locations') IS NOT NULL THEN
    ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS locations_read_only ON public.locations;
    CREATE POLICY locations_read_only ON public.locations
      FOR SELECT TO anon, authenticated
      USING (true);
  END IF;
END $$;

-- 1f. public.interview_proposals (legacy)
DO $$
BEGIN
  IF to_regclass('public.interview_proposals') IS NOT NULL THEN
    ALTER TABLE public.interview_proposals ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS interview_proposals_hr_select ON public.interview_proposals;
    CREATE POLICY interview_proposals_hr_select ON public.interview_proposals
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.interviews i
          JOIN public.applications a ON a.id = i.application_id
          JOIN public.job_postings jp ON jp.id = a.job_posting_id
          WHERE i.id = interview_proposals.interview_id
            AND (
              a.candidate_id = auth.uid()
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND jp.tenant_id = (SELECT public.current_tenant_id())
              )
            )
        )
      );
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Replace surviving legacy global `is_hr()` / `USING (true)` RLS policies
-- ---------------------------------------------------------------------------

-- 2a. public.schedules
DO $$
BEGIN
  IF to_regclass('public.schedules') IS NOT NULL THEN
    ALTER TABLE public.schedules ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS schedules_select ON public.schedules;
    DROP POLICY IF EXISTS schedules_hr_all ON public.schedules;
    DROP POLICY IF EXISTS schedules_tenant_select ON public.schedules;
    DROP POLICY IF EXISTS schedules_tenant_hr_all ON public.schedules;

    CREATE POLICY schedules_tenant_select ON public.schedules
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = schedules.employee_id
            AND (
              e.profile_id = auth.uid()
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND e.tenant_id = (SELECT public.current_tenant_id())
              )
            )
        )
      );

    CREATE POLICY schedules_tenant_hr_all ON public.schedules
      FOR ALL TO authenticated
      USING (
        (SELECT public.current_user_is_hr_manager())
        AND EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = schedules.employee_id
            AND e.tenant_id = (SELECT public.current_tenant_id())
        )
      )
      WITH CHECK (
        (SELECT public.current_user_is_hr_manager())
        AND EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = schedules.employee_id
            AND e.tenant_id = (SELECT public.current_tenant_id())
        )
      );
  END IF;
END $$;

-- 2b. public.leave_requests & public.leave_balances
DO $$
BEGIN
  IF to_regclass('public.leave_requests') IS NOT NULL THEN
    ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS leaves_select ON public.leave_requests;
    DROP POLICY IF EXISTS leaves_hr_update ON public.leave_requests;
    DROP POLICY IF EXISTS leave_requests_tenant_select ON public.leave_requests;
    DROP POLICY IF EXISTS leave_requests_tenant_hr_all ON public.leave_requests;

    CREATE POLICY leave_requests_tenant_select ON public.leave_requests
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = leave_requests.employee_id
            AND (
              e.profile_id = auth.uid()
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND e.tenant_id = (SELECT public.current_tenant_id())
              )
            )
        )
      );

    CREATE POLICY leave_requests_tenant_hr_all ON public.leave_requests
      FOR UPDATE TO authenticated
      USING (
        (SELECT public.current_user_is_hr_manager())
        AND EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = leave_requests.employee_id
            AND e.tenant_id = (SELECT public.current_tenant_id())
        )
      )
      WITH CHECK (
        (SELECT public.current_user_is_hr_manager())
        AND EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = leave_requests.employee_id
            AND e.tenant_id = (SELECT public.current_tenant_id())
        )
      );
  END IF;

  IF to_regclass('public.leave_balances') IS NOT NULL THEN
    ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS balances_select ON public.leave_balances;
    DROP POLICY IF EXISTS balances_hr_all ON public.leave_balances;
    DROP POLICY IF EXISTS leave_balances_tenant_select ON public.leave_balances;
    DROP POLICY IF EXISTS leave_balances_tenant_hr_all ON public.leave_balances;

    CREATE POLICY leave_balances_tenant_select ON public.leave_balances
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = leave_balances.employee_id
            AND (
              e.profile_id = auth.uid()
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND e.tenant_id = (SELECT public.current_tenant_id())
              )
            )
        )
      );

    CREATE POLICY leave_balances_tenant_hr_all ON public.leave_balances
      FOR ALL TO authenticated
      USING (
        (SELECT public.current_user_is_hr_manager())
        AND EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = leave_balances.employee_id
            AND e.tenant_id = (SELECT public.current_tenant_id())
        )
      )
      WITH CHECK (
        (SELECT public.current_user_is_hr_manager())
        AND EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = leave_balances.employee_id
            AND e.tenant_id = (SELECT public.current_tenant_id())
        )
      );
  END IF;
END $$;

-- 2c. public.employee_onboarding_documents & public.onboarding_document_requirements
DO $$
BEGIN
  IF to_regclass('public.onboarding_document_requirements') IS NOT NULL THEN
    ALTER TABLE public.onboarding_document_requirements ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS onboarding_document_requirements_select ON public.onboarding_document_requirements;
    DROP POLICY IF EXISTS onboarding_document_requirements_hr_all ON public.onboarding_document_requirements;
    DROP POLICY IF EXISTS onboarding_doc_reqs_tenant_select ON public.onboarding_document_requirements;
    DROP POLICY IF EXISTS onboarding_doc_reqs_tenant_hr_all ON public.onboarding_document_requirements;

    CREATE POLICY onboarding_doc_reqs_tenant_select ON public.onboarding_document_requirements
      FOR SELECT TO authenticated
      USING (tenant_id = (SELECT public.current_tenant_id()));

    CREATE POLICY onboarding_doc_reqs_tenant_hr_all ON public.onboarding_document_requirements
      FOR ALL TO authenticated
      USING (
        (SELECT public.current_user_is_hr_manager())
        AND tenant_id = (SELECT public.current_tenant_id())
      )
      WITH CHECK (
        (SELECT public.current_user_is_hr_manager())
        AND tenant_id = (SELECT public.current_tenant_id())
      );
  END IF;

  IF to_regclass('public.employee_onboarding_documents') IS NOT NULL THEN
    ALTER TABLE public.employee_onboarding_documents ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS employee_onboarding_documents_select ON public.employee_onboarding_documents;
    DROP POLICY IF EXISTS employee_onboarding_documents_insert ON public.employee_onboarding_documents;
    DROP POLICY IF EXISTS employee_onboarding_documents_update ON public.employee_onboarding_documents;
    DROP POLICY IF EXISTS emp_onboarding_docs_tenant_select ON public.employee_onboarding_documents;
    DROP POLICY IF EXISTS emp_onboarding_docs_tenant_insert ON public.employee_onboarding_documents;
    DROP POLICY IF EXISTS emp_onboarding_docs_tenant_update ON public.employee_onboarding_documents;

    CREATE POLICY emp_onboarding_docs_tenant_select ON public.employee_onboarding_documents
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = employee_onboarding_documents.employee_id
            AND (
              e.profile_id = auth.uid()
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND e.tenant_id = (SELECT public.current_tenant_id())
              )
            )
        )
      );

    CREATE POLICY emp_onboarding_docs_tenant_insert ON public.employee_onboarding_documents
      FOR INSERT TO authenticated
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = employee_onboarding_documents.employee_id
            AND (
              e.profile_id = auth.uid()
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND e.tenant_id = (SELECT public.current_tenant_id())
              )
            )
        )
      );

    CREATE POLICY emp_onboarding_docs_tenant_update ON public.employee_onboarding_documents
      FOR UPDATE TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = employee_onboarding_documents.employee_id
            AND (
              e.profile_id = auth.uid()
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND e.tenant_id = (SELECT public.current_tenant_id())
              )
            )
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.employees e
          WHERE e.id = employee_onboarding_documents.employee_id
            AND (
              e.profile_id = auth.uid()
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND e.tenant_id = (SELECT public.current_tenant_id())
              )
            )
        )
      );
  END IF;
END $$;

-- 2d. public.resumes & public.resume_versions (HR access scoped to applicants of caller's tenant)
DO $$
BEGIN
  IF to_regclass('public.resumes') IS NOT NULL THEN
    ALTER TABLE public.resumes ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS resumes_select ON public.resumes;
    DROP POLICY IF EXISTS resumes_tenant_select ON public.resumes;

    CREATE POLICY resumes_tenant_select ON public.resumes
      FOR SELECT TO authenticated
      USING (
        candidate_id = auth.uid()
        OR (
          (SELECT public.current_user_is_hr_manager())
          AND (
            EXISTS (
              SELECT 1 FROM public.job_applications ja
              WHERE ja.applicant_id = resumes.candidate_id
                AND ja.tenant_id = (SELECT public.current_tenant_id())
            )
            OR EXISTS (
              SELECT 1 FROM public.applications a
              JOIN public.job_postings jp ON jp.id = a.job_posting_id
              WHERE a.candidate_id = resumes.candidate_id
                AND jp.tenant_id = (SELECT public.current_tenant_id())
            )
          )
        )
      );
  END IF;

  IF to_regclass('public.resume_versions') IS NOT NULL THEN
    ALTER TABLE public.resume_versions ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS resume_versions_select ON public.resume_versions;
    DROP POLICY IF EXISTS resume_versions_insert ON public.resume_versions;
    DROP POLICY IF EXISTS resume_versions_tenant_select ON public.resume_versions;
    DROP POLICY IF EXISTS resume_versions_owner_insert ON public.resume_versions;

    CREATE POLICY resume_versions_tenant_select ON public.resume_versions
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.resumes r
          WHERE r.id = resume_versions.resume_id
            AND (
              r.candidate_id = auth.uid()
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND EXISTS (
                  SELECT 1 FROM public.job_applications ja
                  WHERE ja.applicant_id = r.candidate_id
                    AND ja.tenant_id = (SELECT public.current_tenant_id())
                )
              )
            )
        )
      );

    CREATE POLICY resume_versions_owner_insert ON public.resume_versions
      FOR INSERT TO authenticated
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.resumes r
          WHERE r.id = resume_versions.resume_id
            AND r.candidate_id = auth.uid()
        )
      );
  END IF;
END $$;

-- 2e. public.interviews & public.departments
DO $$
BEGIN
  IF to_regclass('public.interviews') IS NOT NULL THEN
    ALTER TABLE public.interviews ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS interviews_select ON public.interviews;
    DROP POLICY IF EXISTS interviews_hr_all ON public.interviews;
    DROP POLICY IF EXISTS interviews_tenant_select ON public.interviews;
    DROP POLICY IF EXISTS interviews_tenant_hr_all ON public.interviews;

    CREATE POLICY interviews_tenant_select ON public.interviews
      FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.applications a
          JOIN public.job_postings jp ON jp.id = a.job_posting_id
          WHERE a.id = interviews.application_id
            AND (
              a.candidate_id = auth.uid()
              OR (
                (SELECT public.current_user_is_hr_manager())
                AND jp.tenant_id = (SELECT public.current_tenant_id())
              )
            )
        )
      );

    CREATE POLICY interviews_tenant_hr_all ON public.interviews
      FOR ALL TO authenticated
      USING (
        (SELECT public.current_user_is_hr_manager())
        AND EXISTS (
          SELECT 1 FROM public.applications a
          JOIN public.job_postings jp ON jp.id = a.job_posting_id
          WHERE a.id = interviews.application_id
            AND jp.tenant_id = (SELECT public.current_tenant_id())
        )
      )
      WITH CHECK (
        (SELECT public.current_user_is_hr_manager())
        AND EXISTS (
          SELECT 1 FROM public.applications a
          JOIN public.job_postings jp ON jp.id = a.job_posting_id
          WHERE a.id = interviews.application_id
            AND jp.tenant_id = (SELECT public.current_tenant_id())
        )
      );
  END IF;

  IF to_regclass('public.departments') IS NOT NULL THEN
    ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS dept_select ON public.departments;
    DROP POLICY IF EXISTS dept_hr_all ON public.departments;
    DROP POLICY IF EXISTS departments_tenant_select ON public.departments;
    DROP POLICY IF EXISTS departments_tenant_hr_all ON public.departments;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'departments' AND column_name = 'tenant_id'
    ) THEN
      CREATE POLICY departments_tenant_select ON public.departments
        FOR SELECT TO authenticated
        USING (tenant_id IS NULL OR tenant_id = (SELECT public.current_tenant_id()));

      CREATE POLICY departments_tenant_hr_all ON public.departments
        FOR ALL TO authenticated
        USING (
          (SELECT public.current_user_is_hr_manager())
          AND tenant_id = (SELECT public.current_tenant_id())
        )
        WITH CHECK (
          (SELECT public.current_user_is_hr_manager())
          AND tenant_id = (SELECT public.current_tenant_id())
        );
    ELSE
      CREATE POLICY departments_tenant_select ON public.departments
        FOR SELECT TO authenticated
        USING (true);
    END IF;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Guard against candidate column tampering on applications & interviews
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.guard_candidate_application_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Allow service_role and tenant HR managers full updates
  IF current_user = 'service_role' OR auth.role() = 'service_role' OR (SELECT public.current_user_is_hr_manager()) THEN
    RETURN NEW;
  END IF;

  -- Candidates may only transition status to 'withdrawn' (or leave status unchanged)
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status::text <> 'withdrawn' THEN
    RAISE EXCEPTION 'Candidates may only withdraw their own application';
  END IF;

  -- Prevent tampering with tenant_id or match_score
  IF to_jsonb(NEW)->>'tenant_id' IS DISTINCT FROM to_jsonb(OLD)->>'tenant_id' THEN
    RAISE EXCEPTION 'Cannot modify tenant_id';
  END IF;

  IF to_jsonb(NEW)->>'match_score' IS DISTINCT FROM to_jsonb(OLD)->>'match_score' THEN
    RAISE EXCEPTION 'Cannot modify match_score';
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.job_applications') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_guard_candidate_job_applications_update ON public.job_applications;
    CREATE TRIGGER trg_guard_candidate_job_applications_update
      BEFORE UPDATE ON public.job_applications
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_candidate_application_update();
  END IF;

  IF to_regclass('public.applications') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_guard_candidate_applications_update ON public.applications;
    CREATE TRIGGER trg_guard_candidate_applications_update
      BEFORE UPDATE ON public.applications
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_candidate_application_update();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.guard_candidate_interview_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_user = 'service_role' OR auth.role() = 'service_role' OR (SELECT public.current_user_is_hr_manager()) THEN
    RETURN NEW;
  END IF;

  -- Prevent candidates from tampering with HR-owned interview notes, scorecard, or tenant_id
  IF to_jsonb(NEW)->>'interview_notes' IS DISTINCT FROM to_jsonb(OLD)->>'interview_notes' THEN
    RAISE EXCEPTION 'Candidates cannot modify interview_notes';
  END IF;

  IF to_jsonb(NEW)->>'tenant_id' IS DISTINCT FROM to_jsonb(OLD)->>'tenant_id' THEN
    RAISE EXCEPTION 'Cannot modify tenant_id';
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.interview_schedules') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_guard_candidate_interview_schedules_update ON public.interview_schedules;
    CREATE TRIGGER trg_guard_candidate_interview_schedules_update
      BEFORE UPDATE ON public.interview_schedules
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_candidate_interview_update();
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Set security_invoker = true on public.tenant_team_names view
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.tenant_team_names
WITH (security_invoker = true) AS
SELECT
  p.id,
  p.tenant_id,
  p.first_name,
  p.last_name
FROM public.profiles p
WHERE p.tenant_id = (SELECT public.current_tenant_id())
  AND (SELECT public.current_user_is_hr_manager())
  AND p.role::text IN ('hr_manager', 'hr', 'admin');

GRANT SELECT ON public.tenant_team_names TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Harden Supabase Storage buckets & tenant-scoped policies
-- ---------------------------------------------------------------------------

-- Ensure sensitive buckets are private
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('resumes', 'resumes', false),
  ('pre-employment-docs', 'pre-employment-docs', false),
  ('employee-documents', 'employee-documents', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- Replace unscoped `is_hr()` policies on `employee-documents` with tenant-scoped folder checks
DROP POLICY IF EXISTS employee_documents_bucket_hr_select ON storage.objects;
DROP POLICY IF EXISTS employee_documents_bucket_hr_insert ON storage.objects;
DROP POLICY IF EXISTS employee_documents_bucket_hr_update ON storage.objects;

CREATE POLICY employee_documents_bucket_hr_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'employee-documents'
    AND (SELECT public.current_user_is_hr_manager())
    AND (storage.foldername(name))[1] = (SELECT public.current_tenant_id())::text
  );

CREATE POLICY employee_documents_bucket_hr_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'employee-documents'
    AND (SELECT public.current_user_is_hr_manager())
    AND (storage.foldername(name))[1] = (SELECT public.current_tenant_id())::text
  );

CREATE POLICY employee_documents_bucket_hr_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'employee-documents'
    AND (SELECT public.current_user_is_hr_manager())
    AND (storage.foldername(name))[1] = (SELECT public.current_tenant_id())::text
  );

-- ---------------------------------------------------------------------------
-- 6. Self-contained Postgres Rate Limiter & Atomic AI Resume Quota RPCs
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  key text PRIMARY KEY,
  count integer NOT NULL DEFAULT 1,
  window_start timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enable RLS with NO permissive policies so only SECURITY DEFINER RPC / service_role can access
ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rate_limit_buckets FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS TABLE(allowed boolean, remaining integer, retry_after_seconds integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_window interval := make_interval(secs => GREATEST(1, p_window_seconds));
  v_count integer;
  v_window_start timestamptz;
  v_retry integer;
BEGIN
  IF p_key IS NULL OR length(trim(p_key)) = 0 THEN
    RETURN QUERY SELECT false, 0, GREATEST(1, p_window_seconds);
    RETURN;
  END IF;

  INSERT INTO public.rate_limit_buckets (key, count, window_start, updated_at)
  VALUES (p_key, 1, v_now, v_now)
  ON CONFLICT (key) DO UPDATE
  SET
    count = CASE
      WHEN rate_limit_buckets.window_start + v_window <= v_now THEN 1
      ELSE rate_limit_buckets.count + 1
    END,
    window_start = CASE
      WHEN rate_limit_buckets.window_start + v_window <= v_now THEN v_now
      ELSE rate_limit_buckets.window_start
    END,
    updated_at = v_now
  RETURNING rate_limit_buckets.count, rate_limit_buckets.window_start
  INTO v_count, v_window_start;

  -- Opportunistic cleanup of stale buckets older than 24 hours
  IF random() < 0.02 THEN
    DELETE FROM public.rate_limit_buckets
    WHERE updated_at < v_now - interval '24 hours';
  END IF;

  IF v_count <= p_limit THEN
    RETURN QUERY SELECT true, GREATEST(0, p_limit - v_count), 0;
  ELSE
    v_retry := GREATEST(1, CEIL(EXTRACT(EPOCH FROM ((v_window_start + v_window) - v_now)))::integer);
    RETURN QUERY SELECT false, 0, v_retry;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;

-- Atomic AI resume generation quota reservation (eliminates TOCTOU race condition)
CREATE OR REPLACE FUNCTION public.consume_ai_resume_generation(
  p_user_id uuid,
  p_limit integer DEFAULT 3
)
RETURNS TABLE(allowed boolean, used integer, remaining integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_used integer;
BEGIN
  UPDATE public.profiles
  SET ai_resume_generations_used = COALESCE(ai_resume_generations_used, 0) + 1
  WHERE id = p_user_id
    AND COALESCE(ai_resume_generations_used, 0) < p_limit
  RETURNING ai_resume_generations_used INTO v_used;

  IF FOUND THEN
    RETURN QUERY SELECT true, v_used, GREATEST(0, p_limit - v_used);
    RETURN;
  END IF;

  SELECT COALESCE(ai_resume_generations_used, 0)
  INTO v_used
  FROM public.profiles
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, p_limit, 0;
    RETURN;
  END IF;

  RETURN QUERY SELECT false, LEAST(v_used, p_limit), GREATEST(0, p_limit - v_used);
END;
$$;

REVOKE ALL ON FUNCTION public.consume_ai_resume_generation(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_ai_resume_generation(uuid, integer) TO service_role;

-- Refund 1 quota slot if an AI call fails before producing a response
CREATE OR REPLACE FUNCTION public.refund_ai_resume_generation(
  p_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.profiles
  SET ai_resume_generations_used = GREATEST(0, COALESCE(ai_resume_generations_used, 0) - 1)
  WHERE id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.refund_ai_resume_generation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_ai_resume_generation(uuid) TO service_role;

COMMIT;
