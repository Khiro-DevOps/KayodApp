"use server";

import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

export async function markNotificationRead(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const notificationId = formData.get("notification_id") as string;
  if (!notificationId) return;

  await supabase
    .from("notifications")
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq("id", notificationId)
    .eq("recipient_id", user.id); // ← fixed from user_id

  revalidatePath("/notifications");
  revalidatePath("/applicant/notifications");
  revalidatePath("/employee/notifications");
}

export async function markAllNotificationsRead() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  await supabase
    .from("notifications")
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq("recipient_id", user.id) // ← fixed from user_id
    .eq("is_read", false);

  revalidatePath("/notifications");
  revalidatePath("/applicant/notifications");
  revalidatePath("/employee/notifications");
}