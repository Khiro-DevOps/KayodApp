-- ============================================================================
-- PHASE 4A.2 & 4A.3: 10-Minute Pre-Interview Reminders & AI Minute Maker
-- File: 20261215_phase4a2_4a3_reminders_and_ai_minutes.sql
-- ============================================================================

-- 1. Extend public.interview_schedules idempotently
ALTER TABLE IF EXISTS public.interview_schedules
  ADD COLUMN IF NOT EXISTS reminder_sent boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reminder_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_minutes jsonb,
  ADD COLUMN IF NOT EXISTS ai_transcript text;

-- Partial index for fast due-reminder scans
CREATE INDEX IF NOT EXISTS idx_interview_schedules_due_reminders
  ON public.interview_schedules (scheduled_at)
  WHERE reminder_sent = false;

-- 2. Ensure RLS policies allow:
--    - Assigned HR Interviewer (interviewer_id / assigned_by) and assigned Supervisor/TL (panelist_user_id)
--      to UPDATE ai_minutes and ai_transcript on their assigned interview schedule.
--    - Tenant HR / Recruiters to SELECT ai_minutes on the candidate drawer (/hr/applicants).
--    (Applicants never receive ai_minutes/ai_transcript in server queries or API responses.)
DO $$
BEGIN
  IF to_regclass('public.interview_schedules') IS NOT NULL THEN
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
      OR interview_schedules.assigned_by = auth.uid()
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
      OR interview_schedules.assigned_by = auth.uid()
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
      OR interview_schedules.assigned_by = auth.uid()
      OR interview_schedules.panelist_user_id = auth.uid()
      OR interview_schedules.applicant_id = auth.uid()
    );
  END IF;
END
$$;
