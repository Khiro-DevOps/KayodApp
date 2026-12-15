-- ============================================================================
-- MIGRATION: 20270106_port_policies_to_job_applications.sql
-- PURPOSE: Dry-run (default) or apply rewrite of RLS policies in `public`
--          whose USING / WITH CHECK still reference bare `applications`
--          (not `job_applications` / `job_offer_applications`).
--          Also reports any `public` views referencing bare `applications`.
--          Does NOT drop or alter `public.applications`.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Discover & rewrite RLS policies referencing bare `applications`
--    Set v_apply := true ONLY after reviewing all RAISE NOTICE output.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_apply       boolean := false;
  r             record;
  v_new_qual    text;
  v_new_check   text;
  v_roles_sql   text;
  v_drop_sql    text;
  v_create_sql  text;
  v_found_count integer := 0;
BEGIN
  FOR r IN
    SELECT
      p.schemaname,
      p.tablename,
      p.policyname,
      p.permissive,
      p.roles,
      p.cmd,
      p.qual,
      p.with_check
    FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND (
        coalesce(p.qual, '') ~* '\mapplications\M'
        OR coalesce(p.with_check, '') ~* '\mapplications\M'
      )
    ORDER BY p.tablename, p.policyname
  LOOP
    v_found_count := v_found_count + 1;

    v_new_qual := r.qual;
    IF v_new_qual IS NOT NULL THEN
      v_new_qual := regexp_replace(v_new_qual, '\mapplications\M', 'job_applications', 'gi');
      v_new_qual := regexp_replace(v_new_qual, '\mcandidate_id\M', 'applicant_id', 'gi');
      v_new_qual := regexp_replace(v_new_qual, '\mjob_posting_id\M', 'job_id', 'gi');
    END IF;

    v_new_check := r.with_check;
    IF v_new_check IS NOT NULL THEN
      v_new_check := regexp_replace(v_new_check, '\mapplications\M', 'job_applications', 'gi');
      v_new_check := regexp_replace(v_new_check, '\mcandidate_id\M', 'applicant_id', 'gi');
      v_new_check := regexp_replace(v_new_check, '\mjob_posting_id\M', 'job_id', 'gi');
    END IF;

    IF coalesce(v_new_qual, '') ~* '\mapplications\M'
       OR coalesce(v_new_check, '') ~* '\mapplications\M' THEN
      RAISE WARNING 'Policy %.% on %.% still references bare applications after rewrite!',
        r.schemaname, r.policyname, r.schemaname, r.tablename;
    END IF;

    SELECT string_agg(
      CASE WHEN role_name = 'public' THEN 'PUBLIC' ELSE quote_ident(role_name) END,
      ', '
    )
    INTO v_roles_sql
    FROM unnest(r.roles) AS role_name;

    v_drop_sql := format(
      'DROP POLICY IF EXISTS %I ON %I.%I;',
      r.policyname,
      r.schemaname,
      r.tablename
    );

    v_create_sql := format(
      'CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s',
      r.policyname,
      r.schemaname,
      r.tablename,
      r.permissive,
      r.cmd,
      coalesce(v_roles_sql, 'PUBLIC')
    );

    IF v_new_qual IS NOT NULL THEN
      v_create_sql := v_create_sql || format(' USING (%s)', v_new_qual);
    END IF;

    IF v_new_check IS NOT NULL THEN
      v_create_sql := v_create_sql || format(' WITH CHECK (%s)', v_new_check);
    END IF;

    v_create_sql := v_create_sql || ';';

    RAISE NOTICE '[Policy % on %.%]% %',
      r.policyname,
      r.schemaname,
      r.tablename,
      E'\n' || v_drop_sql,
      E'\n' || v_create_sql;

    IF v_apply THEN
      EXECUTE v_drop_sql;
      EXECUTE v_create_sql;
    END IF;
  END LOOP;

  RAISE NOTICE 'Total policies matched: % (v_apply = %)', v_found_count, v_apply;
END
$$;

-- ----------------------------------------------------------------------------
-- 2. Read-only scan of views / materialized views in `public` referencing
--    bare `applications` (for manual review; never alters any view).
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_view      record;
  v_viewdef   text;
  v_view_hits integer := 0;
BEGIN
  FOR v_view IN
    SELECT
      n.nspname AS schema_name,
      c.relname AS view_name,
      c.relkind,
      pg_get_viewdef(c.oid, true) AS view_def
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('v', 'm')
    ORDER BY c.relname
  LOOP
    v_viewdef := coalesce(v_view.view_def, '');
    IF v_viewdef ~* '\mapplications\M' THEN
      v_view_hits := v_view_hits + 1;
      RAISE NOTICE 'View %.% (%) references bare applications table.',
        v_view.schema_name,
        v_view.view_name,
        CASE WHEN v_view.relkind = 'm' THEN 'materialized view' ELSE 'view' END;
    END IF;
  END LOOP;

  RAISE NOTICE 'Total views referencing bare applications: %', v_view_hits;
END
$$;

COMMIT;
