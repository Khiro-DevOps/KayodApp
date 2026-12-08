-- ============================================================================
-- CLOCK-IN ENGINE — PHASE 1 (Gates + Immutable Snapshot)
-- File: supabase/migrations/20261227_clock_in_engine_phase1.sql
--
-- * Snapshot columns on attendance_logs so later schedule / policy / holiday
--   edits never alter past logs.
-- * Tenant attendance policy knobs (grace, unscheduled rest-day blocking, ...).
-- * Employee pay-basis snapshot sources (pay_basis, monthly_divisor).
-- * FIELD work-mode override support.
-- * One-open-shift-per-employee guard (partial unique index).
-- * Stale open-shift auto-close (MISSED_CLOCK_OUT, held for HR) + optional pg_cron.
--
-- Safe to run multiple times (idempotent).
-- ============================================================================

-- 1. attendance_logs snapshot + engine columns ------------------------------
ALTER TABLE public.attendance_logs
  ADD COLUMN IF NOT EXISTS target_shift_date date,
  ADD COLUMN IF NOT EXISTS scheduled_start timestamptz,
  ADD COLUMN IF NOT EXISTS scheduled_end timestamptz,
  ADD COLUMN IF NOT EXISTS expected_start timestamptz,
  ADD COLUMN IF NOT EXISTS expected_end timestamptz,
  ADD COLUMN IF NOT EXISTS approved_preshift_ot_start timestamptz,
  ADD COLUMN IF NOT EXISTS approved_postshift_ot_end timestamptz,
  ADD COLUMN IF NOT EXISTS effective_work_start timestamptz,
  ADD COLUMN IF NOT EXISTS effective_work_mode text,
  ADD COLUMN IF NOT EXISTS is_preapproved_ot boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS preshift_ot_start timestamptz,
  ADD COLUMN IF NOT EXISTS preshift_ot_mins integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS expected_work_mins integer,
  ADD COLUMN IF NOT EXISTS expected_lunch_mins integer,
  ADD COLUMN IF NOT EXISTS expected_break_count integer,
  ADD COLUMN IF NOT EXISTS grace_mins integer,
  ADD COLUMN IF NOT EXISTS grace_deducts_from_start boolean,
  ADD COLUMN IF NOT EXISTS pay_basis text,
  ADD COLUMN IF NOT EXISTS monthly_divisor integer,
  ADD COLUMN IF NOT EXISTS half_day_portion text,
  ADD COLUMN IF NOT EXISTS shift_kind text,
  ADD COLUMN IF NOT EXISTS attendance_status text,
  ADD COLUMN IF NOT EXISTS attendance_flags text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS attendance_note text,
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'employee_pwa',
  ADD COLUMN IF NOT EXISTS auto_closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS auto_close_reason text;

