  -- ============================================================================
  -- PHASE 4A.1: Single-Active-Interview Lifecycle & Superseded Proposal History
  -- File: 20261214_interview_superseded_status.sql
  -- ============================================================================

  ALTER TABLE IF EXISTS public.interview_schedules
    ADD COLUMN IF NOT EXISTS superseded_by_schedule_id uuid REFERENCES public.interview_schedules(id) ON DELETE SET NULL;

  CREATE INDEX IF NOT EXISTS idx_interview_schedules_superseded_by
    ON public.interview_schedules (superseded_by_schedule_id);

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
          AND (
            pg_get_constraintdef(con.oid) ILIKE '%status%'
            OR pg_get_constraintdef(con.oid) ILIKE '%scheduled_at%'
          )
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
            'escalation_required',
            'completed',
            'cancelled',
            'no_show',
            'superseded'
          )
        );

      ALTER TABLE public.interview_schedules
        ADD CONSTRAINT chk_interview_schedules_scheduled_at_guard
        CHECK (
          (status IN (
            'awaiting_panelist_schedule',
            'pending_applicant',
            'counter_proposed_by_applicant',
            'escalation_required',
            'proposed',
            'pending_selection',
            'cancelled',
            'no_show',
            'superseded'
          ) AND scheduled_at IS NULL)
          OR scheduled_at IS NOT NULL
        );
    END IF;
  END
  $$;
