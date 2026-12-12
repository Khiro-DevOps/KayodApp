"use client";

import Link from "next/link";
import { KayodLogo } from "@/components/brand/KayodLogo";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import NotificationBell from "@/components/notifications/notification-bell";
import InterviewReminderListener from "@/components/notifications/interview-reminder-listener";
import { NotificationsProvider } from "@/components/shared/NotificationsProvider";
import { AmbientCanvas } from "@/components/ui/option-b-surfaces";
import { PwaShellContext, type PwaNavItem } from "@/components/layout/pwa-shell";

const APPLICANT_NAV_ITEMS: PwaNavItem[] = [
  { label: "Home", href: "/applicant/dashboard", icon: "home" },
  { label: "Jobs", href: "/applicant/jobs", icon: "work" },
  { label: "Applications", href: "/applicant/applications", icon: "assignment" },
  { label: "Resume", href: "/applicant/resume", icon: "description" },
  { label: "Profile", href: "/applicant/profile", icon: "person" },
];

function isActiveNavItem(pathname: string, item: PwaNavItem) {
  if (item.exact) {
    return pathname === item.href;
  }
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export interface ApplicantShellProps {
  children: ReactNode;
  userId?: string | null;
  initialDisplayName: string;
  initialUserInitials: string;
  initialAvatarUrl?: string | null;
}

export default function ApplicantShell({
  children,
  userId = null,
  initialDisplayName,
  initialUserInitials,
  initialAvatarUrl = null,
}: ApplicantShellProps) {
  const pathname = usePathname() ?? "";
  const isInterviewRoom = /^\/applicant\/interviews\/[^/]+\/room(?:\/|$)/.test(pathname);
  const isNotificationsRoute = pathname === "/applicant/notifications" || pathname.endsWith("/notifications");

  const displayName = initialDisplayName;
  const initials = initialUserInitials;
  const avatarUrl = initialAvatarUrl ?? null;
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [pendingNav, setPendingNav] = useState<{ href: string; fromPathname: string } | null>(null);

  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const activePathname =
    pendingNav && pendingNav.fromPathname === pathname ? pendingNav.href : pathname;
  const setPendingHref = (href: string) => setPendingNav({ href, fromPathname: pathname });

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      setIsScrolled((mainScrollRef.current?.scrollTop ?? 0) > 8 || window.scrollY > 8);
    });
    return () => cancelAnimationFrame(rafId);
  }, [pathname]);

  useEffect(() => {
    if (!isDropdownOpen) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsDropdownOpen(false);
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isDropdownOpen]);

  const handleSignOut = async () => {
    setIsDropdownOpen(false);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
    } catch {
      // Proceed to login redirect even if signOut throws
    }
    window.location.href = "/login";
  };

  if (isInterviewRoom) {
    return (
      <PwaShellContext.Provider value={true}>
        <div className="h-screen h-dvh overflow-hidden flex flex-col bg-[#F5F6FB] text-[#1E1B4B]">
          <main className="flex-1 w-full min-w-0 min-h-0 overflow-y-auto">
            {children}
          </main>
        </div>
      </PwaShellContext.Provider>
    );
  }

  return (
    <NotificationsProvider userId={userId} portalScope="applicant">
    <PwaShellContext.Provider value={true}>
      <div className="h-screen h-dvh overflow-hidden overflow-x-hidden flex flex-col bg-[#F5F6FB] text-[#1E1B4B] antialiased">
        {/* Top Navigation Header (Solid #1E1B4B at all scroll positions) */}
        <header
          className={`sticky top-0 z-40 h-[56px] w-full bg-[#1E1B4B] text-white flex items-center justify-between gap-2 sm:gap-4 px-3 sm:px-6 shrink-0 transition-shadow duration-200 ${
            isScrolled
              ? "border-b border-white/10 shadow-[0_10px_28px_-8px_rgba(15,12,41,0.38)]"
              : "border-b-0 shadow-none"
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <Link
              href="/applicant/dashboard"
              aria-label="Kayod"
              className="shrink-0 transition-opacity hover:opacity-90"
            >
              <KayodLogo variant="badge" size="sm" showWordmark={false} />
            </Link>
            <div className="h-4 w-[1px] bg-white/20 shrink-0" />
            <div className="bg-white/10 text-white/90 px-2.5 sm:px-3 py-1 rounded-md text-xs font-medium border border-white/10 flex items-center min-w-0 max-w-[140px] sm:max-w-[220px]">
              <span className="truncate">Applicant Portal</span>
            </div>
          </div>

          {/* Right Navigation & Profile Area */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <InterviewReminderListener />
            <NotificationBell />
            <Link
              href="/applicant/profile"
              className="hidden lg:inline-flex p-2 text-white/80 hover:bg-white/10 rounded-full transition-colors"
              title="Settings"
              aria-label="Profile settings"
            >
              <span className="material-symbols-outlined text-[20px]">settings</span>
            </Link>

            <div
              ref={dropdownRef}
              className="relative flex items-center gap-2.5 ml-1 pl-3 border-l border-white/20"
            >
              <button
                type="button"
                onClick={() => setIsDropdownOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={isDropdownOpen}
                className="flex items-center gap-2.5 text-left rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 cursor-pointer"
              >
                <div className="text-right mr-0.5 hidden lg:block">
                  <p className="text-xs font-semibold text-white leading-tight max-w-[160px] truncate">
                    {displayName}
                  </p>
                  <p className="text-[10px] text-white/70 font-medium uppercase tracking-wider">
                    APPLICANT
                  </p>
                </div>
                {avatarUrl ? (
                  <img
                    alt={displayName}
                    className="w-8 h-8 rounded-full object-cover border border-white/20"
                    src={avatarUrl}
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-white text-[#1E1B4B] border border-white/20 flex items-center justify-center text-xs font-bold">
                    {initials}
                  </div>
                )}
              </button>

              {/* Floating Profile Popover Menu */}
              {isDropdownOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-2 w-60 z-50 rounded-[20px] border border-[#1E1B4B]/[0.08] bg-white p-2.5 shadow-[0_20px_44px_-12px_rgba(30,27,75,0.18)] text-[#1E1B4B]"
                >
                  <div className="px-3 py-2 border-b border-slate-100 mb-1.5">
                    <p className="text-[10px] font-bold text-[#5B5896] uppercase tracking-wider">
                      APPLICANT
                    </p>
                    <p className="text-[13px] font-semibold text-[#1E1B4B] truncate">
                      {displayName}
                    </p>
                  </div>
                  <div className="space-y-0.5">
                    <Link
                      href="/applicant/profile"
                      role="menuitem"
                      onClick={() => setIsDropdownOpen(false)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium rounded-xl hover:bg-[#F5F6FB] text-[#1E1B4B] transition-colors text-left"
                    >
                      <span className="material-symbols-outlined text-[18px] text-[#5B5896]">person</span>
                      My Profile
                    </Link>
                    <Link
                      href="/applicant/resume"
                      role="menuitem"
                      onClick={() => setIsDropdownOpen(false)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-medium rounded-xl hover:bg-[#F5F6FB] text-[#1E1B4B] transition-colors text-left"
                    >
                      <span className="material-symbols-outlined text-[18px] text-[#5B5896]">description</span>
                      My Resumes
                    </Link>
                  </div>
                  <div className="my-1.5 border-t border-slate-100" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleSignOut}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 text-[13px] font-semibold rounded-xl hover:bg-rose-50 text-rose-600 transition-colors text-left cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">logout</span>
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Body Shell */}
        <div className="relative flex flex-1 min-h-0 w-full lg:pl-[220px] overflow-hidden">
          {/* Desktop Left Frosted Glass Sidebar */}
          <aside className="hidden lg:flex lg:flex-col lg:justify-between lg:absolute lg:inset-y-0 lg:left-0 lg:top-0 lg:z-10 lg:w-[220px] border-r border-indigo-100/80 bg-white/75 p-4 backdrop-blur-xl">
            <nav className="flex-1 space-y-1 overflow-y-auto scrollbar-none">
              <p className="px-3 mb-2 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                Applicant Portal
              </p>
              {APPLICANT_NAV_ITEMS.map((item) => {
                const isActive = isActiveNavItem(activePathname, item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={true}
                    onClick={() => setPendingHref(item.href)}
                    className={`rounded-xl my-0.5 flex items-center gap-3 px-3.5 py-2.5 text-sm transition-colors ${
                      isActive
                        ? "bg-[#EDE9F9] text-[#1E1B4B] font-semibold"
                        : "text-slate-600 hover:bg-white/80 hover:text-[#1E1B4B] font-medium"
                    }`}
                  >
                    <span
                      className={`material-symbols-outlined text-[20px] ${
                        isActive ? "text-[#1E1B4B]" : "text-slate-500"
                      }`}
                    >
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>

            <div className="pt-2 border-t border-indigo-100/80 space-y-0.5 shrink-0">
              <Link
                href="/applicant/interviews"
                prefetch={true}
                onClick={() => setPendingHref("/applicant/interviews")}
                className={`rounded-xl flex items-center gap-3 px-3.5 py-2.5 text-sm transition-colors ${
                  activePathname.startsWith("/applicant/interviews")
                    ? "bg-[#EDE9F9] text-[#1E1B4B] font-semibold"
                    : "text-slate-600 hover:bg-white/80 hover:text-[#1E1B4B] font-medium"
                }`}
              >
                <span className="material-symbols-outlined text-[20px]">event</span>
                <span>Interviews</span>
              </Link>
              <Link
                href="/applicant/notifications"
                prefetch={true}
                onClick={() => setPendingHref("/applicant/notifications")}
                className={`rounded-xl flex items-center gap-3 px-3.5 py-2.5 text-sm transition-colors ${
                  activePathname.startsWith("/applicant/notifications")
                    ? "bg-[#EDE9F9] text-[#1E1B4B] font-semibold"
                    : "text-slate-600 hover:bg-white/80 hover:text-[#1E1B4B] font-medium"
                }`}
              >
                <span className="material-symbols-outlined text-[20px]">notifications</span>
                <span>Notifications</span>
              </Link>
            </div>
          </aside>

          {/* Main Content Area: Flush Mobile Canopy + Zero-Gutter Desktop Layout */}
          <main
            ref={mainScrollRef}
            onScroll={(e) => setIsScrolled(e.currentTarget.scrollTop > 8)}
            className="relative flex-1 w-full min-w-0 min-h-0 overflow-y-auto overflow-x-hidden bg-[#F5F6FB] scrollbar-none"
          >
            <AmbientCanvas />
            <div
              className={`relative z-10 w-full min-w-0 px-4 space-y-4 lg:px-8 lg:pt-7 lg:pb-8 lg:space-y-6 ${
                isNotificationsRoute
                  ? "pt-4 pb-8"
                  : "pt-0 pb-32 lg:pb-8"
              }`}
            >
              {children}
            </div>
          </main>

          {/* Floating Frosted Glass Bottom Navigation Dock (< lg, hidden on /notifications) */}
          {!isNotificationsRoute && (
            <nav
              aria-label="Mobile navigation"
              className="lg:hidden fixed bottom-[max(1rem,env(safe-area-inset-bottom))] inset-x-3.5 z-40 rounded-full border border-[#1E1B4B]/10 bg-white/85 backdrop-blur-xl shadow-[0_12px_32px_-8px_rgba(30,27,75,0.18)] px-2.5 py-2 flex items-center justify-around gap-1"
            >
              {APPLICANT_NAV_ITEMS.map((item) => {
                const isActive = isActiveNavItem(activePathname, item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={true}
                    onClick={() => setPendingHref(item.href)}
                    className={`flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 rounded-full px-1.5 py-1.5 text-[10px] transition-all duration-200 ${
                      isActive
                        ? "bg-[#ECEAF9] text-[#1E1B4B] font-bold"
                        : "text-[#5B5896] font-medium hover:text-[#1E1B4B]"
                    }`}
                  >
                    <span className="relative flex h-5 w-5 items-center justify-center">
                      <span
                        className="material-symbols-outlined text-[20px] leading-none"
                        style={{ fontVariationSettings: isActive ? "'FILL' 1" : "'FILL' 0" }}
                      >
                        {item.icon}
                      </span>
                    </span>
                    <span className="truncate leading-none">{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          )}
        </div>
      </div>
    </PwaShellContext.Provider>
    </NotificationsProvider>
  );
}
