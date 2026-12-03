-- Persistent AI resume generation quota per applicant (max 3 per account; deleting resumes does not reset)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS ai_resume_generations_used integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.profiles.ai_resume_generations_used IS
  'Persistent count of AI-assisted resume generations/enhancements/tailorings used by this account (max 3).';
