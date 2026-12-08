import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveUserRoutingContext } from "@/lib/offboarding-server";
import { isHRRole } from "@/lib/roles";
import { getDefaultHrLandingPath } from "@/lib/rbac/permissions";
import { safeNext } from "@/lib/safe-redirect";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const nextParam = searchParams.get("next");

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error && data.user) {
      // Password recovery callback goes straight to /reset-password
      if (nextParam === "/reset-password") {
        return NextResponse.redirect(`${origin}/reset-password`);
      }

      // Resolve authoritative role strictly from public.profiles / employees (never user_metadata.role)
      const routing = await resolveUserRoutingContext(data.user.id);
      if (isHRRole(routing.role) && (!nextParam || !nextParam.trim())) {
        const hrHome = getDefaultHrLandingPath(routing.hrRole, routing.isTenantOwner);
        return NextResponse.redirect(`${origin}${hrHome}`);
      }
      const destination = safeNext(nextParam, routing.role);
      return NextResponse.redirect(`${origin}${destination}`);
    }
  }

  return NextResponse.redirect(`${origin}/login?error=Could+not+authenticate`);
}
