import type { Metadata } from "next";
import { createClient, getCachedUser } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Notifications",
};
import { redirect } from "next/navigation";
import PageContainer from "@/components/ui/page-container";
import type { Notification } from "@/lib/types";
import { filterNotificationsForPortal } from "@/lib/notification-scope";
import PortalNotificationsView from "@/components/notifications/PortalNotificationsView";

export default async function ApplicantNotificationsPage() {
  const [supabase, user] = await Promise.all([createClient(), getCachedUser()]);
  if (!user) redirect("/login");

  const { data: rawNotifications } = await supabase
    .from("notifications")
    .select("id, recipient_id, sender_id, type, portal_scope, metadata, title, body, action_url, is_read, read_at, created_at")
    .eq("recipient_id", user.id)
    .order("created_at", { ascending: false })
    .returns<Notification[]>();

  const notifications = filterNotificationsForPortal(
    rawNotifications ?? [],
    "applicant"
  );

  return (
    <PageContainer>
      <PortalNotificationsView
        portal="applicant"
        initialNotifications={notifications}
        userId={user.id}
      />
    </PageContainer>
  );
}
