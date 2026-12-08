-- ============================================================================
-- TENANT-SCOPED PAYROLL PERIODS UNIQUE CONSTRAINT
-- File: supabase/migrations/20261230_tenant_scoped_payroll_periods.sql
--
-- Replaces the legacy global (period_start, period_end) unique constraint
-- with a multi-tenant (tenant_id, period_start, period_end) unique index.
-- Safe to run multiple times (idempotent).
-- ============================================================================

ALTER TABLE public.payroll_periods
  DROP CONSTRAINT IF EXISTS payroll_periods_period_start_period_end_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_periods_tenant_dates
  ON public.payroll_periods (tenant_id, period_start, period_end);