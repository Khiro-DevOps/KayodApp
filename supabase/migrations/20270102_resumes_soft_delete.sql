-- ============================================================================
-- Migration: Smart Soft-Delete for public.resumes
-- ============================================================================
-- Adds nullable deleted_at column to public.resumes so resumes linked to
-- submitted applications can be soft-deleted without breaking FK constraints
-- or HR visibility, while unlinked resumes can be hard-deleted.
-- Also ensures owner UPDATE and DELETE RLS policies are in place.
-- ============================================================================

ALTER TABLE IF EXISTS public.resumes
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_resumes_candidate_active
  ON public.resumes (candidate_id, created_at DESC)
  WHERE deleted_at IS NULL;

DO $$
BEGIN
  IF to_regclass('public.resumes') IS NOT NULL THEN
    ALTER TABLE public.resumes ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS resumes_update ON public.resumes;
    CREATE POLICY resumes_update ON public.resumes
      FOR UPDATE TO authenticated
      USING (candidate_id = (SELECT auth.uid()))
      WITH CHECK (candidate_id = (SELECT auth.uid()));

    DROP POLICY IF EXISTS resumes_delete ON public.resumes;
    CREATE POLICY resumes_delete ON public.resumes
      FOR DELETE TO authenticated
      USING (candidate_id = (SELECT auth.uid()));
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
