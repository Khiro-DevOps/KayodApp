import { redirect } from "next/navigation";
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
    <div className="mx-auto max-w-6xl space-y-6 pb-16">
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
    </div>
  );
}
