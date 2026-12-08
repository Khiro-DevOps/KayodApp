import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isHRRole } from "@/lib/roles";
import { getDefaultHrLandingPath } from "@/lib/rbac/permissions";
import { resolveUserRoutingContext } from "@/lib/offboarding-server";

export const metadata: Metadata = {
  title: "Login",
};

export default async function LoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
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
  } catch (err) {
    // Re-throw Next.js redirect errors; ignore transient auth lookup failures so login still renders
    if (
      err &&
      typeof err === "object" &&
      "digest" in err &&
      typeof (err as { digest?: unknown }).digest === "string" &&
      (err as { digest: string }).digest.startsWith("NEXT_REDIRECT")
    ) {
      throw err;
    }
  }

  return children;
}
