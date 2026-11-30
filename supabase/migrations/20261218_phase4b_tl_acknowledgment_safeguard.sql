-- ============================================================================
-- PHASE 4B UPGRADE: PH Art. 300 TL Acknowledgment, 48h Escalation & Safeguard
-- File: supabase/migrations/20261218_phase4b_tl_acknowledgment_safeguard.sql
-- Safe to run multiple times (idempotent)
-- ============================================================================

ALTER TABLE public.offboarding_cases
  ADD COLUMN IF NOT EXISTS tl_acknowledged_at timestamptz,
  ADD COLUMN IF NOT EXISTS tl_acknowledged_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS tl_proposed_last_day date,
  ADD COLUMN IF NOT EXISTS tl_notes text,
  ADD COLUMN IF NOT EXISTS escalated_at timestamptz;

DROP POLICY IF EXISTS "offboarding_cases_supervisor_update" ON public.offboarding_cases;
CREATE POLICY "offboarding_cases_supervisor_update"
ON public.offboarding_cases
FOR UPDATE
USING (public.is_direct_supervisor(employee_id))
WITH CHECK (public.is_direct_supervisor(employee_id));

NOTIFY pgrst, 'reload schema';
