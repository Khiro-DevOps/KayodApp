-- ============================================================================
-- PHASE 4A.1: Guardrail Columns, Negotiation Audit Log & Status Constraints
-- File: 20261213_phase4a1_guardrails_and_columns.sql
-- ============================================================================

ALTER TABLE IF EXISTS public.interview_schedules
  ADD COLUMN IF NOT EXISTS onsite_location text,
  ADD COLUMN IF NOT EXISTS proposal_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS negotiation_log jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS reminder_sent boolean NOT NULL DEFAULT false;

-- Rebuild status & scheduled_at constraints idempotently to support full negotiation lifecycle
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
          'no_show'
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
          'no_show'
        ) AND scheduled_at IS NULL)
        OR scheduled_at IS NOT NULL
      );
  END IF;
END
$$;
