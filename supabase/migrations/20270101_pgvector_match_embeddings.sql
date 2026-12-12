-- ============================================================
-- KAYOD HRIS — pgvector Embeddings for 60/40 Hybrid Match Engine
-- Enables pgvector and adds 768-dim embedding columns to
-- `job_postings` and `resumes` for zero-latency semantic scoring.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE IF EXISTS public.job_postings
  ADD COLUMN IF NOT EXISTS embedding vector(768);

ALTER TABLE IF EXISTS public.resumes
  ADD COLUMN IF NOT EXISTS embedding vector(768);
