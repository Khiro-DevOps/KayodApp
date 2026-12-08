-- ============================================================================
-- WORK MODE REQUESTS: HR DIRECT ROUTING (NO DIRECT SUPERVISOR)
-- File: supabase/migrations/20261230_work_mode_requests_pending_hr.sql
--
-- * Allows 'pending_hr' status in public.work_mode_requests for employees
--   without a direct supervisor (e.g., Team Leads / department heads).
-- * Updates employee INSERT RLS policy to allow 'pending_supervisor' or 'pending_hr'.
-- * Adds HR UPDATE RLS policy so HR admins can approve/reject work mode requests.
-- ============================================================================

DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'work_mode_requests'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.work_mode_requests DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END $$;

ALTER TABLE public.work_mode_requests
  ADD CONSTRAINT work_mode_requests_status_check
  CHECK (status IN ('pending_supervisor', 'pending_hr', 'approved', 'rejected', 'cancelled'));

DROP POLICY IF EXISTS "work_mode_requests_employee_insert" ON public.work_mode_requests;
CREATE POLICY "work_mode_requests_employee_insert"
ON public.work_mode_requests
FOR INSERT
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.id = work_mode_requests.employee_id
      AND e.profile_id = auth.uid()
  )
  AND status IN ('pending_supervisor', 'pending_hr')
);

DROP POLICY IF EXISTS "work_mode_requests_hr_update" ON public.work_mode_requests;
CREATE POLICY "work_mode_requests_hr_update"
ON public.work_mode_requests
FOR UPDATE
USING (
  public.has_hr_role(tenant_id, ARRAY['hr_admin', 'hr_generalist', 'payroll_officer'])
)
WITH CHECK (
  public.has_hr_role(tenant_id, ARRAY['hr_admin', 'hr_generalist', 'payroll_officer'])
);
