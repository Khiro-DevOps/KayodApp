import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { tailorResume } from "@/lib/gemini";
import { consumeAiResumeGeneration, getAiResumeQuota } from "@/lib/resume-quota";
import { invalidateStaleMatchScores } from "@/lib/matching-cache";
import {
  buildResumeEmbeddingText,
  formatPgVector,
  generateDocumentEmbedding,
} from "@/lib/matching/embeddings";
import {
  extractResumeSkillsList,
  normalizeJobSeniorityTier,
} from "@/lib/match-scoring";
import { parseResumeSections } from "@/lib/matching/resume-structure";

export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Verify job seeker role
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profile?.role !== "candidate") {
    return NextResponse.json({ error: "Only job seekers can tailor resumes" }, { status: 403 });
  }

  let body: { resume_id: string; job_listing_id: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { resume_id, job_listing_id } = body;

  if (!resume_id || !job_listing_id) {
    return NextResponse.json(
      { error: "resume_id and job_listing_id are required" },
      { status: 400 }
    );
  }

  // Fetch resume
  const { data: resume } = await supabase
    .from("resumes")
    .select("content_text, title, input_data, generated_content")
    .eq("id", resume_id)
    .eq("candidate_id", user.id)
    .is("deleted_at", null)
    .single();

  if (!resume) {
    return NextResponse.json({ error: "Resume not found" }, { status: 404 });
  }

  if (!resume.content_text) {
    return NextResponse.json(
      { error: "This resume has no text content yet. Upload a text-based resume or generate one first." },
      { status: 400 }
    );
  }

  // Fetch job listing
  const { data: job } = await supabase
    .from("job_postings")
    .select("title, description, requirements, required_skills, min_experience, target_job_level, employment_type")
    .eq("id", job_listing_id)
    .single();

  if (!job) {
    return NextResponse.json({ error: "Job listing not found" }, { status: 404 });
  }

  // Build job description text
  const jobDescription = [
    `Title: ${job.title}`,
    `Description: ${job.description}`,
    job.requirements ? `Requirements: ${job.requirements}` : "",
    job.required_skills?.length ? `Skills: ${job.required_skills.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  // Rate limit + atomic 3-generation AI quota reservation before calling LLM
  const { checkRateLimit } = await import("@/lib/rate-limit");
  const rl = await checkRateLimit({
    scope: "ai:resume",
    identifier: user.id,
    limit: 6,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many AI resume requests. Please wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const { refundAiResumeGeneration } = await import("@/lib/resume-quota");
  const consumed = await consumeAiResumeGeneration(user.id);
  if (!consumed.allowed) {
    return NextResponse.json(
      {
        error:
          "You have reached your 3 AI-assisted resume generations limit. You can still upload your own static PDF resume directly anytime.",
        code: "AI_QUOTA_EXCEEDED",
        aiQuota: consumed.quota,
      },
      { status: 429 }
    );
  }

  try {
    const sourceParsedJson = parseResumeSections(resume.content_text);
    const sourceSkills = extractResumeSkillsList({
      content_text: resume.content_text,
      input_data: (resume.input_data as Record<string, unknown> | null) ?? null,
      generated_content: (resume.generated_content as Record<string, unknown> | null) ?? null,
    });
    const targetSeniorityTier = normalizeJobSeniorityTier(
      job,
      typeof job.min_experience === "number" ? job.min_experience : 0
    );

    const { tailoredResume, keywords, missingSkills, mergedSkills } = await tailorResume(
      resume.content_text,
      jobDescription,
      {
        targetSeniorityTier,
        sourceSkills,
        sourceParsedJson,
      }
    );

    // Determine the next version number for this resume
    const { data: lastVersion, error: versionError } = await supabase
      .from("resume_versions")
      .select("version_number")
      .eq("resume_id", resume_id)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (versionError) {
      return NextResponse.json(
        { error: "Failed to determine version number" },
        { status: 500 }
      );
    }

    const nextVersionNumber = (lastVersion?.version_number ?? 0) + 1;

    // Save tailored resume as a new version row
    const { data: saved, error: dbError } = await supabase
      .from("resume_versions")
      .insert({
        resume_id,
        version_number: nextVersionNumber,
        change_source: "tailor",
        job_listing_id,
        content_text: tailoredResume,
        generated_content: { keywords, missingSkills },
        created_by: user.id,
      })
      .select()
      .single();

    if (dbError) {
      return NextResponse.json(
        { error: `Failed to save tailored resume: ${dbError.message}` },
        { status: 500 }
      );
    }

    // Refresh parent resume embedding so subsequent match reads reflect tailored content
    const tailoredParsed = parseResumeSections(tailoredResume);
    const tailoredEmbeddingVector = await generateDocumentEmbedding(
      buildResumeEmbeddingText({
        title: resume.title,
        content_text: tailoredResume,
        generated_content: {
          ai_sections: {
            ...tailoredParsed,
            skills: mergedSkills.length > 0 ? mergedSkills : tailoredParsed.skills,
          },
        },
      })
    );
    const formattedTailoredEmbedding = formatPgVector(tailoredEmbeddingVector);
    if (formattedTailoredEmbedding) {
      await supabase
        .from("resumes")
        .update({
          embedding: formattedTailoredEmbedding,
          updated_at: new Date().toISOString(),
        })
        .eq("id", resume_id)
        .eq("candidate_id", user.id);
    }

    await invalidateStaleMatchScores({
      applicantId: user.id,
      jobId: job_listing_id,
      clearApplicationScores: true,
    });

    return NextResponse.json(
      {
        tailored_resume: {
          id: saved.id,
          tailored_text: saved.content_text,
          keywords,
          missingSkills,
          created_at: saved.created_at,
        },
        aiQuota: consumed.quota,
      },
      { status: 201 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "AI processing failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}