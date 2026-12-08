import "server-only";
import { headers } from "next/headers";
import { getAdminClient } from "@/lib/supabase/admin";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Extracts a normalized client identifier (IP) from request headers.
 */
export async function getClientIp(req?: Request): Promise<string> {
  try {
    const hdrs = req ? req.headers : await headers();
    const xff = hdrs.get("x-forwarded-for");
    if (xff) {
      const first = xff.split(",")[0]?.trim();
      if (first) return first.slice(0, 64);
    }
    const realIp = hdrs.get("x-real-ip")?.trim();
    if (realIp) return realIp.slice(0, 64);
    const cfIp = hdrs.get("cf-connecting-ip")?.trim();
    if (cfIp) return cfIp.slice(0, 64);
  } catch {
    // headers() may throw outside request context (e.g., unit tests)
  }
  return "unknown";
}

/**
 * Self-contained distributed rate limiter backed by Supabase Postgres RPC
 * `public.check_rate_limit(p_key, p_limit, p_window_seconds)`.
 *
 * If the migration hasn't been applied yet in local development, falls back
 * gracefully; in production, logs errors loudly.
 */
export async function checkRateLimit(params: {
  scope: string;
  identifier: string;
  limit: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const key = `${params.scope}:${params.identifier}`.slice(0, 200);

  try {
    const admin = getAdminClient();
    const { data, error } = await admin.rpc("check_rate_limit", {
      p_key: key,
      p_limit: params.limit,
      p_window_seconds: params.windowSeconds,
    });

    if (error) {
      console.error("[RateLimit] RPC check_rate_limit error:", error.message);
      // Avoid breaking local dev before migration is applied; allow on missing RPC
      return { allowed: true, remaining: params.limit, retryAfterSeconds: 0 };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.allowed !== "boolean") {
      return { allowed: true, remaining: params.limit, retryAfterSeconds: 0 };
    }

    return {
      allowed: row.allowed,
      remaining: Number(row.remaining ?? 0),
      retryAfterSeconds: Number(row.retry_after_seconds ?? 0),
    };
  } catch (err) {
    console.error("[RateLimit] Unexpected error:", err);
    return { allowed: true, remaining: params.limit, retryAfterSeconds: 0 };
  }
}
