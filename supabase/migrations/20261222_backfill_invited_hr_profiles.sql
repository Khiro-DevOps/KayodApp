-- Backfill invited HR profiles missing `tenant_id`, `email`, `role`, or `hr_role`
-- Idempotent migration: safe to run multiple times.

-- 1. Insert missing `public.profiles` rows for auth users who accepted an HR invite or have a tenant_members row
INSERT INTO public.profiles (
  id,
  email,
  first_name,
  last_name,
  role,
  hr_role,
  tenant_id,
  updated_at
)
SELECT
  u.id,
  lower(trim(u.email)),
  coalesce(nullif(trim(u.raw_user_meta_data->>'first_name'), ''), split_part(u.email, '@', 1)),
  coalesce(nullif(trim(u.raw_user_meta_data->>'last_name'), ''), ''),
  'hr_manager'::public.user_role,
  coalesce(
    nullif(trim(tm.role), ''),
    nullif(trim(ti.invited_hr_role), ''),
    'hr_generalist'
  ),
  coalesce(tm.tenant_id, ti.tenant_id),
  now()
FROM auth.users u
LEFT JOIN public.tenant_members tm
  ON tm.user_id = u.id
  AND tm.is_active = true
LEFT JOIN public.tenant_invites ti
  ON lower(trim(ti.invited_email)) = lower(trim(u.email))
  AND ti.accepted_at IS NOT NULL
WHERE NOT EXISTS (
  SELECT 1 FROM public.profiles p WHERE p.id = u.id
)
AND (
  tm.tenant_id IS NOT NULL
  OR ti.tenant_id IS NOT NULL
);

-- 2. Backfill existing `public.profiles` rows where `tenant_id` or `email` is NULL from `tenant_members` / `tenant_invites` / `auth.users`
UPDATE public.profiles p
SET
  tenant_id = coalesce(p.tenant_id, tm.tenant_id, ti.tenant_id),
  email = coalesce(nullif(trim(p.email), ''), lower(trim(u.email))),
  hr_role = coalesce(
    nullif(trim(p.hr_role), ''),
    nullif(trim(tm.role), ''),
    nullif(trim(ti.invited_hr_role), '')
  ),
  role = CASE
    WHEN (tm.tenant_id IS NOT NULL OR ti.tenant_id IS NOT NULL)
      AND p.role::text IN ('candidate', 'applicant', '')
    THEN 'hr_manager'::public.user_role
    ELSE p.role
  END,
  updated_at = now()
FROM auth.users u
LEFT JOIN public.tenant_members tm
  ON tm.user_id = u.id
  AND tm.is_active = true
LEFT JOIN public.tenant_invites ti
  ON lower(trim(ti.invited_email)) = lower(trim(u.email))
  AND ti.accepted_at IS NOT NULL
WHERE p.id = u.id
  AND (
    p.tenant_id IS NULL
    OR nullif(trim(p.email), '') IS NULL
    OR (
      (tm.tenant_id IS NOT NULL OR ti.tenant_id IS NOT NULL)
      AND nullif(trim(p.hr_role), '') IS NULL
    )
  );
