"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Calculator,
  Clock,
  FileCheck2,
  MapPinCheck,
  Sparkles,
  Users,
} from "lucide-react";

import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import TalentAcquisitionSection from "@/components/landing/TalentAcquisitionSection";

const CHAPTER_LABELS = [
  "Overview",
  "Talent Suite",
  "PH Compliance",
  "How It Works",
] as const;

const KANBAN_COLUMNS = [
  {
    title: "Applied",
    count: 24,
    pillClass: "bg-white/15 text-white",
    cards: [
      { name: "Bianca Reyes", role: "Senior Full-Stack Engineer", tag: "96% Match" },
      { name: "Paolo Mendoza", role: "Product Designer", tag: "91% Match" },
    ],
  },
  {
    title: "Interviewing",
    count: 8,
    pillClass: "bg-sky-400/20 text-sky-200",
    cards: [
      { name: "Gabriel Santos", role: "HR & Payroll Specialist", tag: "WebRTC Room #02" },
      { name: "Clarisse Lim", role: "QA Automation Lead", tag: "Rubric 4.9/5" },
    ],
  },
  {
    title: "Offer",
    count: 2,
    pillClass: "bg-emerald-400/20 text-emerald-200",
    cards: [
      { name: "Marco Villanueva", role: "Backend Engineer", tag: "Countersigned" },
      { name: "Tricia Navarro", role: "People Operations", tag: "Awaiting Sign" },
    ],
  },
];

const COMPLIANCE_CARDS = [
  {
    icon: MapPinCheck,
    badge: "GPS + Geofence",
    title: "Geofenced Attendance",
    description:
      "Verify on-site and hybrid clock-ins with configurable branch geofences, shift schedules, and real-time late/undertime flags.",
    points: ["Branch radius verification", "Photo & timestamp audit trail"],
  },
  {
    icon: Clock,
    badge: "Labor Code Ready",
    title: "DOLE Overtime & Leave",
    description:
      "Automated regular, rest-day, and holiday overtime multipliers paired with multi-level leave approvals and balance tracking.",
    points: ["Regular & special holiday rates", "SIL, VL, SL & NTE workflows"],
  },
  {
    icon: Calculator,
    badge: "PH Statutory",
    title: "BIR TRAIN Payroll",
    description:
      "Compute SSS, PhilHealth, Pag-IBIG, and BIR TRAIN withholding taxes accurately with downloadable payslips per cutoff.",
    points: ["Auto-computed 2026 tax brackets", "13th-month & separation pay"],
  },
];

const PROGRESSION_STEPS = [
  {
    step: "01",
    icon: Users,
    title: "Launch your workspace",
    description:
      "Claim your kayod.ph company URL, invite HR specialists with scoped roles, and publish verified openings in minutes.",
  },
  {
    step: "02",
    icon: Sparkles,
    title: "Screen, interview & offer",
    description:
      "Let hybrid AI rank applicants, run built-in WebRTC interviews, and send dual-signed digital offers with PH allowances.",
  },
  {
    step: "03",
    icon: FileCheck2,
    title: "Onboard to compliant HRIS",
    description:
      "Countersigned candidates convert into active employees with geofenced attendance, DOLE leave rules, and BIR TRAIN payroll.",
  },
];

const HEADER_PROBE_Y = 40;

