import * as dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import { getAdminClient } from "../lib/supabase/admin";
import {
  parseResumeSections,
  shouldTriggerGeminiFallback,
} from "../lib/matching/resume-structure";
import { structureAndEmbedResume } from "../lib/matching/resume-structure-service";

const BATCH_SIZE = 5;
const BATCH_DELAY_MS = 400;

interface ResumeRow {
  id: string;
  candidate_id: string;
  title: string | null;
  content_text: string | null;
  generated_content: Record<string, unknown> | null;
  input_data: Record<string, unknown> | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isEmptyGeneratedContent(gen: Record<string, unknown> | null | undefined): boolean {
  if (!gen || typeof gen !== "object") return true;
  return Object.keys(gen).length === 0;
}

async function invalidateStaleScoresForApplicants(applicantIds: string[]): Promise<{
  deletedCacheRows: number;
  clearedApplicationRows: number;
}> {
  if (applicantIds.length === 0) {
    return { deletedCacheRows: 0, clearedApplicationRows: 0 };
  }

  const admin = getAdminClient();
  const { data: deletedRows, error: cacheError } = await admin
    .from("match_scores")
    .delete()
    .in("applicant_id", applicantIds)
    .select("applicant_id");

  if (cacheError) {
    console.error("Failed to delete stale match_scores:", cacheError.message);
  }

  const { data: updatedApps, error: appError } = await admin
    .from("job_applications")
    .update({
      match_score: null,
      technical_alignment: null,
      role_fit: null,
      updated_at: new Date().toISOString(),
    })
    .in("applicant_id", applicantIds)
    .not("match_score", "is", null)
    .select("id");

  if (appError) {
    console.error("Failed to clear stale job_applications scores:", appError.message);
  }

  return {
    deletedCacheRows: deletedRows?.length ?? 0,
    clearedApplicationRows: updatedApps?.length ?? 0,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");

  console.log(
    `=== Backfill Resume Structure (${dryRun ? "DRY RUN - no writes" : "LIVE"}) ===`
  );

  const admin = getAdminClient();
  const { data: allResumes, error } = await admin
    .from("resumes")
    .select("id, candidate_id, title, content_text, generated_content, input_data")
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Failed to query resumes:", error.message);
    process.exit(1);
  }

  const rows = (allResumes ?? []) as ResumeRow[];
  const targets = rows.filter(
    (r) => isEmptyGeneratedContent(r.generated_content) && Boolean(r.content_text?.trim())
  );

  console.log(`Total resumes: ${rows.length}`);
  console.log(`Target resumes (empty generated_content with content_text): ${targets.length}`);

  if (targets.length === 0) {
    console.log("Nothing to backfill.");
    return;
  }

  let parserOnlyCount = 0;
  let fallbackCount = 0;
  let cacheHitCount = 0;
  let embeddingUpdatedCount = 0;
  let skippedCount = 0;
  const affectedApplicants = new Set<string>();

  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    const batch = targets.slice(i, i + BATCH_SIZE);

    await Promise.all(
      batch.map(async (row) => {
        if (dryRun) {
          const parsed = parseResumeSections(row.content_text ?? "");
          const needsFallback = shouldTriggerGeminiFallback(parsed);
          if (needsFallback) {
            fallbackCount++;
          } else {
            parserOnlyCount++;
          }
          console.log(
            `[dry-run] ${row.id} (${row.title ?? "untitled"}): fallback=${needsFallback} skills=${parsed.skills.length} exp=${parsed.experience.length} edu=${parsed.education.length}`
          );
          return;
        }

        const result = await structureAndEmbedResume({
          resumeId: row.id,
          candidateId: row.candidate_id,
          supabaseAdmin: admin,
        });

        if (result.skipped) {
          skippedCount++;
          return;
        }

        affectedApplicants.add(row.candidate_id);
        if (result.cacheHit) cacheHitCount++;
        if (result.usedGeminiFallback) {
          fallbackCount++;
        } else {
          parserOnlyCount++;
        }
        if (result.embeddingUpdated) {
          embeddingUpdatedCount++;
        }
      })
    );

    if (i + BATCH_SIZE < targets.length) {
      await sleep(BATCH_DELAY_MS);
    }
  }

  const processed = parserOnlyCount + fallbackCount;
  const fallbackRate = processed > 0 ? ((fallbackCount / processed) * 100).toFixed(1) : "0.0";

  console.log("\n=== Summary ===");
  console.log(`Processed: ${processed} (skipped: ${skippedCount})`);
  console.log(`Parser-only: ${parserOnlyCount}`);
  console.log(`Gemini fallback: ${fallbackCount} (${fallbackRate}% fallback rate)`);
  if (!dryRun) {
    console.log(`Cache hits: ${cacheHitCount}`);
    console.log(`Embeddings regenerated: ${embeddingUpdatedCount}`);
    const invalidated = await invalidateStaleScoresForApplicants(
      Array.from(affectedApplicants)
    );
    console.log(
      `Invalidated stale scores for ${affectedApplicants.size} applicant(s): deleted ${invalidated.deletedCacheRows} match_scores, cleared ${invalidated.clearedApplicationRows} job_applications.`
    );
  } else {
    console.log("Dry run complete: 0 rows written.");
  }
}

main().catch((err) => {
  console.error("backfill-resume-structure failed:", err);
  process.exit(1);
});
