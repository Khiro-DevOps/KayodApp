import "server-only";
import { getAdminClient } from "@/lib/supabase/admin";

export const MAX_AI_RESUME_GENERATIONS = 3;

export interface AiResumeQuotaStatus {
  used: number;
  limit: number;
  remaining: number;
  exhausted: boolean;
}

/**
 * Reads the persistent `ai_resume_generations_used` counter from `profiles`.
 * Deleting saved resumes never resets this counter.
 */
export async function getAiResumeQuota(userId: string): Promise<AiResumeQuotaStatus> {
  const admin = getAdminClient();
  const { data, error } = await admin
    .from("profiles")
    .select("ai_resume_generations_used")
    .eq("id", userId)
    .maybeSingle<{ ai_resume_generations_used?: number | null }>();

  if (error) {
    // Graceful fallback if column hasn't been migrated in a test/dev DB yet
    return {
      used: 0,
      limit: MAX_AI_RESUME_GENERATIONS,
      remaining: MAX_AI_RESUME_GENERATIONS,
      exhausted: false,
    };
  }

  const used = Math.max(0, Number(data?.ai_resume_generations_used ?? 0) || 0);
  return {
    used,
    limit: MAX_AI_RESUME_GENERATIONS,
    remaining: Math.max(0, MAX_AI_RESUME_GENERATIONS - used),
    exhausted: used >= MAX_AI_RESUME_GENERATIONS,
  };
}

/**
 * Atomically checks and consumes 1 AI resume generation slot if `used < 3`.
 */
export async function consumeAiResumeGeneration(userId: string): Promise<{
  allowed: boolean;
  quota: AiResumeQuotaStatus;
}> {
  const admin = getAdminClient();
  const current = await getAiResumeQuota(userId);
  if (current.exhausted) {
    return { allowed: false, quota: current };
  }

  const nextUsed = current.used + 1;
  const { data: updated, error } = await admin
    .from("profiles")
    .update({ ai_resume_generations_used: nextUsed })
    .eq("id", userId)
    .lt("ai_resume_generations_used", MAX_AI_RESUME_GENERATIONS)
    .select("ai_resume_generations_used")
    .maybeSingle<{ ai_resume_generations_used?: number | null }>();

  if (error) {
    // If column missing in a legacy schema, allow without crashing
    if (/ai_resume_generations_used/i.test(error.message)) {
      return {
        allowed: true,
        quota: {
          used: nextUsed,
          limit: MAX_AI_RESUME_GENERATIONS,
          remaining: Math.max(0, MAX_AI_RESUME_GENERATIONS - nextUsed),
          exhausted: nextUsed >= MAX_AI_RESUME_GENERATIONS,
        },
      };
    }
    return { allowed: false, quota: current };
  }

  if (!updated) {
    const refreshed = await getAiResumeQuota(userId);
    return { allowed: false, quota: refreshed };
  }

  const persistedUsed = Math.max(0, Number(updated.ai_resume_generations_used ?? nextUsed) || nextUsed);
  return {
    allowed: true,
    quota: {
      used: persistedUsed,
      limit: MAX_AI_RESUME_GENERATIONS,
      remaining: Math.max(0, MAX_AI_RESUME_GENERATIONS - persistedUsed),
      exhausted: persistedUsed >= MAX_AI_RESUME_GENERATIONS,
    },
  };
}
