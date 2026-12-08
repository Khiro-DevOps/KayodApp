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
    console.error("[resume-quota] Failed to read quota:", error.message);
    if (process.env.NODE_ENV === "production") {
      return {
        used: MAX_AI_RESUME_GENERATIONS,
        limit: MAX_AI_RESUME_GENERATIONS,
        remaining: 0,
        exhausted: true,
      };
    }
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
 * Atomically checks and consumes 1 AI resume generation slot if `used < 3`
 * via the Postgres `consume_ai_resume_generation` RPC (eliminates TOCTOU race).
 */
export async function consumeAiResumeGeneration(userId: string): Promise<{
  allowed: boolean;
  quota: AiResumeQuotaStatus;
}> {
  const admin = getAdminClient();

  const { data: rpcData, error: rpcError } = await admin.rpc("consume_ai_resume_generation", {
    p_user_id: userId,
    p_limit: MAX_AI_RESUME_GENERATIONS,
  });

  if (!rpcError && rpcData) {
    const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (row && typeof row.allowed === "boolean") {
      const used = Math.max(0, Number(row.used ?? 0) || 0);
      return {
        allowed: row.allowed,
        quota: {
          used,
          limit: MAX_AI_RESUME_GENERATIONS,
          remaining: Math.max(0, MAX_AI_RESUME_GENERATIONS - used),
          exhausted: used >= MAX_AI_RESUME_GENERATIONS,
        },
      };
    }
  }

  if (rpcError) {
    console.error("[resume-quota] RPC consume_ai_resume_generation error:", rpcError.message);
  }

  // Fallback to conditional update if RPC hasn't been deployed yet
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

  if (error || !updated) {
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

/**
 * Refunds 1 AI resume generation slot if an upstream AI call fails before generating output.
 */
export async function refundAiResumeGeneration(userId: string): Promise<void> {
  try {
    const admin = getAdminClient();
    await admin.rpc("refund_ai_resume_generation", { p_user_id: userId });
  } catch (err) {
    console.error("[resume-quota] Failed to refund quota:", err);
  }
}
