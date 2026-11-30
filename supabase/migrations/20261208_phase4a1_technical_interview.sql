-- ============================================================================
-- PHASE 4A.1: 5-Stage ATS Normalization, Dual-Mode Technical Interviews,
--             Technical Scorecards, Post-Decision Lock & Scoped Supervisor RLS
-- File: 20261208_phase4a1_technical_interview.sql
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. 5-Stage ATS Pipeline Normalization on public.job_applications
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.job_applications') IS NOT NULL THEN
    -- Ensure Realtime publication includes job_applications
    ALTER TABLE public.job_applications REPLICA IDENTITY FULL;
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'job_applications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.job_applications;
    END IF;

    -- Drop existing status check constraint
    ALTER TABLE public.job_applications
      DROP CONSTRAINT IF EXISTS job_applications_status_check;

    -- Migrate existing 'applied' and 'screening' rows to 'new_screening'
    UPDATE public.job_applications
    SET status = 'new_screening',
        updated_at = now()
    WHERE status IN ('applied', 'screening');

    -- Rebuild check constraint supporting canonical 5-stage values + legacy aliases
    ALTER TABLE public.job_applications
      ADD CONSTRAINT job_applications_status_check
      CHECK (
        status IN (
          'new_screening',
          'applied',
          'draft',
          'submitted',
          'screening',
          'under_review',
          'shortlisted',
          'hr_interview',
          'interview',
          'interviewing',
          'interview_scheduled',
          'interviewed',
          'technical_interview',
          'offer',
          'offer_sent',
          'negotiating',
          'offer_accepted',
          'offer_declined',
          'offer_expired',
          'pre_employment',
          'hired',
          'hire_confirmed',
          'rejected',
          'withdrawn'
        )
      );
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 2. Interview Schedules Dual-Mode Support on public.interview_schedules
-- ----------------------------------------------------------------------------
ALTER TABLE public.interview_schedules
  ADD COLUMN IF NOT EXISTS interview_type text NOT NULL DEFAULT 'hr_interview';

ALTER TABLE public.interview_schedules
  DROP CONSTRAINT IF EXISTS chk_interview_schedules_interview_type;

ALTER TABLE public.interview_schedules
  ADD CONSTRAINT chk_interview_schedules_interview_type
  CHECK (interview_type IN ('hr_interview', 'technical_interview'));

ALTER TABLE public.interview_schedules
  ADD COLUMN IF NOT EXISTS panelist_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.interview_schedules
  ADD COLUMN IF NOT EXISTS assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- Drop any existing status check constraint on interview_schedules and rebuild
DO $$
DECLARE
  v_conname text;
BEGIN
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
END
$$;

-- Allow scheduled_at to be NULL for Mode B (awaiting_panelist_schedule)
ALTER TABLE public.interview_schedules
  ALTER COLUMN scheduled_at DROP NOT NULL;

ALTER TABLE public.interview_schedules
  ADD CONSTRAINT chk_interview_schedules_status
  CHECK (
    status IN (
      'proposed',
      'pending_selection',
      'awaiting_panelist_schedule',
      'scheduled',
      'confirmed',
      'rescheduled',
      'completed',
      'cancelled',
      'no_show'
    )
  );

ALTER TABLE public.interview_schedules
  DROP CONSTRAINT IF EXISTS chk_interview_schedules_scheduled_at_guard;

ALTER TABLE public.interview_schedules
  ADD CONSTRAINT chk_interview_schedules_scheduled_at_guard
  CHECK (
    (status = 'awaiting_panelist_schedule' AND scheduled_at IS NULL)
    OR status IN ('proposed', 'pending_selection', 'cancelled', 'no_show')
    OR scheduled_at IS NOT NULL
  );

CREATE INDEX IF NOT EXISTS idx_interview_schedules_panelist
  ON public.interview_schedules (panelist_user_id, status, scheduled_at);

