-- ============================================================================
-- PHASE 4B: Philippine Offboarding, Exit Clearance & DOLE 30-Day Final Pay
-- File: supabase/migrations/20261216_phase4b_philippine_offboarding.sql
-- Safe to run multiple times (idempotent)
-- ============================================================================

-- 1. Ensure 'separated' is supported in employment_status enum if enum exists
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typname = 'employment_status'
  ) THEN
    ALTER TYPE public.employment_status ADD VALUE IF NOT EXISTS 'separated';
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Offboarding Cases Table
CREATE TABLE IF NOT EXISTS public.offboarding_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  separation_type text NOT NULL CHECK (
    separation_type IN (
      'voluntary_resignation',
      'just_cause_termination',
      'authorized_cause',
      'end_of_contract'
    )
  ),
  status text NOT NULL DEFAULT 'pending_review' CHECK (
    status IN (
      'pending_review',
      'clearance_in_progress',
      'final_pay_ready',
      'completed',
      'cancelled'
    )
  ),
  notice_submitted_at timestamptz NOT NULL DEFAULT now(),
  last_working_day date NOT NULL,
  early_release_requested boolean NOT NULL DEFAULT false,
  early_release_approved boolean,
  resignation_reason text,
  incident_report_id uuid REFERENCES public.incident_reports(id) ON DELETE SET NULL,
  final_pay_due_date date NOT NULL,
  final_pay_breakdown jsonb,
  final_pay_pdf_path text,
  coe_pdf_path text,
  coe_include_compensation boolean NOT NULL DEFAULT false,
  coe_requested_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_offboarding_cases_tenant_status
  ON public.offboarding_cases (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_offboarding_cases_employee_status
  ON public.offboarding_cases (employee_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_offboarding_cases_user_id
  ON public.offboarding_cases (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_offboarding_cases_incident_report_id
  ON public.offboarding_cases (incident_report_id)
  WHERE incident_report_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_offboarding_cases_final_pay_due_date
  ON public.offboarding_cases (final_pay_due_date)
  WHERE status <> 'completed' AND status <> 'cancelled';

-- 3. Exit Clearance Items Table
CREATE TABLE IF NOT EXISTS public.offboarding_clearance_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offboarding_case_id uuid NOT NULL REFERENCES public.offboarding_cases(id) ON DELETE CASCADE,
  department text NOT NULL,
  item_title text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'cleared', 'flagged')
  ),
  remarks text,
  cleared_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  cleared_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_offboarding_clearance_case_dept
  ON public.offboarding_clearance_items (offboarding_case_id, department, created_at);

-- 4. Updated_at trigger for offboarding_cases
CREATE OR REPLACE FUNCTION public.touch_offboarding_cases_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_offboarding_cases_updated_at ON public.offboarding_cases;
CREATE TRIGGER trg_offboarding_cases_updated_at
  BEFORE UPDATE ON public.offboarding_cases
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_offboarding_cases_updated_at();

-- 5. Guard employee updates on offboarding_cases so employees can only request COE
CREATE OR REPLACE FUNCTION public.guard_offboarding_case_employee_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.has_hr_role(OLD.tenant_id, ARRAY['hr_admin', 'hr_generalist', 'recruiter', 'payroll_officer']) THEN
    RETURN NEW;
  END IF;

  IF OLD.user_id = auth.uid() THEN
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
      OR NEW.employee_id IS DISTINCT FROM OLD.employee_id
      OR NEW.user_id IS DISTINCT FROM OLD.user_id
      OR NEW.separation_type IS DISTINCT FROM OLD.separation_type
      OR NEW.status IS DISTINCT FROM OLD.status
      OR NEW.notice_submitted_at IS DISTINCT FROM OLD.notice_submitted_at
      OR NEW.last_working_day IS DISTINCT FROM OLD.last_working_day
      OR NEW.early_release_requested IS DISTINCT FROM OLD.early_release_requested
      OR NEW.early_release_approved IS DISTINCT FROM OLD.early_release_approved
      OR NEW.resignation_reason IS DISTINCT FROM OLD.resignation_reason
      OR NEW.incident_report_id IS DISTINCT FROM OLD.incident_report_id
      OR NEW.final_pay_due_date IS DISTINCT FROM OLD.final_pay_due_date
      OR NEW.final_pay_breakdown IS DISTINCT FROM OLD.final_pay_breakdown
      OR NEW.final_pay_pdf_path IS DISTINCT FROM OLD.final_pay_pdf_path
      OR NEW.coe_pdf_path IS DISTINCT FROM OLD.coe_pdf_path
      OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
    THEN
      RAISE EXCEPTION 'Employees may only update COE request preferences on their offboarding case.';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_offboarding_cases_guard_employee_update ON public.offboarding_cases;
CREATE TRIGGER trg_offboarding_cases_guard_employee_update
  BEFORE UPDATE ON public.offboarding_cases
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_offboarding_case_employee_update();

-- 6. Row-Level Security (RLS) on offboarding_cases
ALTER TABLE public.offboarding_cases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "offboarding_cases_employee_select" ON public.offboarding_cases;
CREATE POLICY "offboarding_cases_employee_select"
ON public.offboarding_cases
FOR SELECT
USING (
  user_id = auth.uid()
  OR employee_id = public.current_employee_id()
);

DROP POLICY IF EXISTS "offboarding_cases_employee_insert" ON public.offboarding_cases;
CREATE POLICY "offboarding_cases_employee_insert"
ON public.offboarding_cases
FOR INSERT
WITH CHECK (
  user_id = auth.uid()
  AND separation_type = 'voluntary_resignation'
  AND status = 'pending_review'
);

DROP POLICY IF EXISTS "offboarding_cases_employee_update" ON public.offboarding_cases;
CREATE POLICY "offboarding_cases_employee_update"
ON public.offboarding_cases
FOR UPDATE
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "offboarding_cases_supervisor_select" ON public.offboarding_cases;
CREATE POLICY "offboarding_cases_supervisor_select"
ON public.offboarding_cases
FOR SELECT
USING (public.is_direct_supervisor(employee_id));

DROP POLICY IF EXISTS "offboarding_cases_hr_select" ON public.offboarding_cases;
CREATE POLICY "offboarding_cases_hr_select"
ON public.offboarding_cases
FOR SELECT
USING (
  public.has_hr_role(tenant_id, ARRAY['hr_admin', 'hr_generalist', 'recruiter', 'payroll_officer'])
);

DROP POLICY IF EXISTS "offboarding_cases_hr_insert" ON public.offboarding_cases;
CREATE POLICY "offboarding_cases_hr_insert"
ON public.offboarding_cases
FOR INSERT
WITH CHECK (
  public.has_hr_role(tenant_id, ARRAY['hr_admin', 'hr_generalist', 'recruiter', 'payroll_officer'])
);

DROP POLICY IF EXISTS "offboarding_cases_hr_update" ON public.offboarding_cases;
CREATE POLICY "offboarding_cases_hr_update"
ON public.offboarding_cases
FOR UPDATE
USING (
  public.has_hr_role(tenant_id, ARRAY['hr_admin', 'hr_generalist', 'recruiter', 'payroll_officer'])
)
WITH CHECK (
  public.has_hr_role(tenant_id, ARRAY['hr_admin', 'hr_generalist', 'recruiter', 'payroll_officer'])
);

-- 7. Row-Level Security (RLS) on offboarding_clearance_items
ALTER TABLE public.offboarding_clearance_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "offboarding_clearance_employee_select" ON public.offboarding_clearance_items;
CREATE POLICY "offboarding_clearance_employee_select"
ON public.offboarding_clearance_items
FOR SELECT
USING (
  EXISTS (
    SELECT 1
    FROM public.offboarding_cases c
    WHERE c.id = offboarding_clearance_items.offboarding_case_id
      AND (c.user_id = auth.uid() OR c.employee_id = public.current_employee_id())
  )
);

DROP POLICY IF EXISTS "offboarding_clearance_hr_all" ON public.offboarding_clearance_items;
CREATE POLICY "offboarding_clearance_hr_all"
ON public.offboarding_clearance_items
FOR ALL
USING (
  EXISTS (
    SELECT 1
    FROM public.offboarding_cases c
    WHERE c.id = offboarding_clearance_items.offboarding_case_id
      AND public.has_hr_role(c.tenant_id, ARRAY['hr_admin', 'hr_generalist', 'recruiter', 'payroll_officer'])
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.offboarding_cases c
    WHERE c.id = offboarding_clearance_items.offboarding_case_id
      AND public.has_hr_role(c.tenant_id, ARRAY['hr_admin', 'hr_generalist', 'recruiter', 'payroll_officer'])
  )
);

DROP POLICY IF EXISTS "offboarding_clearance_supervisor_select" ON public.offboarding_clearance_items;
CREATE POLICY "offboarding_clearance_supervisor_select"
ON public.offboarding_clearance_items
FOR SELECT
USING (
  EXISTS (
    SELECT 1
    FROM public.offboarding_cases c
    WHERE c.id = offboarding_clearance_items.offboarding_case_id
      AND public.is_direct_supervisor(c.employee_id)
  )
);

DROP POLICY IF EXISTS "offboarding_clearance_supervisor_update" ON public.offboarding_clearance_items;
CREATE POLICY "offboarding_clearance_supervisor_update"
ON public.offboarding_clearance_items
FOR UPDATE
USING (
  department IN ('Supervisor / Operations', 'IT & Company Assets')
  AND EXISTS (
    SELECT 1
    FROM public.offboarding_cases c
    WHERE c.id = offboarding_clearance_items.offboarding_case_id
      AND public.is_direct_supervisor(c.employee_id)
  )
)
WITH CHECK (
  department IN ('Supervisor / Operations', 'IT & Company Assets')
  AND EXISTS (
    SELECT 1
    FROM public.offboarding_cases c
    WHERE c.id = offboarding_clearance_items.offboarding_case_id
      AND public.is_direct_supervisor(c.employee_id)
  )
);

-- 8. Private Storage Bucket: offboarding-docs
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('offboarding-docs', 'offboarding-docs', false, 15728640)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = COALESCE(storage.buckets.file_size_limit, 15728640);

NOTIFY pgrst, 'reload schema';
