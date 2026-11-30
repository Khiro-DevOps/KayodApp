"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import NotificationBell from "@/components/notifications/notification-bell";
import InterviewReminderListener from "@/components/notifications/interview-reminder-listener";

export const pwaShellBackground =
  "h-screen h-dvh overflow-hidden flex flex-col w-full bg-[#FDF8F2]/80 text-[#171542] antialiased";

export const pwaAppFrame =
  "flex flex-1 min-h-0 w-full flex-col overflow-hidden bg-[#FDF8F2]/80 md:flex-row";

export const pwaNavBase =
  "fixed inset-x-0 bottom-0 z-50 flex h-16 w-full items-center justify-around border-t border-indigo-100/80 bg-white/90 px-4 backdrop-blur-md";

export const pwaNavItemBase =
  "flex min-h-[44px] flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1 text-[10px] font-medium transition-all duration-200";

export type PwaVariant = "applicant" | "employee";

export type PwaNavItem = {
  label: string;
  href: string;
  icon: string;
  exact?: boolean;
  showBadge?: boolean;
  badge?: string;
};

export type PwaShellConfig = {
  label: string;
  navItems: PwaNavItem[];
};

const defaultPwaShellConfigByVariant: Record<PwaVariant, PwaShellConfig> = {
  applicant: {
    label: "Applicant Portal",
    navItems: [
      { label: "Home", href: "/applicant/dashboard", icon: "home" },
      { label: "Jobs", href: "/applicant/jobs", icon: "work" },
      { label: "Applications", href: "/applicant/applications", icon: "assignment" },
      { label: "Resume", href: "/applicant/resume", icon: "description" },
      { label: "Profile", href: "/applicant/profile", icon: "person" },
    ],
  },
  employee: {
    label: "Employee Portal",
    navItems: [
      { label: "Home", href: "/employee/dashboard", icon: "home" },
      { label: "Schedule", href: "/employee/schedule", icon: "calendar_today" },
      { label: "Leaves", href: "/employee/leaves", icon: "event_note" },
      { label: "Payslips", href: "/employee/payslips", icon: "payments" },
      { label: "Profile", href: "/employee/profile", icon: "person" },
    ],
  },
};

const PwaShellContext = createContext(false);

export function usePwaShellContext() {
  return useContext(PwaShellContext);
}

