-- ============================================================================
-- MIGRATION: 20270105_port_db_functions_to_job_applications.sql
-- PURPOSE: Port remaining DB functions & missing updated_at trigger from
--          legacy public.applications to public.job_applications.
--          Does NOT drop public.applications or its existing policies/triggers.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. RLS Helper Functions (job_applications only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_hr_view_profile(p_profile_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant_id uuid;
BEGIN
  IF NOT public.current_user_is_hr_manager() THEN
    RETURN false;
  END IF;

  v_tenant_id := public.current_tenant_id();
  IF v_tenant_id IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.job_applications ja
    JOIN public.job_postings jp ON jp.id = ja.job_id
    WHERE ja.applicant_id = p_profile_id
      AND jp.tenant_id = v_tenant_id
  ) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.profile_id = p_profile_id
      AND e.tenant_id = v_tenant_id
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_hr_view_profile(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.hr_owns_application(p_application_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT public.current_user_is_hr_manager() AND EXISTS (
    SELECT 1
    FROM public.job_applications ja
    WHERE ja.id = p_application_id
      AND ja.tenant_id = public.current_tenant_id()
  );
$function$;

CREATE OR REPLACE FUNCTION public.hr_can_access_applicant(p_applicant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT public.current_user_is_hr_manager() AND EXISTS (
    SELECT 1
    FROM public.job_applications ja
    WHERE ja.applicant_id = p_applicant_id
      AND ja.tenant_id = public.current_tenant_id()
  );
$function$;

-- ----------------------------------------------------------------------------
-- 2. Notification & RPC Functions (ported from applications -> job_applications)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_interview_scheduled()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_candidate_id  uuid;
  v_job_title     text;
  v_type          text;
begin
  select a.applicant_id, jp.title
  into v_candidate_id, v_job_title
  from public.job_applications a
  join public.job_postings jp on jp.id = a.job_id
  where a.id = new.application_id;

  v_type := case new.interview_type when 'online' then 'online' else 'in-person' end;

  insert into public.notifications (recipient_id, type, title, body, action_url)
  values (
    v_candidate_id,
    'interview_scheduled',
    'Interview scheduled for ' || v_job_title,
    'Your ' || v_type || ' interview has been scheduled. Click to view details.',
    '/interviews'
  );

  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.notify_interview_rescheduled()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_candidate_id  uuid;
  v_job_title     text;
  v_type          text;
  v_scheduled_at  text;
begin
  -- Only send notification if scheduled_at or interview_type has changed
  -- and this is not the first insert (old values exist)
  if old.scheduled_at = new.scheduled_at and old.interview_type = new.interview_type then
    return new;
  end if;

  select a.applicant_id, jp.title
  into v_candidate_id, v_job_title
  from public.job_applications a
  join public.job_postings jp on jp.id = a.job_id
  where a.id = new.application_id;

  v_type := case new.interview_type when 'online' then 'online' else 'in-person' end;
  v_scheduled_at := to_char(new.scheduled_at at time zone new.timezone, 'Mon, DD Mon YYYY at HH12:MI AM');

  begin
    insert into public.notifications (recipient_id, type, title, body, action_url)
    values (
      v_candidate_id,
      'interview_rescheduled',
      'Interview Rescheduled for ' || v_job_title,
      'Your interview has been rescheduled to ' || v_scheduled_at || ' (' || v_type || '). Click to view details.',
      '/interviews'
    );
  exception
    when invalid_text_representation then
      insert into public.notifications (recipient_id, type, title, body, action_url)
      values (
        v_candidate_id,
        'interview_scheduled',
        'Interview Rescheduled for ' || v_job_title,
        'Your interview has been rescheduled to ' || v_scheduled_at || ' (' || v_type || '). Click to view details.',
        '/interviews'
      );
  end;

  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.notify_hr_offer_expired()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_applicant_name text;
  v_job_title text;
BEGIN
  IF NEW.status = 'expired' AND OLD.status != 'expired' THEN
    SELECT
      concat(p.first_name, ' ', p.last_name),
      jp.title
    INTO v_applicant_name, v_job_title
    FROM public.profiles p
    JOIN public.job_applications a ON a.applicant_id = p.id
    JOIN public.job_postings jp ON a.job_id = jp.id
    WHERE a.id = NEW.application_id;

    INSERT INTO public.notifications (recipient_id, type, title, body, action_url)
    VALUES (
      NEW.hr_id,
      'offer_letter',
      '⏰ Offer Expired',
      coalesce(v_applicant_name, 'A candidate') || ' did not respond to the offer for ' || coalesce(v_job_title, 'this position') || '.',
      '/job-offer/' || NEW.id
    );
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_contract_sent()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  v_candidate_id uuid;
  v_app_id uuid;
BEGIN
  IF NEW.contract_status = 'sent_to_candidate' AND OLD.contract_status != 'sent_to_candidate' THEN
    SELECT jop.application_id INTO v_app_id
    FROM public.job_offer_proposals jop
    WHERE jop.id = NEW.job_offer_proposal_id;

    SELECT a.applicant_id INTO v_candidate_id
    FROM public.job_applications a
    WHERE a.id = v_app_id;

    INSERT INTO public.notifications (recipient_id, type, title, body, action_url, read)
    VALUES (
      v_candidate_id,
      'offer_letter'::notification_type,
      'Contract Ready for Review',
      'Your employment contract is ready for review and digital signature.',
      '/applications/' || v_app_id || '/contract/sign',
      false
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_contract_signed()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  v_candidate_id uuid;
  v_app_id uuid;
  v_hr_id uuid;
BEGIN
  IF NEW.contract_status = 'signed' AND OLD.contract_status != 'signed' THEN
    SELECT jop.application_id INTO v_app_id
    FROM public.job_offer_proposals jop
    WHERE jop.id = NEW.job_offer_proposal_id;

    SELECT a.applicant_id INTO v_candidate_id
    FROM public.job_applications a
    WHERE a.id = v_app_id;

    SELECT jp.created_by INTO v_hr_id
    FROM public.job_postings jp
    JOIN public.job_applications a ON a.job_id = jp.id
    WHERE a.id = v_app_id;

    INSERT INTO public.notifications (recipient_id, type, title, body, action_url, read)
    VALUES (
      v_hr_id,
      'offer_letter'::notification_type,
      'Contract Signed',
      'The candidate has signed their employment contract.',
      '/applications/' || v_app_id || '/job-offer/confirm-hire',
      false
    );

    -- job_applications_status_check allows 'offer_accepted' (not 'contract_signed')
    UPDATE public.job_applications
    SET status = 'offer_accepted', updated_at = now()
    WHERE id = v_app_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_job_offer_interview_scheduled()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  v_candidate_id uuid;
  v_app_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT jop.application_id INTO v_app_id
    FROM public.job_offer_proposals jop
    WHERE jop.id = NEW.job_offer_proposal_id;

    SELECT a.applicant_id INTO v_candidate_id
    FROM public.job_applications a
    WHERE a.id = v_app_id;

    INSERT INTO public.notifications (recipient_id, type, title, body, action_url, read)
    VALUES (
      v_candidate_id,
      'interview_scheduled'::notification_type,
      'Job Offer Interview Scheduled',
      'Your job offer negotiation interview has been scheduled.',
      '/applications/' || v_app_id || '/job-offer/review',
      false
    );
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.notify_offer_rejected()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  v_candidate_id uuid;
  v_job_posting_id uuid;
  v_hr_id uuid;
BEGIN
  IF NEW.proposal_status = 'rejected' AND OLD.proposal_status != 'rejected' THEN
    SELECT a.applicant_id, a.job_id INTO v_candidate_id, v_job_posting_id
    FROM public.job_applications a
    WHERE a.id = NEW.application_id;

    SELECT jp.created_by INTO v_hr_id
    FROM public.job_postings jp
    WHERE jp.id = v_job_posting_id;

    INSERT INTO public.notifications (recipient_id, type, title, body, action_url, read)
    VALUES (
      v_hr_id,
      'offer_letter'::notification_type,
      'Offer Rejected',
      'The candidate has rejected the job offer.',
      '/applications/' || NEW.application_id,
      false
    );

    -- job_applications_status_check allows 'offer_declined' (not 'offer_rejected')
    UPDATE public.job_applications
    SET status = 'offer_declined', updated_at = now()
    WHERE id = NEW.application_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_interview_and_update_application(p_interview_id uuid)
RETURNS TABLE (
  interview_id uuid,
  application_id uuid,
  interview_status interview_status,
  application_status application_status,
  ended_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role user_role;
  v_interview record;
BEGIN
  SELECT p.role
    INTO v_role
    FROM public.profiles p
   WHERE p.id = auth.uid();

  IF auth.uid() IS NULL OR v_role NOT IN ('hr_manager', 'admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT
    i.id,
    i.application_id,
    jp.created_by
    INTO v_interview
    FROM public.interviews i
    JOIN public.job_applications a ON a.id = i.application_id
    JOIN public.job_postings jp ON jp.id = a.job_id
   WHERE i.id = p_interview_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'interview not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_role = 'hr_manager' AND v_interview.created_by <> auth.uid() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  UPDATE public.interviews
     SET status = 'completed',
         ended_at = coalesce(ended_at, now()),
         updated_at = now()
   WHERE id = p_interview_id
   RETURNING interviews.id, interviews.application_id, interviews.status, interviews.ended_at
    INTO interview_id, application_id, interview_status, ended_at;

  UPDATE public.job_applications
     SET status = 'under_review',
         updated_at = now()
   WHERE id = application_id
   RETURNING job_applications.status::application_status INTO application_status;

  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_candidate_application_breakdown(candidate_uuid uuid)
RETURNS TABLE(
  total_applications bigint,
  active_applications bigint,
  submitted_count bigint,
  under_review_count bigint,
  shortlisted_count bigint,
  interview_scheduled_count bigint,
  interviewed_count bigint,
  offer_sent_count bigint,
  hired_count bigint,
  rejected_count bigint,
  withdrawn_count bigint,
  cancelled_count bigint
)
LANGUAGE sql
STABLE
AS $function$
  SELECT
    count(*) FILTER (WHERE status IS NOT NULL),
    count(*) FILTER (WHERE status IN ('submitted', 'under_review', 'shortlisted')),
    count(*) FILTER (WHERE status = 'submitted'),
    count(*) FILTER (WHERE status = 'under_review'),
    count(*) FILTER (WHERE status = 'shortlisted'),
    count(*) FILTER (WHERE status = 'interview_scheduled'),
    count(*) FILTER (WHERE status = 'interviewed'),
    count(*) FILTER (WHERE status = 'offer_sent'),
    count(*) FILTER (WHERE status = 'hired'),
    count(*) FILTER (WHERE status = 'rejected'),
    count(*) FILTER (WHERE status = 'withdrawn'),
    count(*) FILTER (WHERE status = 'cancelled')
  FROM public.job_applications
  WHERE applicant_id = candidate_uuid;
$function$;

-- ----------------------------------------------------------------------------
-- 3. Missing Trigger on public.job_applications
--    - trg_job_applications_updated_at: added (safe, keeps updated_at fresh).
--    - trg_notify_application_status: intentionally NOT added (app code
--      already sends `application_status_changed` via sendNotification()).
--    - trg_promote_on_hire: intentionally NOT added (would double-promote
--      alongside handle_hire_finalization() & app/actions/promotion.ts).
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.job_applications') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_job_applications_updated_at ON public.job_applications;
    CREATE TRIGGER trg_job_applications_updated_at
      BEFORE UPDATE ON public.job_applications
      FOR EACH ROW
      EXECUTE FUNCTION public.touch_updated_at();
  END IF;
END
$$;

COMMIT;
