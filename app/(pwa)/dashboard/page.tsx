import type { Metadata } from "next";
import { getCachedRoutingContext, getCachedUser } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Dashboard",
};
import { isHRRole } from "@/lib/roles";
import { getDefaultHrLandingPath } from "@/lib/rbac/permissions";
import { redirect } from "next/navigation";

export default async function DashboardRedirectPage() {
  const user = await getCachedUser();

  if (!user) {
    redirect("/login");
  }

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> })
    .raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as
    | string
    | undefined;

  const routing = await getCachedRoutingContext(user.id, authRole);

  if (routing.role === "employee") {
    redirect("/employee/dashboard");
  }

  if (isHRRole(routing.role)) {
    redirect(getDefaultHrLandingPath(routing.hrRole, routing.isTenantOwner));
  }

  redirect("/applicant/dashboard");
}
