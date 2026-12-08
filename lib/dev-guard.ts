import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function devRouteGuard(): Promise<NextResponse | null> {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.ENABLE_DEV_TOOLS !== "true"
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return null;
}