export default function Home() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] = useState(0);

  useEffect(() => {
    document.documentElement.classList.add("scrollbar-none");
    document.body.classList.add("scrollbar-none");
    return () => {
      document.documentElement.classList.remove("scrollbar-none");
      document.body.classList.remove("scrollbar-none");
    };
  }, []);

  const scrollToSection = useCallback((index: number) => {
    const clamped = Math.max(0, Math.min(CHAPTER_LABELS.length - 1, index));
    setActiveSection(clamped);

    const container = containerRef.current;
    if (!container) return;

    const sections = container.querySelectorAll<HTMLElement>(".snap-section");
    const target = sections[clamped];
    if (target) {
      const top =
        clamped === 0
          ? 0
          : Math.max(0, target.getBoundingClientRect().top + window.scrollY);
      window.scrollTo({ top, behavior: "smooth" });
    }
  }, []);

  useEffect(() => {
    const updateActiveOnScroll = () => {
      const container = containerRef.current;
      if (!container) return;
      const sections = Array.from(
        container.querySelectorAll<HTMLElement>(".snap-section")
      );
      for (let i = 0; i < sections.length; i += 1) {
        const rect = sections[i].getBoundingClientRect();
        if (rect.top <= HEADER_PROBE_Y && rect.bottom > HEADER_PROBE_Y) {
          setActiveSection(i);
          return;
        }
      }
    };

    updateActiveOnScroll();
    window.addEventListener("scroll", updateActiveOnScroll, { passive: true });
    window.addEventListener("resize", updateActiveOnScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", updateActiveOnScroll);
      window.removeEventListener("resize", updateActiveOnScroll);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === "ArrowDown" || e.key === "PageDown") {
        e.preventDefault();
        scrollToSection(activeSection + 1);
      } else if (e.key === "ArrowUp" || e.key === "PageUp") {
        e.preventDefault();
        scrollToSection(activeSection - 1);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSection, scrollToSection]);

  const isDarkSection = activeSection === 0 || activeSection === 2;

  return (
    <div
      ref={containerRef}
      className="snap-container overflow-x-hidden scroll-smooth bg-[#1E1B4B] text-[#1E1B4B]"
    >
      <PublicNavbar
        defaultTheme="dark"
        activePath="/"
        sections={CHAPTER_LABELS}
        activeSection={activeSection}
        onSelectSection={scrollToSection}
      />

      {/* Fixed Right-Side 4-Dot Chapter Indicator */}
      <div
        aria-label="Chapter progress"
        className="fixed right-5 top-1/2 z-40 hidden -translate-y-1/2 flex-col gap-3 md:flex"
      >
        {CHAPTER_LABELS.map((label, idx) => {
          const isActive = idx === activeSection;
          return (
            <button
              key={label}
              type="button"
              aria-label={`Jump to ${label}`}
              title={label}
              onClick={() => scrollToSection(idx)}
              className={`cursor-pointer rounded-full transition-all ${
                isActive
                  ? isDarkSection
                    ? "h-6 w-2.5 bg-white"
                    : "h-6 w-2.5 bg-[#1E1B4B]"
                  : isDarkSection
                    ? "h-2.5 w-2.5 bg-white/35 hover:bg-white/70"
                    : "h-2.5 w-2.5 bg-[#1E1B4B]/25 hover:bg-[#1E1B4B]/60"
              }`}
            />
          );
        })}
      </div>

      {/* CHAPTER 1: Centered Deep Midnight Indigo Hero */}
      <section
        id="overview"
        data-nav-theme="dark"
        className="snap-section relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#1E1B4B] px-4 pt-24 pb-8 text-center text-white sm:px-6 sm:pt-28 sm:pb-16 lg:px-8"
      >
        {/* Two subtle radial ambient glows visible through the transparent navbar */}
        <div className="pointer-events-none absolute -left-1/4 -top-1/4 h-[640px] w-[640px] rounded-full bg-indigo-500 opacity-20 blur-[160px]" />
        <div className="pointer-events-none absolute -bottom-1/4 -right-1/4 h-[640px] w-[640px] rounded-full bg-blue-600 opacity-20 blur-[160px]" />

        <div
          data-nav-content
          className="relative z-10 mx-auto flex w-full max-w-5xl min-w-0 flex-1 flex-col items-center justify-center py-4 sm:py-8"
        >
          <h1 className="max-w-4xl font-[family-name:var(--font-poppins)] text-3xl font-bold leading-tight tracking-tight text-white sm:text-5xl lg:text-6xl xl:text-7xl">
            Hire top talent. Run compliant PH payroll.
          </h1>

          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-white/70 sm:mt-5 sm:text-base lg:text-lg">
            Kayod unifies AI hybrid resume matching, built-in WebRTC interviews, digital
            countersigned offers, and DOLE/BIR-compliant HR operations in one platform.
          </p>

          <div className="mt-5 flex w-full flex-col items-stretch justify-center gap-2.5 sm:mt-6 sm:w-auto sm:flex-row sm:items-center sm:gap-3">
            <Link
              href="/register/hr"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] bg-white px-6 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-bold text-[#1E1B4B] shadow-lg transition-all hover:bg-indigo-50 active:scale-95 sm:min-h-[46px] sm:px-7 sm:py-3"
            >
              <span>Create HR Workspace</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/jobs"
              className="inline-flex min-h-[44px] items-center justify-center rounded-[14px] border border-white/20 bg-white/10 px-6 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-all hover:bg-white/15 active:scale-95 sm:min-h-[46px] sm:px-7 sm:py-3"
            >
              Browse Open Jobs
            </Link>
          </div>

          {/* Wide Centered Glassmorphic Browser / Pipeline Preview Card */}
          <div className="mt-6 w-full max-w-5xl min-w-0 rounded-[22px] border border-white/10 bg-white/[0.06] p-3 text-left shadow-[0_24px_64px_rgba(10,8,36,0.45)] backdrop-blur-xl sm:mt-4 sm:translate-y-8 sm:rounded-[32px] sm:p-5">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5 sm:pb-3">
              <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-rose-400/80" />
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-300/80" />
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400/80" />
                <span className="ml-2 truncate rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] font-medium text-white/70 sm:ml-3 sm:px-3">
                  kayod.ph/workspace/pipeline
                </span>
              </div>
              <span className="hidden shrink-0 rounded-full border border-emerald-400/25 bg-emerald-400/15 px-3 py-0.5 text-[11px] font-semibold text-emerald-200 sm:inline-flex">
                Live ATS Sync
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:mt-3.5 sm:gap-3.5 md:grid-cols-3">
              {KANBAN_COLUMNS.map((col) => (
                <div
                  key={col.title}
                  className="min-w-0 rounded-[16px] border border-white/10 bg-white/[0.04] p-2.5 sm:rounded-[18px] sm:p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-[family-name:var(--font-poppins)] text-xs font-bold text-white sm:text-sm">
                      {col.title}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold sm:px-2.5 sm:text-xs ${col.pillClass}`}
                    >
                      {col.count}
                    </span>
                  </div>

                  <div className="mt-2 space-y-1.5 sm:mt-2.5 sm:space-y-2">
                    {col.cards.map((card, cardIdx) => (
                      <div
                        key={card.name}
                        className={`rounded-[12px] border border-white/10 bg-white/[0.07] p-2 sm:p-2.5 ${
                          cardIdx > 0 ? "hidden sm:block" : ""
                        }`}
                      >
                        <p className="truncate text-xs font-semibold text-white sm:text-sm">{card.name}</p>
                        <p className="mt-0.5 truncate text-[11px] text-white/60">{card.role}</p>
                        <span className="mt-1 inline-block rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-indigo-100 sm:mt-1.5">
                          {card.tag}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* CHAPTER 2: Light Canvas Talent Acquisition 2-Column Interactive Tab Switcher */}
      <TalentAcquisitionSection />

      {/* CHAPTER 3: Deep Midnight Indigo Core HR & PH Compliance 3-Card Grid (#282463 cards) */}
      <section
        id="compliance"
        data-nav-theme="dark"
        className="snap-section relative flex min-h-screen flex-col justify-center overflow-hidden bg-[#1E1B4B] px-4 pt-[84px] pb-8 text-white sm:px-6 lg:px-8"
      >
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute left-1/2 top-0 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-[#5B5896]/25 blur-3xl" />
        </div>

        <div data-nav-content className="relative mx-auto w-full max-w-7xl">
          <div className="max-w-2xl">
            <span className="inline-flex rounded-full border border-white/15 bg-white/10 px-3.5 py-1 text-xs font-semibold uppercase tracking-[0.06em] text-indigo-100">
              Core HR &amp; PH Compliance
            </span>
            <h2 className="mt-2.5 font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-white sm:text-3xl lg:text-4xl">
              Built for Philippine labor laws from day one
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-indigo-100/80 sm:text-base">
              Once a candidate signs their offer, their record flows directly into attendance,
              DOLE-compliant leave &amp; overtime, and BIR TRAIN payroll.
            </p>
          </div>

          <div className="mt-7 grid grid-cols-1 gap-5 md:grid-cols-3">
            {COMPLIANCE_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <article
                  key={card.title}
                  className="flex flex-col justify-between rounded-[24px] border border-white/10 bg-[#282463] p-5 shadow-[0_20px_50px_rgba(10,8,36,0.28)] sm:p-6"
                >
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#ECEAF9] text-[#5B5896]">
                        <Icon className="h-5 w-5" />
                      </div>
                      <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-semibold text-indigo-100">
                        {card.badge}
                      </span>
                    </div>

                    <h3 className="mt-4 font-[family-name:var(--font-poppins)] text-lg font-bold text-white sm:text-xl">
                      {card.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-indigo-100/80">
                      {card.description}
                    </p>
                  </div>

                  <ul className="mt-5 space-y-2 border-t border-white/10 pt-4">
                    {card.points.map((pt) => (
                      <li
                        key={pt}
                        className="flex items-center gap-2 text-xs font-medium text-indigo-100"
                      >
                        <BadgeCheck className="h-4 w-4 shrink-0 text-emerald-300" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* CHAPTER 4: Light Canvas 3-Step Horizontal Progression + Bottom CTA Banner */}
      <section
        id="how-it-works"
        data-nav-theme="light"
        className="snap-section relative flex min-h-screen flex-col justify-between overflow-hidden bg-[#F5F6FB] px-4 pt-[84px] pb-6 text-[#1E1B4B] sm:px-6 lg:px-8"
      >
        {/* Subtle concentric indigo background rings */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <div className="absolute -left-44 -top-36 h-[680px] w-[680px] rounded-full border border-[#1E1B4B]/[0.055]" />
          <div className="absolute -left-24 -top-16 h-[480px] w-[480px] rounded-full border border-[#1E1B4B]/[0.05]" />
          <div className="absolute -right-52 bottom-12 h-[760px] w-[760px] rounded-full border border-[#1E1B4B]/[0.055]" />
          <div className="absolute -right-28 bottom-36 h-[520px] w-[520px] rounded-full border border-[#1E1B4B]/[0.045]" />
        </div>

        <div
          data-nav-content
          className="relative z-10 mx-auto flex w-full max-w-7xl flex-1 flex-col justify-center"
        >
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#5B5896]">
              How It Works
            </p>
            <h2 className="mt-2 font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B] sm:text-3xl lg:text-4xl">
              From job post to compliant payroll in 3 steps
            </h2>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-3">
            {PROGRESSION_STEPS.map((item) => {
              const Icon = item.icon;
              return (
                <article
                  key={item.step}
                  className="rounded-[24px] border border-[#1E1B4B]/8 bg-white p-5 shadow-[0_12px_36px_rgba(30,27,75,0.05)] sm:p-6"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#ECEAF9] text-[#5B5896]">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="font-[family-name:var(--font-poppins)] text-2xl font-extrabold text-[#5B5896]/35">
                      {item.step}
                    </span>
                  </div>
                  <h3 className="mt-4 font-[family-name:var(--font-poppins)] text-lg font-bold text-[#1E1B4B]">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#4E4B73]">
                    {item.description}
                  </p>
                </article>
              );
            })}
          </div>

          {/* Bottom #1E1B4B CTA Banner */}
          <div className="mt-6 rounded-[24px] bg-[#1E1B4B] p-6 text-white shadow-[0_20px_50px_rgba(30,27,75,0.20)] sm:p-8">
            <div className="flex flex-col items-start justify-between gap-5 lg:flex-row lg:items-center">
              <div className="max-w-2xl">
                <h3 className="font-[family-name:var(--font-poppins)] text-xl font-bold tracking-tight sm:text-2xl">
                  Ready to modernize your hiring and HR operations?
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-indigo-100/80">
                  Launch a company workspace in under two minutes or explore open opportunities
                  across the Philippines.
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Link
                  href="/register/hr"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[14px] bg-white px-6 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-bold text-[#1E1B4B] transition-all hover:bg-indigo-50 active:scale-95"
                >
                  <span>Start Workspace</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/jobs"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[14px] border border-white/25 bg-white/10 px-6 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-all hover:bg-white/20 active:scale-95"
                >
                  Find a Job
                </Link>
              </div>
            </div>
          </div>
        </div>

        <div data-nav-content className="relative z-10">
          <PublicFooter />
        </div>
      </section>
    </div>
  );
}
