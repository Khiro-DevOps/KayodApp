import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Dashboard",
};
import { isHRRole } from "@/lib/roles";
import { getDefaultHrLandingPath } from "@/lib/rbac/permissions";
import { resolveUserRoutingContext } from "@/lib/offboarding-server";
import { redirect } from "next/navigation";

export default async function DashboardRedirectPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> })
    .raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as
    | string
    | undefined;

  const routing = await resolveUserRoutingContext(user.id, authRole);

  if (routing.role === "employee") {
    redirect("/employee/dashboard");
  }

  if (isHRRole(routing.role)) {
    redirect(getDefaultHrLandingPath(routing.hrRole, routing.isTenantOwner));
  }

  redirect("/applicant/dashboard");
}
