-- ============================================================================
-- Migration: Per-Invite HR Compensation & Workspace Owner Compensation Audit
-- ============================================================================
-- 1. Adds per-invite HR compensation fields to public.tenant_invites:
--    - monthly_base_salary (numeric, default 0)
--    - monthly_allowance (numeric, default 0)
--    - perfect_attendance_incentive (numeric, default 0)
--    - pay_frequency (text, default 'semi_monthly', matching employees & editor)
-- 2. Ensures public.employees compensation columns exist.
-- 3. Adds public.compensation_audit_logs with strict multi-tenant RLS for
--    recording Workspace Owner self-compensation edits.
-- ============================================================================

-- 1. tenant_invites: per-invite HR compensation columns & constraints
ALTER TABLE IF EXISTS public.tenant_invites
  ADD COLUMN IF NOT EXISTS monthly_base_salary numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS monthly_allowance numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS perfect_attendance_incentive numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pay_frequency text NOT NULL DEFAULT 'semi_monthly';

ALTER TABLE IF EXISTS public.tenant_invites
  DROP CONSTRAINT IF EXISTS chk_tenant_invites_monthly_base_salary,
  DROP CONSTRAINT IF EXISTS chk_tenant_invites_monthly_allowance,
  DROP CONSTRAINT IF EXISTS chk_tenant_invites_perfect_attendance_incentive,
  DROP CONSTRAINT IF EXISTS chk_tenant_invites_pay_frequency;

ALTER TABLE IF EXISTS public.tenant_invites
  ADD CONSTRAINT chk_tenant_invites_monthly_base_salary
    CHECK (monthly_base_salary IS NULL OR monthly_base_salary >= 0),
  ADD CONSTRAINT chk_tenant_invites_monthly_allowance
    CHECK (monthly_allowance >= 0),
  ADD CONSTRAINT chk_tenant_invites_perfect_attendance_incentive
    CHECK (perfect_attendance_incentive >= 0),
  ADD CONSTRAINT chk_tenant_invites_pay_frequency
    CHECK (pay_frequency IN ('monthly', 'semi_monthly'));

-- 2. employees: ensure allowance & attendance_incentive columns exist
ALTER TABLE IF EXISTS public.employees
  ADD COLUMN IF NOT EXISTS monthly_allowance numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attendance_incentive numeric(12,2) DEFAULT 0;

-- 3. compensation_audit_logs: tenant-scoped audit trail for Workspace Owner self-edits
CREATE TABLE IF NOT EXISTS public.compensation_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  actor_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  action text NOT NULL DEFAULT 'workspace_owner_self_compensation_update',
  is_self_edit boolean NOT NULL DEFAULT true,
  previous_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  new_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_compensation_audit_logs_tenant_created_at
  ON public.compensation_audit_logs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_compensation_audit_logs_employee_created_at
  ON public.compensation_audit_logs (employee_id, created_at DESC);

REVOKE INSERT, UPDATE, DELETE ON TABLE public.compensation_audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.compensation_audit_logs TO authenticated, service_role;

ALTER TABLE public.compensation_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "compensation_audit_logs_hr_select" ON public.compensation_audit_logs;
CREATE POLICY "compensation_audit_logs_hr_select"
  ON public.compensation_audit_logs
  FOR SELECT
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND (SELECT public.current_user_is_hr_manager())
  );

NOTIFY pgrst, 'reload schema';

