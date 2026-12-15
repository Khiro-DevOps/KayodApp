  -- ============================================================================
  -- Migration: Backfill Missing Employee Records for Accepted HR Members
  -- ============================================================================
  -- Idempotent migration: safe to run multiple times.
  -- 1. Mirrors tenant primary office_branches into public.work_locations so
  --    employees.work_location_id satisfies employees_work_location_id_fkey.
  -- 2. Ensures the "Human Resources" department exists.
  -- 3. Inserts missing public.employees rows for existing HR profiles
  --    (role IN ('hr_manager', 'hr', 'admin') with tenant_id IS NOT NULL),
  --    pulling compensation and inviter details from accepted tenant_invites.
  -- 4. Reactivates any HR employee rows that are missing tenant_id or stuck in
  --    a non-separated non-active status.
  -- ============================================================================

  BEGIN;

  -- 1. Mirror primary office_branches into work_locations if missing (best-effort)
  DO $$
  DECLARE
    v_branch record;
  BEGIN
    FOR v_branch IN
      SELECT
        ob.id,
        ob.tenant_id,
        ob.name,
        ob.address,
        COALESCE(ob.latitude, 14.5995) AS latitude,
        COALESCE(ob.longitude, 120.9842) AS longitude,
        COALESCE(ob.radius_meters, 200) AS radius_meters
      FROM public.office_branches ob
      WHERE ob.tenant_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.work_locations wl WHERE wl.id = ob.id
        )
    LOOP
      BEGIN
        INSERT INTO public.work_locations (
          id,
          tenant_id,
          name,
          address,
          latitude,
          longitude,
          radius_meters,
          is_default
        )
        VALUES (
          v_branch.id,
          v_branch.tenant_id,
          v_branch.name,
          v_branch.address,
          v_branch.latitude,
          v_branch.longitude,
          v_branch.radius_meters,
          false
        )
        ON CONFLICT (id) DO NOTHING;
      EXCEPTION WHEN unique_violation THEN
        -- Ignore global work_locations_single_default_idx if a trigger forces is_default = true
        NULL;
      END;
    END LOOP;
  END;
  $$;

  -- 2. Ensure "Human Resources" department exists
  INSERT INTO public.departments (name, description)
  VALUES ('Human Resources', 'Human Resources and People Operations')
  ON CONFLICT (name) DO NOTHING;

  -- 3. Backfill missing public.employees rows for HR profiles in a tenant
  WITH hr_dept AS (
    SELECT id
    FROM public.departments
    WHERE lower(name) = 'human resources'
    LIMIT 1
  ),
  latest_accepted_invite AS (
    SELECT DISTINCT ON (ti.tenant_id, lower(btrim(ti.invited_email)))
      ti.tenant_id,
      lower(btrim(ti.invited_email)) AS invited_email,
      ti.invited_by,
      ti.invited_hr_role,
      COALESCE(ti.monthly_base_salary, 0) AS monthly_base_salary,
      COALESCE(ti.monthly_allowance, 0) AS monthly_allowance,
      COALESCE(ti.perfect_attendance_incentive, 0) AS perfect_attendance_incentive,
      COALESCE(NULLIF(btrim(ti.pay_frequency), ''), 'semi_monthly') AS pay_frequency
    FROM public.tenant_invites ti
    WHERE ti.accepted_at IS NOT NULL
    ORDER BY ti.tenant_id, lower(btrim(ti.invited_email)), ti.accepted_at DESC
  )
  INSERT INTO public.employees (
    profile_id,
    tenant_id,
    department_id,
    reports_to,
    job_level,
    job_title,
    employment_type,
    employment_status,
    start_date,
    salary,
    base_salary,
    monthly_allowance,
    attendance_incentive,
    pay_frequency,
    currency,
    work_mode,
    work_location_id,
    work_days,
    shift_start,
    shift_end,
    updated_at
  )
  SELECT
    p.id AS profile_id,
    p.tenant_id,
    (SELECT id FROM hr_dept),
    CASE
      WHEN COALESCE(p.is_tenant_owner, false) THEN NULL
      ELSE COALESCE(
        (
          SELECT e_inv.id
          FROM public.employees e_inv
          WHERE e_inv.profile_id = inv.invited_by
            AND e_inv.tenant_id = p.tenant_id
            AND e_inv.employment_status = 'active'
          ORDER BY e_inv.created_at DESC
          LIMIT 1
        ),
        (
          SELECT e_owner.id
          FROM public.employees e_owner
          JOIN public.profiles p_owner ON p_owner.id = e_owner.profile_id
          WHERE e_owner.tenant_id = p.tenant_id
            AND e_owner.profile_id <> p.id
            AND e_owner.employment_status = 'active'
            AND p_owner.role::text IN ('hr_manager', 'hr', 'admin')
          ORDER BY COALESCE(p_owner.is_tenant_owner, false) DESC, p_owner.created_at ASC
          LIMIT 1
        )
      )
    END AS reports_to,
    CASE
      WHEN COALESCE(p.is_tenant_owner, false)
        OR COALESCE(NULLIF(btrim(p.hr_role), ''), inv.invited_hr_role, 'hr_generalist') = 'hr_admin'
        THEN 'manager'
      ELSE 'staff'
    END AS job_level,
    CASE COALESCE(NULLIF(btrim(p.hr_role), ''), inv.invited_hr_role, 'hr_generalist')
      WHEN 'hr_admin' THEN 'HR & Operations Director'
      WHEN 'recruiter' THEN 'Talent Acquisition Specialist'
      WHEN 'payroll_officer' THEN 'HR Payroll Specialist'
      ELSE 'HR Officer'
    END AS job_title,
    'full_time'::public.employment_type,
    'active'::public.employment_status,
    COALESCE(p.created_at::date, (now() AT TIME ZONE 'Asia/Manila')::date),
    COALESCE(inv.monthly_base_salary, 0),
    COALESCE(inv.monthly_base_salary, 0),
    COALESCE(inv.monthly_allowance, 0),
    COALESCE(inv.perfect_attendance_incentive, 0),
    CASE
      WHEN inv.pay_frequency IN ('monthly', 'semi_monthly', 'weekly', 'bi_weekly')
        THEN inv.pay_frequency::public.pay_frequency
      ELSE 'semi_monthly'::public.pay_frequency
    END,
    'PHP',
    'onsite',
    (
      SELECT wl.id
      FROM public.work_locations wl
      WHERE wl.tenant_id = p.tenant_id
      ORDER BY wl.is_default DESC, wl.created_at ASC
      LIMIT 1
    ),
    ARRAY['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    '09:00',
    '18:00',
    now()
  FROM public.profiles p
  LEFT JOIN latest_accepted_invite inv
    ON inv.tenant_id = p.tenant_id
    AND inv.invited_email = lower(btrim(COALESCE(p.email, '')))
  WHERE p.tenant_id IS NOT NULL
    AND p.role::text IN ('hr_manager', 'hr', 'admin')
    AND NOT EXISTS (
      SELECT 1 FROM public.employees e WHERE e.profile_id = p.id
    )
  ON CONFLICT (profile_id) DO NOTHING;

  -- 4. Ensure existing non-separated HR employee rows have tenant_id and active status
  UPDATE public.employees e
  SET
    tenant_id = COALESCE(e.tenant_id, p.tenant_id),
    employment_status = CASE
      WHEN e.end_date IS NULL
        AND e.employment_status::text NOT IN ('terminated', 'resigned', 'retired')
        THEN 'active'::public.employment_status
      ELSE e.employment_status
    END,
    updated_at = now()
  FROM public.profiles p
  WHERE e.profile_id = p.id
    AND p.tenant_id IS NOT NULL
    AND p.role::text IN ('hr_manager', 'hr', 'admin')
    AND (
      e.tenant_id IS NULL
      OR (
        e.end_date IS NULL
        AND e.employment_status::text NOT IN ('active', 'terminated', 'resigned', 'retired')
      )
    );

  COMMIT;