function isActiveNavItem(pathname: string, item: PwaNavItem) {
  if (item.exact) {
    return pathname === item.href;
  }

  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function PwaDesktopNav({ variant, navItems }: { variant: PwaVariant; navItems: PwaNavItem[] }) {
  const pathname = usePathname() ?? "";

  return (
    <aside className="hidden w-[220px] shrink-0 overflow-y-auto border-r border-[#e6e4f0] bg-white md:flex md:flex-col">
      <nav className="flex-1 space-y-1 px-3 py-3">
        {navItems.map((item) => {
          const isActive = isActiveNavItem(pathname, item);

          return (
            <Link
              key={`${item.label}-${item.href}`}
              href={item.href}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                isActive ? "bg-[#EDE9F9] text-[#1E1B4B] font-semibold" : "text-[#5d5a75] hover:bg-[#FDF8F2] hover:text-[#1E1B4B]"
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">{item.icon}</span>
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}

export function RoleSidebar({
  variant,
  navItems,
}: {
  variant: PwaVariant;
  navItems?: PwaNavItem[];
}) {
  return <PwaDesktopNav variant={variant} navItems={navItems ?? defaultPwaShellConfigByVariant[variant].navItems} />;
}

function PwaMobileNav({ navItems }: { navItems: PwaNavItem[] }) {
  const pathname = usePathname() ?? "";

  return (
    <nav className={`${pwaNavBase} md:hidden`}>
      {navItems.map((item) => {
        const isActive = isActiveNavItem(pathname, item);

        return (
          <Link
            key={`${item.label}-${item.href}`}
            href={item.href}
            className={`${pwaNavItemBase} text-center ${
              isActive ? "bg-[#e9e5ff] text-[#2d2b68]" : "text-[#5d5a75] hover:text-[#2d2b68]"
            }`}
          >
            <span className="relative flex items-center justify-center">
              <span
                className="material-symbols-outlined text-[22px]"
                style={{ fontVariationSettings: isActive ? "'FILL' 1" : "'FILL' 0" }}
              >
                {item.icon}
              </span>
              {item.showBadge && item.badge ? (
                <span className="absolute -right-2 -top-1 min-w-5 rounded-full border border-[#e6e4f0] bg-[#ef4444] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                  {item.badge}
                </span>
              ) : null}
            </span>
            <span className="uppercase tracking-[0.08em]">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function BottomNav({ navItems }: { navItems?: PwaNavItem[] }) {
  return <PwaMobileNav navItems={navItems ?? defaultPwaShellConfigByVariant.applicant.navItems} />;
}

export function PwaSignOutButton() {
  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = "/login";
  }

  return (
    <button
      type="button"
      onClick={handleSignOut}
      className="inline-flex items-center gap-2 rounded-xl border border-danger px-4 py-2.5 text-sm font-medium text-danger transition-colors hover:bg-red-50"
    >
      <span className="material-symbols-outlined text-[18px]">logout</span>
      Sign Out
    </button>
  );
}

function getPageHeader(pathname: string, variant: PwaVariant) {
  const pageHeaders = variant === "employee"
    ? [
        { prefix: "/employee/schedule", title: "My Schedule", description: "Review your upcoming shifts and work schedule." },
        { prefix: "/employee/leaves", title: "Leave Requests", description: "Review and manage your leave requests." },
        { prefix: "/employee/team", title: "My Team", description: "View your direct reports, approvals, and technical interviews." },
        { prefix: "/employee/payslips", title: "My Payslips", description: "View and download your pay statements." },
        { prefix: "/employee/profile", title: "My Profile", description: "Keep your personal details up to date." },
        { prefix: "/employee/dashboard", title: "Employee Dashboard", description: "Review schedules, leave requests, payslips, and daily work updates." },
      ]
    : [
        { prefix: "/applicant/jobs", title: "Browse Jobs", description: "Explore open roles and find your next opportunity." },
        { prefix: "/applicant/applications", title: "My Applications", description: "Track your applications and interview progress." },
        { prefix: "/applicant/interviews", title: "My Interviews", description: "Review upcoming and completed interviews." },
        { prefix: "/applicant/resume", title: "Resume", description: "Manage the resumes you use for applications." },
        { prefix: "/applicant/profile", title: "My Profile", description: "Keep your personal details up to date." },
        { prefix: "/applicant/dashboard", title: "Applicant Dashboard", description: "Track jobs, applications, interviews, and your resume from one place." },
      ];

  return pageHeaders.find((page) => pathname === page.prefix || pathname.startsWith(`${page.prefix}/`)) ?? {
    title: variant === "employee" ? "Employee Portal" : "Applicant Portal",
    description: "Manage your Kayod account.",
  };
}

function computeInitials(firstName?: string | null, lastName?: string | null, email?: string | null): string {
  const first = (firstName ?? "").trim();
  const last = (lastName ?? "").trim();
  if (first && last) {
    return `${first[0]}${last[0]}`.toUpperCase();
  }
  if (first) {
    return first.slice(0, 2).toUpperCase();
  }
  const emailHandle = (email ?? "").split("@")[0]?.trim() ?? "";
  return emailHandle ? emailHandle.slice(0, 2).toUpperCase() : "U";
}

export default function PwaShell({
  variant,
  config,
  userInitials,
  initialCompanyName,
  children,
}: {
  variant: PwaVariant;
  config?: PwaShellConfig;
  userInitials?: string;
  initialCompanyName?: string | null;
  children: ReactNode;
}) {
  const resolvedConfig = config ?? defaultPwaShellConfigByVariant[variant];
  const pathname = usePathname() ?? "";
  const pageHeader = getPageHeader(pathname, variant);
  const [companyName, setCompanyName] = useState<string | null>(
    initialCompanyName?.trim() || null
  );
  const [initials, setInitials] = useState<string>(userInitials || "U");

  useEffect(() => {
    let isMounted = true;
    const supabase = createClient();
    async function loadUserContext() {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user || !isMounted) return;

        const metaFirst = typeof user.user_metadata?.first_name === "string" ? user.user_metadata.first_name : "";
        const metaLast = typeof user.user_metadata?.last_name === "string" ? user.user_metadata.last_name : "";

        if (!userInitials) {
          setInitials(computeInitials(metaFirst, metaLast, user.email));
        }

        if (variant === "employee") {
          const metaCompany =
            user.user_metadata?.company_name ||
            user.app_metadata?.company_name;

          if (metaCompany && isMounted) {
            setCompanyName(metaCompany);
          }
        }

        const { data: profile } = await supabase
          .from("profiles")
          .select("first_name, last_name, tenant_id, tenants(name)")
          .eq("id", user.id)
          .maybeSingle();

        const typedProfile = profile as {
          first_name?: string | null;
          last_name?: string | null;
          tenant_id: string | null;
          tenants: { name: string } | null;
        } | null;

        if (isMounted && typedProfile) {
          if (!userInitials) {
            setInitials(
              computeInitials(
                typedProfile.first_name || metaFirst,
                typedProfile.last_name || metaLast,
                user.email
              )
            );
          }
          if (variant === "employee" && typedProfile.tenants?.name) {
            setCompanyName(typedProfile.tenants.name);
            return;
          }
        }

        if (variant === "employee" && profile?.tenant_id && isMounted) {
          const { data: tenant } = await supabase
            .from("tenants")
            .select("name")
            .eq("id", profile.tenant_id)
            .maybeSingle();
          if (tenant?.name && isMounted) {
            setCompanyName(tenant.name);
            return;
          }
        }

        if (variant === "employee" && !initialCompanyName && isMounted) {
          try {
            const res = await fetch("/api/profile", { credentials: "include" });
            if (res.ok) {
              const json = (await res.json()) as { company_name?: string | null };
              if (json.company_name?.trim() && isMounted) {
                setCompanyName(json.company_name.trim());
              }
            }
          } catch {
            // Fallback gracefully
          }
        }
      } catch {
        // Fallback gracefully
      }
    }
    void loadUserContext();
    return () => {
      isMounted = false;
    };
  }, [variant, userInitials, initialCompanyName]);

  const isApplicantDashboard = variant === "applicant" && pathname === "/applicant/dashboard";
  const isInterviewRoom =
    /^\/applicant\/interviews\/[^/]+\/room(?:\/|$)/.test(pathname ?? "") ||
    /^\/employee\/team\/interviews\/[^/]+(?:\/|$)/.test(pathname ?? "");

  return (
    <PwaShellContext.Provider value>
      <div className={`pwa-portal-shell ${pwaShellBackground}`} data-pwa-shell={variant}>
        {/* HEADER: #1C1A4E unified top bar pinned above scroll container */}
        <header
          className={`${
            isInterviewRoom ? "hidden md:flex" : "flex"
          } shrink-0 z-30 min-h-[72px] items-center justify-between gap-6 bg-[#1C1A4E] px-6 py-3 text-white shadow-[0_8px_20px_rgba(30,27,75,0.18)]`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <Link href={variant === "employee" ? "/employee/dashboard" : "/applicant/dashboard"} className="shrink-0 text-xl font-bold tracking-tight text-white transition-opacity hover:opacity-90">
              Kayod
            </Link>
            <div className="h-4 w-px shrink-0 bg-white/20" />
            <div className="flex min-w-0 items-center rounded-md border border-white/10 bg-white/10 px-3 py-1 text-xs font-medium text-white/90">
              <span className="truncate">
                {variant === "employee"
                  ? companyName
                    ? `${companyName} Employee Portal`
                    : "Employee Portal"
                  : resolvedConfig.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <InterviewReminderListener />
            <NotificationBell />
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-xs font-bold text-[#1E1B4B]">
              {initials}
            </div>
            <div className="hidden md:flex items-center gap-2">
              <Link
                href={variant === "employee" ? "/employee/profile" : "/applicant/profile"}
                className="p-2 text-white/80 hover:bg-white/10 rounded-full transition-colors"
                title="Settings"
              >
                <span className="material-symbols-outlined text-[20px]">settings</span>
              </Link>
              <PwaSignOutButton />
            </div>
          </div>
        </header>

        <div className={pwaAppFrame}>
          <PwaDesktopNav variant={variant} navItems={resolvedConfig.navItems} />

          <div className="flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden">
            <main className={`flex-1 w-full min-w-0 min-h-0 overflow-y-auto bg-transparent ${isInterviewRoom ? "pb-0 md:pb-10" : "pb-24 md:pb-10"}`}>
              {children}
            </main>
            {!isInterviewRoom && <PwaMobileNav navItems={resolvedConfig.navItems} />}
          </div>
        </div>
      </div>
    </PwaShellContext.Provider>
  );
}