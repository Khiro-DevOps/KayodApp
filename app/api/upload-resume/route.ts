import { createClient } from "@/lib/supabase/server";
import { getResumeBucketName } from "@/lib/supabase/storage";
import { NextResponse, after } from "next/server";
import { extractText } from "unpdf";
import {
  GEMINI_MODEL,
  generateResumeFromDocument,
  OpenRouterError,
  verifyAndRepairGeneratedResume,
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
import { structureAndEmbedResume } from "@/lib/matching/resume-structure-service";
import {
  computeResumeContentHash,
  parseResumeSections,
  stripPiiFromStructuredSections,
} from "@/lib/matching/resume-structure";

function deriveFallbackFirstName(email: string | null | undefined): string {
  const localPart = (email ?? "").split("@")[0]?.trim() ?? "";
  const normalized = localPart.replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim();
  return normalized || "User";
}

function isValidPdfBytes(bytes: Uint8Array | null | undefined): boolean {
  if (!bytes || bytes.length < 5) return false;
  // %PDF- header in ASCII
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const resumeBucketName = getResumeBucketName();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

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

  // 1. Validate File & Mode
  const formData = await request.formData();
  const file = formData.get("file") as File | null;
  const useAiFlag = String(formData.get("use_ai") ?? "false").toLowerCase() === "true";

  if (!file) return NextResponse.json({ error: "No file provided" }, { status: 400 });

  const MAX_RESUME_BYTES = 5 * 1024 * 1024;
  if (file.size <= 0 || file.size > MAX_RESUME_BYTES) {
    return NextResponse.json(
      { error: "Resume file must be between 1 byte and 5 MB." },
      { status: 400 }
    );
  }

  const lowerFileName = file.name.toLowerCase();
  const isPdf = file.type === "application/pdf" || lowerFileName.endsWith(".pdf");
  const isTxt = file.type === "text/plain" || lowerFileName.endsWith(".txt");
  if (!isPdf && !isTxt) {
    return NextResponse.json(
      { error: "Only PDF (.pdf) and plain text (.txt) resume files are allowed." },
      { status: 400 }
    );
  }

  if (!useAiFlag && !isPdf) {
    return NextResponse.json(
      { error: "Direct upload requires a valid PDF (.pdf) file." },
      { status: 400 }
    );
  }

  // 2. Extract raw text from document
  const arrayBuffer = await file.arrayBuffer();
  const uploadBuffer = Buffer.from(arrayBuffer);
  const rawBytes = new Uint8Array(uploadBuffer);

  if (isPdf && !isValidPdfBytes(rawBytes)) {
    return NextResponse.json(
      { error: "Uploaded PDF file appears corrupted or invalid (missing %PDF- header)." },
      { status: 400 }
    );
  }

  let extractedRawText = "";
  if (isPdf) {
    try {
      // Pass a copy so unpdf/pdfjs cannot detach uploadBuffer's underlying ArrayBuffer
      const { text } = await extractText(rawBytes.slice(), { mergePages: true });
      extractedRawText = text;
    } catch {
      return NextResponse.json(
        { error: "Could not read the uploaded PDF file. Please upload a valid PDF." },
        { status: 400 }
      );
    }
  } else {
    extractedRawText = new TextDecoder().decode(uploadBuffer);
  }

  extractedRawText = extractedRawText.trim().slice(0, 50_000);
  if (!extractedRawText) {
    return NextResponse.json(
      { error: "Could not extract text from document" },
      { status: 400 }
    );
  }

  const cleanFileName =
    file.name
      .replace(/\.[^/.]+$/, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^\.+/, "")
      .slice(0, 100) || "uploaded-resume";

  // 3A. Direct Static PDF Upload (Unlimited AI-wise, 0 AI quota consumed)
  if (!useAiFlag) {
    if (!isPdf || !isValidPdfBytes(rawBytes)) {
      return NextResponse.json(
        { error: "Direct upload requires a valid non-empty PDF file." },
        { status: 400 }
      );
    }

    const storagePath = `${user.id}/${Date.now()}_${cleanFileName}.pdf`;

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from(resumeBucketName)
      .upload(storagePath, uploadBuffer, {
        contentType: "application/pdf",
      });

    if (uploadError || !uploadData?.path) {
      console.error("[upload-resume] Static storage upload failed:", uploadError);
      return NextResponse.json(
        { error: uploadError?.message || "Storage upload failed" },
        { status: 500 }
      );
    }

    const {
      data: { publicUrl },
    } = supabase.storage.from(resumeBucketName).getPublicUrl(uploadData.path);

    if (!publicUrl) {
      await supabase.storage.from(resumeBucketName).remove([uploadData.path]);
      return NextResponse.json(
        { error: "Failed to resolve uploaded resume URL" },
        { status: 500 }
      );
    }

    const parsedStaticSections = stripPiiFromStructuredSections(
      parseResumeSections(extractedRawText),
      []
    );
    const staticInputData = {
      source: "static_upload",
      file_name: cleanFileName,
      structured_by: "parser",
      content_hash: computeResumeContentHash(extractedRawText),
    };
    const staticGeneratedContent = {
      summary: parsedStaticSections.professionalSummary,
      experience: parsedStaticSections.experience,
      education: parsedStaticSections.education,
      skills: parsedStaticSections.skills,
      certifications: parsedStaticSections.certifications,
      ai_sections: parsedStaticSections,
    };

    const { data: resume, error: dbError } = await supabase
      .from("resumes")
      .insert({
        candidate_id: user.id,
        title: cleanFileName,
        input_data: staticInputData,
        generated_content: staticGeneratedContent,
        content_text: extractedRawText,
        pdf_url: publicUrl,
        file_path: uploadData.path,
        gemini_model: null,
      })
      .select()
      .single();

    if (dbError) {
      await supabase.storage.from(resumeBucketName).remove([uploadData.path]);
      return NextResponse.json({ error: "Database save failed" }, { status: 500 });
    }

    after(async () => {
      try {
        await structureAndEmbedResume({
          resumeId: resume.id,
          candidateId: user.id,
        });
        await invalidateStaleMatchScores({
          applicantId: user.id,
          clearApplicationScores: true,
        });
      } catch (err) {
        console.error("[upload-resume] Background structuring failed:", err);
      }
    });

    const quota = await getAiResumeQuota(user.id);
    return NextResponse.json({ resume, usedAi: false, aiQuota: quota }, { status: 201 });
  }

  // 3B. AI-Synthesized Document Extraction (Rate-limited + Atomic 1 of 3 AI quota reservation)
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

  const { consumeAiResumeGeneration, refundAiResumeGeneration } = await import("@/lib/resume-quota");
  const reservation = await consumeAiResumeGeneration(user.id);
  if (!reservation.allowed) {
    return NextResponse.json(
      {
        error:
          "You have reached your 3 AI-assisted resume generations limit. Uncheck AI enhancement to upload your static PDF directly without AI.",
        code: "AI_QUOTA_EXCEEDED",
        aiQuota: reservation.quota,
      },
      { status: 429 }
    );
  }

  let aiResult;
  try {
    aiResult = await generateResumeFromDocument(extractedRawText, cleanFileName);
  } catch (err) {
    await refundAiResumeGeneration(user.id);
    console.error("AI Extraction failed:", err);

    if (err instanceof OpenRouterError) {
      if (err.isRateLimited) {
        return NextResponse.json(
          {
            error: err.message,
            code: "RATE_LIMITED",
            retryAfterSeconds: err.retryAfterSeconds || 60,
            details: "The AI service is temporarily overloaded. Please try again shortly.",
          },
          { status: 429 }
        );
      }
      return NextResponse.json(
        {
          error: err.message,
          code: "AI_ERROR",
          details: "The resume parsing service encountered an error. Please try again.",
        },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "AI failed to parse the resume",
        code: "PARSE_ERROR",
        details:
          "Could not extract structured data from your resume. Please ensure the file is readable.",
      },
      { status: 500 }
    );
  }

  const consumed = reservation;

  const { extracted, resume: draftEnhancedData } = aiResult;

  // Anti-fabrication cross-check & single internal auto-repair pass (does NOT consume extra quota)
  const { resume: enhancedData, verification } = await verifyAndRepairGeneratedResume({
    generatedResume: draftEnhancedData,
    sourceResumeText: extractedRawText,
    manualFields: extracted,
    allowAiRepair: true,
  });

  const { data: applicantProfile } = await supabase
    .from("profiles")
    .select("first_name, last_name, email, phone, city, address")
    .eq("id", user.id)
    .maybeSingle();

  const pickNonRedacted = (val: unknown): string => {
    if (typeof val !== "string") return "";
    const trimmed = val.trim();
    return trimmed && !/\[REDACTED_[A-Z_]+\]/.test(trimmed) ? trimmed : "";
  };
  const profileFullName = [applicantProfile?.first_name, applicantProfile?.last_name]
    .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    .join(" ")
    .trim();
  const rawEmailMatch = extractedRawText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ?? "";
  const rawPhoneMatch = extractedRawText.match(/(?:\+?63|0)\s*9\d{2}[\s.-]?\d{3}[\s.-]?\d{4}/)?.[0] ?? "";

  const resolvedFullName =
    pickNonRedacted(extracted.name) ||
    pickNonRedacted(profileFullName) ||
    deriveFallbackFirstName(user.email);
  const resolvedLocation =
    pickNonRedacted(extracted.contact.location) ||
    pickNonRedacted(applicantProfile?.city) ||
    pickNonRedacted(applicantProfile?.address) ||
    "";
  const resolvedEmail =
    pickNonRedacted(extracted.contact.email) ||
    pickNonRedacted(applicantProfile?.email) ||
    pickNonRedacted(rawEmailMatch) ||
    user.email ||
    "";
  const resolvedPhone =
    pickNonRedacted(extracted.contact.phone) ||
    pickNonRedacted(applicantProfile?.phone) ||
    pickNonRedacted(rawPhoneMatch) ||
    "";

  const signatureData = buildKayodSignatureDataFromOutput({
    fullName: resolvedFullName,
    credentialTitle: enhancedData.credentialTitle ?? null,
    location: resolvedLocation,
    email: resolvedEmail,
    phone: resolvedPhone,
    output: enhancedData,
    projects: enhancedData.projects,
  });

  const resumeHTML = generateKayodSignatureHtml(signatureData);
  const pdfBytes = await generateKayodSignaturePdf(signatureData);
  if (!isValidPdfBytes(pdfBytes)) {
    await refundAiResumeGeneration(user.id);
    return NextResponse.json(
      { error: "Generated resume PDF was empty or invalid." },
      { status: 500 }
    );
  }

  const storagePath = `${user.id}/${Date.now()}_${cleanFileName}.pdf`;

  const { data: uploadData, error: uploadError } = await supabase.storage
    .from(resumeBucketName)
    .upload(storagePath, pdfBytes, { contentType: "application/pdf" });

  if (uploadError || !uploadData?.path) {
    await refundAiResumeGeneration(user.id);
    console.error("[upload-resume] AI storage upload failed:", uploadError);
    return NextResponse.json(
      { error: uploadError?.message || "Storage upload failed" },
      { status: 500 }
    );
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from(resumeBucketName).getPublicUrl(uploadData.path);

  if (!publicUrl) {
    await supabase.storage.from(resumeBucketName).remove([uploadData.path]);
    await refundAiResumeGeneration(user.id);
    return NextResponse.json(
      { error: "Failed to resolve uploaded resume URL" },
      { status: 500 }
    );
  }

  const fullTextContent = [
    enhancedData.professionalSummary,
    ...enhancedData.experience.map(
      (e) => `${e.title} | ${e.company} | ${e.dateRange}\n${e.bullets.join("\n")}`
    ),
    enhancedData.skills.join(", "),
    enhancedData.certifications.join(", "),
  ]
    .filter(Boolean)
    .join("\n\n");

  const aiInputData = {
    source: "ai_upload",
    file_name: file.name,
    extracted_raw: extracted,
  };
  const aiGeneratedContent = {
    template: "kayod-signature",
    html: resumeHTML,
    ai_sections: enhancedData,
    verification,
  };
  const aiResumeTitle = `${extracted.name || file.name} - Kayod Resume`;
  const aiEmbeddingVector = await generateDocumentEmbedding(
    buildResumeEmbeddingText({
      title: aiResumeTitle,
      content_text: fullTextContent,
      input_data: aiInputData,
      generated_content: aiGeneratedContent,
    })
  );
  const formattedAiEmbedding = formatPgVector(aiEmbeddingVector);

  const { data: resume, error: dbError } = await supabase
    .from("resumes")
    .insert({
      candidate_id: user.id,
      title: aiResumeTitle,
      input_data: aiInputData,
      generated_content: aiGeneratedContent,
      content_text: fullTextContent,
      pdf_url: publicUrl,
      file_path: uploadData.path,
      gemini_model: GEMINI_MODEL,
      ...(formattedAiEmbedding ? { embedding: formattedAiEmbedding } : {}),
    })
    .select()
    .single();

  if (dbError) {
    await supabase.storage.from(resumeBucketName).remove([uploadData.path]);
    await refundAiResumeGeneration(user.id);
    return NextResponse.json({ error: "Database save failed" }, { status: 500 });
  }

  await invalidateStaleMatchScores({
    applicantId: user.id,
    clearApplicationScores: true,
  });

  return NextResponse.json(
    { resume, usedAi: true, aiQuota: consumed.quota, verification },
    { status: 201 }
  );
}
