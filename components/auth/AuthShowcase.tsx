"use client";

import { useEffect, useState } from "react";
import {
  BadgeCheck,
  Calculator,
  FileSignature,
  MapPinCheck,
  Sparkles,
  Video,
} from "lucide-react";

const SPOTLIGHT_SLIDES = [
  {
    icon: Sparkles,
    badge: "96% Fit",
    title: "AI Hybrid Matching",
    description: "Rank applicants by verified skills, experience, and role fit in seconds.",
    metricLabel: "Screening Speed",
    metricValue: "5x Faster",
  },
  {
    icon: Video,
    badge: "Browser-Native",
    title: "Built-In WebRTC Interviews",
    description: "Run HD video rooms and live structured rubrics without external links.",
    metricLabel: "Setup Required",
    metricValue: "Zero Downloads",
  },
  {
    icon: FileSignature,
    badge: "Immutable PDF",
    title: "Dual-Signed Digital Offers",
    description: "Applicant e-sign and HR countersign flow straight into employee onboarding.",
    metricLabel: "Offer Turnaround",
    metricValue: "4.2 Hours",
  },
  {
    icon: MapPinCheck,
    badge: "GPS Verified",
    title: "Geofenced Attendance",
    description: "Branch and WFH perimeter clock-ins with real-time shift & tardiness logs.",
    metricLabel: "Location Accuracy",
    metricValue: "Live Geofence",
  },
  {
    icon: Calculator,
    badge: "TRAIN Compliant",
    title: "DOLE & BIR Payroll",
    description: "Automated OT, Night Diff, SSS, PhilHealth, Pag-IBIG, and withholding tax.",
    metricLabel: "PH Statutory",
    metricValue: "100% Ready",
  },
];

export function AuthOrbitalRings() {
  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#F5F6FB]">
      <div className="absolute -left-56 -top-56 h-[860px] w-[860px] rounded-full border border-[#1E1B4B]/[0.09]" />
      <div className="absolute left-1/2 top-1/2 h-[1120px] w-[1120px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#1E1B4B]/[0.09]" />
      <div className="absolute -bottom-64 -right-48 h-[780px] w-[780px] rounded-full border border-[#1E1B4B]/[0.09]" />
    </div>
  );
}

export function AuthOrbitingCarouselPanel() {
  const [slideIndex, setSlideIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

  useEffect(() => {
    if (isPaused) return;
    const timer = setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % SPOTLIGHT_SLIDES.length);
    }, 2000);
    return () => clearInterval(timer);
  }, [isPaused]);

  const totalSlides = SPOTLIGHT_SLIDES.length;

  return (
    <div className="relative hidden h-full flex-col justify-between overflow-hidden bg-[#1E1B4B] py-10 text-white lg:flex">
      <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#5B5896]/35 blur-3xl" />

      <div className="relative space-y-5">
        <div className="space-y-4 px-10 sm:px-12">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-indigo-100">
            <BadgeCheck className="h-4 w-4 text-emerald-300" />
            <span>Built for Philippine Teams &amp; Talent</span>
          </div>

          <div className="space-y-2">
            <h2 className="font-[family-name:var(--font-poppins)] text-2xl font-bold leading-tight tracking-tight text-white xl:text-3xl">
              Hire smarter. Work better. Grow with Kayod.
            </h2>
            <p className="text-sm leading-relaxed text-indigo-200/90">
              One connected platform for AI screening, WebRTC interviews, dual-signed offers, and
              PH-compliant payroll.
            </p>
          </div>
        </div>

        {/* 3D Depth & Blur Carousel Stage (Edge-to-Edge) */}
        <div className="relative flex min-h-[300px] w-full items-center justify-center overflow-hidden">
          {SPOTLIGHT_SLIDES.map((slide, idx) => {
            const Icon = slide.icon;
            let offset = idx - slideIndex;
            if (offset > 2) offset -= totalSlides;
            if (offset < -2) offset += totalSlides;

            let depthClass =
              "translate-x-0 scale-100 opacity-100 blur-0 z-30 bg-[#1E1B4B]/85 backdrop-blur-2xl border border-white/15 shadow-[0_24px_48px_rgba(10,8,35,0.65)]";
            if (offset === -1) {
              depthClass =
                "-translate-x-[58%] scale-[0.84] opacity-20 blur-[8px] z-20 pointer-events-none bg-white/[0.08] border-0 shadow-none";
            } else if (offset === 1) {
              depthClass =
                "translate-x-[58%] scale-[0.84] opacity-20 blur-[8px] z-20 pointer-events-none bg-white/[0.08] border-0 shadow-none";
            } else if (offset === -2) {
              depthClass =
                "-translate-x-[95%] scale-[0.70] opacity-10 blur-[14px] z-10 pointer-events-none bg-white/[0.06] border-0 shadow-none";
            } else if (offset === 2) {
              depthClass =
                "translate-x-[95%] scale-[0.70] opacity-10 blur-[14px] z-10 pointer-events-none bg-white/[0.06] border-0 shadow-none";
            }

            const isCenter = offset === 0;

            return (
              <div
                key={slide.title}
                onClick={isCenter ? () => setIsPaused((prev) => !prev) : undefined}
                role={isCenter ? "button" : undefined}
                tabIndex={isCenter ? 0 : -1}
                aria-label={isCenter ? slide.title : undefined}
                onKeyDown={
                  isCenter
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setIsPaused((prev) => !prev);
                        }
                      }
                    : undefined
                }
                className={`absolute w-[74%] max-w-[330px] rounded-[24px] p-4 transition-all duration-500 ease-out ${depthClass} ${
                  isCenter ? "cursor-pointer" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[#ECEAF9] text-[#5B5896]">
                    <Icon className="h-4.5 w-4.5" />
                  </div>
                  <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold text-indigo-100">
                    {slide.badge}
                  </span>
                </div>

                <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.06] p-5 backdrop-blur-md">
                  <h3 className="font-[family-name:var(--font-poppins)] text-lg font-bold leading-snug text-white">
                    {slide.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-indigo-100/85">
                    {slide.description}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between rounded-[12px] border border-white/10 bg-white/10 px-3.5 py-2">
                  <span className="text-[11px] font-medium text-indigo-200">
                    {slide.metricLabel}
                  </span>
                  <span className="font-[family-name:var(--font-poppins)] text-xs font-bold text-white">
                    {slide.metricValue}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Centered 5-Dot Progress Indicators */}
        <div className="flex items-center justify-center gap-2 px-10 pt-1 sm:px-12">
          {SPOTLIGHT_SLIDES.map((slide, idx) => (
            <button
              key={slide.title}
              type="button"
              aria-label={`Jump to ${slide.title}`}
              onClick={() => setSlideIndex(idx)}
              className={`h-2 cursor-pointer rounded-full transition-all ${
                idx === slideIndex ? "w-7 bg-white" : "w-2 bg-white/30 hover:bg-white/50"
              }`}
            />
          ))}
        </div>
      </div>

      <div className="relative mt-4 px-10 sm:px-12">
        <div className="flex items-center justify-between border-t border-white/10 pt-4 text-xs text-indigo-200/85">
          <span>Trusted across Cebu, Manila &amp; remote PH teams</span>
          <span className="font-semibold text-white">Kayod HRIS</span>
        </div>
      </div>
    </div>
  );
}
