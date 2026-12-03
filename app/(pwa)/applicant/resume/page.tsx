import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import PageContainer from "@/components/ui/page-container";
import type { Resume, Profile } from "@/lib/types";
import ResumeListClient from "./resume-list-client";
import ResumeUploadClient from "./resume-upload-client";
import ResumeBuilderModal, { type ResumePrefill } from "./resume-builder-modal";
import { isCandidateRole } from "@/lib/roles";
import { resolveUserRoutingContext } from "@/lib/offboarding-server";
import { PH_CITIES, PH_PROVINCES } from "@/lib/ph-locations";

function getAuthPhone(user: { user_metadata?: unknown; raw_user_meta_data?: unknown }) {
  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const rawMetadata = (user.raw_user_meta_data ?? {}) as Record<string, unknown>;

  const possiblePhone =
    metadata.phone ??
    metadata.phone_number ??
    rawMetadata.phone ??
    rawMetadata.phone_number;

  return typeof possiblePhone === "string" ? possiblePhone.trim() : "";
}

function formatEmailHandle(email: string | null | undefined): string {
  const local = (email ?? "").split("@")[0]?.trim() ?? "";
  return local.replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim();
}

function lookupStaticCityName(cityId: string | null | undefined): string {
  if (!cityId) return "";
  return PH_CITIES.find((c) => c.id === cityId)?.name ?? "";
}

function lookupStaticProvinceName(provinceId: string | null | undefined): string {
  if (!provinceId) return "";
  return PH_PROVINCES.find((p) => p.id === provinceId)?.name ?? "";
}

import Link from "next/link";
import { ArrowRight, CheckCircle2, FileText, Sparkles, UploadCloud } from "lucide-react";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { PortalHeroBanner, PortalHeroStatTile } from "@/components/pwa/PortalHeroBanner";

function extractParsedSkills(resumes: Resume[]): string[] {
  const skills = new Set<string>();
  for (const resume of resumes) {
    const inputData = resume.input_data as Record<string, unknown> | undefined;
    if (inputData && Array.isArray(inputData.skills)) {
      for (const s of inputData.skills) {
        if (typeof s === "string" && s.trim()) {
          skills.add(s.trim());
        }
      }
    }
    const parsedData = (resume as unknown as { parsed_data?: { skills?: unknown } }).parsed_data;
    if (parsedData && Array.isArray(parsedData.skills)) {
      for (const s of parsedData.skills) {
        if (typeof s === "string" && s.trim()) {
          skills.add(s.trim());
        }
      }
    }
  }
  return Array.from(skills).slice(0, 12);
}

export const dynamic = "force-dynamic";

