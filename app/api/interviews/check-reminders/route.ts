import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { dispatchDueInterviewReminders } from "@/lib/interview-reminders-server";

async function handleCheckReminders(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  const isCronAuthorized = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

  let scopedUserId: string | undefined;
  if (!isCronAuthorized) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    scopedUserId = user.id;
  }

  const result = await dispatchDueInterviewReminders({ userId: scopedUserId });
  return NextResponse.json({ ok: true, ...result });
}

export async function GET(request: Request) {
  return handleCheckReminders(request);
}

export async function POST(request: Request) {
  return handleCheckReminders(request);
}
