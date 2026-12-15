-- ============================================================================
-- Migration: Lock Down Multi-Tenant RLS on public.office_branches
-- ============================================================================
-- 1. Drops any broad or cross-tenant SELECT policies on public.office_branches.
-- 2. Enforces strict tenant isolation for HR users and workspace members:
--    - HR managers (hr_manager, hr, admin) can ONLY read/write branches in
--      their own current_tenant_id().
--    - Non-HR authenticated members can read branches in their own tenant_id.
--    - Public/applicant viewers (non-HR) can ONLY read branches linked to
--      their own interview_schedules or active published job_postings.
-- 3. Cleans up any orphaned office_branches rows with NULL tenant_id that
--    are not referenced by any job posting, employee, or interview.
-- ============================================================================

BEGIN;

ALTER TABLE public.office_branches ENABLE ROW LEVEL SECURITY;

-- Drop all existing policies on public.office_branches to ensure no broad USING (true) remains
DO $$
DECLARE
  v_pol record;
BEGIN
  FOR v_pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'office_branches'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.office_branches', v_pol.policyname);
  END LOOP;
END;
$$;

-- 1) HR managers in tenant: full CRUD strictly scoped to current_tenant_id()
CREATE POLICY "office_branches_hr_all"
  ON public.office_branches
  FOR ALL
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND (SELECT public.current_user_is_hr_manager())
  )
  WITH CHECK (
    tenant_id = (SELECT public.current_tenant_id())
    AND (SELECT public.current_user_is_hr_manager())
  );

-- 2) Tenant members (employees): SELECT branches belonging to their own tenant
CREATE POLICY "office_branches_tenant_member_select"
  ON public.office_branches
  FOR SELECT
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
  );

-- 3) Applicants & anonymous job viewers (never HR managers): SELECT only branches
--    linked to their own scheduled interviews or published job postings
CREATE POLICY "office_branches_applicant_select"
  ON public.office_branches
  FOR SELECT
  TO anon, authenticated
  USING (
    NOT COALESCE((SELECT public.current_user_is_hr_manager()), false)
    AND (
      EXISTS (
        SELECT 1
        FROM public.interview_schedules s
        WHERE s.office_branch_id = office_branches.id
          AND (
            s.applicant_id = (SELECT auth.uid())
            OR EXISTS (
              SELECT 1
              FROM public.job_applications ja
              WHERE ja.id = s.application_id
                AND ja.applicant_id = (SELECT auth.uid())
            )
          )
      )
      OR EXISTS (
        SELECT 1
        FROM public.job_postings jp
        WHERE jp.work_location_id = office_branches.id
          AND jp.is_published = true
      )
    )
  );

-- 4) Safe cleanup of unowned (tenant_id IS NULL) unreferenced office_branches
DELETE FROM public.office_branches ob
WHERE ob.tenant_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.job_postings jp WHERE jp.work_location_id = ob.id
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.employees e WHERE e.work_location_id = ob.id
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.interview_schedules s WHERE s.office_branch_id = ob.id
  );

COMMIT;