DO $$
BEGIN
  ALTER TABLE public.attendance_logs
    ADD CONSTRAINT chk_attendance_logs_source
    CHECK (source IN ('employee_pwa', 'hr_manual', 'correction_request', 'system_autoclose', 'legacy'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.attendance_logs
    ADD CONSTRAINT chk_attendance_logs_review_status
    CHECK (review_status IN ('none', 'pending_review', 'pending_supervisor', 'held_for_hr', 'approved', 'rejected'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.attendance_logs
    ADD CONSTRAINT chk_attendance_logs_shift_kind
    CHECK (shift_kind IS NULL OR shift_kind IN ('scheduled', 'unscheduled', 'post_shift_ot'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.attendance_logs
    ADD CONSTRAINT chk_attendance_logs_effective_work_mode
    CHECK (effective_work_mode IS NULL OR effective_work_mode IN ('onsite', 'wfh', 'field'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.attendance_logs
    ADD CONSTRAINT chk_attendance_logs_half_day_portion
    CHECK (half_day_portion IS NULL OR half_day_portion IN ('first_half_off', 'second_half_off'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Widen geofence_status to cover WFH/FIELD (no geofence) and GPS-unavailable punches.
ALTER TABLE public.attendance_logs
  DROP CONSTRAINT IF EXISTS attendance_logs_geofence_status_check;
ALTER TABLE public.attendance_logs
  DROP CONSTRAINT IF EXISTS chk_attendance_logs_geofence_status;
ALTER TABLE public.attendance_logs
  ADD CONSTRAINT chk_attendance_logs_geofence_status
  CHECK (geofence_status IN (
    'in_zone',
    'outside_zone_justified',
    'outside_zone_flagged',
    'not_required',
    'gps_unavailable'
  ));

-- Backfill target_shift_date / source for legacy rows (no other snapshot is invented).
UPDATE public.attendance_logs
SET target_shift_date = COALESCE(date, (clock_in AT TIME ZONE 'Asia/Manila')::date)
WHERE target_shift_date IS NULL;

UPDATE public.attendance_logs
SET source = 'legacy'
WHERE expected_work_mins IS NULL
  AND source = 'employee_pwa'
  AND created_at < now();

CREATE INDEX IF NOT EXISTS idx_attendance_logs_employee_target_date
  ON public.attendance_logs (employee_id, target_shift_date);

CREATE INDEX IF NOT EXISTS idx_attendance_logs_review_status
  ON public.attendance_logs (tenant_id, review_status)
  WHERE review_status <> 'none';

-- 2. One open shift per employee (race-safe clock-in) ------------------------
DO $$
DECLARE
  v_dupes integer;
BEGIN
  SELECT count(*) INTO v_dupes
  FROM (
    SELECT employee_id
    FROM public.attendance_logs
    WHERE clock_out IS NULL
    GROUP BY employee_id
    HAVING count(*) > 1
  ) d;

  IF v_dupes = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_logs_one_open_shift
      ON public.attendance_logs (employee_id)
      WHERE clock_out IS NULL;
  ELSE
    RAISE NOTICE 'uq_attendance_logs_one_open_shift skipped: % employee(s) have multiple open shifts. Run public.close_stale_attendance_logs() / resolve manually, then re-run this migration.', v_dupes;
  END IF;
END $$;

-- 3. Tenant attendance policy ----------------------------------------------
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS block_unscheduled_rest_day boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS attendance_grace_mins integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS grace_deducts_from_start boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS half_day_break_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS default_monthly_divisor integer NOT NULL DEFAULT 261;

DO $$
BEGIN
  ALTER TABLE public.tenants
    ADD CONSTRAINT chk_tenants_attendance_grace_mins CHECK (attendance_grace_mins BETWEEN 0 AND 60);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.tenants
    ADD CONSTRAINT chk_tenants_half_day_break_count CHECK (half_day_break_count IN (0, 1));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.tenants
    ADD CONSTRAINT chk_tenants_default_monthly_divisor
    CHECK (default_monthly_divisor IN (365, 313, 309, 261, 257));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 4. Employee pay basis -----------------------------------------------------
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS pay_basis text NOT NULL DEFAULT 'monthly',
  ADD COLUMN IF NOT EXISTS monthly_divisor integer;

DO $$
BEGIN
  ALTER TABLE public.employees
    ADD CONSTRAINT chk_employees_pay_basis CHECK (pay_basis IN ('monthly', 'daily'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.employees
    ADD CONSTRAINT chk_employees_monthly_divisor
    CHECK (monthly_divisor IS NULL OR monthly_divisor IN (365, 313, 309, 261, 257));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 5. FIELD work-mode overrides ----------------------------------------------
ALTER TABLE public.employee_work_mode_overrides
  DROP CONSTRAINT IF EXISTS employee_work_mode_overrides_override_mode_check;
ALTER TABLE public.employee_work_mode_overrides
  DROP CONSTRAINT IF EXISTS chk_employee_work_mode_overrides_mode;
ALTER TABLE public.employee_work_mode_overrides
  ADD CONSTRAINT chk_employee_work_mode_overrides_mode
  CHECK (override_mode IN ('onsite', 'wfh', 'field'));

-- 6. Stale open-shift auto-close -------------------------------------------
-- Stale cutoff (wall clock):
--   scheduled:   max(scheduled_end, approved_postshift_ot_end) + 4h
--   unscheduled: clock_in + 16h
-- Closed rows credit ZERO hours (clock_out = clock_in) until HR resolves them.
CREATE OR REPLACE FUNCTION public.close_stale_attendance_logs()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.attendance_logs l
  SET
    clock_out = l.clock_in,
    total_hours = 0,
    attendance_status = 'missed_clock_out',
    review_status = 'held_for_hr',
    attendance_flags = CASE
      WHEN 'MISSED_CLOCK_OUT' = ANY(l.attendance_flags) THEN l.attendance_flags
      ELSE array_append(l.attendance_flags, 'MISSED_CLOCK_OUT')
    END,
    auto_closed_at = now(),
    auto_close_reason = 'Stale open shift auto-closed by system (MISSED_CLOCK_OUT). Held for HR resolution.',
    break_status = 'clocked_out',
    updated_at = now()
  WHERE l.clock_out IS NULL
    AND l.clock_in IS NOT NULL
    AND now() > CASE
      WHEN l.scheduled_end IS NOT NULL OR l.approved_postshift_ot_end IS NOT NULL
        THEN GREATEST(
          COALESCE(l.scheduled_end, l.approved_postshift_ot_end),
          COALESCE(l.approved_postshift_ot_end, l.scheduled_end)
        ) + interval '4 hours'
      ELSE l.clock_in + interval '16 hours'
    END;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.close_stale_attendance_logs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_stale_attendance_logs() TO service_role;

-- Schedule every 15 minutes when pg_cron is available (no-op otherwise).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'kayod_close_stale_attendance_logs';

    PERFORM cron.schedule(
      'kayod_close_stale_attendance_logs',
      '*/15 * * * *',
      'SELECT public.close_stale_attendance_logs();'
    );
  ELSE
    RAISE NOTICE 'pg_cron not installed: stale shifts are closed lazily on next clock-in only.';
  END IF;
END $$;

-- 7. Make verify_and_consume_overtime_request target_shift_date-aware -------
-- Allows 23:30-23:59 early punches for 00:00 shifts and post-midnight punches
-- for cross-midnight shifts to bind cleanly to their target_shift_date OT request.
CREATE OR REPLACE FUNCTION public.verify_and_consume_overtime_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ot public.overtime_requests%ROWTYPE;
  v_target_date date;
BEGIN
  IF NEW.overtime_request_id IS NOT NULL THEN
    SELECT *
    INTO v_ot
    FROM public.overtime_requests
    WHERE id = NEW.overtime_request_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Overtime request not found.';
    END IF;

    IF v_ot.employee_id <> NEW.employee_id THEN
      RAISE EXCEPTION 'Overtime request does not belong to this employee.';
    END IF;

    IF v_ot.status <> 'approved' THEN
      RAISE EXCEPTION 'Overtime request must be approved before clocking in.';
    END IF;

    IF v_ot.used_at IS NOT NULL THEN
      RAISE EXCEPTION 'Overtime request has already been used.';
    END IF;

    v_target_date := COALESCE(
      NEW.target_shift_date,
      NEW.date,
      (COALESCE(NEW.clock_in, now()) AT TIME ZONE 'Asia/Manila')::date
    );

    IF v_ot.work_date <> v_target_date THEN
      RAISE EXCEPTION 'Overtime request work_date (%) does not match target shift date (%).', v_ot.work_date, v_target_date;
    END IF;

    UPDATE public.overtime_requests
    SET used_at = now()
    WHERE id = NEW.overtime_request_id;
  END IF;

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