CREATE INDEX IF NOT EXISTS idx_interview_schedules_type_app
  ON public.interview_schedules (application_id, interview_type, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. Technical Scorecards Table & Post-Decision Lock Trigger
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.technical_scorecards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_schedule_id uuid NOT NULL UNIQUE REFERENCES public.interview_schedules(id) ON DELETE CASCADE,
  application_id uuid NOT NULL REFERENCES public.job_applications(id) ON DELETE CASCADE,
  evaluator_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  technical_depth int NOT NULL CHECK (technical_depth BETWEEN 1 AND 5),
  problem_solving int NOT NULL CHECK (problem_solving BETWEEN 1 AND 5),
  communication int NOT NULL CHECK (communication BETWEEN 1 AND 5),
  role_fit int NOT NULL CHECK (role_fit BETWEEN 1 AND 5),
  overall_score numeric(3,2) GENERATED ALWAYS AS (
    (technical_depth + problem_solving + communication + role_fit) / 4.0
  ) STORED,
  recommendation text NOT NULL CHECK (recommendation IN ('strong_hire', 'hire', 'hold', 'no_hire')),
  evaluation_notes text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_technical_scorecards_application
  ON public.technical_scorecards (application_id);

CREATE INDEX IF NOT EXISTS idx_technical_scorecards_evaluator
  ON public.technical_scorecards (evaluator_user_id);

CREATE OR REPLACE FUNCTION public.enforce_technical_scorecard_lock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app_status text;
BEGIN
  SELECT status INTO v_app_status
  FROM public.job_applications
  WHERE id = NEW.application_id;

  IF v_app_status IS DISTINCT FROM 'technical_interview' THEN
    RAISE EXCEPTION 'Technical scorecard is locked because the application is no longer in technical_interview stage (current: %).', COALESCE(v_app_status, 'missing');
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_technical_scorecard_lock ON public.technical_scorecards;
CREATE TRIGGER trg_enforce_technical_scorecard_lock
  BEFORE INSERT OR UPDATE ON public.technical_scorecards
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_technical_scorecard_lock();

-- ----------------------------------------------------------------------------
-- 4. Scoped Supervisor RLS Policies
-- ----------------------------------------------------------------------------

-- 4a. public.interview_schedules: extend SELECT and UPDATE for panelist_user_id
DROP POLICY IF EXISTS "interview_schedules_hr_select" ON public.interview_schedules;
CREATE POLICY "interview_schedules_hr_select" ON public.interview_schedules
FOR SELECT USING (
  EXISTS (
    SELECT 1
    FROM public.profiles actor
    JOIN public.job_applications ja ON ja.id = interview_schedules.application_id
    JOIN public.job_postings job ON job.id = ja.job_id
    WHERE actor.id = auth.uid()
      AND actor.role::text IN ('hr', 'hr_manager', 'admin')
      AND actor.tenant_id = job.tenant_id
  )
  OR interview_schedules.interviewer_id = auth.uid()
  OR interview_schedules.panelist_user_id = auth.uid()
  OR interview_schedules.applicant_id = auth.uid()
);

DROP POLICY IF EXISTS "interview_schedules_hr_update" ON public.interview_schedules;
CREATE POLICY "interview_schedules_hr_update" ON public.interview_schedules
FOR UPDATE USING (
  EXISTS (
    SELECT 1
    FROM public.profiles actor
    JOIN public.job_applications ja ON ja.id = interview_schedules.application_id
    JOIN public.job_postings job ON job.id = ja.job_id
    WHERE actor.id = auth.uid()
      AND actor.role::text IN ('hr', 'hr_manager', 'admin')
      AND actor.tenant_id = job.tenant_id
  )
  OR interview_schedules.interviewer_id = auth.uid()
  OR interview_schedules.panelist_user_id = auth.uid()
) WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.profiles actor
    JOIN public.job_applications ja ON ja.id = interview_schedules.application_id
    JOIN public.job_postings job ON job.id = ja.job_id
    WHERE actor.id = auth.uid()
      AND actor.role::text IN ('hr', 'hr_manager', 'admin')
      AND actor.tenant_id = job.tenant_id
  )
  OR interview_schedules.interviewer_id = auth.uid()
  OR interview_schedules.panelist_user_id = auth.uid()
  OR interview_schedules.applicant_id = auth.uid()
);

-- 4b. public.job_applications: strict scoped SELECT for assigned panelists only
DROP POLICY IF EXISTS "job_applications_panelist_select" ON public.job_applications;
CREATE POLICY "job_applications_panelist_select" ON public.job_applications
FOR SELECT USING (
  EXISTS (
    SELECT 1
    FROM public.interview_schedules s
    WHERE s.application_id = job_applications.id
      AND s.panelist_user_id = auth.uid()
  )
);

-- 4c. public.technical_scorecards: RLS for evaluators & tenant HR/Recruiters
ALTER TABLE public.technical_scorecards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "technical_scorecards_evaluator_select" ON public.technical_scorecards;
CREATE POLICY "technical_scorecards_evaluator_select" ON public.technical_scorecards
FOR SELECT USING (
  evaluator_user_id = auth.uid()
  OR EXISTS (
    SELECT 1
    FROM public.profiles actor
    JOIN public.job_applications ja ON ja.id = technical_scorecards.application_id
    JOIN public.job_postings job ON job.id = ja.job_id
    WHERE actor.id = auth.uid()
      AND actor.role::text IN ('hr', 'hr_manager', 'admin')
      AND actor.tenant_id = job.tenant_id
  )
);

DROP POLICY IF EXISTS "technical_scorecards_evaluator_insert" ON public.technical_scorecards;
CREATE POLICY "technical_scorecards_evaluator_insert" ON public.technical_scorecards
FOR INSERT WITH CHECK (
  evaluator_user_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.interview_schedules s
    JOIN public.job_applications ja ON ja.id = s.application_id
    WHERE s.id = technical_scorecards.interview_schedule_id
      AND s.application_id = technical_scorecards.application_id
      AND s.panelist_user_id = auth.uid()
      AND ja.status = 'technical_interview'
  )
);

DROP POLICY IF EXISTS "technical_scorecards_evaluator_update" ON public.technical_scorecards;
CREATE POLICY "technical_scorecards_evaluator_update" ON public.technical_scorecards
FOR UPDATE USING (
  evaluator_user_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.job_applications ja
    WHERE ja.id = technical_scorecards.application_id
      AND ja.status = 'technical_interview'
  )
) WITH CHECK (
  evaluator_user_id = auth.uid()
  AND EXISTS (
    SELECT 1
    FROM public.job_applications ja
    WHERE ja.id = technical_scorecards.application_id
      AND ja.status = 'technical_interview'
  )
);
