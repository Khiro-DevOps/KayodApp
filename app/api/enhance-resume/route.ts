import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  formatResumeSectionsToFields,
  generateResumeSectionsWithFallback,
  verifyAndRepairGeneratedResume,
  type GroundedExperienceEntry,
} from "@/lib/gemini";
import { consumeAiResumeGeneration, getAiResumeQuota } from "@/lib/resume-quota";

interface EnhanceResumeBody {
  fullName?: string;
  credentialTitle?: string;
  email?: string;
  phone?: string;
  location?: string;
  summary?: string;
  experience?: string;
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
  education?: string;
  skills?: string;
  certifications?: string;
  sourceResumeText?: string;
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await request.json()) as EnhanceResumeBody;
    const summary = (body.summary ?? "").trim();
    const experience = (body.experience ?? "").trim();
    const education = (body.education ?? "").trim();
    const skills = (body.skills ?? "").trim();
    const certifications = (body.certifications ?? "").trim();
    const academicAchievements = (body.academicAchievements ?? "").trim();

    const hasStructuredExp =
      Array.isArray(body.experienceEntries) &&
      body.experienceEntries.some((e) => e.title?.trim() || e.company?.trim() || e.duties?.trim());
    const hasFreshGrad =
      Boolean(body.isFreshGraduate) &&
      Boolean(
        academicAchievements ||
          body.capstone?.title?.trim() ||
          body.capstone?.deliverables?.trim() ||
          body.ojt?.company?.trim() ||
          body.ojt?.tasks?.trim()
      );

    if (
      !summary &&
      !experience &&
      !hasStructuredExp &&
      !hasFreshGrad &&
      !education &&
      !skills &&
      !certifications
    ) {
      return NextResponse.json(
        { error: "Enter at least one resume section to polish with Kayod AI." },
        { status: 400 }
      );
    }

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

    let draftSections, model, usedFallback;
    try {
      ({ sections: draftSections, model, usedFallback } =
        await generateResumeSectionsWithFallback({
          fullName: (body.fullName ?? "").trim().slice(0, 120) || "Candidate",
          credentialTitle: body.credentialTitle?.trim().slice(0, 150),
          email: (body.email ?? "").trim().slice(0, 254) || user.email || "",
          phone: (body.phone ?? "").trim().slice(0, 30),
          location: (body.location ?? "").trim().slice(0, 150),
          summary: (summary || "Dedicated professional seeking to contribute skills and experience.").slice(0, 4000),
          experience: experience.slice(0, 12000),
          experienceEntries: Array.isArray(body.experienceEntries) ? body.experienceEntries.slice(0, 20) : undefined,
          isFreshGraduate: body.isFreshGraduate,
          academicAchievements: academicAchievements?.slice(0, 4000) || undefined,
          capstone: body.capstone,
          ojt: body.ojt,
          education: education.slice(0, 4000),
          skills: skills.slice(0, 3000),
          certifications: certifications?.slice(0, 3000) || undefined,
        }));
    } catch (genErr) {
      await refundAiResumeGeneration(user.id);
      throw genErr;
    }

    // Anti-fabrication cross-check & single internal auto-repair pass (does NOT consume extra quota)
    const { resume: sections, verification } = await verifyAndRepairGeneratedResume({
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

    const formatted = formatResumeSectionsToFields(sections);

    return NextResponse.json({
      summary: summary || !usedFallback ? formatted.summary : "",
      experience: experience || hasStructuredExp || hasFreshGrad ? formatted.experience : "",
      experienceEntries: sections.experience,
      education: education ? formatted.education : "",
      skills: skills ? formatted.skills : "",
      certifications: certifications ? formatted.certifications : "",
      usedAi: !usedFallback,
      model,
      aiQuota: updatedQuota,
      verification,
    });
  } catch (error) {
    console.error("Error in enhance-resume API:", error);
    return NextResponse.json(
      { error: "Failed to polish resume fields" },
      { status: 500 }
    );
  }
}
