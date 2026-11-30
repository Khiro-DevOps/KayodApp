-- ============================================================================
-- Fix "infinite recursion detected in policy for relation 'job_applications'"
-- Cause: interview_schedules policies queried job_applications while
--        job_applications_panelist_select queried interview_schedules,
--        forming an RLS recursion cycle.
-- Fix:   Wrap cross-table lookups in SECURITY DEFINER helpers with
--        SET search_path = public so RLS never recurses.
-- File:  20261212_fix_job_applications_rls_recursion.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.can_panelist_view_application(p_application_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.interview_schedules s
    WHERE s.application_id = p_application_id
      AND (s.panelist_user_id = auth.uid() OR s.interviewer_id = auth.uid())
  );
$$;

GRANT EXECUTE ON FUNCTION public.can_panelist_view_application(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "job_applications_panelist_select" ON public.job_applications;
CREATE POLICY "job_applications_panelist_select"
  ON public.job_applications
  FOR SELECT
  TO authenticated
  USING (public.can_panelist_view_application(id));
