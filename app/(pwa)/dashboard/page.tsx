import { createClient } from "@/lib/supabase/server";
import { effectiveRole, isHRRole } from "@/lib/roles";
import { getDefaultHrLandingPath } from "@/lib/rbac/permissions";
import { redirect } from "next/navigation";

export default async function DashboardRedirectPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, hr_role, is_tenant_owner")
    .eq("id", user.id)
    .maybeSingle<{
      role: string | null;
      hr_role: string | null;
      is_tenant_owner: boolean | null;
    }>();

  const role = effectiveRole(profile?.role, authRole);

  if (role === "employee") {
    redirect("/employee/dashboard");
  }

  if (isHRRole(role)) {
    redirect(getDefaultHrLandingPath(profile?.hr_role, profile?.is_tenant_owner));
  }

  redirect("/applicant/dashboard");
}