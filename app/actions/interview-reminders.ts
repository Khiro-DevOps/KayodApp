"use server";

import { createClient } from "@/lib/supabase/server";
import { dispatchDueInterviewReminders } from "@/lib/interview-reminders-server";

export async function checkAndDispatchDueInterviewRemindersAction() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      success: false as const,
      checked: 0,
      dispatched: 0,
      notificationsInserted: 0,
      userReminders: [],
    };
  }

  const result = await dispatchDueInterviewReminders({ userId: user.id });
  return { success: true as const, ...result };
}
