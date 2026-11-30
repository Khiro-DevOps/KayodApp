-- ============================================================================
-- Fix "infinite recursion detected in policy for relation 'profiles'"
-- Cause: profiles_select_own_or_tenant_applicant queried job_applications,
--        applications, and employees inside profiles's USING clause, while
--        those tables' RLS policies queried profiles, forming an RLS cycle.
-- Fix:   Wrap cross-table lookups and role checks in SECURITY DEFINER helpers
--        with SET search_path = public so RLS never recurses.
-- File:  20261210_fix_profiles_rls_recursion.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role::text
  FROM public.profiles
  WHERE id = auth.uid()
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_my_role() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_hr_view_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant_id uuid;
BEGIN
  IF NOT public.current_user_is_hr_manager() THEN
    RETURN false;
  END IF;

  v_tenant_id := public.current_tenant_id();
  IF v_tenant_id IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.job_applications ja
    JOIN public.job_postings jp ON jp.id = ja.job_id
    WHERE ja.applicant_id = p_profile_id
      AND jp.tenant_id = v_tenant_id
  ) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.profile_id = p_profile_id
      AND e.tenant_id = v_tenant_id
  ) THEN
    RETURN true;
  END IF;

  IF to_regclass('public.applications') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.applications a
      JOIN public.job_postings jp ON jp.id = a.job_posting_id
      WHERE a.candidate_id = p_profile_id
        AND jp.tenant_id = v_tenant_id
    ) THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_hr_view_profile(uuid) TO authenticated, service_role;

-- Also allow assigned technical panelists to view the candidate profile for their assigned interviews
CREATE OR REPLACE FUNCTION public.can_panelist_view_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.interview_schedules s
    JOIN public.job_applications ja ON ja.id = s.application_id
    WHERE s.panelist_user_id = auth.uid()
      AND ja.applicant_id = p_profile_id
  );
$$;

GRANT EXECUTE ON FUNCTION public.can_panelist_view_profile(uuid) TO authenticated, service_role;

-- Rebuild SELECT policy on public.profiles without any direct cross-table RLS queries
DROP POLICY IF EXISTS "profiles_select_own_or_tenant_applicant" ON public.profiles;
CREATE POLICY "profiles_select_own_or_tenant_applicant"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR public.can_hr_view_profile(id)
    OR public.can_panelist_view_profile(id)
  );
