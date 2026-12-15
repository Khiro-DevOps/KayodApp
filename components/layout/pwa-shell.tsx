"use client";

import Link from "next/link";
import { KayodLogo } from "@/components/brand/KayodLogo";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from "react";
import {
  Banknote,
  Briefcase,
  CalendarCheck,
  CalendarDays,
  ClipboardList,
  FileText,
  Home,
  LogOut,
  User,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import NotificationBell from "@/components/notifications/notification-bell";
import { NotificationsProvider } from "@/components/shared/NotificationsProvider";
import InterviewReminderListener from "@/components/notifications/interview-reminder-listener";
import { AmbientCanvas } from "@/components/ui/option-b-surfaces";

export const pwaShellBackground =
  "h-dvh min-h-[100dvh] overflow-hidden overflow-x-hidden flex flex-col w-full bg-slate-50 text-[#1E1B4B] antialiased";

export const pwaAppFrame =
  "relative flex flex-1 min-h-0 min-w-0 w-full lg:pl-[220px] overflow-hidden";

export const pwaNavBase =
  "fixed bottom-[calc(12px+env(safe-area-inset-bottom))] inset-x-3 z-50 flex h-14 items-center justify-around gap-1 rounded-full border border-[#1E1B4B]/10 bg-white/95 px-2 py-1.5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.18)] backdrop-blur-md";

export const pwaNavItemBase =
  "relative flex h-11 flex-1 items-center justify-center rounded-full transition-all duration-150";

const PWA_NAV_ICON_MAP: Record<string, LucideIcon> = {
  home: Home,
  calendar_today: CalendarDays,
  event_note: CalendarCheck,
  groups: Users,
  payments: Banknote,
  person: User,
  work: Briefcase,
  assignment: ClipboardList,
  description: FileText,
  event: Video,
  exit_to_app: LogOut,
};

export function PwaNavLucideIcon({
  icon,
  isActive,
}: {
  icon: string;
  isActive: boolean;
}) {
  const IconComponent = PWA_NAV_ICON_MAP[icon] ?? Home;
  return (
    <IconComponent
      className="h-[23px] w-[23px]"
      strokeWidth={isActive ? 2.25 : 2.1}
      aria-hidden="true"
    />
  );
}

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
  bottomBadges?: {
    onboarding?: string | null;
    notices?: string | null;
  };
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

export const PwaShellContext = createContext(false);

export function usePwaShellContext() {
  return useContext(PwaShellContext);
}

function isActiveNavItem(pathname: string, item: PwaNavItem) {
  if (item.exact) {
    return pathname === item.href;
  }

  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function PwaDesktopNav({
  variant,
  navItems,
  bottomBadges,
  activePathname,
  onNavigate,
}: {
  variant: PwaVariant;
  navItems: PwaNavItem[];
  bottomBadges?: PwaShellConfig["bottomBadges"];
  activePathname: string;
  onNavigate: (href: string) => void;
}) {
  return (
    <aside className="hidden lg:flex lg:flex-col lg:justify-between lg:absolute lg:inset-y-0 lg:left-0 lg:top-0 lg:z-10 lg:w-[220px] border-r border-indigo-100/80 bg-white/75 p-4 backdrop-blur-xl">
      <nav className="flex-1 space-y-1 overflow-y-auto scrollbar-none">
        <p className="px-3 mb-2 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
          {variant === "employee" ? "Employee Portal" : "Applicant Portal"}
        </p>
        {navItems.map((item) => {
          const isActive = isActiveNavItem(activePathname, item);

          return (
            <Link
              key={`${item.label}-${item.href}`}
              href={item.href}
              prefetch={true}
              onClick={() => onNavigate(item.href)}
              className={`flex items-center justify-between gap-2 rounded-xl my-0.5 px-3.5 py-2.5 text-sm transition-colors ${isActive
                ? "bg-[#EDE9F9] text-[#1E1B4B] font-semibold"
                : "text-slate-600 hover:bg-white/80 hover:text-[#1E1B4B] font-medium"
                }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={`material-symbols-outlined text-[20px] ${isActive ? "text-[#1E1B4B]" : "text-slate-500"
                    }`}
                >
                  {item.icon}
                </span>
                <span className="truncate">{item.label}</span>
              </div>
              {item.badge ? (
                <span
                  className={`hidden md:inline-flex shrink-0 items-center justify-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    isActive
                      ? "bg-[#1E1B4B] text-white"
                      : "bg-[#EDE9F9] text-[#1E1B4B]"
                  }`}
                >
                  {item.badge}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      {variant === "employee" && (
        <div className="pt-2 border-t border-indigo-100/80 space-y-0.5 shrink-0">
          {(() => {
            const isOnboardingActive = activePathname.startsWith("/employee/onboarding");
            const isNoticesActive = activePathname.startsWith("/employee/notices");
            return (
              <>
                <Link
                  href="/employee/onboarding"
                  prefetch={true}
                  onClick={() => onNavigate("/employee/onboarding")}
                  className={`rounded-xl flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm transition-colors ${isOnboardingActive
                    ? "bg-[#EDE9F9] text-[#1E1B4B] font-semibold"
                    : "text-slate-600 hover:bg-white/80 hover:text-[#1E1B4B] font-medium"
                    }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="material-symbols-outlined text-[20px]">checklist</span>
                    <span className="truncate">Onboarding</span>
                  </div>
                  {bottomBadges?.onboarding ? (
                    <span
                      className={`hidden md:inline-flex shrink-0 items-center justify-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        isOnboardingActive
                          ? "bg-[#1E1B4B] text-white"
                          : "bg-[#EDE9F9] text-[#1E1B4B]"
                      }`}
                    >
                      {bottomBadges.onboarding}
                    </span>
                  ) : null}
                </Link>
                <Link
                  href="/employee/notices"
                  prefetch={true}
                  onClick={() => onNavigate("/employee/notices")}
                  className={`rounded-xl flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm transition-colors ${isNoticesActive
                    ? "bg-[#EDE9F9] text-[#1E1B4B] font-semibold"
                    : "text-slate-600 hover:bg-white/80 hover:text-[#1E1B4B] font-medium"
                    }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="material-symbols-outlined text-[20px]">campaign</span>
                    <span className="truncate">Notices</span>
                  </div>
                  {bottomBadges?.notices ? (
                    <span
                      className={`hidden md:inline-flex shrink-0 items-center justify-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        isNoticesActive
                          ? "bg-[#1E1B4B] text-white"
                          : "bg-[#EDE9F9] text-[#1E1B4B]"
                      }`}
                    >
                      {bottomBadges.notices}
                    </span>
                  ) : null}
                </Link>
              </>
            );
          })()}
        </div>
      )}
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
  const pathname = usePathname() ?? "";
  const [pendingNav, setPendingNav] = useState<{ href: string; fromPathname: string } | null>(null);
  const activePathname =
    pendingNav && pendingNav.fromPathname === pathname ? pendingNav.href : pathname;
  return (
    <PwaDesktopNav
      variant={variant}
      navItems={navItems ?? defaultPwaShellConfigByVariant[variant].navItems}
      activePathname={activePathname}
      onNavigate={(href) => setPendingNav({ href, fromPathname: pathname })}
    />
  );
}

function PwaMobileNav({
  navItems,
  activePathname,
  onNavigate,
}: {
  navItems: PwaNavItem[];
  activePathname: string;
  onNavigate: (href: string) => void;
}) {
  const mobileNavItems = navItems.filter(
    (item) => item.href !== "/employee/profile" && item.href !== "/applicant/profile"
  );

  return (
    <nav aria-label="Mobile navigation" className={`${pwaNavBase} lg:hidden`}>
      {mobileNavItems.map((item) => {
        const isActive = isActiveNavItem(activePathname, item);

        return (
          <Link
            key={`${item.label}-${item.href}`}
            href={item.href}
            prefetch={true}
            aria-label={item.label}
            title={item.label}
            aria-current={isActive ? "page" : undefined}
            onClick={() => onNavigate(item.href)}
            className={`${pwaNavItemBase} ${
              isActive
                ? "bg-[#ECEAF9] text-[#1E1B4B] ring-1 ring-inset ring-[#1E1B4B]/[0.06]"
                : "text-[#5B5896] hover:bg-[#F5F6FB] hover:text-[#1E1B4B]"
            }`}
          >
            <PwaNavLucideIcon icon={item.icon} isActive={isActive} />
            {item.showBadge && item.badge ? (
              <span className="absolute right-1.5 top-1 min-w-4 rounded-full border border-white bg-[#ef4444] px-1 py-0.5 text-[9px] font-semibold leading-none text-white">
                {item.badge}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function BottomNav({ navItems }: { navItems?: PwaNavItem[] }) {
  const pathname = usePathname() ?? "";
  const [pendingNav, setPendingNav] = useState<{ href: string; fromPathname: string } | null>(null);
  const activePathname =
    pendingNav && pendingNav.fromPathname === pathname ? pendingNav.href : pathname;
  return (
    <PwaMobileNav
      navItems={navItems ?? defaultPwaShellConfigByVariant.applicant.navItems}
      activePathname={activePathname}
      onNavigate={(href) => setPendingNav({ href, fromPathname: pathname })}
    />
  );
}

export function PwaSignOutButton({
  variant = "default",
  className = "",
}: {
  variant?: "default" | "banner";
  className?: string;
} = {}) {
  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = "/login";
  }

  const baseStyles =
    variant === "banner"
      ? "inline-flex w-fit items-center gap-1.5 rounded-lg border border-rose-300/35 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/25 hover:border-rose-300/50 cursor-pointer"
      : "inline-flex items-center gap-2 rounded-xl border border-danger px-4 py-2.5 text-sm font-medium text-danger transition-colors hover:bg-red-50 cursor-pointer";

  return (
    <button
      type="button"
      onClick={handleSignOut}
      className={`${baseStyles} ${className}`.trim()}
    >
      <span className={`material-symbols-outlined ${variant === "banner" ? "text-[16px]" : "text-[18px]"}`}>
        logout
      </span>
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
  userId = null,
  config,
  userInitials,
  initialDisplayName,
  initialAvatarUrl,
  initialCompanyName,
  canSwitchToHr = false,
  children,
}: {
  variant: PwaVariant;
  userId?: string | null;
  config?: PwaShellConfig;
  userInitials?: string;
  initialDisplayName?: string | null;
  initialAvatarUrl?: string | null;
  initialCompanyName?: string | null;
  canSwitchToHr?: boolean;
  children: ReactNode;
}) {
  const resolvedConfig = config ?? defaultPwaShellConfigByVariant[variant];
  const pathname = usePathname() ?? "";
  const [companyName, setCompanyName] = useState<string | null>(
    initialCompanyName?.trim() || null
  );
  const [displayName, setDisplayName] = useState<string>(
    initialDisplayName?.trim() || (variant === "employee" ? "Employee" : "Applicant")
  );
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl ?? null);
  const [initials, setInitials] = useState<string>(userInitials || "U");
  const [isScrolled, setIsScrolled] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [pendingNav, setPendingNav] = useState<{ href: string; fromPathname: string } | null>(null);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);

  const showHrPortalSwitcher = variant === "employee" && canSwitchToHr;

  useEffect(() => {
    if (!isProfileMenuOpen) return;
    function handleOutsideClick(event: MouseEvent) {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setIsProfileMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isProfileMenuOpen]);

  async function handleShellSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = "/login";
  }

  const activePathname =
    pendingNav && pendingNav.fromPathname === pathname ? pendingNav.href : pathname;
  const handleOptimisticNavigate = (href: string) =>
    setPendingNav({ href, fromPathname: pathname });

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      setIsScrolled((mainScrollRef.current?.scrollTop ?? 0) > 8 || window.scrollY > 8);
    });
    return () => cancelAnimationFrame(rafId);
  }, [pathname]);

  useEffect(() => {
    // Skip redundant client-side profile/tenant round-trips when server layout already hydrated them
    if (
      initialDisplayName &&
      userInitials &&
      (variant !== "employee" || initialCompanyName !== undefined)
    ) {
      return;
    }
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

        const metaName = [metaFirst, metaLast].filter(Boolean).join(" ").trim();
        if (!initialDisplayName && metaName && isMounted) {
          setDisplayName(metaName);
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
          .select("first_name, last_name, avatar_url, tenant_id, tenants(name)")
          .eq("id", user.id)
          .maybeSingle();

        const typedProfile = profile as {
          first_name?: string | null;
          last_name?: string | null;
          avatar_url?: string | null;
          tenant_id: string | null;
          tenants: { name: string } | null;
        } | null;

        if (isMounted && typedProfile) {
          const profName = [typedProfile.first_name ?? "", typedProfile.last_name ?? ""]
            .filter(Boolean)
            .join(" ")
            .trim();
          if (profName) {
            setDisplayName(profName);
          }
          if (typedProfile.avatar_url) {
            setAvatarUrl(typedProfile.avatar_url);
          }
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
  }, [variant, userInitials, initialDisplayName, initialCompanyName]);

  const isInterviewRoom =
    /^\/applicant\/interviews\/[^/]+\/room(?:\/|$)/.test(pathname ?? "") ||
    /^\/employee\/team\/interviews\/[^/]+(?:\/|$)/.test(pathname ?? "");
  const isNotificationsRoute =
    pathname === "/applicant/notifications" ||
    pathname === "/employee/notifications" ||
    pathname.endsWith("/notifications");

  const roleLabelText = variant === "employee" ? "EMPLOYEE" : "APPLICANT";
  const profileHref = variant === "employee" ? "/employee/profile" : "/applicant/profile";
  const isProfileActive =
    activePathname === profileHref || activePathname.startsWith(`${profileHref}/`);

  if (isInterviewRoom) {
    return (
      <PwaShellContext.Provider value={true}>
        <div className="h-dvh overflow-hidden flex flex-col bg-[#F8FAFC] text-[#1E1B4B]">
          <main className="flex-1 w-full min-w-0 min-h-0 overflow-y-auto">
            {children}
          </main>
        </div>
      </PwaShellContext.Provider>
    );
  }

  return (
    <NotificationsProvider userId={userId} portalScope={variant === "employee" ? "employee" : "applicant"}>
      <PwaShellContext.Provider value>
        <div className={`pwa-portal-shell ${pwaShellBackground}`} data-pwa-shell={variant}>
          {/* HEADER: #1E1B4B unified top bar (Solid #1E1B4B at all scroll positions) */}
          <header
            className={`${isInterviewRoom ? "hidden lg:flex" : "flex"
              } sticky top-0 z-40 shrink-0 h-[56px] w-full items-center justify-between gap-2 sm:gap-4 bg-[#1E1B4B] px-3 sm:px-6 text-white transition-shadow duration-200 ${isScrolled
                ? "border-b border-white/10 shadow-[0_10px_28px_-8px_rgba(15,12,41,0.38)]"
                : "border-b-0 shadow-none"
              }`}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
              <Link
                href={variant === "employee" ? "/employee/dashboard" : "/applicant/dashboard"}
                aria-label="Kayod"
                className="shrink-0 transition-opacity hover:opacity-90"
              >
                <KayodLogo variant="badge" size="sm" showWordmark={false} />
              </Link>
              <div className="h-4 w-px shrink-0 bg-white/20" />
              <div
                className="flex min-w-0 max-w-[140px] sm:max-w-[220px] lg:max-w-xs items-center rounded-md border border-white/10 bg-white/10 px-2.5 sm:px-3 py-1 text-xs font-medium text-white/90"
                title={
                  variant === "employee"
                    ? companyName
                      ? `${companyName} Employee Portal`
                      : "Employee Portal"
                    : resolvedConfig.label
                }
              >
                <span className="truncate">
                  {variant === "employee"
                    ? companyName || "Employee Portal"
                    : resolvedConfig.label}
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <InterviewReminderListener />
              <NotificationBell />
              <Link
                href={profileHref}
                className="hidden lg:inline-flex p-2 text-white/80 hover:bg-white/10 rounded-full transition-colors"
                title="Settings"
                aria-label="Profile settings"
              >
                <span className="material-symbols-outlined text-[20px]">settings</span>
              </Link>

              <div
                ref={profileMenuRef}
                className="relative flex items-center gap-2.5 ml-1 pl-3 border-l border-white/20"
              >
                {showHrPortalSwitcher ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                      aria-label="Account menu"
                      aria-expanded={isProfileMenuOpen}
                      className="flex items-center gap-2.5 text-left rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 transition-opacity hover:opacity-95 cursor-pointer"
                    >
                      <div className="text-right mr-0.5 hidden lg:block">
                        <p className="text-xs font-semibold text-white leading-tight max-w-[160px] truncate">
                          {displayName}
                        </p>
                        <p className="text-[10px] text-white/70 font-medium uppercase tracking-wider">
                          {roleLabelText}
                        </p>
                      </div>
                      {avatarUrl ? (
                        <img
                          alt={displayName}
                          className={`w-8 h-8 rounded-full object-cover border transition-all ${
                            isProfileActive || isProfileMenuOpen
                              ? "border-white ring-2 ring-white ring-offset-2 ring-offset-[#1E1B4B]"
                              : "border-white/20"
                          }`}
                          src={avatarUrl}
                        />
                      ) : (
                        <div
                          className={`w-8 h-8 rounded-full bg-white text-[#1E1B4B] border flex items-center justify-center text-xs font-bold transition-all ${
                            isProfileActive || isProfileMenuOpen
                              ? "border-white ring-2 ring-white ring-offset-2 ring-offset-[#1E1B4B]"
                              : "border-white/20"
                          }`}
                        >
                          {initials}
                        </div>
                      )}
                    </button>

                    {isProfileMenuOpen ? (
                      <div className="absolute right-0 top-full pt-2 w-56 z-50">
                        <div className="rounded-xl border border-[#1E1B4B]/10 bg-white p-1.5 shadow-xl text-[#1E1B4B]">
                          <div className="px-3 py-2 border-b border-slate-100 mb-1">
                            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                              {roleLabelText}
                            </p>
                            <p className="text-[13px] font-semibold text-[#1E1B4B] truncate">
                              {displayName}
                            </p>
                          </div>
                          <div className="space-y-0.5">
                            <Link
                              href={profileHref}
                              prefetch={true}
                              onClick={() => {
                                handleOptimisticNavigate(profileHref);
                                setIsProfileMenuOpen(false);
                              }}
                              className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium rounded-lg hover:bg-[#F5F6FB] text-[#1E1B4B] transition-colors text-left"
                            >
                              <span className="material-symbols-outlined text-[18px] text-slate-500">
                                person
                              </span>
                              My Profile
                            </Link>
                            <Link
                              href="/hr/dashboard"
                              onClick={() => setIsProfileMenuOpen(false)}
                              className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold rounded-lg bg-[#F5F6FB] hover:bg-[#EDE9F9] text-[#1E1B4B] transition-colors text-left"
                            >
                              <span className="material-symbols-outlined text-[18px] text-[#1E1B4B]">
                                swap_horiz
                              </span>
                              Switch to HR Portal
                            </Link>
                          </div>
                          <div className="my-1 border-t border-slate-100" />
                          <button
                            type="button"
                            onClick={handleShellSignOut}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold rounded-lg hover:bg-rose-50 text-rose-600 transition-colors text-left cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[18px]">logout</span>
                            Sign Out
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <Link
                    href={profileHref}
                    prefetch={true}
                    onClick={() => handleOptimisticNavigate(profileHref)}
                    aria-label="My Profile"
                    aria-current={isProfileActive ? "page" : undefined}
                    className="flex items-center gap-2.5 text-left rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 transition-opacity hover:opacity-95"
                  >
                    <div className="text-right mr-0.5 hidden lg:block">
                      <p className="text-xs font-semibold text-white leading-tight max-w-[160px] truncate">
                        {displayName}
                      </p>
                      <p className="text-[10px] text-white/70 font-medium uppercase tracking-wider">
                        {roleLabelText}
                      </p>
                    </div>
                    {avatarUrl ? (
                      <img
                        alt={displayName}
                        className={`w-8 h-8 rounded-full object-cover border transition-all ${
                          isProfileActive
                            ? "border-white ring-2 ring-white ring-offset-2 ring-offset-[#1E1B4B]"
                            : "border-white/20"
                        }`}
                        src={avatarUrl}
                      />
                    ) : (
                      <div
                        className={`w-8 h-8 rounded-full bg-white text-[#1E1B4B] border flex items-center justify-center text-xs font-bold transition-all ${
                          isProfileActive
                            ? "border-white ring-2 ring-white ring-offset-2 ring-offset-[#1E1B4B]"
                            : "border-white/20"
                        }`}
                      >
                        {initials}
                      </div>
                    )}
                  </Link>
                )}
              </div>
            </div>
          </header>

          <div className={pwaAppFrame}>
            <PwaDesktopNav
              variant={variant}
              navItems={resolvedConfig.navItems}
              bottomBadges={resolvedConfig.bottomBadges}
              activePathname={activePathname}
              onNavigate={handleOptimisticNavigate}
            />

            <main
              ref={mainScrollRef}
              onScroll={(e) => setIsScrolled(e.currentTarget.scrollTop > 8)}
              className={`relative flex-1 w-full min-w-0 min-h-0 overflow-y-auto overflow-x-hidden bg-[#F8FAFC] scrollbar-none ${
                isInterviewRoom
                  ? ""
                  : "pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-8"
              }`}
            >
              <AmbientCanvas />
              <div
                className={`relative z-10 w-full min-w-0 ${isInterviewRoom
                  ? "p-0"
                  : isNotificationsRoute
                    ? "px-4 pt-4 pb-2 space-y-4 lg:px-8 lg:pt-7 lg:pb-0 lg:space-y-6"
                    : "px-4 pt-0 pb-2 space-y-4 lg:px-8 lg:pt-7 lg:pb-0 lg:space-y-6"
                  }`}
              >
                {children}
              </div>
            </main>
            {!isInterviewRoom && !isNotificationsRoute && (
              <PwaMobileNav
                navItems={resolvedConfig.navItems}
                activePathname={activePathname}
                onNavigate={handleOptimisticNavigate}
              />
            )}
          </div>
        </div>
      </PwaShellContext.Provider>
    </NotificationsProvider>
  );
}