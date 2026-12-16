-- ============================================================================
-- Interview Overtime, Call Boundaries & In-Progress Status
-- File: 20270106_interview_in_progress_and_overtime.sql
-- ============================================================================

ALTER TABLE IF EXISTS public.interview_schedules
  ADD COLUMN IF NOT EXISTS actual_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS ended_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;

DO $$
DECLARE
  v_conname text;
BEGIN
  IF to_regclass('public.interview_schedules') IS NOT NULL THEN
    FOR v_conname IN
      SELECT con.conname
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
      WHERE nsp.nspname = 'public'
        AND rel.relname = 'interview_schedules'
        AND con.contype = 'c'
        AND pg_get_constraintdef(con.oid) ILIKE '%status%'
    LOOP
      EXECUTE format('ALTER TABLE public.interview_schedules DROP CONSTRAINT IF EXISTS %I', v_conname);
    END LOOP;

    ALTER TABLE public.interview_schedules
      ADD CONSTRAINT chk_interview_schedules_status
      CHECK (
        status IN (
          'awaiting_panelist_schedule',
          'pending_applicant',
          'counter_proposed_by_applicant',
          'proposed',
          'pending_selection',
          'scheduled',
          'confirmed',
          'rescheduled',
          'in_progress',
          'escalation_required',
          'completed',
          'cancelled',
          'no_show',
          'superseded'
        )
      );
  END IF;
END $$;
