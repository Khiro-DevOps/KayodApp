import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Onboarding",
};
import { createClient } from "@/lib/supabase/server";
import { getEmployeeOnboardingProgress } from "@/app/actions/onboarding-documents";
import DocumentUploadCard from "./_components/DocumentUploadCard";
import PageContainer from "@/components/ui/page-container";
import { WorkspaceCard } from "@/components/hr/WorkspaceCard";
import { PortalHeroBanner, PortalHeroStatTile } from "@/components/pwa/PortalHeroBanner";

export const revalidate = 0;

export default async function EmployeeOnboardingPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const res = await getEmployeeOnboardingProgress();

  if (!res.success || !res.data) {
    return (
      <PageContainer>
        <div className="w-full max-w-xl mx-auto p-6 text-center space-y-4">
          <div className="rounded-2xl border border-rose-500/20 bg-rose-500/5 p-8">
            <h2 className="font-semibold text-rose-600 text-lg">
              Onboarding Error
            </h2>
            <p className="text-sm text-text-muted mt-2">
              {res.error || "Unable to load onboarding document requirements. Please contact HR."}
            </p>
          </div>
        </div>
      </PageContainer>
    );
  }

  const { items, completionPercentage, approvedCount, totalRequirements, counts } = res.data;

  return (
    <PageContainer>
      <div className="w-full min-w-0 space-y-6">
        <PortalHeroBanner
          eyebrow="Pre-Employment & Onboarding"
          title="Document Submission"
          subtitle="Complete your pre-employment and onboarding document verification."
          badge={
            <span className="inline-flex items-center rounded-full border border-white/20 bg-white/15 px-3.5 py-1 text-xs font-bold text-white">
              {approvedCount} of {totalRequirements} Approved ({completionPercentage}%)
            </span>
          }
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <PortalHeroStatTile label="Pending" value={counts.pending} />
            <PortalHeroStatTile label="Under Review" value={counts.submitted} />
            <PortalHeroStatTile label="Approved" value={counts.approved} />
            <PortalHeroStatTile label="Rejected" value={counts.rejected} />
          </div>
        </PortalHeroBanner>

        <WorkspaceCard variant="glass" className="p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between text-xs font-semibold text-[#1E1B4B]">
            <span>Overall Verification Progress</span>
            <span>{completionPercentage}%</span>
          </div>
          <div className="w-full bg-[#ECEAF9] rounded-full h-2.5 overflow-hidden">
            <div
              className="bg-[#1E1B4B] h-full rounded-full transition-all duration-500 ease-out"
              style={{ width: `${completionPercentage}%` }}
            />
          </div>
        </WorkspaceCard>

        {/* Requirements List */}
        <div className="space-y-4 min-w-0">
          <h2 className="text-sm font-bold text-[#1E1B4B] uppercase tracking-wider px-1">
            Documents Checklist ({totalRequirements} Required)
          </h2>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start min-w-0">
            {items.map((item) => (
              <DocumentUploadCard
                key={item.requirement.id}
                item={item}
              />
            ))}
          </div>
        </div>
      </div>
    </PageContainer>
  );
}
