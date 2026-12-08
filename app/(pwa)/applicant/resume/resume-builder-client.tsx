"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { GraduationCap, Plus, Sparkles, Trash2 } from "lucide-react";
import type { Resume, Profile } from "@/lib/types";
import { createClient } from "@/lib/supabase/client";
import { PH_CITIES, PH_PROVINCES } from "@/lib/ph-locations";
import type { ResumeVerificationSummary } from "@/lib/resume/fabrication-guard";
import type { ResumePrefill } from "./resume-builder-modal";
import ResumeVerificationBadge from "./resume-verification-badge";

interface ResumeBuilderClientProps {
  resumes: Resume[];
  profile: Profile | null;
  prefill?: ResumePrefill;
  aiGenerationsUsed?: number;
}

interface GroundedExperienceEntry {
  title: string;
  company: string;
  dateRange: string;
  duties: string;
}

interface FormData {
  resumeName: string;
  fullName: string;
  credentialTitle: string;
  email: string;
  phone: string;
  location: string;
  summary: string;
  isFreshGraduate: boolean;
  experienceEntries: GroundedExperienceEntry[];
  academicAchievements: string;
  capstoneTitle: string;
  capstoneRole: string;
  capstoneDeliverables: string;
  ojtCompany: string;
  ojtRole: string;
  ojtDateRange: string;
  ojtTasks: string;
  experience: string;
  education: string;
  skills: string;
  certifications: string;
}

type ProfileApiResponse = {
  profile?: (Partial<Profile> & {
    province?: string | null;
    phone_number?: string | null;
  }) | null;
};

