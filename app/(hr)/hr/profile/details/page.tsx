import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import PageContainer from "@/components/ui/page-container";
import { effectiveRole, isHRRole } from "@/lib/roles";
import type { Profile } from "@/lib/types";
import HrProfileDetailsClient from "./hr-profile-details-client";

export const metadata = {
  title: "Edit HR Profile Details | Kayod HR",
};

export default async function HrProfileDetailsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle<Profile>();

  const effective = effectiveRole(profile?.role, authRole);
  if (!isHRRole(effective)) {
    redirect("/dashboard");
  }

  return (
    <PageContainer>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <Link
              href="/hr/profile"
              className="inline-flex items-center gap-1 text-xs font-bold text-[#1C1A4E] hover:underline"
            >
              ← Back to HR Profile
            </Link>
            <h1 className="mt-1 font-h1 text-2xl font-bold text-text-main">
              HR Personal &amp; Account Details
            </h1>
          </div>
        </div>

        <HrProfileDetailsClient
          profile={profile ?? null}
          email={profile?.email || user.email || ""}
        />
      </div>
    </PageContainer>
  );
}
