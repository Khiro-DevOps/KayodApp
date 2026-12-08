-- ============================================================================
-- MIGRATION: Supabase Auth RLS Initialization Plan Optimization
-- File: supabase/migrations/20261231_rls_initplan_optimization.sql
--
-- Wraps bare `auth.uid()` calls in `(select auth.uid())` inside RLS policies
-- on:
--   1. public.geofence_exception_requests
--   2. public.attendance_breaks
--   3. public.attendance_day_segments
--
-- Resolves Supabase Performance Advisor `auth_rls_initplan` warnings so
-- `auth.uid()` is evaluated once per statement (InitPlan) rather than per row,
-- without changing any policy semantics.
--
-- Note: `public.public_job_postings` is intentionally left as-is
-- (SECURITY DEFINER view exposing safe public job listings while raw
-- `public.job_postings` is revoked from `anon`).
--
-- Safe to run multiple times (idempotent).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. public.geofence_exception_requests
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS "geofence_exceptions_employee_select" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_employee_select"
  ON public.geofence_exception_requests
  FOR SELECT
  USING (
    employee_id IN (
      SELECT id FROM public.employees WHERE profile_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "geofence_exceptions_employee_insert" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_employee_insert"
  ON public.geofence_exception_requests
  FOR INSERT
  WITH CHECK (
    employee_id IN (
      SELECT id FROM public.employees WHERE profile_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "geofence_exceptions_tl_select" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_tl_select"
  ON public.geofence_exception_requests
  FOR SELECT
  USING (
    employee_id IN (
      SELECT dr.id
      FROM public.employees dr
      JOIN public.employees tl ON dr.reports_to = tl.id
      WHERE tl.profile_id = (select auth.uid())
        AND tl.employment_status = 'active'
    )
  );

DROP POLICY IF EXISTS "geofence_exceptions_tl_update" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_tl_update"
  ON public.geofence_exception_requests
  FOR UPDATE
  USING (
    employee_id IN (
      SELECT dr.id
      FROM public.employees dr
      JOIN public.employees tl ON dr.reports_to = tl.id
      WHERE tl.profile_id = (select auth.uid())
        AND tl.employment_status = 'active'
    )
  );

DROP POLICY IF EXISTS "geofence_exceptions_hr_select" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_hr_select"
  ON public.geofence_exception_requests
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND p.tenant_id = geofence_exception_requests.tenant_id
        AND p.role IN ('hr', 'admin', 'super_admin')
    )
  );

DROP POLICY IF EXISTS "geofence_exceptions_hr_update" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_hr_update"
  ON public.geofence_exception_requests
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND p.tenant_id = geofence_exception_requests.tenant_id
        AND p.role IN ('hr', 'admin', 'super_admin')
    )
  );

-- ----------------------------------------------------------------------------
-- 2. public.attendance_breaks
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS "attendance_breaks_employee_select" ON public.attendance_breaks;
CREATE POLICY "attendance_breaks_employee_select"
  ON public.attendance_breaks
  FOR SELECT
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = attendance_breaks.employee_id
        AND e.profile_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "attendance_breaks_employee_insert" ON public.attendance_breaks;
CREATE POLICY "attendance_breaks_employee_insert"
  ON public.attendance_breaks
  FOR INSERT
  TO authenticated
  WITH CHECK (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = attendance_breaks.employee_id
        AND e.profile_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "attendance_breaks_employee_update" ON public.attendance_breaks;
CREATE POLICY "attendance_breaks_employee_update"
  ON public.attendance_breaks
  FOR UPDATE
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = attendance_breaks.employee_id
        AND e.profile_id = (select auth.uid())
    )
  )
  WITH CHECK (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = attendance_breaks.employee_id
        AND e.profile_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "attendance_breaks_supervisor_select" ON public.attendance_breaks;
CREATE POLICY "attendance_breaks_supervisor_select"
  ON public.attendance_breaks
  FOR SELECT
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees dr
      JOIN public.employees sup ON dr.reports_to = sup.id
      WHERE dr.id = attendance_breaks.employee_id
        AND sup.profile_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "attendance_breaks_supervisor_update" ON public.attendance_breaks;
CREATE POLICY "attendance_breaks_supervisor_update"
  ON public.attendance_breaks
  FOR UPDATE
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees dr
      JOIN public.employees sup ON dr.reports_to = sup.id
      WHERE dr.id = attendance_breaks.employee_id
        AND sup.profile_id = (select auth.uid())
    )
  )
  WITH CHECK (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees dr
      JOIN public.employees sup ON dr.reports_to = sup.id
      WHERE dr.id = attendance_breaks.employee_id
        AND sup.profile_id = (select auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- 3. public.attendance_day_segments
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS "attendance_day_segments_employee_select" ON public.attendance_day_segments;
CREATE POLICY "attendance_day_segments_employee_select"
  ON public.attendance_day_segments
  FOR SELECT
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = attendance_day_segments.employee_id
        AND e.profile_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "attendance_day_segments_supervisor_select" ON public.attendance_day_segments;
CREATE POLICY "attendance_day_segments_supervisor_select"
  ON public.attendance_day_segments
  FOR SELECT
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees dr
      JOIN public.employees sup ON dr.reports_to = sup.id
      WHERE dr.id = attendance_day_segments.employee_id
        AND sup.profile_id = (select auth.uid())
    )
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
