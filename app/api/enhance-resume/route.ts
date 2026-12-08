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

    const preQuota = await getAiResumeQuota(user.id);
    if (preQuota.exhausted) {
      return NextResponse.json(
        {
          error:
            "You have reached your 3 AI-assisted resume generations limit. You can still upload your own static PDF resume directly anytime.",
          code: "AI_QUOTA_EXCEEDED",
          aiQuota: preQuota,
        },
        { status: 429 }
      );
    }

    const { sections: draftSections, model, usedFallback } =
      await generateResumeSectionsWithFallback({
        fullName: (body.fullName ?? "").trim() || "Candidate",
        credentialTitle: body.credentialTitle?.trim(),
        email: (body.email ?? "").trim() || user.email || "",
        phone: (body.phone ?? "").trim(),
        location: (body.location ?? "").trim(),
        summary: summary || "Dedicated professional seeking to contribute skills and experience.",
        experience,
        experienceEntries: body.experienceEntries,
        isFreshGraduate: body.isFreshGraduate,
        academicAchievements: academicAchievements || undefined,
        capstone: body.capstone,
        ojt: body.ojt,
        education,
        skills,
        certifications: certifications || undefined,
      });

    // Anti-fabrication cross-check & single internal auto-repair pass (does NOT consume extra quota)
    const { resume: sections, verification } = await verifyAndRepairGeneratedResume({
      generatedResume: draftSections,
      sourceResumeText: body.sourceResumeText ?? null,
      manualFields: body,
      allowAiRepair: !usedFallback,
    });

    let updatedQuota = preQuota;
    if (!usedFallback) {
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
      updatedQuota = consumed.quota;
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
