import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { getResumeBucketName } from "@/lib/supabase/storage";
import { NextResponse } from "next/server";
import {
  generateResumeSectionsWithFallback,
  verifyAndRepairGeneratedResume,
  type GroundedExperienceEntry,
  type ResumeOutput,
} from "@/lib/gemini";
import {
  buildKayodSignatureDataFromOutput,
  generateKayodSignatureHtml,
  generateKayodSignaturePdf,
} from "@/lib/kayod-resume-pdf";
import { consumeAiResumeGeneration, getAiResumeQuota } from "@/lib/resume-quota";
import { invalidateStaleMatchScores } from "@/lib/matching-cache";
import {
  buildResumeEmbeddingText,
  formatPgVector,
  generateDocumentEmbedding,
} from "@/lib/matching/embeddings";

interface ResumeInput {
  resumeName: string;
  fullName: string;
  credentialTitle?: string;
  email: string;
  phone: string;
  location: string;
  summary: string;
  experience: string;
  experienceEntries?: GroundedExperienceEntry[];
  isFreshGraduate?: boolean;
  academicAchievements?: string;
  capstone?: {
    title?: string;
    role?: string;
    deliverables?: string;
  };
  ojt?: {
    company?: string;
    role?: string;
    dateRange?: string;
    tasks?: string;
  };
  education: string;
  skills: string;
  certifications?: string;
  sourceResumeText?: string;
}

function deriveFallbackFirstName(email: string | null | undefined): string {
  const localPart = (email ?? "").split("@")[0]?.trim() ?? "";
  const normalized = localPart.replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim();
  return normalized || "User";
}