export default async function ResumePage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const rawUser = user as {
    email?: string | null;
    user_metadata?: Record<string, unknown>;
    raw_user_meta_data?: Record<string, unknown>;
  };
  const meta = {
    ...(rawUser.raw_user_meta_data ?? {}),
    ...(rawUser.user_metadata ?? {}),
  };
  const authRole = meta.role as string | undefined;
  const admin = getAdminClient();

  const { data: profileData } = await admin
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  const profileRecord = (profileData ?? null) as (Partial<Profile> & {
    full_name?: string | null;
    province?: string | null;
    city_id?: string | null;
    province_id?: string | null;
  }) | null;

  const authPhone = getAuthPhone(rawUser);

  if (
    profileRecord &&
    (!profileRecord.phone || profileRecord.phone.trim().length === 0) &&
    authPhone.length > 0
  ) {
    await admin
      .from("profiles")
      .update({ phone: authPhone })
      .eq("id", user.id);

    profileRecord.phone = authPhone;
  }

  const metaStr = (key: string) =>
    typeof meta[key] === "string" ? (meta[key] as string).trim() : "";

  const resolvedFirstName = profileRecord?.first_name?.trim() || metaStr("first_name");
  const resolvedLastName = profileRecord?.last_name?.trim() || metaStr("last_name");
  const resolvedFullName =
    profileRecord?.full_name?.trim() ||
    `${resolvedFirstName} ${resolvedLastName}`.trim() ||
    metaStr("full_name") ||
    metaStr("name") ||
    formatEmailHandle(profileRecord?.email || rawUser.email);

  const resolvedEmail = profileRecord?.email?.trim() || rawUser.email?.trim() || "";
  const resolvedPhone =
    (profileRecord?.phone && profileRecord.phone.trim().length > 0
      ? profileRecord.phone.trim()
      : authPhone) || "";

  const rawCityId = profileRecord?.city_id?.trim() || metaStr("city_id") || null;
  const rawProvinceId = profileRecord?.province_id?.trim() || metaStr("province_id") || null;

  let resolvedCity =
    profileRecord?.city?.trim() ||
    metaStr("city") ||
    lookupStaticCityName(rawCityId);
  let resolvedProvince =
    profileRecord?.province?.trim() ||
    metaStr("province") ||
    lookupStaticProvinceName(rawProvinceId);

  const uuidIds = [rawCityId, rawProvinceId].filter(
    (id): id is string =>
      Boolean(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
  );

  if (uuidIds.length > 0 && (!resolvedCity || !resolvedProvince)) {
    const { data: locationRows } = await admin
      .from("locations")
      .select("id, name, location_type")
      .in("id", uuidIds);

    for (const loc of locationRows ?? []) {
      if (loc.id === rawCityId && !resolvedCity && loc.name) {
        resolvedCity = loc.name.trim();
      }
      if (loc.id === rawProvinceId && !resolvedProvince && loc.name) {
        resolvedProvince = loc.name.trim();
      }
    }
  }

  const resolvedAddress = profileRecord?.address?.trim() || metaStr("address") || "";
  const resolvedCountry = profileRecord?.country?.trim() || metaStr("country") || "Philippines";

  const resolvedLocation = (() => {
    if (resolvedCity && resolvedProvince) return `${resolvedCity}, ${resolvedProvince}`;
    if (resolvedCity && resolvedCountry) return `${resolvedCity}, ${resolvedCountry}`;
    if (resolvedAddress && resolvedCity) return `${resolvedAddress}, ${resolvedCity}`;
    if (resolvedAddress && resolvedProvince) return `${resolvedAddress}, ${resolvedProvince}`;
    if (resolvedProvince && resolvedCountry) return `${resolvedProvince}, ${resolvedCountry}`;
    return resolvedAddress || resolvedCity || resolvedProvince || resolvedCountry;
  })();

  const normalizedProfile: Profile = {
    id: profileRecord?.id ?? user.id,
    role: (profileRecord?.role ?? (authRole || "candidate")) as Profile["role"],
    first_name: resolvedFirstName,
    last_name: resolvedLastName,
    full_name: resolvedFullName,
    email: resolvedEmail,
    phone: resolvedPhone,
    avatar_url: profileRecord?.avatar_url ?? null,
    date_of_birth: profileRecord?.date_of_birth ?? (metaStr("date_of_birth") || null),
    age: profileRecord?.age ?? null,
    address: resolvedAddress || null,
    city: resolvedCity || null,
    country: resolvedCountry,
    city_id: rawCityId,
    province_id: rawProvinceId,
    created_at: profileRecord?.created_at ?? new Date().toISOString(),
    updated_at: profileRecord?.updated_at ?? new Date().toISOString(),
  };

  const prefill: ResumePrefill = {
    fullName: resolvedFullName,
    email: resolvedEmail,
    phone: resolvedPhone,
    location: resolvedLocation,
  };

  const routing = await resolveUserRoutingContext(user.id, authRole);
  const role = routing.role;
  if (!isCandidateRole(role)) {
    redirect(role === "employee" ? "/employee/dashboard" : "/hr");
  }

  // Fetch user's resumes
  const { data: resumes } = await admin
    .from("resumes")
    .select("*")
    .eq("candidate_id", user.id)
    .order("created_at", { ascending: false })
    .returns<Resume[]>();

  const resumeList = resumes ?? [];
  const resumeCount = resumeList.length;
  const isLimitReached = resumeCount >= 3;
  const aiGenerationsUsed = Math.max(
    0,
    Number(
      (profileData as { ai_resume_generations_used?: number | null } | null)
        ?.ai_resume_generations_used ?? 0
    ) || 0
  );
  const parsedSkills = extractParsedSkills(resumeList);
  const latestResume = resumeList[0] ?? null;

  return (
    <PageContainer>
      <div className="space-y-6">
        <PortalHeroBanner
          title="Resumes & AI Builder"
          subtitle="Build tailored resumes with AI (up to 3 AI generations per account) or upload your own PDF resumes directly anytime"
          actions={
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex items-center rounded-full border px-3 py-1.5 text-xs font-semibold ${
                  aiGenerationsUsed >= 3
                    ? "border-amber-300/60 bg-amber-500/20 text-amber-100"
                    : "border-white/20 bg-white/10 text-white"
                }`}
              >
                AI Resume Generations: {aiGenerationsUsed} / 3 Used
              </span>
              <span
                className={`inline-flex items-center rounded-full border px-3 py-1.5 text-xs font-semibold ${
                  isLimitReached
                    ? "border-amber-300/60 bg-amber-500/20 text-amber-100"
                    : "border-white/20 bg-white/10 text-white"
                }`}
              >
                Saved Resumes: {resumeCount} / 3 Slots
              </span>
              <ResumeBuilderModal
                resumes={resumeList}
                profile={normalizedProfile}
                prefill={prefill}
                aiGenerationsUsed={aiGenerationsUsed}
              />
            </div>
          }
        >
          <div className="grid grid-cols-3 gap-3 sm:max-w-xl sm:gap-4">
            <PortalHeroStatTile label="Saved Resumes" value={`${resumeCount} / 3 Slots`} />
            <PortalHeroStatTile
              label="AI Generations"
              value={`${aiGenerationsUsed} / 3 Used`}
            />
            <PortalHeroStatTile
              label="AI Matching"
              value={resumeCount > 0 ? "Active & Ready" : "Upload Needed"}
            />
          </div>
        </PortalHeroBanner>

        <div className="grid w-full grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)] items-start min-w-0">
          <WorkspaceCard variant="glass" className="p-4 sm:p-6 min-w-0">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <WorkspaceIconBadge tone="indigo">
                  <FileText className="h-5 w-5" />
                </WorkspaceIconBadge>
                <div>
                  <h2 className="text-base font-bold text-[#1E1B4B]">Your Resumes ({resumeCount})</h2>
                  <p className="mt-0.5 text-sm text-[#5B5896]">
                    You get 3 AI-assisted generations per account and can store up to 3 resumes at a time. You can always upload your own PDF resumes directly anytime.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${
                    aiGenerationsUsed >= 3
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : "border-[#1E1B4B]/12 bg-[#ECEAF9] text-[#1E1B4B]"
                  }`}
                >
                  AI Resume Generations: {aiGenerationsUsed} / 3 Used
                </span>
                <span
                  className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${
                    isLimitReached
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : "border-[#1E1B4B]/12 bg-[#ECEAF9] text-[#1E1B4B]"
                  }`}
                >
                  Saved Resumes: {resumeCount} / 3 Slots
                </span>
              </div>
            </div>
            <ResumeListClient resumes={resumeList} />
          </WorkspaceCard>

          <div className="space-y-6 min-w-0">
            <WorkspaceCard variant="glass" className="p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-3">
                <WorkspaceIconBadge tone="indigo">
                  <UploadCloud className="h-5 w-5" />
                </WorkspaceIconBadge>
                <div>
                  <h2 className="text-base font-bold text-[#1E1B4B]">Upload PDF Resume</h2>
                  <p className="text-xs text-[#5B5896]">
                    Direct PDF upload (no AI quota used) or optional AI formatting
                  </p>
                </div>
              </div>
              <ResumeUploadClient
                resumeCount={resumeCount}
                aiGenerationsUsed={aiGenerationsUsed}
              />
            </WorkspaceCard>

            {/* AI Match Readiness & Parsed Skills Summary Card */}
            <WorkspaceCard variant="glass" className="p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <WorkspaceIconBadge tone="violet">
                    <Sparkles className="h-5 w-5" />
                  </WorkspaceIconBadge>
                  <div>
                    <h2 className="text-base font-bold text-[#1E1B4B]">
                      AI Match Readiness
                    </h2>
                    <p className="text-xs text-[#5B5896]">
                      Parsed skills &amp; matching signal
                    </p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    resumeCount > 0
                      ? "bg-[#ECEAF9] text-[#1E1B4B]"
                      : "bg-amber-50 text-amber-800 border border-amber-200"
                  }`}
                >
                  {resumeCount > 0 ? (
                    <>
                      <CheckCircle2 className="h-3 w-3 text-[#4F46E5]" />
                      Ready
                    </>
                  ) : (
                    "Pending Resume"
                  )}
                </span>
              </div>

              <WorkspaceCard variant="inset" className="p-4 space-y-3">
                {resumeCount === 0 ? (
                  <p className="text-xs text-[#5B5896] leading-relaxed">
                    Upload a PDF or build a resume using AI to extract your skills, calculate match percentages across open roles, and unlock one-click applications.
                  </p>
                ) : (
                  <>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#5B5896]">Primary Match Resume</span>
                      <span className="font-semibold text-[#1E1B4B] truncate max-w-[180px]">
                        {latestResume?.title || "Active Resume"}
                      </span>
                    </div>

                    {parsedSkills.length > 0 ? (
                      <div className="space-y-2 pt-1">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#5B5896]">
                          Detected Skills
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {parsedSkills.map((skill) => (
                            <span
                              key={skill}
                              className="rounded-full border border-[#1E1B4B]/10 bg-white px-2.5 py-0.5 text-xs font-medium text-[#1E1B4B]"
                            >
                              {skill}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-[#5B5896]">
                        Your resume content is indexed and ready for AI job matching on Browse Jobs.
                      </p>
                    )}
                  </>
                )}
              </WorkspaceCard>

              <Link
                href="/applicant/jobs"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
              >
                <span>Browse Matched Jobs</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </WorkspaceCard>
          </div>
        </div>
      </div>
    </PageContainer>
  );
}
