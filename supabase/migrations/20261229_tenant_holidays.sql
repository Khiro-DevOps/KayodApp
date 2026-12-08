-- ============================================================================
-- TENANT CUSTOM HOLIDAY CALENDAR
-- File: supabase/migrations/20261229_tenant_holidays.sql
--
-- * public.tenant_holidays: company-wide custom & recurring annual holidays
--   with strict multi-tenant RLS (`tenant_id = public.current_tenant_id()`).
-- * Safe to run multiple times (idempotent).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.tenant_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  holiday_date date NOT NULL,
  name text NOT NULL,
  holiday_type text NOT NULL CHECK (
    holiday_type IN (
      'REGULAR_HOLIDAY',
      'SPECIAL_NON_WORKING',
      'SPECIAL_WORKING',
      'DOUBLE_HOLIDAY'
    )
  ),
  is_recurring_annual boolean NOT NULL DEFAULT false,
  proclamation_ref text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One custom holiday row per exact date per tenant
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_holidays_tenant_date
  ON public.tenant_holidays (tenant_id, holiday_date);

-- Prevent duplicate recurring MM-DD holidays within the same tenant
CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_holidays_tenant_recurring_mmdd
  ON public.tenant_holidays (
    tenant_id,
    (EXTRACT(MONTH FROM holiday_date)::int),
    (EXTRACT(DAY FROM holiday_date)::int)
  )
  WHERE is_recurring_annual = true;

CREATE INDEX IF NOT EXISTS idx_tenant_holidays_tenant_date
  ON public.tenant_holidays (tenant_id, holiday_date);

-- Keep updated_at fresh
CREATE OR REPLACE FUNCTION public.touch_tenant_holidays_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_tenant_holidays_updated_at ON public.tenant_holidays;
CREATE TRIGGER trg_touch_tenant_holidays_updated_at
  BEFORE UPDATE ON public.tenant_holidays
  FOR EACH ROW EXECUTE FUNCTION public.touch_tenant_holidays_updated_at();

-- Strict Multi-Tenant Row Level Security
ALTER TABLE public.tenant_holidays ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_holidays_member_select" ON public.tenant_holidays;
CREATE POLICY "tenant_holidays_member_select"
  ON public.tenant_holidays
  FOR SELECT
  TO authenticated
  USING (tenant_id = (SELECT public.current_tenant_id()));

DROP POLICY IF EXISTS "tenant_holidays_hr_insert" ON public.tenant_holidays;
CREATE POLICY "tenant_holidays_hr_insert"
  ON public.tenant_holidays
  FOR INSERT
  TO authenticated
  WITH CHECK (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.tenant_id = (SELECT public.current_tenant_id())
        AND p.role IN ('hr', 'hr_manager', 'admin')
        AND COALESCE(NULLIF(trim(p.hr_role), ''), 'hr_admin') IN ('hr_admin', 'hr_generalist')
    )
  );

DROP POLICY IF EXISTS "tenant_holidays_hr_update" ON public.tenant_holidays;
CREATE POLICY "tenant_holidays_hr_update"
  ON public.tenant_holidays
  FOR UPDATE
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.tenant_id = (SELECT public.current_tenant_id())
        AND p.role IN ('hr', 'hr_manager', 'admin')
        AND COALESCE(NULLIF(trim(p.hr_role), ''), 'hr_admin') IN ('hr_admin', 'hr_generalist')
    )
  )
  WITH CHECK (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.tenant_id = (SELECT public.current_tenant_id())
        AND p.role IN ('hr', 'hr_manager', 'admin')
        AND COALESCE(NULLIF(trim(p.hr_role), ''), 'hr_admin') IN ('hr_admin', 'hr_generalist')
    )
  );

DROP POLICY IF EXISTS "tenant_holidays_hr_delete" ON public.tenant_holidays;
CREATE POLICY "tenant_holidays_hr_delete"
  ON public.tenant_holidays
  FOR DELETE
  TO authenticated
  USING (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.tenant_id = (SELECT public.current_tenant_id())
        AND p.role IN ('hr', 'hr_manager', 'admin')
        AND COALESCE(NULLIF(trim(p.hr_role), ''), 'hr_admin') IN ('hr_admin', 'hr_generalist')
    )
  );
