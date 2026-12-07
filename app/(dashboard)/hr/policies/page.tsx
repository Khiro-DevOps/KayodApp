import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "Policies",
};
import { getHrSessionContext } from "@/lib/rbac/server";
import { getTenantCompanyPoliciesAction } from "@/app/actions/company-policies";
import HrPoliciesPageClient from "@/components/hr/HrPoliciesPageClient";

export const dynamic = "force-dynamic";

export default async function HrPoliciesPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  const ctx = await getHrSessionContext();
  if (!ctx) {
    redirect("/login");
  }

  const sp = searchParams ? await searchParams : {};
  const initialTab =
    sp?.tab === "library" || sp?.tab === "tags" || sp?.tab === "tier2"
      ? "library"
      : "company";

  const policiesResult = await getTenantCompanyPoliciesAction();

  return (
    <HrPoliciesPageClient
      companyName={policiesResult.companyName}
      initialPolicies={policiesResult.policies}
      initialRoleClauses={policiesResult.roleClauseLibrary}
      canEditTier1={policiesResult.canEdit}
      isHrAdmin={policiesResult.isHrAdmin}
      canManageHrSignature={policiesResult.canManageHrSignature}
      hrSignaturePreviewUrl={policiesResult.hrSignaturePreviewUrl}
      hrRole={policiesResult.hrRole}
      initialTab={initialTab}
    />
  );
}
