import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Notifications",
};
import { redirect } from "next/navigation";
import PageContainer from "@/components/ui/page-container";
import type { Notification } from "@/lib/types";
import { filterNotificationsForPortal } from "@/lib/notification-scope";
import HRNotificationsClient from "./hr-notifications-client";
import { effectiveRole, isHRRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

export default async function HRNotificationsPage() {
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const rawMetadata = ((user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMetadata.role) as string | undefined;

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle<{ role: string | null }>();

  const role = effectiveRole(profile?.role, authRole);
  if (!isHRRole(role)) {
    redirect("/dashboard");
  }

  let { data: rawNotifications, error: notifError } = await supabase
    .from("notifications")
    .select("*")
    .eq("recipient_id", user.id)
    .eq("portal_scope", "hr")
    .order("created_at", { ascending: false })
    .returns<Notification[]>();

  if (
    notifError &&
    (notifError.message?.includes("portal_scope") ||
      notifError.message?.includes("schema cache"))
  ) {
    const fallback = await supabase
      .from("notifications")
      .select("*")
      .eq("recipient_id", user.id)
      .order("created_at", { ascending: false })
      .returns<Notification[]>();
    rawNotifications = fallback.data;
  }

  const notifications = filterNotificationsForPortal(
    rawNotifications ?? [],
    "hr"
  );

  return (
    <PageContainer>
      <HRNotificationsClient notifications={notifications ?? []} />
    </PageContainer>
  );
}
