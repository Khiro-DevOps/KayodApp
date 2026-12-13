import type { Metadata } from "next";
import { Suspense } from "react";
import { getCachedProfile, getCachedRoutingContext, getCachedUser } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Profile",
};
import { getAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import PageContainer from "@/components/ui/page-container";
import { PwaSignOutButton } from "@/components/layout/pwa-shell";
import Link from "next/link";
import { roleLabel, isCandidateRole } from "@/lib/roles";
import { computeUserInitials, resolveUserDisplayName } from "@/lib/user-display";
import ProfileDetailsForm from "./profile-details-form";
import { ArrowRight, FileText, UserCheck } from "lucide-react";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { PortalHeroBanner } from "@/components/pwa/PortalHeroBanner";
import SeparationRecordsVault, {
  type SeparationRecordItem,
} from "@/components/offboarding/SeparationRecordsVault";

function normalizeName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function deriveMetadataName(metadata: Record<string, unknown>, rawMetadata: Record<string, unknown>, email?: string | null): string {
  const firstName = normalizeName(metadata.first_name ?? rawMetadata.first_name);
  const lastName = normalizeName(metadata.last_name ?? rawMetadata.last_name);
  const combined = `${firstName} ${lastName}`.trim();
  if (combined) return combined;

  const fullName = normalizeName(metadata.full_name ?? rawMetadata.full_name ?? metadata.name ?? rawMetadata.name);
  if (fullName) return fullName;

  return normalizeName((email ?? "").split("@")[0]).replace(/[._-]+/g, " ") || "";
}

async function SeparationRecordsSection({ userId }: { userId: string }) {
  let separationRecords: SeparationRecordItem[] = [];
  try {
    const admin = getAdminClient();
    const { data: pastCases } = await admin
      .from("offboarding_cases")
      .select(
        `
        id, last_working_day, final_pay_breakdown, final_pay_pdf_path, coe_pdf_path, coe_include_compensation,
        tenant:tenants!tenant_id(name),
        employee:employees!employee_id(job_title, start_date, end_date)
      `
      )
      .eq("user_id", userId)
      .eq("status", "completed")
      .order("completed_at", { ascending: false });

    separationRecords = (pastCases ?? []).map((raw) => {
      const r = raw as Record<string, unknown>;
      const tenantObj = (Array.isArray(r.tenant) ? r.tenant[0] : r.tenant) as
        | { name?: string | null }
        | null;
      const empObj = (Array.isArray(r.employee) ? r.employee[0] : r.employee) as
        | { job_title?: string | null; start_date?: string | null; end_date?: string | null }
        | null;
      const fp = r.final_pay_breakdown as { net_final_pay?: number } | null;

      return {
        caseId: String(r.id),
        companyName: tenantObj?.name?.trim() || "Former Employer",
        position: empObj?.job_title?.trim() || "Former Employee",
        startDate: empObj?.start_date ?? null,
        endDate: empObj?.end_date || String(r.last_working_day),
        netFinalPay: typeof fp?.net_final_pay === "number" ? fp.net_final_pay : null,
        finalPayPdfPath: (r.final_pay_pdf_path as string | null) ?? null,
        coePdfPath: (r.coe_pdf_path as string | null) ?? null,
        coeIncludeCompensation: Boolean(r.coe_include_compensation),
      };
    });
  } catch {
    separationRecords = [];
  }

  return <SeparationRecordsVault records={separationRecords} />;
}

export default async function ProfilePage() {
  const user = await getCachedUser();

  if (!user) {
    redirect("/login");
  }

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;
  const [profile, routing] = await Promise.all([
    getCachedProfile(user.id),
    getCachedRoutingContext(user.id, authRole),
  ]);

  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  const authPhone = ((user.user_metadata?.phone ?? rawMetadata.phone) as string | undefined) ?? "";
  const { firstName: derivedFirstName, lastName: derivedLastName } = (() => {
    const first = normalizeName(metadata.first_name ?? rawMetadata.first_name);
    const last = normalizeName(metadata.last_name ?? rawMetadata.last_name);
    if (first || last) return { firstName: first, lastName: last };

    const fullName = normalizeName(metadata.full_name ?? rawMetadata.full_name ?? metadata.name ?? rawMetadata.name);
    if (fullName) {
      const [firstFromFull, ...rest] = fullName.split(/\s+/);
      return {
        firstName: firstFromFull ?? "",
        lastName: rest.join(" "),
      };
    }

    const fallback = normalizeName((user.email ?? "").split("@")[0]).replace(/[._-]+/g, " ").trim();
    return {
      firstName: fallback || "User",
      lastName: "",
    };
  })();

  let resolvedProfile = profile;
  try {
    const currentFirst = normalizeName(profile?.first_name);
    const currentLast = normalizeName(profile?.last_name);
    const shouldSync = (derivedFirstName || derivedLastName) && (currentFirst !== derivedFirstName || currentLast !== derivedLastName);

    if (profile?.id && shouldSync) {
      const admin = getAdminClient();
      const { error: updateError } = await admin
        .from("profiles")
        .update({ first_name: derivedFirstName, last_name: derivedLastName })
        .eq("id", profile.id);

      if (!updateError) {
        resolvedProfile = {
          ...profile,
          first_name: derivedFirstName,
          last_name: derivedLastName,
        };
      }
    }
  } catch {
    // Non-blocking: page still renders with fallback name.
  }

  const displayEmail = profile?.email || user.email || "No email";
  const primaryIdentity = {
    firstName: resolvedProfile?.first_name ?? null,
    lastName: resolvedProfile?.last_name ?? null,
    fullName: (resolvedProfile as { full_name?: string | null } | null)?.full_name ?? null,
    email: displayEmail,
  };
  const fallbackIdentity = {
    firstName: normalizeName(metadata.first_name ?? rawMetadata.first_name),
    lastName: normalizeName(metadata.last_name ?? rawMetadata.last_name),
    fullName: deriveMetadataName(metadata, rawMetadata, user.email),
    email: user.email ?? null,
  };
  const displayName = resolveUserDisplayName(primaryIdentity, fallbackIdentity);
  const userInitials = computeUserInitials(primaryIdentity, fallbackIdentity);
  const displayPhone = resolvedProfile?.phone || authPhone || "No phone number";

  const effective = routing.role;

  if (effective === "employee") {
    redirect("/employee/dashboard");
  }
  if (!isCandidateRole(effective)) {
    redirect("/hr");
  }

  return (
    <PageContainer>
      <div className="w-full min-w-0 space-y-6">
        <PortalHeroBanner
          eyebrow="Applicant Profile"
          title={displayName}
          keepBadgeRightOnMobile
          className="px-4 py-6 sm:px-6 sm:py-8"
          avatar={
            resolvedProfile?.avatar_url ? (
              <img
                src={resolvedProfile.avatar_url}
                alt={displayName}
                className="h-12 w-12 shrink-0 rounded-full border border-white/25 object-cover sm:h-14 sm:w-14"
              />
            ) : (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/25 bg-white/15 text-base font-extrabold text-white sm:h-14 sm:w-14 sm:text-lg">
                {userInitials}
              </div>
            )
          }
          badge={
            <PwaSignOutButton variant="banner" className="whitespace-nowrap shrink-0" />
          }
        >
          <div className="space-y-2.5 border-t border-white/10 pt-3.5">
            <p className="text-sm font-medium leading-snug text-indigo-100/95 break-words">
              {displayEmail}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-white">
                {roleLabel(effective)}
              </span>
              {resolvedProfile?.work_setup ? (
                <span className="inline-flex items-center rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-indigo-100">
                  Preferred: {resolvedProfile.work_setup.replace(/_/g, " ")}
                </span>
              ) : null}
              {displayPhone && displayPhone !== "No phone number" ? (
                <span className="inline-flex items-center rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-indigo-100">
                  {displayPhone}
                </span>
              ) : null}
            </div>
          </div>
        </PortalHeroBanner>

        {/* Responsive Equal-Size 2-Column Desktop Layout */}
        <div className="grid w-full grid-cols-1 gap-6 lg:grid-cols-2 items-stretch min-w-0">
          {/* Left Card: Account Details */}
          <WorkspaceCard variant="glass" className="flex h-full flex-col space-y-4 p-5 sm:p-6 min-w-0">
            <div className="flex items-center gap-3">
              <WorkspaceIconBadge tone="indigo">
                <UserCheck className="h-5 w-5" />
              </WorkspaceIconBadge>
              <h2 className="text-base font-bold text-[#1E1B4B]">Account Details</h2>
            </div>
            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
              <WorkspaceCard variant="inset" className="p-3.5">
                <p className="text-xs text-[#5B5896]">Name</p>
                <p className="mt-0.5 text-sm font-semibold text-[#1E1B4B]">{displayName}</p>
              </WorkspaceCard>
              <WorkspaceCard variant="inset" className="p-3.5">
                <p className="text-xs text-[#5B5896]">Email</p>
                <p className="mt-0.5 text-sm font-semibold text-[#1E1B4B] break-all">{displayEmail}</p>
              </WorkspaceCard>
              <WorkspaceCard variant="inset" className="p-3.5">
                <p className="text-xs text-[#5B5896]">Phone Number</p>
                <p className="mt-0.5 text-sm font-semibold text-[#1E1B4B]">{displayPhone}</p>
              </WorkspaceCard>
              <WorkspaceCard variant="inset" className="p-3.5">
                <p className="text-xs text-[#5B5896]">Account Type</p>
                <p className="mt-0.5 text-sm font-semibold capitalize text-[#1E1B4B]">
                  {roleLabel(effective)}
                </p>
              </WorkspaceCard>
            </div>
          </WorkspaceCard>

          {/* Right Card: Editable Personal & Location Details */}
          <div className="h-full min-w-0">
            <ProfileDetailsForm profile={resolvedProfile ?? null} />
          </div>
        </div>

        {/* Bottom Links & Alumni Vault */}
        <div className="space-y-6 min-w-0">
          {isCandidateRole(effective) && (
            <Link
              href="/applicant/resume"
              prefetch={true}
              className="flex items-center justify-between rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-4 text-sm font-semibold text-[#1E1B4B] shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] transition-colors hover:border-[#1E1B4B]/30"
            >
              <div className="flex items-center gap-3">
                <WorkspaceIconBadge tone="indigo">
                  <FileText className="h-4 w-4" />
                </WorkspaceIconBadge>
                <span>My Resumes</span>
              </div>
              <ArrowRight className="h-4 w-4 text-[#5B5896]" />
            </Link>
          )}
          <Suspense
            fallback={
              <div className="h-24 animate-pulse rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)]" />
            }
          >
            <SeparationRecordsSection userId={user.id} />
          </Suspense>
        </div>
      </div>
    </PageContainer>
  );
}
