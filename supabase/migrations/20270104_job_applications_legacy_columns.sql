-- ============================================================================
-- MIGRATION: 20270104_job_applications_legacy_columns.sql
-- PURPOSE: Phase 1 prep to retire legacy public.applications:
--          1. Add missing pre-employment & interview-mode columns to
--             public.job_applications (exact types/defaults from schema.sql).
--          2. Re-point foreign keys on interviews, interview_notes,
--             negotiation_logs, job_offer_proposals, job_offer_applications,
--             and applicant_documents from public.applications(id) to
--             public.job_applications(id) ON DELETE CASCADE (orphan-safe).
--          3. Port set_application_interview_preference() RPC to
--             public.job_applications.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Add legacy pre-employment & interview-mode columns to job_applications
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.job_applications') IS NOT NULL THEN
    ALTER TABLE public.job_applications
      ADD COLUMN IF NOT EXISTS doc_deadline timestamptz,
      ADD COLUMN IF NOT EXISTS doc_submission_note text,
      ADD COLUMN IF NOT EXISTS hr_offered_modes interview_type[] NOT NULL DEFAULT '{online}',
      ADD COLUMN IF NOT EXISTS hr_office_address text,
      ADD COLUMN IF NOT EXISTS selected_mode interview_type,
      ADD COLUMN IF NOT EXISTS selected_mode_set_at timestamptz,
      ADD COLUMN IF NOT EXISTS interview_preference interview_type,
      ADD COLUMN IF NOT EXISTS interview_preference_set_at timestamptz;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = 'public.job_applications'::regclass
        AND conname = 'chk_job_applications_hr_offered_modes_nonempty'
    ) THEN
      ALTER TABLE public.job_applications
        ADD CONSTRAINT chk_job_applications_hr_offered_modes_nonempty
        CHECK (cardinality(hr_offered_modes) > 0);
    END IF;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_job_applications_hr_offered_modes
  ON public.job_applications USING gin (hr_offered_modes);

CREATE INDEX IF NOT EXISTS idx_job_applications_selected_mode
  ON public.job_applications(selected_mode);

-- ----------------------------------------------------------------------------
-- 2. Re-point foreign keys from public.applications(id) -> job_applications(id)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'interviews',
    'interview_notes',
    'negotiation_logs',
    'job_offer_proposals',
    'job_offer_applications',
    'applicant_documents'
  ];
  v_conname text;
  v_orphan_count bigint;
BEGIN
  IF to_regclass('public.applications') IS NULL OR to_regclass('public.job_applications') IS NULL THEN
    RAISE NOTICE 'Skipping FK re-point: public.applications or public.job_applications does not exist.';
    RETURN;
  END IF;

  FOREACH v_table IN ARRAY v_tables LOOP
    IF to_regclass('public.' || v_table) IS NULL THEN
      RAISE NOTICE 'Skipping %: table does not exist.', v_table;
      CONTINUE;
    END IF;

    -- Find any FK constraint on this table referencing public.applications
    FOR v_conname IN
      SELECT c.conname
      FROM pg_constraint c
      WHERE c.conrelid = ('public.' || v_table)::regclass
        AND c.contype = 'f'
        AND c.confrelid = 'public.applications'::regclass
    LOOP
      EXECUTE format(
        'SELECT count(*) FROM public.%I t WHERE t.application_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.job_applications ja WHERE ja.id = t.application_id)',
        v_table
      )
      INTO v_orphan_count;

      IF v_orphan_count > 0 THEN
        RAISE NOTICE 'Skipping %.% (%): % row(s) have application_id not found in public.job_applications.',
          v_table, v_conname, 'application_id', v_orphan_count;
        CONTINUE;
      END IF;

      EXECUTE format(
        'ALTER TABLE public.%I DROP CONSTRAINT %I',
        v_table,
        v_conname
      );

      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (application_id) REFERENCES public.job_applications(id) ON DELETE CASCADE',
        v_table,
        v_conname
      );

      RAISE NOTICE 'Re-pointed FK %.% to public.job_applications(id) ON DELETE CASCADE.',
        v_table, v_conname;
    END LOOP;
  END LOOP;
END
$$;

-- ----------------------------------------------------------------------------
-- 3. Port set_application_interview_preference() to public.job_applications
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_application_interview_preference(
  p_application_id uuid,
  p_preference interview_type
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_applicant_id uuid;
  v_hr_offered_modes interview_type[];
BEGIN
  SELECT a.status::text, a.applicant_id, a.hr_offered_modes
  INTO v_status, v_applicant_id, v_hr_offered_modes
  FROM public.job_applications a
  WHERE a.id = p_application_id;

  IF v_applicant_id IS NULL THEN
    RAISE EXCEPTION 'Application not found';
  END IF;

  IF auth.uid() IS NULL OR v_applicant_id <> auth.uid() THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  IF v_status NOT IN ('shortlisted', 'interview_scheduled', 'under_review') THEN
    RAISE EXCEPTION 'Application not eligible';
  END IF;

  IF v_hr_offered_modes IS NULL OR cardinality(v_hr_offered_modes) = 0 THEN
    RAISE EXCEPTION 'Interview mode is not configured by HR';
  END IF;

  IF NOT (p_preference = ANY(v_hr_offered_modes)) THEN
    RAISE EXCEPTION 'Selected mode is not available for this application';
  END IF;

  UPDATE public.job_applications
  SET selected_mode = p_preference,
      selected_mode_set_at = now(),
      -- Keep legacy fields in sync for backward compatibility.
      interview_preference = p_preference,
      interview_preference_set_at = now(),
      updated_at = now()
  WHERE id = p_application_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_application_interview_preference(uuid, interview_type) TO authenticated;

NOTIFY pgrst, 'reload schema';