function normalizeName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function formatHandleAsName(value: string): string {
  return value
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function lookupCityName(cityId: unknown): string {
  const id = normalizeName(cityId);
  if (!id) return "";
  return PH_CITIES.find((c) => c.id === id)?.name ?? "";
}

function lookupProvinceName(provinceId: unknown): string {
  const id = normalizeName(provinceId);
  if (!id) return "";
  return PH_PROVINCES.find((p) => p.id === id)?.name ?? "";
}

function deriveFullName(
  profileLike: Partial<Profile> | null,
  userLike?: { email?: string | null; user_metadata?: unknown; raw_user_meta_data?: unknown },
  prefill?: ResumePrefill
): string {
  if (prefill?.fullName?.trim()) return prefill.fullName.trim();

  const explicitFull = normalizeName(profileLike?.full_name);
  if (explicitFull) return explicitFull;

  const firstName = normalizeName(profileLike?.first_name);
  const lastName = normalizeName(profileLike?.last_name);
  const profileFullName = `${firstName} ${lastName}`.trim();
  if (profileFullName) return profileFullName;

  const metadata = (userLike?.user_metadata ?? {}) as Record<string, unknown>;
  const rawMetadata = (userLike?.raw_user_meta_data ?? {}) as Record<string, unknown>;

  const metadataFirstName = normalizeName(metadata.first_name ?? rawMetadata.first_name);
  const metadataLastName = normalizeName(metadata.last_name ?? rawMetadata.last_name);
  const metadataName = `${metadataFirstName} ${metadataLastName}`.trim();
  if (metadataName) return metadataName;

  const fullName = normalizeName(metadata.full_name ?? rawMetadata.full_name ?? metadata.name ?? rawMetadata.name);
  if (fullName) return fullName;

  const emailLocalPart = ((profileLike?.email ?? userLike?.email) ?? "").split("@")[0] ?? "";
  return formatHandleAsName(emailLocalPart);
}

function derivePhone(
  profileLike: Partial<Profile> | null,
  userLike?: { user_metadata?: unknown; raw_user_meta_data?: unknown },
  prefill?: ResumePrefill
): string {
  if (prefill?.phone?.trim()) return prefill.phone.trim();

  const profileRecord = (profileLike ?? {}) as Record<string, unknown>;
  const profilePhone = profileRecord.phone;
  const profilePhoneNumber = profileRecord.phone_number;

  if (typeof profilePhone === "string" && profilePhone.trim().length > 0) return profilePhone.trim();
  if (typeof profilePhoneNumber === "string" && profilePhoneNumber.trim().length > 0) return profilePhoneNumber.trim();

  const metadata = (userLike?.user_metadata ?? {}) as Record<string, unknown>;
  const rawMetadata = (userLike?.raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authPhone = metadata.phone ?? metadata.phone_number ?? rawMetadata.phone ?? rawMetadata.phone_number;

  return typeof authPhone === "string" ? authPhone.trim() : "";
}

function buildLocation(
  profileLike: (Partial<Profile> & { province?: string | null }) | null,
  userLike?: { user_metadata?: unknown; raw_user_meta_data?: unknown },
  prefill?: ResumePrefill
): string {
  if (prefill?.location?.trim()) return prefill.location.trim();

  const metadata = (userLike?.user_metadata ?? {}) as Record<string, unknown>;
  const rawMetadata = (userLike?.raw_user_meta_data ?? {}) as Record<string, unknown>;

  const address = normalizeName(profileLike?.address ?? metadata.address ?? rawMetadata.address);
  const city =
    normalizeName(profileLike?.city ?? metadata.city ?? rawMetadata.city) ||
    lookupCityName(profileLike?.city_id ?? metadata.city_id ?? rawMetadata.city_id);
  const province =
    normalizeName(profileLike?.province ?? metadata.province ?? rawMetadata.province) ||
    lookupProvinceName(profileLike?.province_id ?? metadata.province_id ?? rawMetadata.province_id);
  const country = normalizeName(profileLike?.country ?? metadata.country ?? rawMetadata.country);

  if (city && province) return `${city}, ${province}`;
  if (city && country) return `${city}, ${country}`;
  if (address && city) return `${address}, ${city}`;
  if (address && province) return `${address}, ${province}`;
  if (province && country) return `${province}, ${country}`;
  return address || city || province || country;
}

export default function ResumeBuilderClient({
  resumes,
  profile,
  prefill,
  aiGenerationsUsed = 0,
}: ResumeBuilderClientProps) {
  const router = useRouter();
  const supabase = createClient();
  const [isLoading, setIsLoading] = useState(false);
  const [isPolishing, setIsPolishing] = useState(false);
  const [polishNotice, setPolishNotice] = useState<string | null>(null);
  const [polishVerification, setPolishVerification] =
    useState<ResumeVerificationSummary | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewVerification, setPreviewVerification] =
    useState<ResumeVerificationSummary | null>(null);
  const [createdResumeId, setCreatedResumeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [personalInfoDirty, setPersonalInfoDirty] = useState(false);
  const [localAiUsed, setLocalAiUsed] = useState(aiGenerationsUsed);
  const isLimitReached = resumes.length >= 3;
  const isAiExhausted = localAiUsed >= 3;

  const resolvePrefillDefaults = useCallback(
    (
      overrideProfile?: (Partial<Profile> & { province?: string | null }) | null,
      overrideUser?: { email?: string | null; user_metadata?: unknown; raw_user_meta_data?: unknown } | null
    ) => {
      const activeProfile = overrideProfile ?? profile;
      return {
        fullName: deriveFullName(activeProfile, overrideUser ?? undefined, prefill),
        email:
          prefill?.email?.trim() ||
          normalizeName(activeProfile?.email) ||
          normalizeName(overrideUser?.email) ||
          "",
        phone: derivePhone(activeProfile, overrideUser ?? undefined, prefill),
        location: buildLocation(activeProfile, overrideUser ?? undefined, prefill),
      };
    },
    [profile, prefill]
  );

  const getInitialFormData = useCallback((): FormData => {
    const defaults = resolvePrefillDefaults();
    return {
      resumeName: "",
      fullName: defaults.fullName,
      credentialTitle: "",
      email: defaults.email,
      phone: defaults.phone,
      location: defaults.location,
      summary: "",
      isFreshGraduate: false,
      experienceEntries: [{ title: "", company: "", dateRange: "", duties: "" }],
      academicAchievements: "",
      capstoneTitle: "",
      capstoneRole: "",
      capstoneDeliverables: "",
      ojtCompany: "",
      ojtRole: "",
      ojtDateRange: "",
      ojtTasks: "",
      experience: "",
      education: "",
      skills: "",
      certifications: "",
    };
  }, [resolvePrefillDefaults]);

  const [formData, setFormData] = useState<FormData>(() => getInitialFormData());

  const resetForm = useCallback(() => {
    const defaults = resolvePrefillDefaults();
    setPersonalInfoDirty(false);
    setError(null);
    setPolishNotice(null);
    setPolishVerification(null);
    setFormData((prev) => ({
      resumeName: "",
      fullName: defaults.fullName || prev.fullName,
      credentialTitle: "",
      email: defaults.email || prev.email,
      phone: defaults.phone || prev.phone,
      location: defaults.location || prev.location,
      summary: "",
      isFreshGraduate: false,
      experienceEntries: [{ title: "", company: "", dateRange: "", duties: "" }],
      academicAchievements: "",
      capstoneTitle: "",
      capstoneRole: "",
      capstoneDeliverables: "",
      ojtCompany: "",
      ojtRole: "",
      ojtDateRange: "",
      ojtTasks: "",
      experience: "",
      education: "",
      skills: "",
      certifications: "",
    }));
  }, [resolvePrefillDefaults]);

  // Sync personal info immediately if server prefill/profile props update.
  useEffect(() => {
    const defaults = resolvePrefillDefaults();
    setFormData((current) => {
      if (personalInfoDirty) {
        return {
          ...current,
          fullName: current.fullName || defaults.fullName,
          email: current.email || defaults.email,
          phone: current.phone || defaults.phone,
          location: current.location || defaults.location,
        };
      }
      return {
        ...current,
        fullName: defaults.fullName || current.fullName,
        email: defaults.email || current.email,
        phone: defaults.phone || current.phone,
        location: defaults.location || current.location,
      };
    });
  }, [resolvePrefillDefaults, personalInfoDirty]);

  useEffect(() => {
    let isMounted = true;

    const hydratePersonalInfo = async () => {
      const { data: authData } = await supabase.auth.getUser();
      const user = authData.user as {
        email?: string | null;
        user_metadata?: unknown;
        raw_user_meta_data?: unknown;
      } | null;

      if (!isMounted || !user) return;

      let fetchedProfile: (Partial<Profile> & { province?: string | null }) | null = null;
      try {
        const response = await fetch("/api/profile", { cache: "no-store" });
        if (response.ok) {
          const payload = (await response.json()) as ProfileApiResponse;
          fetchedProfile = payload.profile ?? null;
        }
      } catch {
        // Keep server-provided fallback values if profile fetch fails.
      }

      if (!isMounted) return;

      const mergedProfile: (Partial<Profile> & { province?: string | null }) = {
        ...(profile ?? {}),
        ...(fetchedProfile ?? {}),
        first_name: normalizeName(fetchedProfile?.first_name) || normalizeName(profile?.first_name),
        last_name: normalizeName(fetchedProfile?.last_name) || normalizeName(profile?.last_name),
        email: normalizeName(fetchedProfile?.email) || normalizeName(profile?.email) || normalizeName(user.email),
        phone: normalizeName(fetchedProfile?.phone) || normalizeName(profile?.phone),
        address: normalizeName(fetchedProfile?.address) || normalizeName(profile?.address) || null,
        city: normalizeName(fetchedProfile?.city) || normalizeName(profile?.city) || null,
        country: normalizeName(fetchedProfile?.country) || normalizeName(profile?.country) || "Philippines",
        city_id: fetchedProfile?.city_id ?? profile?.city_id ?? null,
        province_id: fetchedProfile?.province_id ?? profile?.province_id ?? null,
      };

      const defaults = resolvePrefillDefaults(mergedProfile, user);

      setFormData((current) => {
        if (personalInfoDirty) {
          return {
            ...current,
            fullName: current.fullName || defaults.fullName,
            email: current.email || defaults.email,
            phone: current.phone || defaults.phone,
            location: current.location || defaults.location,
          };
        }

        return {
          ...current,
          fullName: defaults.fullName || current.fullName,
          email: defaults.email || current.email,
          phone: defaults.phone || current.phone,
          location: defaults.location || current.location,
        };
      });
    };

    void hydratePersonalInfo();

    return () => {
      isMounted = false;
    };
  }, [profile, resolvePrefillDefaults, personalInfoDirty, supabase.auth]);

  const handleChange = (field: keyof FormData, value: string | boolean) => {
    if (field === "fullName" || field === "email" || field === "phone" || field === "location") {
      setPersonalInfoDirty(true);
    }
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleExperienceEntryChange = (
    index: number,
    field: keyof GroundedExperienceEntry,
    value: string
  ) => {
    setFormData((prev) => {
      const next = prev.experienceEntries.map((entry, idx) =>
        idx === index ? { ...entry, [field]: value } : entry
      );
      return { ...prev, experienceEntries: next };
    });
  };

  const addExperienceEntry = () => {
    setFormData((prev) => ({
      ...prev,
      experienceEntries: [
        ...prev.experienceEntries,
        { title: "", company: "", dateRange: "", duties: "" },
      ],
    }));
  };

  const removeExperienceEntry = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      experienceEntries: prev.experienceEntries.filter((_, idx) => idx !== index),
    }));
  };

  const buildApiPayload = () => {
    const serializedExp = formData.experienceEntries
      .filter((e) => e.title.trim() || e.company.trim() || e.duties.trim())
      .map((e) => {
        const header = [e.title.trim(), e.company.trim(), e.dateRange.trim()]
          .filter(Boolean)
          .join(" | ");
        return [header, e.duties.trim()].filter(Boolean).join("\n");
      })
      .join("\n\n");

    return {
      resumeName: formData.resumeName,
      fullName: formData.fullName,
      credentialTitle: formData.credentialTitle,
      email: formData.email,
      phone: formData.phone,
      location: formData.location,
      summary: formData.summary,
      isFreshGraduate: formData.isFreshGraduate,
      experience: serializedExp || formData.experience,
      experienceEntries: formData.isFreshGraduate ? [] : formData.experienceEntries,
      academicAchievements: formData.isFreshGraduate ? formData.academicAchievements : undefined,
      capstone: formData.isFreshGraduate
        ? {
            title: formData.capstoneTitle,
            role: formData.capstoneRole,
            deliverables: formData.capstoneDeliverables,
          }
        : undefined,
      ojt: formData.isFreshGraduate
        ? {
            company: formData.ojtCompany,
            role: formData.ojtRole,
            dateRange: formData.ojtDateRange,
            tasks: formData.ojtTasks,
          }
        : undefined,
      education: formData.education,
      skills: formData.skills,
      certifications: formData.certifications,
    };
  };

  const handlePolishWithAi = async () => {
    setError(null);
    setPolishNotice(null);
    setPolishVerification(null);

    if (isAiExhausted) {
      setError(
        "You have reached your 3 AI-assisted resume generations limit. You can still upload your own static PDF resume directly anytime."
      );
      return;
    }

    const payload = buildApiPayload();
    const hasContent =
      payload.summary.trim() ||
      payload.experience.trim() ||
      payload.academicAchievements?.trim() ||
      payload.capstone?.title?.trim() ||
      payload.ojt?.company?.trim() ||
      payload.education.trim() ||
      payload.skills.trim() ||
      payload.certifications.trim();

    if (!hasContent) {
      setError(
        "Enter at least one resume section (summary, experience/OJT, education, skills, or certifications) to polish with Kayod AI."
      );
      return;
    }

    setIsPolishing(true);
    try {
      const response = await fetch("/api/enhance-resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json();
      if (!response.ok) {
        if (data.aiQuota?.used !== undefined) {
          setLocalAiUsed(data.aiQuota.used);
        }
        setError(data.error || "Failed to polish resume fields.");
        return;
      }

      if (data.aiQuota?.used !== undefined) {
        setLocalAiUsed(data.aiQuota.used);
      }

      setFormData((prev) => ({
        ...prev,
        summary: data.summary || prev.summary,
        experience: data.experience || prev.experience,
        experienceEntries:
          Array.isArray(data.experienceEntries) && data.experienceEntries.length > 0 && !prev.isFreshGraduate
            ? data.experienceEntries.map(
                (e: { title?: string; company?: string; dateRange?: string; bullets?: string[] }) => ({
                  title: e.title ?? "",
                  company: e.company ?? "",
                  dateRange: e.dateRange ?? "",
                  duties: Array.isArray(e.bullets) ? e.bullets.join("\n") : "",
                })
              )
            : prev.experienceEntries,
        education: data.education || prev.education,
        skills: data.skills || prev.skills,
        certifications: data.certifications || prev.certifications,
      }));
      setPolishNotice(
        data.usedAi
          ? "Polished with Kayod AI (strictly grounded in your inputs) — review your updated fields below."
          : "Structured with Kayod formatter — review your updated fields below."
      );
      setPolishVerification(data.verification ?? null);
    } catch {
      setError("Could not polish resume fields right now. You can still create your resume.");
    } finally {
      setIsPolishing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isLimitReached) {
      setError("Maximum of 3 saved resume slots reached. Delete an existing resume first.");
      return;
    }

    if (isAiExhausted) {
      setError(
        "You have reached your 3 AI-assisted resume generations limit. You can still upload your own static PDF resume directly anytime."
      );
      return;
    }

    const payload = buildApiPayload();
    if (!formData.isFreshGraduate) {
      const hasValidRole = formData.experienceEntries.some(
        (entry) =>
          entry.title.trim() &&
          entry.company.trim() &&
          entry.dateRange.trim() &&
          entry.duties.trim()
      );
      if (!hasValidRole) {
        setError(
          "Please enter your Actual Role Title, Company/Organization, Date Range, and Concrete Duties/Responsibilities Performed (or enable the Student / Fresh Graduate toggle)."
        );
        return;
      }
    } else {
      const hasFreshGradInfo =
        formData.academicAchievements.trim() ||
        formData.capstoneTitle.trim() ||
        formData.capstoneDeliverables.trim() ||
        formData.ojtCompany.trim() ||
        formData.ojtTasks.trim();
      if (!hasFreshGradInfo) {
        setError(
          "Please fill in at least one Student / Fresh Graduate section (Academic Achievements, Thesis/Capstone Project, or OJT/Internship)."
        );
        return;
      }
    }

    setIsLoading(true);

    try {
      if (!formData.resumeName.trim()) {
        setError("Please give your resume a name");
        setIsLoading(false);
        return;
      }

      const response = await fetch("/api/create-resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (response.ok) {
        const data = await response.json();
        if (data.aiQuota?.used !== undefined) {
          setLocalAiUsed(data.aiQuota.used);
        }
        if (data.resume?.id) {
          setCreatedResumeId(data.resume.id);
        }
        setPreviewVerification(data.verification ?? null);

        if (data.previewUrl) {
          setPreviewUrl(data.previewUrl);
          setShowPreview(true);
        } else if (data.pdfUrl) {
          setPreviewUrl(data.pdfUrl);
          setShowPreview(true);
        }

        resetForm();

        setTimeout(() => {
          router.refresh();
        }, 1000);
      } else {
        const errorData = await response.json();
        if (errorData.aiQuota?.used !== undefined) {
          setLocalAiUsed(errorData.aiQuota.used);
        }
        setError(errorData.error || "Failed to create resume. Please try again.");
      }
    } catch (error) {
      console.error("Error creating resume:", error);
      setError("An error occurred. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Form Section */}
      <form onSubmit={handleSubmit} className="space-y-4 rounded-xl bg-white border border-slate-200/80 p-4 sm:p-6">
            {isLimitReached && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm font-medium text-amber-900">
                  Maximum of 3 saved resume slots reached. Delete an existing resume first.
                </p>
              </div>
            )}

            {isAiExhausted && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm font-medium text-amber-900">
                  You have used all 3 AI-assisted resume generations for this account. You can still upload your own static PDF resumes directly anytime.
                </p>
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3">
                <p className="text-sm text-red-700">{error}</p>
              </div>
            )}

            {/* Resume Name & Optional Credential Subtitle */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="resumeName" className="text-sm font-medium text-text-primary">
                  Resume Name *
                </label>
                <input
                  id="resumeName"
                  type="text"
                  required
                  value={formData.resumeName}
                  onChange={(e) => handleChange("resumeName", e.target.value)}
                  placeholder="e.g., Bookkeeper Resume"
                  className="w-full rounded-xl border border-border bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="credentialTitle" className="text-sm font-medium text-text-primary">
                  Professional Credential / Title Subtitle (optional)
                </label>
                <input
                  id="credentialTitle"
                  type="text"
                  value={formData.credentialTitle}
                  onChange={(e) => handleChange("credentialTitle", e.target.value)}
                  placeholder="e.g., Certified Bookkeeper, MICB"
                  className="w-full rounded-xl border border-border bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
              </div>
            </div>

            {/* Personal Information */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-text-primary">Personal Information</h3>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="fullName" className="text-xs font-medium text-text-secondary">
                    Full Name *
                  </label>
                  <input
                    id="fullName"
                    type="text"
                    required
                    value={formData.fullName}
                    onChange={(e) => handleChange("fullName", e.target.value)}
                    placeholder="Juan Dela Cruz"
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="email" className="text-xs font-medium text-text-secondary">
                    Email *
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    value={formData.email}
                    onChange={(e) => handleChange("email", e.target.value)}
                    placeholder="juan@example.com"
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="phone" className="text-xs font-medium text-text-secondary">
                    Phone *
                  </label>
                  <input
                    id="phone"
                    type="tel"
                    required
                    value={formData.phone}
                    onChange={(e) => handleChange("phone", e.target.value)}
                    placeholder="+63 912 345 6789"
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="location" className="text-xs font-medium text-text-secondary">
                    Location *
                  </label>
                  <input
                    id="location"
                    type="text"
                    required
                    value={formData.location}
                    onChange={(e) => handleChange("location", e.target.value)}
                    placeholder="Manila, Philippines"
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20"
                  />
                </div>
              </div>
            </div>

            {/* Kayod AI Enhancement Banner */}
            <div className="flex flex-col gap-2.5 rounded-xl border border-indigo-200/80 bg-indigo-50/70 p-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs leading-relaxed text-indigo-950">
                Kayod AI polishes grammar and structure strictly from your entered facts (zero fabrication) — or preview AI polish now.
              </p>
              <button
                type="button"
                onClick={handlePolishWithAi}
                disabled={isPolishing || isLoading || isLimitReached || isAiExhausted}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 shadow-sm transition-colors hover:bg-indigo-100/70 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {isPolishing ? "Polishing..." : "Polish with Kayod AI"}
              </button>
            </div>

            {polishNotice && (
              <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <p className="text-xs font-medium text-emerald-800">{polishNotice}</p>
                {polishVerification && (
                  <ResumeVerificationBadge verification={polishVerification} />
                )}
              </div>
            )}

            {/* Professional Summary */}
            <div className="space-y-1">
              <label htmlFor="summary" className="text-xs font-medium text-text-secondary">
                Professional Summary *
              </label>
              <textarea
                id="summary"
                required
                rows={2}
                value={formData.summary}
                onChange={(e) => handleChange("summary", e.target.value)}
                placeholder="Brief overview of your actual background, skills, and target role..."
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 resize-none"
              />
            </div>

            {/* Student / Fresh Graduate Toggle */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <GraduationCap className="h-4 w-4 text-indigo-600 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-slate-900">
                      Student / Fresh Graduate (No Prior Full-Time Role)
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Enable to enter Academic Achievements, Thesis / Capstone Project, and OJT / Internship instead of full-time work history.
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={formData.isFreshGraduate}
                  onChange={(e) => handleChange("isFreshGraduate", e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary"
                />
              </label>
            </div>

            {/* Grounded Experience OR Fresh Graduate Structured Sections */}
            {!formData.isFreshGraduate ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
                    Work Experience (Grounded Inputs) *
                  </h3>
                  <button
                    type="button"
                    onClick={addExperienceEntry}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1 text-xs font-medium text-primary hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Role
                  </button>
                </div>

                {formData.experienceEntries.map((entry, idx) => (
                  <div
                    key={idx}
                    className="space-y-2.5 rounded-xl border border-border bg-white p-3.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-700">
                        Role #{idx + 1}
                      </span>
                      {formData.experienceEntries.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeExperienceEntry(idx)}
                          className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline"
                        >
                          <Trash2 className="h-3 w-3" />
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <input
                        type="text"
                        required
                        value={entry.title}
                        onChange={(e) => handleExperienceEntryChange(idx, "title", e.target.value)}
                        placeholder="Actual Role Title *"
                        className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary"
                      />
                      <input
                        type="text"
                        required
                        value={entry.company}
                        onChange={(e) => handleExperienceEntryChange(idx, "company", e.target.value)}
                        placeholder="Company / Organization *"
                        className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary"
                      />
                      <input
                        type="text"
                        required
                        value={entry.dateRange}
                        onChange={(e) => handleExperienceEntryChange(idx, "dateRange", e.target.value)}
                        placeholder="Date Range (e.g., Aug 2017 – Mar 2026) *"
                        className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary"
                      />
                    </div>

                    <textarea
                      required
                      rows={3}
                      value={entry.duties}
                      onChange={(e) => handleExperienceEntryChange(idx, "duties", e.target.value)}
                      placeholder="Concrete Duties / Responsibilities Performed (one per line, e.g., Led the preparation of branch financial statements) *"
                      className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary resize-none"
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-indigo-950">
                  Student / Fresh Graduate Grounded Experience
                </h3>

                {/* Academic Achievements */}
                <div className="space-y-1">
                  <label htmlFor="academicAchievements" className="text-xs font-medium text-text-secondary">
                    Academic Achievements (Latin honors, Dean&apos;s Lister, GPA/awards)
                  </label>
                  <textarea
                    id="academicAchievements"
                    rows={2}
                    value={formData.academicAchievements}
                    onChange={(e) => handleChange("academicAchievements", e.target.value)}
                    placeholder="e.g., Cum Laude, Dean's Lister (2022–2025), GWA 1.45"
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary resize-none"
                  />
                </div>

                {/* Thesis / Capstone Project */}
                <div className="space-y-2 rounded-lg border border-border bg-white p-3">
                  <p className="text-xs font-semibold text-slate-800">Thesis / Capstone Project</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      value={formData.capstoneTitle}
                      onChange={(e) => handleChange("capstoneTitle", e.target.value)}
                      placeholder="Project Title"
                      className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary"
                    />
                    <input
                      type="text"
                      value={formData.capstoneRole}
                      onChange={(e) => handleChange("capstoneRole", e.target.value)}
                      placeholder="Your Role (e.g., Lead Researcher)"
                      className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={formData.capstoneDeliverables}
                    onChange={(e) => handleChange("capstoneDeliverables", e.target.value)}
                    placeholder="Concrete deliverables and outcomes..."
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary resize-none"
                  />
                </div>

                {/* OJT / Internship */}
                <div className="space-y-2 rounded-lg border border-border bg-white p-3">
                  <p className="text-xs font-semibold text-slate-800">OJT / Internship</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      value={formData.ojtRole}
                      onChange={(e) => handleChange("ojtRole", e.target.value)}
                      placeholder="Intern Role Title"
                      className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary"
                    />
                    <input
                      type="text"
                      value={formData.ojtCompany}
                      onChange={(e) => handleChange("ojtCompany", e.target.value)}
                      placeholder="Host Company / Org"
                      className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary"
                    />
                    <input
                      type="text"
                      value={formData.ojtDateRange}
                      onChange={(e) => handleChange("ojtDateRange", e.target.value)}
                      placeholder="Date Range (e.g., Jan – Apr 2025)"
                      className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={formData.ojtTasks}
                    onChange={(e) => handleChange("ojtTasks", e.target.value)}
                    placeholder="Actual tasks performed during OJT / Internship..."
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary resize-none"
                  />
                </div>
              </div>
            )}

            {/* Education */}
            <div className="space-y-1">
              <label htmlFor="education" className="text-xs font-medium text-text-secondary">
                Education *
              </label>
              <textarea
                id="education"
                required
                rows={2}
                value={formData.education}
                onChange={(e) => handleChange("education", e.target.value)}
                placeholder="Degree | Institution | Year&#10;e.g., BS Accountancy | Polytechnic University of the Philippines | 2020"
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 resize-none"
              />
            </div>

            {/* Skills */}
            <div className="space-y-1">
              <label htmlFor="skills" className="text-xs font-medium text-text-secondary">
                Skills * (comma or line separated; supports full-sentence competencies)
              </label>
              <textarea
                id="skills"
                required
                rows={2}
                value={formData.skills}
                onChange={(e) => handleChange("skills", e.target.value)}
                placeholder="QuickBooks, Financial Statements Preparation, Bank Reconciliation, Microsoft Excel..."
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 resize-none"
              />
            </div>

            {/* Certifications & Eligibility */}
            <div className="space-y-1">
              <label htmlFor="certifications" className="text-xs font-medium text-text-secondary">
                Certifications, Eligibility &amp; Trainings (comma separated, optional)
              </label>
              <textarea
                id="certifications"
                rows={2}
                value={formData.certifications}
                onChange={(e) => handleChange("certifications", e.target.value)}
                placeholder="Civil Service Professional Eligibility, Certified Bookkeeper, QuickBooks ProAdvisor..."
                className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 resize-none"
              />
            </div>

            <button
              type="submit"
              disabled={isLoading || isPolishing || isLimitReached || isAiExhausted}
              className="w-full rounded-xl bg-primary py-2.5 text-sm font-medium text-white transition-colors hover:bg-primary-dark disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isLoading ? "Creating resume..." : "Create resume"}
            </button>
          </form>

      {/* Clean In-App Preview Modal (Watermark applied only on PDF download) */}
      {showPreview && (
        <div
          className="fixed inset-0 z-[130] flex items-end justify-center bg-[#1E1B4B]/55 p-0 pt-16 backdrop-blur-xs sm:items-center sm:px-6 sm:pt-20 sm:pb-6"
          onClick={() => setShowPreview(false)}
          role="presentation"
        >
          <div
            className="flex max-h-[86dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-[24px] bg-white shadow-2xl sm:max-h-[calc(100vh-7rem)] sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-4 py-3.5 sm:px-6">
              <h3 className="text-base font-semibold text-text-primary sm:text-lg">
                Kayod Signature Preview
              </h3>
              <button
                type="button"
                onClick={() => setShowPreview(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-gray-100"
                aria-label="Close preview"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-6">
              {previewVerification && (
                <ResumeVerificationBadge verification={previewVerification} />
              )}
              {previewUrl && (
                <div className="overflow-hidden rounded-xl border border-border bg-white">
                  <iframe
                    src={previewUrl}
                    className="h-[60dvh] w-full border-0 sm:h-[62vh]"
                    title="Generated resume preview"
                  />
                </div>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-6">
              {createdResumeId && (
                <a
                  href={`/api/resume/${createdResumeId}/download`}
                  download
                  className="rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-dark"
                >
                  Download PDF
                </a>
              )}
              <button
                type="button"
                onClick={() => setShowPreview(false)}
                className="rounded-xl border border-border bg-white px-4 py-2 text-sm font-medium text-text-secondary hover:bg-gray-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
