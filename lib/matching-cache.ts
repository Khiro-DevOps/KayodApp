import "server-only";
import { getAdminClient } from "@/lib/supabase/admin";
import { MATCH_SCORING_VERSION as CURRENT_MATCH_SCORING_VERSION } from "@/lib/match-scoring";

export interface InvalidateMatchScoresParams {
  applicantId?: string;
  jobId?: string;
  /** Invalidate cached `match_scores` rows computed before this ISO timestamp. */
  olderThanIso?: string;
  /** Also clear `job_applications.match_score` so HR/applicant lists recompute. */
  clearApplicationScores?: boolean;
}

export interface InvalidateMatchScoresResult {
  success: boolean;
  scoringVersion: string;
  deletedCacheRows: number;
  clearedApplicationRows: number;
  error?: string;
}

/**
 * Invalidates stale cached match scores in `match_scores` (and optionally
 * `job_applications.match_score`) when resumes, job postings, or the
 * scoring version change.
 */
export async function invalidateStaleMatchScores(
  params: InvalidateMatchScoresParams = {}
): Promise<InvalidateMatchScoresResult> {
  const {
    applicantId,
    jobId,
    olderThanIso,
    clearApplicationScores = false,
  } = params;

  try {
    const admin = getAdminClient();

    let cacheQuery = admin.from("match_scores").delete().select("applicant_id");
    if (applicantId) cacheQuery = cacheQuery.eq("applicant_id", applicantId);
    if (jobId) cacheQuery = cacheQuery.eq("job_id", jobId);
    if (olderThanIso) cacheQuery = cacheQuery.lt("computed_at", olderThanIso);

    // Supabase requires at least one filter on DELETE; guard full-table clears
    if (!applicantId && !jobId && !olderThanIso) {
      cacheQuery = cacheQuery.lte("computed_at", new Date().toISOString());
    }

    const { data: deletedRows, error: cacheError } = await cacheQuery;
    if (cacheError) {
      return {
        success: false,
        scoringVersion: CURRENT_MATCH_SCORING_VERSION,
        deletedCacheRows: 0,
        clearedApplicationRows: 0,
        error: cacheError.message,
      };
    }

    let clearedApplicationRows = 0;
    if (clearApplicationScores) {
      let appQuery = admin
        .from("job_applications")
        .update({
          match_score: null,
          technical_alignment: null,
          role_fit: null,
          updated_at: new Date().toISOString(),
        })
        .not("match_score", "is", null)
        .select("id");

      if (applicantId) appQuery = appQuery.eq("applicant_id", applicantId);
      if (jobId) appQuery = appQuery.eq("job_id", jobId);

      const { data: updatedApps, error: appError } = await appQuery;
      if (appError) {
        return {
          success: false,
          scoringVersion: CURRENT_MATCH_SCORING_VERSION,
          deletedCacheRows: deletedRows?.length ?? 0,
          clearedApplicationRows: 0,
          error: appError.message,
        };
      }
      clearedApplicationRows = updatedApps?.length ?? 0;
    }

    return {
      success: true,
      scoringVersion: CURRENT_MATCH_SCORING_VERSION,
      deletedCacheRows: deletedRows?.length ?? 0,
      clearedApplicationRows,
    };
  } catch (err) {
    return {
      success: false,
      scoringVersion: CURRENT_MATCH_SCORING_VERSION,
      deletedCacheRows: 0,
      clearedApplicationRows: 0,
      error: err instanceof Error ? err.message : "Failed to invalidate match scores",
    };
  }
}
