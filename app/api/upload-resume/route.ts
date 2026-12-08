import { createClient } from "@/lib/supabase/server";
import { getResumeBucketName } from "@/lib/supabase/storage";
import { NextResponse } from "next/server";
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

function deriveFallbackFirstName(email: string | null | undefined): string {
  const localPart = (email ?? "").split("@")[0]?.trim() ?? "";
  const normalized = localPart.replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim();
  return normalized || "User";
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
    .eq("candidate_id", user.id);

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

  // 2. Extract raw text from document
  const arrayBuffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(arrayBuffer);
  let extractedRawText = "";
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    const { text } = await extractText(rawBytes, { mergePages: true });
    extractedRawText = text;
  } else {
    extractedRawText = await file.text();
  }

  if (!extractedRawText.trim()) {
    return NextResponse.json(
      { error: "Could not extract text from document" },
      { status: 400 }
    );
  }

  // 3A. Direct Static PDF Upload (Unlimited AI-wise, 0 AI quota consumed)
  if (!useAiFlag) {
    const cleanFileName = file.name.replace(/\.[^/.]+$/, "") || "uploaded-resume";
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    const storagePath = `${user.id}/${Date.now()}_${cleanFileName}.${isPdf ? "pdf" : "txt"}`;

    const { error: uploadError } = await supabase.storage
      .from(resumeBucketName)
      .upload(storagePath, rawBytes, {
        contentType: isPdf ? "application/pdf" : file.type || "text/plain",
      });

    if (uploadError) {
      return NextResponse.json({ error: "Storage upload failed" }, { status: 500 });
    }

    const {
      data: { publicUrl },
    } = supabase.storage.from(resumeBucketName).getPublicUrl(storagePath);

    const { data: resume, error: dbError } = await supabase
      .from("resumes")
      .insert({
        candidate_id: user.id,
        title: cleanFileName,
        input_data: {
          source: "static_upload",
          file_name: file.name,
        },
        generated_content: {},
        content_text: extractedRawText.trim(),
        pdf_url: publicUrl,
        gemini_model: null,
      })
      .select()
      .single();

    if (dbError) {
      return NextResponse.json({ error: "Database save failed" }, { status: 500 });
    }

    await invalidateStaleMatchScores({
      applicantId: user.id,
      clearApplicationScores: true,
    });

    const quota = await getAiResumeQuota(user.id);
    return NextResponse.json({ resume, usedAi: false, aiQuota: quota }, { status: 201 });
  }

  // 3B. AI-Synthesized Document Extraction (Consumes 1 of 3 AI generations)
  const preQuota = await getAiResumeQuota(user.id);
  if (preQuota.exhausted) {
    return NextResponse.json(
      {
        error:
          "You have reached your 3 AI-assisted resume generations limit. Uncheck AI enhancement to upload your static PDF directly without AI.",
        code: "AI_QUOTA_EXCEEDED",
        aiQuota: preQuota,
      },
      { status: 429 }
    );
  }

  let aiResult;
  try {
    aiResult = await generateResumeFromDocument(extractedRawText, file.name);
  } catch (err) {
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

  const consumed = await consumeAiResumeGeneration(user.id);
  if (!consumed.allowed) {
    return NextResponse.json(
      {
        error:
          "You have reached your 3 AI-assisted resume generations limit. Upload your static PDF directly without AI.",
        code: "AI_QUOTA_EXCEEDED",
        aiQuota: consumed.quota,
      },
      { status: 429 }
    );
  }

  const { extracted, resume: draftEnhancedData } = aiResult;

  // Anti-fabrication cross-check & single internal auto-repair pass (does NOT consume extra quota)
  const { resume: enhancedData, verification } = await verifyAndRepairGeneratedResume({
    generatedResume: draftEnhancedData,
    sourceResumeText: extractedRawText,
    manualFields: extracted,
    allowAiRepair: true,
  });

  const signatureData = buildKayodSignatureDataFromOutput({
    fullName: extracted.name || deriveFallbackFirstName(user.email),
    credentialTitle: enhancedData.credentialTitle ?? null,
    location: extracted.contact.location || "",
    email: extracted.contact.email || user.email || "",
    phone: extracted.contact.phone || "",
    output: enhancedData,
  });

  const resumeHTML = generateKayodSignatureHtml(signatureData);
  const pdfBytes = await generateKayodSignaturePdf(signatureData);
  const storagePath = `${user.id}/${Date.now()}_${file.name.replace(/\.[^/.]+$/, "")}.pdf`;

  const { error: uploadError } = await supabase.storage
    .from(resumeBucketName)
    .upload(storagePath, pdfBytes, { contentType: "application/pdf" });

  if (uploadError) {
    return NextResponse.json({ error: "Storage upload failed" }, { status: 500 });
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from(resumeBucketName).getPublicUrl(storagePath);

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

  const { data: resume, error: dbError } = await supabase
    .from("resumes")
    .insert({
      candidate_id: user.id,
      title: `${extracted.name || file.name} - Kayod Resume`,
      input_data: {
        source: "ai_upload",
        file_name: file.name,
        extracted_raw: extracted,
      },
      generated_content: {
        template: "kayod-signature",
        html: resumeHTML,
        ai_sections: enhancedData,
        verification,
      },
      content_text: fullTextContent,
      pdf_url: publicUrl,
      gemini_model: GEMINI_MODEL,
    })
    .select()
    .single();

  if (dbError) {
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
