import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { resolveUserRoutingContext } from "@/lib/offboarding-server";
import type { Profile } from "@/lib/types";

import PwaShell from "@/components/layout/pwa-shell";

export default async function ApplicantLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return <>{children}</>;
  }

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;
  const [{ data: profile }, routing] = await Promise.all([
    supabase
      .from("profiles")
      .select("role, first_name, last_name")
      .eq("id", user.id)
      .maybeSingle<Pick<Profile, "role" | "first_name" | "last_name">>(),
    resolveUserRoutingContext(user.id, authRole),
  ]);

  const role = routing.role;

  if (role === "employee") {
    redirect("/employee/dashboard");
  }

  if (role === "hr_manager" || role === "admin") {
    redirect("/hr");
  }

  const first = (profile?.first_name || (typeof user.user_metadata?.first_name === "string" ? user.user_metadata.first_name : "")).trim();
  const last = (profile?.last_name || (typeof user.user_metadata?.last_name === "string" ? user.user_metadata.last_name : "")).trim();
  const userInitials = first && last
    ? `${first[0]}${last[0]}`.toUpperCase()
    : first
      ? first.slice(0, 2).toUpperCase()
      : (user.email ?? "U").slice(0, 2).toUpperCase();

  return (
    <PwaShell
      variant="applicant"
      userInitials={userInitials}
      config={{
        label: "Applicant Portal",
        navItems: [
          { label: "Home", href: "/applicant/dashboard", icon: "home" },
          { label: "Jobs", href: "/applicant/jobs", icon: "work" },
          { label: "Applications", href: "/applicant/applications", icon: "assignment" },
          { label: "Resume", href: "/applicant/resume", icon: "description" },
          { label: "Profile", href: "/applicant/profile", icon: "person" },
        ],
      }}
    >
      {children}
    </PwaShell>
  );
}