function normalizeFileName(input: string) {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function generateATSFriendlyResumeFromAi(data: ResumeInput, generated: ResumeOutput) {
  const expText = generated.experience
    .map(
      (e) =>
        `${e.title.toUpperCase()} | ${e.company} | ${e.dateRange}\n${e.bullets.map((b) => `• ${b}`).join("\n")}`
    )
    .join("\n\n");

  const eduText = generated.education
    .map(
      (e) =>
        `${e.degree} — ${e.institution} (${e.graduationYear})${e.honors ? ` | ${e.honors}` : ""}`
    )
    .join("\n\n");

  const achievementsText =
    generated.academicAchievements && generated.academicAchievements.length > 0
      ? `\nACADEMIC ACHIEVEMENTS\n${generated.academicAchievements.join(" | ")}`
      : "";

  return `
${data.fullName.toUpperCase()}
${data.credentialTitle ? `${data.credentialTitle}\n` : ""}${data.location} | ${data.email} | ${data.phone}

PROFESSIONAL SUMMARY
${generated.professionalSummary}

WORK EXPERIENCES
${expText}

SKILLS
${generated.skills.join(" | ")}
${generated.certifications.length > 0 ? `\nCERTIFICATIONS & ELIGIBILITY\n${generated.certifications.join(" | ")}` : ""}

EDUCATION
${eduText}${achievementsText}
`.trim();
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const resumeBucketName = getResumeBucketName();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: profileRow, error: profileLookupError } = await supabase
      .from("profiles")
      .select("id")
      .eq("id", user.id)
      .maybeSingle();

    if (profileLookupError) {
      return NextResponse.json(
        { error: `Profile lookup failed: ${profileLookupError.message}` },
        { status: 500 }
      );
    }

    if (!profileRow) {
      const adminClient = getAdminClient();
      const { error: ensureProfileError } = await adminClient.from("profiles").upsert(
        {
          id: user.id,
          email: user.email ?? "",
          first_name: deriveFallbackFirstName(user.email),
          last_name: "",
          phone: "",
          role: "candidate",
        },
        { onConflict: "id" }
      );

      if (ensureProfileError) {
        return NextResponse.json(
          {
            error: `Profile missing and auto-create failed: ${ensureProfileError.message}`,
            user_id: user.id,
          },
          { status: 500 }
        );
      }
    }

    const body = (await request.json()) as ResumeInput;

    const hasStructuredExp =
      Array.isArray(body.experienceEntries) &&
      body.experienceEntries.some(
        (e) => e.title?.trim() || e.company?.trim() || e.duties?.trim()
      );
    const hasFreshGradGrounding =
      Boolean(body.isFreshGraduate) &&
      Boolean(
        body.academicAchievements?.trim() ||
          body.capstone?.title?.trim() ||
          body.capstone?.deliverables?.trim() ||
          body.ojt?.company?.trim() ||
          body.ojt?.tasks?.trim()
      );

    if (
      !body.resumeName ||
      !body.fullName ||
      !body.email ||
      !body.phone ||
      !body.location ||
      !body.summary ||
      (!body.experience?.trim() && !hasStructuredExp && !hasFreshGradGrounding) ||
      !body.education ||
      !body.skills
    ) {
      return NextResponse.json(
        {
          error:
            "Missing required fields. Provide role title, company, date range, and duties (or fresh-graduate OJT/capstone/achievements).",
        },
        { status: 400 }
      );
    }

    const { count: existingResumeCount, error: countError } = await supabase
      .from("resumes")
      .select("id", { count: "exact", head: true })
      .eq("candidate_id", user.id)
      .is("deleted_at", null);

    if (countError) {
      return NextResponse.json(
        { error: "Failed to verify existing resume count" },
        { status: 500 }
      );
    }

    if ((existingResumeCount ?? 0) >= 3) {
      return NextResponse.json(
        { error: "Maximum of 3 resumes reached. Delete an existing resume first." },
        { status: 400 }
      );
    }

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
    const reservation = await consumeAiResumeGeneration(user.id);
    if (!reservation.allowed) {
      return NextResponse.json(
        {
          error:
            "You have reached your 3 AI-assisted resume generations limit. You can still upload your own static PDF resume directly anytime.",
          code: "AI_QUOTA_EXCEEDED",
          aiQuota: reservation.quota,
        },
        { status: 429 }
      );
    }

    let draftSections, usedModel, usedFallback;
    try {
      ({ sections: draftSections, model: usedModel, usedFallback } =
        await generateResumeSectionsWithFallback(body));
    } catch (genErr) {
      await refundAiResumeGeneration(user.id);
      throw genErr;
    }

    // Anti-fabrication cross-check & single internal auto-repair pass (does NOT consume extra quota)
    const { resume: aiGeneratedSections, verification } =
      await verifyAndRepairGeneratedResume({
        generatedResume: draftSections,
        sourceResumeText: body.sourceResumeText ?? null,
        manualFields: body,
        allowAiRepair: !usedFallback,
      });

    let updatedQuota = reservation.quota;
    if (usedFallback) {
      await refundAiResumeGeneration(user.id);
      updatedQuota = await getAiResumeQuota(user.id);
    }

    const atsResumeText = generateATSFriendlyResumeFromAi(body, aiGeneratedSections);

    const academicAchievementsList = body.academicAchievements
      ? body.academicAchievements
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : aiGeneratedSections.academicAchievements ?? [];

    const signatureData = buildKayodSignatureDataFromOutput({
      fullName: body.fullName,
      credentialTitle: body.credentialTitle?.trim() || aiGeneratedSections.credentialTitle || null,
      location: body.location,
      email: body.email,
      phone: body.phone,
      output: aiGeneratedSections,
      academicAchievements: academicAchievementsList,
    });

    // Clean HTML for in-app preview (zero watermark)
    const resumeHTML = generateKayodSignatureHtml(signatureData);
    const previewUrl = `data:text/html;charset=utf-8,${encodeURIComponent(resumeHTML)}`;

    // Clean PDF stored in Supabase; download endpoint stamps the download-only watermark
    const pdfBytes = await generateKayodSignaturePdf(signatureData);

    const resumeData = {
      source: "kayod_ai_builder",
      credentialTitle: body.credentialTitle?.trim() || null,
      isFreshGraduate: Boolean(body.isFreshGraduate),
      academicAchievements: body.academicAchievements?.trim() || null,
      capstone: body.capstone ?? null,
      ojt: body.ojt ?? null,
      experienceEntries: body.experienceEntries ?? null,
      personal_info: {
        full_name: body.fullName,
        email: body.email,
        phone: body.phone,
        location: body.location,
      },
      summary: aiGeneratedSections.professionalSummary,
      experience: aiGeneratedSections.experience,
      education: aiGeneratedSections.education,
      skills: aiGeneratedSections.skills,
      certifications: aiGeneratedSections.certifications,
    };

    const safeTitle = normalizeFileName(body.resumeName || body.fullName || "resume");
    const storagePath = `${user.id}/${Date.now()}_${safeTitle}.pdf`;

    const { error: uploadError } = await supabase.storage
      .from(resumeBucketName)
      .upload(storagePath, pdfBytes, {
        contentType: "application/pdf",
        upsert: false,
      });

    if (uploadError) {
      return NextResponse.json(
        { error: `Failed to upload generated PDF: ${uploadError.message}` },
        { status: 500 }
      );
    }

    const {
      data: { publicUrl },
    } = supabase.storage.from(resumeBucketName).getPublicUrl(storagePath);

    const generatedContentPayload = {
      template: "kayod-signature",
      ats_text: atsResumeText,
      html: resumeHTML,
      ai_sections: aiGeneratedSections,
      verification,
    };

    const resumeEmbeddingVector = await generateDocumentEmbedding(
      buildResumeEmbeddingText({
        title: body.resumeName,
        content_text: atsResumeText,
        input_data: resumeData,
        generated_content: generatedContentPayload,
      })
    );
    const formattedResumeEmbedding = formatPgVector(resumeEmbeddingVector);

    const { error, data } = await supabase
      .from("resumes")
      .insert({
        candidate_id: user.id,
        title: body.resumeName,
        input_data: resumeData,
        generated_content: generatedContentPayload,
        content_text: atsResumeText,
        pdf_url: publicUrl,
        file_path: storagePath,
        gemini_model: usedModel,
        ...(formattedResumeEmbedding ? { embedding: formattedResumeEmbedding } : {}),
      })
      .select();

    if (error) {
      console.error("Error creating resume:", error);
      return NextResponse.json({ error: "Failed to create resume" }, { status: 500 });
    }

    await invalidateStaleMatchScores({
      applicantId: user.id,
      clearApplicationScores: true,
    });

    const { data: signedData } = await supabase.storage
      .from(resumeBucketName)
      .createSignedUrl(storagePath, 3600);

    return NextResponse.json({
      success: true,
      resume: data?.[0],
      previewUrl,
      pdfUrl: signedData?.signedUrl ?? null,
      aiQuota: updatedQuota,
      verification,
    });
  } catch (error) {
    console.error("Error in create-resume API:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
