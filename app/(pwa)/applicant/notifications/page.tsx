import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Notifications",
};
import { redirect } from "next/navigation";
import PageContainer from "@/components/ui/page-container";
import type { Notification } from "@/lib/types";
import { filterNotificationsForPortal } from "@/lib/notification-scope";
import PortalNotificationsView from "@/components/notifications/PortalNotificationsView";

export default async function ApplicantNotificationsPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: rawNotifications } = await supabase
    .from("notifications")
    .select("*")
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
