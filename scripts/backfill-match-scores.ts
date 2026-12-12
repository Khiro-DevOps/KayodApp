import * as dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import { getAdminClient } from "../lib/supabase/admin";
import { computeAndStoreMatchScore } from "../lib/compute-match-score";
import {
  buildJobEmbeddingText,
  buildResumeEmbeddingText,
  formatPgVector,
  generateDocumentEmbedding,
  type JobEmbeddingSource,
} from "../lib/matching/embeddings";
import type { CanonicalResumeInput } from "../lib/match-scoring";

type ApplicationRow = {
  id: string;
  applicant_id: string;
  job_id: string;
  match_score: number | null;
};

type JobBackfillRow = JobEmbeddingSource & {
  id: string;
  embedding?: unknown;
};

type ResumeBackfillRow = CanonicalResumeInput & {
  id: string;
  embedding?: unknown;
};

const EMBED_BATCH_SIZE = 5;
const EMBED_BATCH_DELAY_MS = 600;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function backfillJobEmbeddings(reembedAll: boolean): Promise<number> {
  const admin = getAdminClient();
  let query = admin
    .from("job_postings")
    .select(
      "id, title, description, requirements, responsibilities, required_skills, industry, job_category, target_job_level, departments(name)"
    )
    .order("created_at", { ascending: true });

  if (!reembedAll) {
    query = query.is("embedding", null);
  }

  const { data: jobs, error } = await query;
  if (error) throw error;

  const rows = (jobs ?? []) as JobBackfillRow[];
  if (rows.length === 0) {
    console.log("All job_postings already have embeddings.");
    return 0;
  }

  console.log(`Generating embeddings for ${rows.length} job posting(s)...`);
  let updated = 0;

  for (let i = 0; i < rows.length; i += EMBED_BATCH_SIZE) {
    const batch = rows.slice(i, i + EMBED_BATCH_SIZE);
    await Promise.all(
      batch.map(async (job) => {
        const text = buildJobEmbeddingText(job);
        if (!text) return;
        const vec = await generateDocumentEmbedding(text);
        const formatted = formatPgVector(vec);
        if (!formatted) return;

        const { error: updateErr } = await admin
          .from("job_postings")
          .update({ embedding: formatted })
          .eq("id", job.id);

        if (updateErr) {
          console.error(`✗ job ${job.id}: ${updateErr.message}`);
        } else {
          updated++;
        }
      })
    );

    if (i + EMBED_BATCH_SIZE < rows.length) {
      await sleep(EMBED_BATCH_DELAY_MS);
    }
  }

  console.log(`Updated embeddings for ${updated}/${rows.length} job posting(s).`);
  return updated;
}

async function backfillResumeEmbeddings(reembedAll: boolean): Promise<number> {
  const admin = getAdminClient();
  let query = admin
    .from("resumes")
    .select("id, candidate_id, title, content_text, input_data, generated_content")
    .order("created_at", { ascending: true });

  if (!reembedAll) {
    query = query.is("embedding", null);
  }

  const { data: resumes, error } = await query;
  if (error) throw error;

  const rows = (resumes ?? []) as ResumeBackfillRow[];
  if (rows.length === 0) {
    console.log("All resumes already have embeddings.");
    return 0;
  }

  console.log(`Generating embeddings for ${rows.length} resume(s)...`);
  let updated = 0;

  for (let i = 0; i < rows.length; i += EMBED_BATCH_SIZE) {
    const batch = rows.slice(i, i + EMBED_BATCH_SIZE);
    await Promise.all(
      batch.map(async (resume) => {
        const text = buildResumeEmbeddingText(resume);
        if (!text) return;
        const vec = await generateDocumentEmbedding(text);
        const formatted = formatPgVector(vec);
        if (!formatted) return;

        const { error: updateErr } = await admin
          .from("resumes")
          .update({ embedding: formatted })
          .eq("id", resume.id);

        if (updateErr) {
          console.error(`✗ resume ${resume.id}: ${updateErr.message}`);
        } else {
          updated++;
        }
      })
    );

    if (i + EMBED_BATCH_SIZE < rows.length) {
      await sleep(EMBED_BATCH_DELAY_MS);
    }
  }

  console.log(`Updated embeddings for ${updated}/${rows.length} resume(s).`);
  return updated;
}

async function main() {
  const force = process.argv.includes("--force");
  const reembedAll = process.argv.includes("--reembed");
  const admin = getAdminClient();

  // 1. Backfill missing 768-dim pgvector embeddings on jobs and resumes
  const jobsEmbedded = await backfillJobEmbeddings(reembedAll);
  const resumesEmbedded = await backfillResumeEmbeddings(reembedAll);
  const embeddingsChanged = jobsEmbedded > 0 || resumesEmbedded > 0;

  // 2. Invalidate stale cached match_scores if forcing or if new embeddings were written
  if (force || embeddingsChanged) {
    const { error: clearErr } = await admin
      .from("match_scores")
      .delete()
      .lte("computed_at", new Date().toISOString());
    if (clearErr) {
      console.warn("Warning clearing match_scores cache:", clearErr.message);
    } else {
      console.log("Cleared stale match_scores cache rows.");
    }
  }

  // 3. Recompute job_applications.match_score and repopulate match_scores
  const { data: applications, error: applicationsError } = await admin
    .from("job_applications")
    .select("id, applicant_id, job_id, match_score")
    .order("id", { ascending: true });

  if (applicationsError) {
    throw applicationsError;
  }

  if (!applications?.length) {
    console.log("No applications found.");
    return;
  }

  const applicationRows = (applications ?? []) as ApplicationRow[];
  const shouldForceRecompute = force || embeddingsChanged;

  const appIdsToProcess = shouldForceRecompute
    ? applicationRows.map((application) => application.id)
    : applicationRows
        .filter((application) => !application.match_score || application.match_score === 0)
        .map((application) => application.id);

  if (!appIdsToProcess.length) {
    console.log(
      shouldForceRecompute
        ? "No applications to recompute."
        : "All applications already have match_scores rows."
    );
    return;
  }

  console.log(
    `Processing ${appIdsToProcess.length} application(s)${shouldForceRecompute ? " with force" : ""}...`
  );

  let successCount = 0;
  let failureCount = 0;

  for (const applicationId of appIdsToProcess) {
    const result = await computeAndStoreMatchScore(applicationId, shouldForceRecompute);

    if (result.success) {
      successCount++;
      console.log(`✓ ${applicationId} -> ${result.score ?? "ok"}`);
    } else {
      failureCount++;
      console.error(`✗ ${applicationId} -> ${result.error ?? "failed"}`);
    }
  }

  console.log(`Done. Success: ${successCount}, Failed: ${failureCount}`);

  if (failureCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
