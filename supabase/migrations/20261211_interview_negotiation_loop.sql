-- ============================================================================
-- Multi-Stage Interview Negotiation Loop (Initial -> Technical Interview)
-- File: 20261211_interview_negotiation_loop.sql
-- ============================================================================

-- 1. job_postings: strict onsite flag
ALTER TABLE IF EXISTS public.job_postings
  ADD COLUMN IF NOT EXISTS is_strict_onsite boolean NOT NULL DEFAULT false;

-- 2. Enums
DO $$
BEGIN
  CREATE TYPE public.interview_modality AS ENUM ('ONLINE', 'ONSITE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE public.negotiation_status AS ENUM (
    'PENDING_PROPOSAL',
    'PROPOSED_TO_APPLICANT',
    'CHANGE_REQUESTED',
    'CONFIRMED',
    'CANCELLED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE TYPE public.proposal_actor AS ENUM ('PANEL', 'APPLICANT');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

-- 3. interview_schedules negotiation columns
ALTER TABLE IF EXISTS public.interview_schedules
  ADD COLUMN IF NOT EXISTS modality public.interview_modality NOT NULL DEFAULT 'ONLINE',
  ADD COLUMN IF NOT EXISTS negotiation_status public.negotiation_status NOT NULL DEFAULT 'PENDING_PROPOSAL',
  ADD COLUMN IF NOT EXISTS reschedule_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS requires_recruiter_intervention boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS confirmed_slot timestamptz,
  ADD COLUMN IF NOT EXISTS meeting_link text;

ALTER TABLE IF EXISTS public.interview_schedules
  DROP CONSTRAINT IF EXISTS chk_interview_schedules_reschedule_count;

ALTER TABLE IF EXISTS public.interview_schedules
  ADD CONSTRAINT chk_interview_schedules_reschedule_count
  CHECK (reschedule_count >= 0);

-- 4. Audit & Negotiation History table
CREATE TABLE IF NOT EXISTS public.interview_schedule_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  interview_schedule_id uuid NOT NULL REFERENCES public.interview_schedules(id) ON DELETE CASCADE,
  round_number integer NOT NULL CHECK (round_number >= 1),
  proposed_by public.proposal_actor NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  proposed_slots timestamptz[] NOT NULL CHECK (cardinality(proposed_slots) BETWEEN 1 AND 3),
  proposed_modality public.interview_modality NOT NULL DEFAULT 'ONLINE',
  note text,
  accepted_slot timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (interview_schedule_id, round_number)
);

CREATE INDEX IF NOT EXISTS idx_interview_schedule_proposals_schedule_active
  ON public.interview_schedule_proposals (interview_schedule_id, is_active);

-- 5. Trigger enforcing job_postings.is_strict_onsite
CREATE OR REPLACE FUNCTION public.enforce_strict_onsite_interview()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_strict_onsite boolean := false;
  v_job_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'interview_schedules' THEN
    v_job_id := NEW.job_id;
    IF v_job_id IS NULL AND NEW.application_id IS NOT NULL THEN
      SELECT ja.job_id INTO v_job_id
      FROM public.job_applications ja
      WHERE ja.id = NEW.application_id;
    END IF;

    IF v_job_id IS NOT NULL THEN
      SELECT COALESCE(jp.is_strict_onsite, false) INTO v_is_strict_onsite
      FROM public.job_postings jp
      WHERE jp.id = v_job_id;
    END IF;

    IF v_is_strict_onsite AND NEW.modality <> 'ONSITE'::public.interview_modality THEN
      RAISE EXCEPTION 'Strict onsite job posting requires ONSITE interview modality';
    END IF;
  ELSIF TG_TABLE_NAME = 'interview_schedule_proposals' THEN
    SELECT COALESCE(jp.is_strict_onsite, false) INTO v_is_strict_onsite
    FROM public.interview_schedules s
    LEFT JOIN public.job_applications ja ON ja.id = s.application_id
    LEFT JOIN public.job_postings jp ON jp.id = COALESCE(s.job_id, ja.job_id)
    WHERE s.id = NEW.interview_schedule_id;

    IF v_is_strict_onsite AND NEW.proposed_modality <> 'ONSITE'::public.interview_modality THEN
      RAISE EXCEPTION 'Strict onsite job posting requires ONSITE proposed_modality';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_interview_schedules_strict_onsite ON public.interview_schedules;
CREATE TRIGGER trg_interview_schedules_strict_onsite
  BEFORE INSERT OR UPDATE OF modality, job_id, application_id
  ON public.interview_schedules
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_strict_onsite_interview();

DROP TRIGGER IF EXISTS trg_interview_proposals_strict_onsite ON public.interview_schedule_proposals;
CREATE TRIGGER trg_interview_proposals_strict_onsite
  BEFORE INSERT OR UPDATE OF proposed_modality, interview_schedule_id
  ON public.interview_schedule_proposals
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_strict_onsite_interview();

-- 6. RLS on public.interview_schedule_proposals
ALTER TABLE public.interview_schedule_proposals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "interview_proposals_hr_or_panelist_select" ON public.interview_schedule_proposals;
CREATE POLICY "interview_proposals_hr_or_panelist_select"
  ON public.interview_schedule_proposals
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.interview_schedules s
      WHERE s.id = interview_schedule_proposals.interview_schedule_id
        AND (
          s.panelist_user_id = auth.uid()
          OR s.interviewer_id = auth.uid()
          OR (
            s.tenant_id = (SELECT public.current_tenant_id())
            AND (SELECT public.current_user_is_hr_manager())
          )
        )
    )
  );

DROP POLICY IF EXISTS "interview_proposals_hr_or_panelist_insert" ON public.interview_schedule_proposals;
CREATE POLICY "interview_proposals_hr_or_panelist_insert"
  ON public.interview_schedule_proposals
  FOR INSERT
  TO authenticated
  WITH CHECK (
    proposed_by = 'PANEL'::public.proposal_actor
    AND actor_user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.interview_schedules s
      WHERE s.id = interview_schedule_proposals.interview_schedule_id
        AND (
          s.panelist_user_id = auth.uid()
          OR s.interviewer_id = auth.uid()
          OR (
            s.tenant_id = (SELECT public.current_tenant_id())
            AND (SELECT public.current_user_is_hr_manager())
          )
        )
    )
  );

DROP POLICY IF EXISTS "interview_proposals_applicant_select" ON public.interview_schedule_proposals;
CREATE POLICY "interview_proposals_applicant_select"
  ON public.interview_schedule_proposals
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.interview_schedules s
      JOIN public.job_applications ja ON ja.id = s.application_id
      WHERE s.id = interview_schedule_proposals.interview_schedule_id
        AND ja.applicant_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "interview_proposals_applicant_insert" ON public.interview_schedule_proposals;
CREATE POLICY "interview_proposals_applicant_insert"
  ON public.interview_schedule_proposals
  FOR INSERT
  TO authenticated
  WITH CHECK (
    proposed_by = 'APPLICANT'::public.proposal_actor
    AND actor_user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.interview_schedules s
      JOIN public.job_applications ja ON ja.id = s.application_id
      WHERE s.id = interview_schedule_proposals.interview_schedule_id
        AND ja.applicant_id = auth.uid()
    )
  );
