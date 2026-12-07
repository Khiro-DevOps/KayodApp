-- Ethical Geofence Due-Process & Out-of-Zone Justification Workflow
-- Adds geofence_status to attendance_logs and creates geofence_exception_requests table with RLS.

ALTER TABLE public.attendance_logs
  ADD COLUMN IF NOT EXISTS geofence_status TEXT NOT NULL DEFAULT 'in_zone'
  CHECK (geofence_status IN ('in_zone', 'outside_zone_justified', 'outside_zone_flagged'));

CREATE TABLE IF NOT EXISTS public.geofence_exception_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_log_id UUID NOT NULL REFERENCES public.attendance_logs(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  geofence_status TEXT NOT NULL DEFAULT 'outside_zone_justified'
    CHECK (geofence_status IN ('in_zone', 'outside_zone_justified', 'outside_zone_flagged')),
  distance_meters NUMERIC NOT NULL,
  allowed_radius_meters NUMERIC NOT NULL DEFAULT 200,
  gps_accuracy_meters NUMERIC,
  justification_category TEXT NOT NULL
    CHECK (justification_category IN (
      'browser_ip_drift',
      'power_or_isp_outage',
      'client_or_field_work',
      'emergency_relocation',
      'other'
    )),
  justification_note TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'pending_tl_review'
    CHECK (review_status IN ('pending_tl_review', 'validated', 'escalated_ir')),
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  reviewer_remarks TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_geofence_exception_requests_employee
  ON public.geofence_exception_requests(employee_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_geofence_exception_requests_tenant_status
  ON public.geofence_exception_requests(tenant_id, review_status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_geofence_exception_requests_log_unique
  ON public.geofence_exception_requests(attendance_log_id);

ALTER TABLE public.geofence_exception_requests ENABLE ROW LEVEL SECURITY;

-- Employees can view and submit justifications for their own shifts
DROP POLICY IF EXISTS "geofence_exceptions_employee_select" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_employee_select"
  ON public.geofence_exception_requests
  FOR SELECT
  USING (
    employee_id IN (
      SELECT id FROM public.employees WHERE profile_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "geofence_exceptions_employee_insert" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_employee_insert"
  ON public.geofence_exception_requests
  FOR INSERT
  WITH CHECK (
    employee_id IN (
      SELECT id FROM public.employees WHERE profile_id = auth.uid()
    )
  );

-- Team Leads can view and review direct reports' geofence flags
DROP POLICY IF EXISTS "geofence_exceptions_tl_select" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_tl_select"
  ON public.geofence_exception_requests
  FOR SELECT
  USING (
    employee_id IN (
      SELECT dr.id
      FROM public.employees dr
      JOIN public.employees tl ON dr.reports_to = tl.id
      WHERE tl.profile_id = auth.uid()
        AND tl.employment_status = 'active'
    )
  );

DROP POLICY IF EXISTS "geofence_exceptions_tl_update" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_tl_update"
  ON public.geofence_exception_requests
  FOR UPDATE
  USING (
    employee_id IN (
      SELECT dr.id
      FROM public.employees dr
      JOIN public.employees tl ON dr.reports_to = tl.id
      WHERE tl.profile_id = auth.uid()
        AND tl.employment_status = 'active'
    )
  );

-- HR & Admin have tenant-wide visibility and review permissions
DROP POLICY IF EXISTS "geofence_exceptions_hr_select" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_hr_select"
  ON public.geofence_exception_requests
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.tenant_id = geofence_exception_requests.tenant_id
        AND p.role IN ('hr', 'admin', 'super_admin')
    )
  );

DROP POLICY IF EXISTS "geofence_exceptions_hr_update" ON public.geofence_exception_requests;
CREATE POLICY "geofence_exceptions_hr_update"
  ON public.geofence_exception_requests
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.tenant_id = geofence_exception_requests.tenant_id
        AND p.role IN ('hr', 'admin', 'super_admin')
    )
  );
