-- ============================================================================
-- Fix dev_toggle_user_role to preserve job_applications & applications
-- and ensure applicants can always SELECT their own job_applications rows.
-- File: 20261209_fix_dev_role_toggle_preserve_apps.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.dev_toggle_user_role(
  target_user_id uuid,
  target_tenant_id uuid DEFAULT NULL::uuid,
  new_role text DEFAULT 'applicant'::text,
  new_hr_role text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  resolved_tenant_id UUID;
  default_tenant UUID := '00000000-0000-0000-0000-000000000001'::uuid;
  existing_emp_id UUID;
  resolved_hr_role TEXT;
BEGIN
  SELECT tenant_id INTO resolved_tenant_id
  FROM profiles
  WHERE id = target_user_id;

  IF resolved_tenant_id IS NULL THEN
    resolved_tenant_id := COALESCE(target_tenant_id, default_tenant);
  END IF;

  IF new_role IN ('hr_manager', 'hr') THEN
    SELECT COALESCE(new_hr_role, hr_role, 'hr_admin') INTO resolved_hr_role
    FROM profiles
    WHERE id = target_user_id;

    UPDATE profiles
    SET
      role = 'hr_manager',
      hr_role = resolved_hr_role,
      tenant_id = resolved_tenant_id,
      updated_at = NOW()
    WHERE id = target_user_id;

  ELSIF new_role = 'employee' THEN
    UPDATE profiles
    SET role = 'employee', updated_at = NOW()
    WHERE id = target_user_id;

    SELECT id INTO existing_emp_id
    FROM employees
    WHERE profile_id = target_user_id
    LIMIT 1;

    IF existing_emp_id IS NOT NULL THEN
      UPDATE employees
      SET
        employment_status = 'active',
        end_date = NULL,
        tenant_id = COALESCE(employees.tenant_id, resolved_tenant_id),
        updated_at = NOW()
      WHERE id = existing_emp_id;
    ELSE
      INSERT INTO employees (
        tenant_id, profile_id, employee_number, job_title, employment_type,
        employment_status, start_date, base_salary, salary, pay_frequency, currency, updated_at
      ) VALUES (
        resolved_tenant_id, target_user_id, 'EMP-' || SUBSTRING(target_user_id::text, 1, 8),
        'Staff Employee', 'full_time', 'active', CURRENT_DATE, 30000.00, 30000.00, 'monthly', 'PHP', NOW()
      );
    END IF;
    -- Note: Never mutate job_applications or applications when toggling dev roles.

  ELSIF new_role IN ('applicant', 'candidate') THEN
    UPDATE profiles
    SET role = 'candidate', updated_at = NOW()
    WHERE id = target_user_id;

    UPDATE employees
    SET
      employment_status = 'separated',
      end_date = CURRENT_DATE,
      updated_at = NOW()
    WHERE profile_id = target_user_id;
    -- Note: Preserve all job_applications & applications rows (including 'hired' / 'withdrawn').
  ELSE
    RAISE EXCEPTION 'Invalid target role %', new_role;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'user_id', target_user_id,
    'new_role', new_role,
    'hr_role', resolved_hr_role,
    'tenant_id', resolved_tenant_id
  );
END;
$function$;

-- Ensure applicants can always SELECT their own job_applications regardless of status
DO $$
BEGIN
  IF to_regclass('public.job_applications') IS NOT NULL THEN
    DROP POLICY IF EXISTS "job_applications_applicant_select" ON public.job_applications;
    CREATE POLICY "job_applications_applicant_select" ON public.job_applications
    FOR SELECT USING (applicant_id = auth.uid());
  END IF;
END
$$;
