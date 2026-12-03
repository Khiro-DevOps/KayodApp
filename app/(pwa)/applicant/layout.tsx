import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { resolveUserRoutingContext } from "@/lib/offboarding-server";
import type { Profile } from "@/lib/types";

import ApplicantShell from "./applicant-shell";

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
      .select("role, first_name, last_name, avatar_url")
      .eq("id", user.id)
      .maybeSingle<Pick<Profile, "role" | "first_name" | "last_name" | "avatar_url">>(),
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
  const displayName =
    [first, last].filter(Boolean).join(" ").trim() ||
    (typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name.trim() : "") ||
    (user.email ?? "Applicant").split("@")[0];
  const userInitials = first && last
    ? `${first[0]}${last[0]}`.toUpperCase()
    : first
      ? first.slice(0, 2).toUpperCase()
      : (user.email ?? "U").slice(0, 2).toUpperCase();

  return (
    <ApplicantShell
      userId={user.id}
      initialDisplayName={displayName}
      initialUserInitials={userInitials}
      initialAvatarUrl={profile?.avatar_url ?? null}
    >
      {children}
    </ApplicantShell>
  );
}
