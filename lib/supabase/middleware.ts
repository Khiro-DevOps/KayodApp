import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { normalizeRole } from "@/lib/roles";

// Routes that don't require authentication
const publicRoutes = [
  "/",
  "/login",
  "/register",
  "/register-choice",
  "/forgot-password",
  "/reset-password",
  "/auth/callback",
  "/sitemap.xml",
  "/robots.txt",
  "/manifest.webmanifest",
  "/manifest.json",
  "/sw.js",
  "/icon.svg",
  "/apple-touch-icon.png",
];

// Route prefixes that don't require authentication
// Include `/register` so subroutes like `/register/applicant` are public
// Also allow `/api/register` so client-side registration POSTs are not redirected to /login
const publicPrefixes = ["/register", "/api/register", "/jobs", "/offers", "/icons"];

// In development with explicit opt-in, allow dev routes to bypass middleware auth
// (individual dev routes still enforce `devRouteGuard()` auth + allowlist)
const devPrefixes =
  process.env.NODE_ENV === "development" && process.env.ENABLE_DEV_TOOLS === "true"
    ? ["/api/dev", "/dev", "/dev-tools"]
    : [];

const pwaStaticPaths = [
  "/manifest.webmanifest",
  "/manifest.json",
  "/icon.svg",
  "/apple-touch-icon.png",
  "/sw.js",
];

function isPwaStaticAsset(pathname: string): boolean {
  return (
    pwaStaticPaths.includes(pathname) ||
    pathname === "/icons" ||
    pathname.startsWith("/icons/")
  );
}

function isPublicPath(pathname: string): boolean {
  return (
    isPwaStaticAsset(pathname) ||
    publicRoutes.includes(pathname) ||
    publicPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)) ||
    devPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
  );
}

function failClosedResponse(request: NextRequest, pathname: string, status = 503): NextResponse {
  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: status === 401 ? "Unauthorized" : "Authentication service unavailable" },
      { status }
    );
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  return NextResponse.redirect(url);
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const pathname = request.nextUrl.pathname;

  // Never run auth redirects or session lookups on PWA manifest/icons/service worker assets
  if (isPwaStaticAsset(pathname)) {
    return supabaseResponse;
  }

  const publicPath = isPublicPath(pathname);

  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseAnonKey) {
      console.error("[Middleware] Missing Supabase credentials");
      return publicPath ? supabaseResponse : failClosedResponse(request, pathname, 503);
    }

    const supabase = createServerClient(
      supabaseUrl,
      supabaseAnonKey,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value }) =>
              request.cookies.set(name, value)
            );
            supabaseResponse = NextResponse.next({
              request,
            });
            cookiesToSet.forEach(({ name, value, options }) =>
              supabaseResponse.cookies.set(name, value, options)
            );
          },
        },
      }
    );

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError && process.env.NODE_ENV === "development") {
      console.error("[Middleware] Auth error:", authError.message);
    }

    // If user is not authenticated and trying to access protected route
    if (!user && !publicPath) {
      return failClosedResponse(request, pathname, 401);
    }

    // If user is authenticated and trying to access registration pages, redirect to dashboard.
    // Note: `/login` (including `/login?source=pwa`) is handled directly by `app/(auth)/login/layout.tsx`
    // so authenticated users redirect in a single hop to their role-specific dashboard.
    // Keep `/` public so the landing page remains visible even for authenticated users.
    // Allow `/register` and `/register/hr` when `?invite=` is present so invited HR users can view/accept an invite link.
    const hasInviteToken = request.nextUrl.searchParams.has("invite");
    if (
      user &&
      (pathname === "/register" || pathname === "/register/hr") &&
      !hasInviteToken
    ) {
      const url = new URL("/dashboard", request.url);
      url.search = "";
      return NextResponse.redirect(url);
    }

    // Edge role-based portal enforcement before RSC rendering
    if (user) {
      const isHrPortal = pathname === "/hr" || pathname.startsWith("/hr/");
      const isEmployeePortal =
        pathname === "/employee" ||
        pathname.startsWith("/employee/") ||
        pathname === "/employees" ||
        pathname.startsWith("/employees/");
      const isApplicantPortal = pathname === "/applicant" || pathname.startsWith("/applicant/");

      if (isHrPortal || isEmployeePortal || isApplicantPortal) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("role, tenant_id")
          .eq("id", user.id)
          .maybeSingle<{ role?: string | null; tenant_id?: string | null }>();

        const role = normalizeRole(profile?.role) ?? "candidate";
        const isHr = role === "hr_manager" || role === "admin";

        if (isHrPortal && !isHr) {
          const dest = role === "employee" ? "/employee/dashboard" : "/applicant/dashboard";
          return NextResponse.redirect(new URL(dest, request.url));
        }

        if (isApplicantPortal && role !== "candidate") {
          const dest = isHr ? "/hr" : "/employee/dashboard";
          return NextResponse.redirect(new URL(dest, request.url));
        }

        if (isEmployeePortal) {
          if (isHr) {
            let empQuery = supabase
              .from("employees")
              .select("id")
              .eq("profile_id", user.id)
              .eq("employment_status", "active")
              .limit(1);
            if (profile?.tenant_id) {
              empQuery = empQuery.eq("tenant_id", profile.tenant_id);
            }
            const { data: empRow } = await empQuery.maybeSingle();

            if (!empRow) {
              return NextResponse.redirect(new URL("/hr", request.url));
            }
          } else if (role !== "employee") {
            // Allow candidates only if they have an active/separated employee record
            // (EmployeeLayout handles activation & separated read-only mode)
            const { data: empRow } = await supabase
              .from("employees")
              .select("id")
              .eq("profile_id", user.id)
              .limit(1)
              .maybeSingle();

            if (!empRow) {
              return NextResponse.redirect(new URL("/applicant/dashboard", request.url));
            }
          }
        }
      }
    }

    return supabaseResponse;
  } catch (error) {
    console.error("[Middleware] Unexpected error:", error);
    return publicPath ? supabaseResponse : failClosedResponse(request, pathname, 503);
  }
}
