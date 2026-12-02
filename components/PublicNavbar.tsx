"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";

interface PublicNavbarProps {
  defaultTheme?: "dark" | "light";
  sticky?: boolean;
  activePath?: "/" | "/jobs";
  sections?: readonly string[];
  activeSection?: number;
  onSelectSection?: (index: number) => void;
}

export default function PublicNavbar({
  defaultTheme = "dark",
  sticky = true,
  activePath = "/",
  sections,
  activeSection = 0,
  onSelectSection,
}: PublicNavbarProps) {
  const [theme, setTheme] = useState<"dark" | "light">(defaultTheme);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (sections && sections.length > 0) {
      setTheme(activeSection === 0 || activeSection === 2 ? "dark" : "light");
      return;
    }

    const updateThemeFromScroll = () => {
      const themedSections = Array.from(
        document.querySelectorAll<HTMLElement>("[data-nav-theme]")
      );
      if (themedSections.length === 0) return;

      const probeY = 40;
      for (const section of themedSections) {
        const rect = section.getBoundingClientRect();
        if (rect.top <= probeY && rect.bottom > probeY) {
          const nextTheme = section.dataset.navTheme === "light" ? "light" : "dark";
          setTheme(nextTheme);
          return;
        }
      }
    };

    updateThemeFromScroll();
    window.addEventListener("scroll", updateThemeFromScroll, { passive: true });
    window.addEventListener("resize", updateThemeFromScroll, { passive: true });

    return () => {
      window.removeEventListener("scroll", updateThemeFromScroll);
      window.removeEventListener("resize", updateThemeFromScroll);
    };
  }, [activeSection, sections]);

  const isDark = theme === "dark";
  const hasSectionButtons = Boolean(sections && sections.length > 0 && onSelectSection);

  return (
    <header
      className={`${
        sticky ? "fixed inset-x-0 top-0 z-50" : "relative z-30 w-full"
      } border-none shadow-none transition-colors duration-300 ${
        sticky
          ? isDark
            ? "bg-transparent text-white"
            : "bg-transparent text-[#1E1B4B]"
          : isDark
            ? "bg-[#1E1B4B] text-white"
            : "bg-[#F5F6FB] text-[#1E1B4B]"
      }`}
    >
      <nav className="flex min-h-[80px] w-full items-center justify-between gap-4 px-6 py-4 sm:px-10 lg:px-14">
        {/* Left side: Kayod brand mark + text-highlighted section-jump links */}
        <div className="flex items-center gap-8">
          <Link
            href="/"
            className={`inline-flex items-center gap-3 font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight transition-colors ${
              isDark ? "text-white" : "text-[#1E1B4B]"
            }`}
          >
            <span
              className={`flex h-10 w-10 items-center justify-center rounded-xl text-lg font-bold ${
                isDark ? "bg-white text-[#1E1B4B]" : "bg-[#1E1B4B] text-white"
              }`}
            >
              K
            </span>
            <span>Kayod</span>
          </Link>

          {hasSectionButtons ? (
            <div className="hidden items-center gap-6 lg:flex">
              {sections!.map((label, idx) => {
                const isActive = idx === activeSection;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => onSelectSection!(idx)}
                    className={`cursor-pointer text-[15px] tracking-wide transition-colors ${
                      isActive
                        ? isDark
                          ? "font-semibold text-[#C8BCF8]"
                          : "font-semibold text-[#5B5896]"
                        : isDark
                          ? "font-medium text-white/75 hover:text-white"
                          : "font-medium text-[#1E1B4B]/70 hover:text-[#1E1B4B]"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Right side: Open Jobs, Sign In, Get Started */}
        <div className="hidden items-center gap-6 md:flex">
          <Link
            href="/jobs"
            className={`inline-flex items-center text-[15px] font-semibold transition-colors ${
              activePath === "/jobs"
                ? isDark
                  ? "text-[#C8BCF8]"
                  : "text-[#5B5896]"
                : isDark
                  ? "text-white/85 hover:text-white"
                  : "text-[#1E1B4B]/80 hover:text-[#1E1B4B]"
            }`}
          >
            Open Jobs
          </Link>

          <Link
            href="/login"
            className={`inline-flex items-center text-[15px] font-semibold transition-colors ${
              isDark
                ? "text-white/85 hover:text-white"
                : "text-[#1E1B4B]/80 hover:text-[#1E1B4B]"
            }`}
          >
            Sign In
          </Link>
          <Link
            href="/register"
            className={`inline-flex items-center rounded-xl px-6 py-2.5 font-[family-name:var(--font-poppins)] text-[15px] font-semibold transition-all active:scale-95 ${
              isDark
                ? "bg-white text-[#1E1B4B] hover:bg-indigo-50"
                : "bg-[#1E1B4B] text-white hover:bg-[#2C2866]"
            }`}
          >
            Get Started
          </Link>
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label="Toggle navigation menu"
          className={`inline-flex h-10 w-10 items-center justify-center rounded-[12px] md:hidden ${
            isDark
              ? "text-white hover:bg-white/10"
              : "text-[#1E1B4B] hover:bg-[#1E1B4B]/5"
          }`}
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </nav>

      {mobileOpen ? (
        <div
          className={`px-4 py-4 md:hidden ${
            isDark
              ? "bg-[#1E1B4B]/95 text-white backdrop-blur-md"
              : "bg-[#F5F6FB]/95 text-[#1E1B4B] backdrop-blur-md"
          }`}
        >
          <div className="flex flex-col gap-2">
            {hasSectionButtons
              ? sections!.map((label, idx) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      onSelectSection!(idx);
                    }}
                    className={`rounded-[12px] px-3 py-2 text-left text-sm ${
                      idx === activeSection
                        ? isDark
                          ? "font-extrabold text-[#C8BCF8]"
                          : "font-extrabold text-[#5B5896]"
                        : "font-medium opacity-75"
                    }`}
                  >
                    {label}
                  </button>
                ))
              : null}
            <Link
              href="/jobs"
              onClick={() => setMobileOpen(false)}
              className="rounded-[12px] px-3 py-2.5 text-sm font-medium"
            >
              Open Jobs
            </Link>
            <div className="mt-2 flex items-center gap-2 pt-2">
              <Link
                href="/login"
                onClick={() => setMobileOpen(false)}
                className="inline-flex flex-1 items-center justify-center rounded-xl border border-current/20 px-4 py-2.5 text-sm font-semibold"
              >
                Sign In
              </Link>
              <Link
                href="/register"
                onClick={() => setMobileOpen(false)}
                className={`inline-flex flex-1 items-center justify-center rounded-xl px-4 py-2.5 text-sm font-semibold ${
                  isDark ? "bg-white text-[#1E1B4B]" : "bg-[#1E1B4B] text-white"
                }`}
              >
                Get Started
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </header>
  );
}
