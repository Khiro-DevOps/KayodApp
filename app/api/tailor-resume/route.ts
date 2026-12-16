import { createClient } from "@/lib/supabase/server";
import { getResumeBucketName } from "@/lib/supabase/storage";
import { NextResponse } from "next/server";
import { tailorResume, type ApplicantContactInfo } from "@/lib/gemini";
import { consumeAiResumeGeneration } from "@/lib/resume-quota";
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
import {
  buildKayodSignatureDataFromOutput,
  generateKayodSignatureHtml,
  generateKayodSignaturePdf,
} from "@/lib/kayod-resume-pdf";

function pickNonRedacted(val: unknown): string {
  if (typeof val !== "string") return "";
  const trimmed = val.trim();
  if (!trimmed || /\[REDACTED_[A-Z_]+\]/.test(trimmed)) return "";
  return trimmed;
}

function resolveApplicantContact(params: {
  profile: {
    first_name?: string | null;
    last_name?: string | null;
    email?: string | null;
    phone?: string | null;
    city?: string | null;
    address?: string | null;
  } | null;
  userEmail?: string | null;
  inputData?: Record<string, unknown> | null;
  contentText?: string | null;
}): Required<{ [K in keyof ApplicantContactInfo]: string }> {
  const inp = params.inputData ?? {};
  const pi = (inp.personal_info ?? {}) as Record<string, unknown>;
  const ext = (inp.extracted_raw ?? {}) as Record<string, unknown>;
  const extContact = (ext.contact ?? {}) as Record<string, unknown>;

  const profileName = [params.profile?.first_name, params.profile?.last_name]
    .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    .join(" ")
    .trim();

  const rawText = params.contentText ?? "";
  const emailFromText =
    rawText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ?? "";
  const phoneFromText =
    rawText.match(/(?:\+?63|0)\s*9\d{2}[\s.-]?\d{3}[\s.-]?\d{4}/)?.[0] ?? "";

  return {
    fullName:
      pickNonRedacted(profileName) ||
      pickNonRedacted(pi.full_name) ||
      pickNonRedacted(pi.fullName) ||
      pickNonRedacted(ext.name) ||
      "Applicant",
    email:
      pickNonRedacted(params.profile?.email) ||
      pickNonRedacted(pi.email) ||
      pickNonRedacted(extContact.email) ||
      pickNonRedacted(emailFromText) ||
      pickNonRedacted(params.userEmail) ||
      "",
    phone:
      pickNonRedacted(params.profile?.phone) ||
      pickNonRedacted(pi.phone) ||
      pickNonRedacted(extContact.phone) ||
      pickNonRedacted(phoneFromText) ||
      "",
    location:
      pickNonRedacted(params.profile?.city) ||
      pickNonRedacted(params.profile?.address) ||
      pickNonRedacted(pi.location) ||
      pickNonRedacted(extContact.location) ||
      "",
  };
}

export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Verify job seeker role & load real contact info for PII re-hydration
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, first_name, last_name, email, phone, city, address")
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
    const resumeInputData = (resume.input_data as Record<string, unknown> | null) ?? null;
    const contact = resolveApplicantContact({
      profile,
      userEmail: user.email,
      inputData: resumeInputData,
      contentText: resume.content_text,
    });

    const sourceParsedJson = parseResumeSections(resume.content_text);
    const sourceSkills = extractResumeSkillsList({
      content_text: resume.content_text,
      input_data: resumeInputData,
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
        contact,
      }
    );

    const tailoredParsed = parseResumeSections(tailoredResume);
    const finalSkills = mergedSkills.length > 0 ? mergedSkills : tailoredParsed.skills;
    const finalAiSections = {
      ...tailoredParsed,
      skills: finalSkills,
    };

    const signatureData = buildKayodSignatureDataFromOutput({
      fullName: contact.fullName,
      credentialTitle:
        typeof resumeInputData?.credentialTitle === "string"
          ? resumeInputData.credentialTitle
          : null,
      location: contact.location,
      email: contact.email,
      phone: contact.phone,
      output: {
        professionalSummary: tailoredParsed.professionalSummary,
        experience: tailoredParsed.experience,
        projects: tailoredParsed.projects,
        education: tailoredParsed.education,
        skills: finalSkills,
        certifications: tailoredParsed.certifications,
        atsScore: null,
        matchedKeywords: keywords,
      },
    });

    const resumeHTML = generateKayodSignatureHtml(signatureData);
    const pdfBytes = await generateKayodSignaturePdf(signatureData);

    const resumeBucketName = getResumeBucketName();
    const safeTitle = (resume.title || "tailored-resume")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .slice(0, 80);
    const storagePath = `${user.id}/${Date.now()}_${safeTitle}_tailored.pdf`;

    let publicUrl: string | null = null;
    let uploadedPath: string | null = null;
    const { data: uploadData, error: uploadError } = await supabase.storage
      .from(resumeBucketName)
      .upload(storagePath, pdfBytes, { contentType: "application/pdf", upsert: false });

    if (!uploadError && uploadData?.path) {
      uploadedPath = uploadData.path;
      publicUrl = supabase.storage.from(resumeBucketName).getPublicUrl(uploadData.path).data.publicUrl;
    }

    const generatedContentPayload = {
      template: "kayod-signature",
      html: resumeHTML,
      ai_sections: finalAiSections,
      keywords,
      missingSkills,
    };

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
        generated_content: generatedContentPayload,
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

    // Refresh parent resume content, styled HTML/PDF, and embedding so /applicant/resume & match reads reflect tailored output
    const tailoredEmbeddingVector = await generateDocumentEmbedding(
      buildResumeEmbeddingText({
        title: resume.title,
        content_text: tailoredResume,
        generated_content: generatedContentPayload,
      })
    );
    const formattedTailoredEmbedding = formatPgVector(tailoredEmbeddingVector);
    await supabase
      .from("resumes")
      .update({
        content_text: tailoredResume,
        generated_content: generatedContentPayload,
        ...(publicUrl ? { pdf_url: publicUrl } : {}),
        ...(uploadedPath ? { file_path: uploadedPath } : {}),
        ...(formattedTailoredEmbedding ? { embedding: formattedTailoredEmbedding } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", resume_id)
      .eq("candidate_id", user.id);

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