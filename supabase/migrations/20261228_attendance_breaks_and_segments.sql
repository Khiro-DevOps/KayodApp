-- ============================================================================
-- CLOCK-OUT ENGINE — PHASE 2 (Breaks + Cross-Midnight DOLE Day Segments)
-- File: supabase/migrations/20261228_attendance_breaks_and_segments.sql
--
-- * public.attendance_breaks: normalized short-break (15m paid) and meal-break
--   (60m unpaid, Art. 85 short-lunch resolution) intervals with multi-tenant RLS.
-- * public.attendance_day_segments: per-calendar-date (00:00 Asia/Manila split)
--   schedule-based Regular / Approved OT / Unapproved OT + rate-bucketed NSD
--   minutes across all 8 DOLE day_type values, with multi-tenant RLS.
-- * Summary columns on public.attendance_logs kept in sync alongside legacy
--   break_log JSONB for 100% backward compatibility.
--
-- Safe to run multiple times (idempotent).
-- ============================================================================

-- 1. Summary columns on attendance_logs --------------------------------------
ALTER TABLE public.attendance_logs
  ADD COLUMN IF NOT EXISTS overlunch_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS regular_work_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS approved_ot_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unapproved_ot_minutes integer NOT NULL DEFAULT 0;

-- 2. public.attendance_breaks ------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_breaks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  attendance_log_id uuid NOT NULL REFERENCES public.attendance_logs(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  break_type text NOT NULL CHECK (break_type IN ('short_break', 'lunch')),
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  paid_limit_mins integer NOT NULL CHECK (paid_limit_mins IN (0, 15)),
  excess_unpaid_mins integer NOT NULL DEFAULT 0 CHECK (excess_unpaid_mins >= 0),
  short_lunch_resolution text CHECK (
    short_lunch_resolution IS NULL
    OR short_lunch_resolution IN ('pending', 'compensable_work_required', 'unpaid_voluntary')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_attendance_breaks_end_after_start
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE INDEX IF NOT EXISTS idx_attendance_breaks_log_started
  ON public.attendance_breaks (attendance_log_id, started_at);

CREATE INDEX IF NOT EXISTS idx_attendance_breaks_employee_started
  ON public.attendance_breaks (employee_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_attendance_breaks_pending_short_lunch
  ON public.attendance_breaks (tenant_id, short_lunch_resolution)
  WHERE short_lunch_resolution = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_breaks_one_open
  ON public.attendance_breaks (attendance_log_id)
  WHERE ended_at IS NULL;

-- 3. public.attendance_day_segments ------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_day_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  attendance_log_id uuid NOT NULL REFERENCES public.attendance_logs(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  segment_date date NOT NULL,
  day_type text NOT NULL CHECK (
    day_type IN (
      'REGULAR',
      'REST_DAY',
      'SPECIAL_NON_WORKING',
      'SPECIAL_NON_WORKING_REST_DAY',
      'REGULAR_HOLIDAY',
      'REGULAR_HOLIDAY_REST_DAY',
      'DOUBLE_HOLIDAY',
      'DOUBLE_HOLIDAY_REST_DAY'
    )
  ),
  regular_mins integer NOT NULL DEFAULT 0 CHECK (regular_mins >= 0),
  approved_ot_mins integer NOT NULL DEFAULT 0 CHECK (approved_ot_mins >= 0),
  unapproved_ot_mins integer NOT NULL DEFAULT 0 CHECK (unapproved_ot_mins >= 0),
  nsd_regular_mins integer NOT NULL DEFAULT 0 CHECK (nsd_regular_mins >= 0),
  nsd_approved_ot_mins integer NOT NULL DEFAULT 0 CHECK (nsd_approved_ot_mins >= 0),
  nsd_unapproved_ot_mins integer NOT NULL DEFAULT 0 CHECK (nsd_unapproved_ot_mins >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attendance_log_id, segment_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_day_segments_employee_date
  ON public.attendance_day_segments (employee_id, segment_date);

CREATE INDEX IF NOT EXISTS idx_attendance_day_segments_tenant_date
  ON public.attendance_day_segments (tenant_id, segment_date);

-- 4. Parent-child tenant_id sync trigger -------------------------------------
CREATE OR REPLACE FUNCTION public.sync_attendance_child_tenant_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_tenant_id uuid;
BEGIN
  IF NEW.attendance_log_id IS NOT NULL THEN
    SELECT l.tenant_id INTO v_parent_tenant_id
    FROM public.attendance_logs l
    WHERE l.id = NEW.attendance_log_id;
  END IF;

  IF v_parent_tenant_id IS NULL AND NEW.employee_id IS NOT NULL THEN
    SELECT e.tenant_id INTO v_parent_tenant_id
    FROM public.employees e
    WHERE e.id = NEW.employee_id;
  END IF;

  IF v_parent_tenant_id IS NOT NULL THEN
    IF NEW.tenant_id IS NULL THEN
      NEW.tenant_id := v_parent_tenant_id;
    ELSIF NEW.tenant_id <> v_parent_tenant_id THEN
      RAISE EXCEPTION 'Cross-tenant mismatch on % (expected %, got %).',
        TG_TABLE_NAME, v_parent_tenant_id, NEW.tenant_id;
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_tenant_id_attendance_breaks ON public.attendance_breaks;
CREATE TRIGGER trg_sync_tenant_id_attendance_breaks
  BEFORE INSERT OR UPDATE ON public.attendance_breaks
  FOR EACH ROW EXECUTE FUNCTION public.sync_attendance_child_tenant_id();

DROP TRIGGER IF EXISTS trg_sync_tenant_id_attendance_day_segments ON public.attendance_day_segments;
CREATE TRIGGER trg_sync_tenant_id_attendance_day_segments
  BEFORE INSERT OR UPDATE ON public.attendance_day_segments
  FOR EACH ROW EXECUTE FUNCTION public.sync_attendance_child_tenant_id();

-- 5. Strict Multi-Tenant Row Level Security ----------------------------------
ALTER TABLE public.attendance_breaks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_day_segments ENABLE ROW LEVEL SECURITY;

-- 5a. attendance_breaks policies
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
        AND e.profile_id = auth.uid()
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
        AND e.profile_id = auth.uid()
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
        AND e.profile_id = auth.uid()
    )
  )
  WITH CHECK (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees e
      WHERE e.id = attendance_breaks.employee_id
        AND e.profile_id = auth.uid()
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
        AND sup.profile_id = auth.uid()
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
        AND sup.profile_id = auth.uid()
    )
  )
  WITH CHECK (
    tenant_id = (SELECT public.current_tenant_id())
    AND EXISTS (
      SELECT 1
      FROM public.employees dr
      JOIN public.employees sup ON dr.reports_to = sup.id
      WHERE dr.id = attendance_breaks.employee_id
        AND sup.profile_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "attendance_breaks_hr_all" ON public.attendance_breaks;
CREATE POLICY "attendance_breaks_hr_all"
  ON public.attendance_breaks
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

-- 5b. attendance_day_segments policies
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
        AND e.profile_id = auth.uid()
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
        AND sup.profile_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "attendance_day_segments_hr_all" ON public.attendance_day_segments;
CREATE POLICY "attendance_day_segments_hr_all"
  ON public.attendance_day_segments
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

NOTIFY pgrst, 'reload schema';
