import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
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
    <div className="space-y-6">
      <div className="flex items-center gap-3.5 border-b border-[#1E1B4B]/[0.08] pb-5">
        <Link
          href="/hr/profile"
          aria-label="Back to HR Profile"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#1E1B4B]/10 bg-white text-[#1E1B4B] shadow-xs transition-colors hover:bg-[#ECEAF9]"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#5B5896]">
            ACCOUNT SETTINGS
          </p>
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-[#1E1B4B]">
            HR Personal &amp; Account Details
          </h1>
        </div>
      </div>

      <HrProfileDetailsClient
        profile={profile ?? null}
        email={profile?.email || user.email || ""}
      />
    </div>
  );
}
