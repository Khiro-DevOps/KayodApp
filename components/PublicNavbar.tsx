"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { KayodLogo } from "@/components/brand/KayodLogo";

interface PublicNavbarProps {
  defaultTheme?: "dark" | "light";
  sticky?: boolean;
  activePath?: "/" | "/jobs";
  sections?: readonly string[];
  activeSection?: number;
  onSelectSection?: (index: number) => void;
}

const DEFAULT_NAV_HEIGHT = 72;

export default function PublicNavbar({
  defaultTheme = "dark",
  sticky = true,
  activePath = "/",
  sections,
  activeSection = 0,
  onSelectSection,
}: PublicNavbarProps) {
  const [activeTheme, setActiveTheme] = useState<"dark" | "light">(defaultTheme);
  const [mobileOpen, setMobileOpen] = useState(false);

  const baseHeaderRef = useRef<HTMLElement>(null);
  const darkOverlayRef = useRef<HTMLElement>(null);
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!sticky) {
      if (darkOverlayRef.current) {
        darkOverlayRef.current.style.clipPath =
          defaultTheme === "dark" ? "inset(0 0 0 0)" : "inset(0 0 100% 0)";
      }
      return;
    }

    const measureAndApplyClip = () => {
      rafIdRef.current = null;
      const overlay = darkOverlayRef.current;
      if (!overlay) return;

      const navHeight =
        baseHeaderRef.current?.getBoundingClientRect().height || DEFAULT_NAV_HEIGHT;

      const themedSections = Array.from(
        document.querySelectorAll<HTMLElement>("[data-nav-theme]")
      );
      if (themedSections.length === 0) {
        overlay.style.clipPath =
          defaultTheme === "dark" ? "inset(0 0 0 0)" : "inset(0 0 100% 0)";
      } else {
        let darkTop = navHeight;
        let darkBottom = 0;
        let hasDarkOverlap = false;

        for (const section of themedSections) {
          const rect = section.getBoundingClientRect();
          if (rect.bottom <= 0 || rect.top >= navHeight) continue;

          if (section.dataset.navTheme === "dark") {
            const clampedTop = Math.max(0, rect.top);
            const clampedBottom = Math.min(navHeight, rect.bottom);
            if (clampedBottom > clampedTop) {
              hasDarkOverlap = true;
              darkTop = Math.min(darkTop, clampedTop);
              darkBottom = Math.max(darkBottom, clampedBottom);
            }
          }
        }

        if (!hasDarkOverlap) {
          overlay.style.clipPath = "inset(0 0 100% 0)";
          setActiveTheme((prev) => (prev === "light" ? prev : "light"));
        } else {
          const topInset = Math.round(darkTop * 100) / 100;
          const bottomInset = Math.round(Math.max(0, navHeight - darkBottom) * 100) / 100;

          if (topInset <= 0 && bottomInset <= 0) {
            overlay.style.clipPath = "inset(0 0 0 0)";
          } else {
            overlay.style.clipPath = `inset(${topInset}px 0 ${bottomInset}px 0)`;
          }

          const darkCoverage = darkBottom - darkTop;
          const nextTheme: "dark" | "light" =
            darkCoverage >= navHeight / 2 ? "dark" : "light";
          setActiveTheme((prev) => (prev === nextTheme ? prev : nextTheme));
        }
      }

      // Apply razor-sharp 0px cutoff to foreground content wrappers at the bottom edge of the navbar
      const contentWrappers = Array.from(
        document.querySelectorAll<HTMLElement>("[data-nav-content]")
      );
      for (const el of contentWrappers) {
        const rect = el.getBoundingClientRect();
        const cutoff = Math.max(0, Math.round((navHeight - rect.top) * 100) / 100);
        if (cutoff <= 0) {
          if (el.style.maskImage) {
            el.style.maskImage = "";
            el.style.removeProperty("-webkit-mask-image");
          }
        } else {
          const mask = `linear-gradient(to bottom, transparent 0px, transparent ${cutoff}px, black ${cutoff}px)`;
          el.style.maskImage = mask;
          el.style.setProperty("-webkit-mask-image", mask);
        }
      }
    };

    const scheduleMeasure = () => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(measureAndApplyClip);
    };

    measureAndApplyClip();
    window.addEventListener("scroll", scheduleMeasure, { passive: true });
    window.addEventListener("resize", scheduleMeasure, { passive: true });

    return () => {
      window.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("resize", scheduleMeasure);
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      const contentWrappers = document.querySelectorAll<HTMLElement>("[data-nav-content]");
      contentWrappers.forEach((el) => {
        el.style.maskImage = "";
        el.style.removeProperty("-webkit-mask-image");
      });
    };
  }, [defaultTheme, sticky]);

  const isDarkActive = activeTheme === "dark";
  const hasSectionButtons = Boolean(sections && sections.length > 0 && onSelectSection);

  const renderNavContent = (layer: "light" | "dark", isInteractive: boolean) => {
    const isDark = layer === "dark";
    const tabIndex = isInteractive ? undefined : -1;

    return (
      <nav
        aria-label={isInteractive ? "Primary navigation" : undefined}
        className="flex h-full w-full items-center justify-between gap-4 px-6 sm:px-10 lg:px-14"
      >
        {/* Left side: Kayod brand mark + section-jump links */}
        <div className="flex items-center gap-8">
          <Link
            href="/"
            tabIndex={tabIndex}
            className="inline-flex items-center transition-opacity hover:opacity-90"
          >
            <KayodLogo variant={isDark ? "onDark" : "onLight"} size="lg" />
          </Link>

          {hasSectionButtons ? (
            <div className="hidden items-center gap-6 lg:flex">
              {sections!.map((label, idx) => {
                const isActive = idx === activeSection;
                return (
                  <button
                    key={label}
                    type="button"
                    tabIndex={tabIndex}
                    onClick={() => onSelectSection!(idx)}
                    className={`cursor-pointer text-[15px] tracking-wide transition-colors ${
                      isActive
                        ? isDark
                          ? "font-semibold text-[#C8BCF8]"
                          : "font-semibold text-[#5B5896]"
                        : isDark
                          ? "font-medium text-white/75 hover:text-white"
                          : "font-medium text-[#1E1B4B]/75 hover:text-[#1E1B4B]"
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
            tabIndex={tabIndex}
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
            tabIndex={tabIndex}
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
            tabIndex={tabIndex}
            className={`inline-flex items-center rounded-xl px-6 py-2 font-[family-name:var(--font-poppins)] text-[15px] font-semibold transition-all active:scale-95 ${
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
          tabIndex={tabIndex}
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label="Toggle navigation menu"
          aria-expanded={isInteractive ? mobileOpen : undefined}
          className={`inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-[12px] md:hidden ${
            isDark
              ? "text-white hover:bg-white/10"
              : "text-[#1E1B4B] hover:bg-[#1E1B4B]/5"
          }`}
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </nav>
    );
  };

  const positionClass = sticky
    ? "fixed inset-x-0 top-0 z-50 h-[72px]"
    : "relative z-30 h-[72px] w-full";

  return (
    <>
      {/* Base Layer: 100% Transparent Borderless Light Foreground (#1E1B4B text/logo/CTA) */}
      <header
        ref={baseHeaderRef}
        aria-hidden={isDarkActive}
        inert={isDarkActive || undefined}
        className={`${positionClass} border-none bg-transparent text-[#1E1B4B] shadow-none ${
          isDarkActive ? "pointer-events-none" : "pointer-events-auto"
        }`}
      >
        {renderNavContent("light", !isDarkActive)}
      </header>

      {/* Overlay Layer: 100% Transparent Borderless Dark Foreground (white text/logo/CTA), clipped at section boundary */}
      <header
        ref={darkOverlayRef}
        aria-hidden={!isDarkActive}
        inert={!isDarkActive || undefined}
        style={{
          clipPath: defaultTheme === "dark" ? "inset(0 0 0 0)" : "inset(0 0 100% 0)",
        }}
        className={`${
          sticky ? "fixed inset-x-0 top-0 z-50 h-[72px]" : "pointer-events-none absolute inset-x-0 top-0 z-30 h-[72px]"
        } border-none bg-transparent text-white shadow-none will-change-[clip-path] ${
          isDarkActive ? "pointer-events-auto" : "pointer-events-none"
        }`}
      >
        {renderNavContent("dark", isDarkActive)}
      </header>

      {/* Mobile Dropdown Menu rendered once outside clipped overlay layers */}
      {mobileOpen ? (
        <div
          className={`fixed inset-x-0 top-[72px] z-50 px-4 py-4 shadow-lg md:hidden ${
            isDarkActive
              ? "bg-[#1E1B4B] text-white"
              : "bg-white text-[#1E1B4B]"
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
                        ? isDarkActive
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
                  isDarkActive ? "bg-white text-[#1E1B4B]" : "bg-[#1E1B4B] text-white"
                }`}
              >
                Get Started
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
