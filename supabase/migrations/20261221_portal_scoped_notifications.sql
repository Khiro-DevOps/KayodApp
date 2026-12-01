-- Portal-Scoped Notifications & Metadata Support (Phase 4C Post-Separation UX)
-- Adds `portal_scope` ('applicant' | 'employee' | 'hr') and `metadata` jsonb
-- to `public.notifications`, backfills existing rows, and installs an idempotent
-- BEFORE INSERT trigger so legacy inserts automatically receive the right scope.

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS portal_scope text;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'notifications_portal_scope_check'
      AND conrelid = 'public.notifications'::regclass
  ) THEN
    ALTER TABLE public.notifications
      ADD CONSTRAINT notifications_portal_scope_check
      CHECK (portal_scope IS NULL OR portal_scope IN ('applicant', 'employee', 'hr'));
  END IF;
END $$;

-- Shared inference function for backfill & BEFORE INSERT trigger
CREATE OR REPLACE FUNCTION public.infer_notification_portal_scope(
  p_action_url text,
  p_type text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_url text := lower(coalesce(trim(p_action_url), ''));
  v_type text := lower(coalesce(trim(p_type), ''));
BEGIN
  IF v_url LIKE '/hr%' THEN
    RETURN 'hr';
  END IF;

  IF v_url LIKE '/employee%' THEN
    RETURN 'employee';
  END IF;

  IF v_url LIKE '/applicant%' OR v_url LIKE '/job-offer%' THEN
    RETURN 'applicant';
  END IF;

  IF v_type IN (
    'leave_status_changed',
    'payroll_processed',
    'schedule_published',
    'hire_confirmed',
    'welcome'
  ) THEN
    RETURN 'employee';
  END IF;

  IF v_type = 'application_submitted' THEN
    RETURN 'hr';
  END IF;

  RETURN 'applicant';
END;
$$;

-- Backfill existing rows
UPDATE public.notifications
SET portal_scope = public.infer_notification_portal_scope(action_url, type::text)
WHERE portal_scope IS NULL;

-- Ensure future inserts default `portal_scope` via trigger if omitted
CREATE OR REPLACE FUNCTION public.trg_notifications_set_portal_scope()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.portal_scope IS NULL OR trim(NEW.portal_scope) = '' THEN
    NEW.portal_scope := public.infer_notification_portal_scope(NEW.action_url, NEW.type::text);
  END IF;
  IF NEW.metadata IS NULL THEN
    NEW.metadata := '{}'::jsonb;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_set_portal_scope ON public.notifications;
CREATE TRIGGER trg_notifications_set_portal_scope
  BEFORE INSERT ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_notifications_set_portal_scope();

-- Composite index for fast portal-scoped bell dropdown & unread badge queries
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_scope_unread
  ON public.notifications (recipient_id, portal_scope, is_read, created_at DESC);

-- One-time clean-slate cleanup for existing already-separated accounts:
-- Deletes stale `employee` notifications and pre-separation `applicant` notifications
-- (`metadata->>'offboarding_case_id' IS NULL`) for users whose profile is `'applicant'`,
-- who have a `'separated'` employee record, and no active/probationary/offboarding employment.
DELETE FROM public.notifications n
WHERE n.recipient_id IN (
  SELECT p.id
  FROM public.profiles p
  WHERE p.role::text IN ('applicant', 'candidate')
    AND (
      EXISTS (
        SELECT 1
        FROM public.employees e_sep
        WHERE e_sep.profile_id = p.id
          AND e_sep.employment_status = 'separated'
      )
      OR EXISTS (
        SELECT 1
        FROM public.offboarding_cases oc
        WHERE oc.user_id = p.id
          AND oc.status = 'completed'
      )
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.employees e_act
      WHERE e_act.profile_id = p.id
        AND e_act.employment_status IN ('active', 'probationary', 'offboarding')
    )
)
AND (
  n.portal_scope = 'employee'
  OR (
    n.portal_scope = 'applicant'
    AND (n.metadata IS NULL OR n.metadata->>'offboarding_case_id' IS NULL)
  )
);

-- Deduplicate any repeated separation welcome notifications (keep earliest row per recipient)
DELETE FROM public.notifications n
WHERE n.id IN (
  SELECT id
  FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (
        PARTITION BY recipient_id
        ORDER BY created_at ASC, id ASC
      ) AS rn
    FROM public.notifications
    WHERE action_url = '/applicant/profile'
      AND (
        title LIKE 'Applicant Portal Ready%'
        OR title LIKE 'Career Transition Support%'
        OR title LIKE 'Contract Completed%'
        OR title LIKE 'Account Transitioned to Applicant Portal%'
      )
  ) ranked
  WHERE ranked.rn > 1
);
