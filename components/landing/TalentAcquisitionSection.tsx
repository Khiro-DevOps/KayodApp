"use client";

import { useState } from "react";
import {
  BadgeCheck,
  CheckCircle2,
  FileSignature,
  Sparkles,
  Video,
  type LucideIcon,
} from "lucide-react";

type TalentTabId = "matching" | "webrtc" | "offers";

interface TalentTab {
  id: TalentTabId;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  eyebrow: string;
  title: string;
  description: string;
  highlights: string[];
  previewHeader: string;
  previewBadge: string;
  metrics: Array<{ label: string; value: string }>;
  rows: Array<{ title: string; subtitle: string; status: string }>;
}

const TALENT_TABS: TalentTab[] = [
  {
    id: "matching",
    label: "AI Hybrid Resume Matching",
    shortLabel: "AI Matching",
    icon: Sparkles,
    eyebrow: "Hybrid Scoring Engine",
    title: "Rank applicants with transparent skill & experience signals",
    description:
      "Combine structured skill extraction with semantic resume matching so recruiters see why a candidate fits in seconds.",
    highlights: [
      "Weighted skills, location, and role-fit breakdown",
      "Instant shortlist ranking for high-volume PH hiring",
      "Zero manual spreadsheet screening",
    ],
    previewHeader: "Senior React Engineer — Match Shortlist",
    previewBadge: "94% Top Fit",
    metrics: [
      { label: "Skills Match", value: "96%" },
      { label: "Experience", value: "5 yrs" },
      { label: "Shortlisted", value: "12 / 140" },
    ],
    rows: [
      {
        title: "Bianca Reyes",
        subtitle: "Next.js • TypeScript • Supabase • Makati",
        status: "94% Match",
      },
      {
        title: "Marco Villanueva",
        subtitle: "React • Node.js • PostgreSQL • Cebu",
        status: "89% Match",
      },
      {
        title: "Tricia Mendoza",
        subtitle: "TypeScript • Tailwind • GraphQL • Remote",
        status: "85% Match",
      },
    ],
  },
  {
    id: "webrtc",
    label: "Built-In WebRTC Interviews",
    shortLabel: "WebRTC Interviews",
    icon: Video,
    eyebrow: "Native Video Rooms",
    title: "Run structured interviews right inside Kayod",
    description:
      "No third-party meeting links or expired invites. Launch low-latency WebRTC interviews with live rubric notes attached to the applicant record.",
    highlights: [
      "One-click browser interview room for HR & candidates",
      "Synced interview calendar & automated reminders",
      "Scorecards saved directly to the hiring pipeline",
    ],
    previewHeader: "Live Technical Interview — Room #04",
    previewBadge: "HD Connected",
    metrics: [
      { label: "Audio / Video", value: "WebRTC" },
      { label: "Duration", value: "28:14" },
      { label: "Panelists", value: "2 HR" },
    ],
    rows: [
      {
        title: "System Design & Architecture",
        subtitle: "Rubric score: 4.8 / 5.0 by Lead Engineer",
        status: "Completed",
      },
      {
        title: "Culture & Communication Fit",
        subtitle: "Rubric score: 4.9 / 5.0 by HR Manager",
        status: "Approved",
      },
      {
        title: "Next Stage: Final Offer Review",
        subtitle: "Auto-queued for compensation sign-off",
        status: "Ready",
      },
    ],
  },
  {
    id: "offers",
    label: "Digital Offer & Countersigning",
    shortLabel: "Digital Offers",
    icon: FileSignature,
    eyebrow: "Dual-Sign Offer Chain",
    title: "Send, sign, and auto-hire from one compliant flow",
    description:
      "Generate PH-ready offer letters with allowances, track candidate acceptance, and countersign digitally to trigger instant onboarding.",
    highlights: [
      "Tamper-evident e-signatures for candidate & HR",
      "Automatic compensation & allowance breakdown",
      "Countersignature promotes applicant to employee",
    ],
    previewHeader: "Employment Offer — #OFF-2026-089",
    previewBadge: "Countersigned",
    metrics: [
      { label: "Base Salary", value: "PHP 75k" },
      { label: "Allowances", value: "+PHP 5k" },
      { label: "Turnaround", value: "4.2 hrs" },
    ],
    rows: [
      {
        title: "Candidate Signature",
        subtitle: "Signed by Bianca Reyes via Kayod Portal",
        status: "Verified",
      },
      {
        title: "HR Manager Countersignature",
        subtitle: "Approved & sealed by Talent Lead",
        status: "Signed",
      },
      {
        title: "Employee Record Provisioned",
        subtitle: "Employee ID & onboarding checklist active",
        status: "Hired",
      },
    ],
  },
];

export default function TalentAcquisitionSection() {
  const [activeId, setActiveId] = useState<TalentTabId>("matching");
  const activeTab = TALENT_TABS.find((t) => t.id === activeId) ?? TALENT_TABS[0];
  const ActiveIcon = activeTab.icon;

  return (
    <section
      id="talent-suite"
      data-nav-theme="light"
      className="snap-section relative flex min-h-screen flex-col justify-center bg-[#F5F6FB] px-4 pt-[84px] pb-6 text-[#1E1B4B] sm:px-6 lg:px-8"
    >
      {/* Subtle concentric indigo background rings */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -right-48 -top-36 h-[740px] w-[740px] rounded-full border border-[#1E1B4B]/[0.055]" />
        <div className="absolute -right-24 -top-12 h-[520px] w-[520px] rounded-full border border-[#1E1B4B]/[0.05]" />
        <div className="absolute -left-56 -bottom-48 h-[680px] w-[680px] rounded-full border border-[#1E1B4B]/[0.05]" />
      </div>

      <div data-nav-content className="relative z-10 mx-auto w-full max-w-7xl">
        <div className="max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#5B5896]">
            Talent Acquisition
          </p>
          <h2 className="mt-1.5 font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B] sm:text-3xl">
            Every hiring stage in one unified workspace
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-[#4E4B73]">
            Switch between AI screening, native video interviews, and dual-signed offers without
            duct-taping separate tools.
          </p>
        </div>

        {/* 3-Tab Switcher — #1E1B4B active button */}
        <div
          role="tablist"
          aria-label="Talent acquisition features"
          className="mt-3.5 inline-flex w-full flex-col gap-1.5 rounded-[16px] bg-white/90 p-1.5 shadow-sm sm:w-auto sm:flex-row"
        >
          {TALENT_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.id === activeId;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveId(tab.id)}
                className={`inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-2 rounded-[12px] px-4 py-1.5 text-sm font-semibold transition-all ${
                  isActive
                    ? "bg-[#1E1B4B] text-white shadow-sm"
                    : "text-[#4E4B73] hover:bg-[#F5F6FB] hover:text-[#1E1B4B]"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Interactive Split Showcase — Soft Borderless Frosted Elevation */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch">
          {/* Left Feature Card */}
          <div className="flex flex-col justify-between rounded-[24px] bg-white/90 p-5 shadow-sm backdrop-blur-xl lg:col-span-5">
            <div>
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECEAF9] text-[#1E1B4B]">
                <ActiveIcon className="h-5 w-5" />
              </div>
              <p className="mt-2.5 text-xs font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                {activeTab.eyebrow}
              </p>
              <h3 className="mt-1 font-[family-name:var(--font-poppins)] text-lg font-bold tracking-tight text-[#1E1B4B] sm:text-xl">
                {activeTab.title}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#4E4B73]">
                {activeTab.description}
              </p>

              <ul className="mt-3 space-y-2">
                {activeTab.highlights.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-sm text-[#1E1B4B]">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-3.5 flex items-center justify-between border-t border-[#1E1B4B]/8 pt-3 text-xs font-medium text-[#4E4B73]">
              <span>Included in all Kayod workspaces</span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Live Sync
              </span>
            </div>
          </div>

          {/* Right Live Workspace Preview Card */}
          <div className="flex flex-col justify-between rounded-[24px] bg-white/90 p-5 shadow-sm backdrop-blur-xl lg:col-span-7">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1E1B4B]/8 pb-2.5">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                    Live Workspace Preview
                  </p>
                  <h4 className="mt-0.5 font-[family-name:var(--font-poppins)] text-base font-bold text-[#1E1B4B]">
                    {activeTab.previewHeader}
                  </h4>
                </div>
                <span className="inline-flex items-center rounded-full bg-[#ECEAF9] px-3 py-1 text-xs font-semibold text-[#1E1B4B]">
                  {activeTab.previewBadge}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2.5">
                {activeTab.metrics.map((metric, idx) => (
                  <div
                    key={metric.label}
                    className={`rounded-[16px] p-2.5 ${
                      idx === 0 ? "bg-[#ECEAF9]/70" : "bg-[#F5F6FB]"
                    }`}
                  >
                    <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#5B5896]">
                      {metric.label}
                    </p>
                    <p className="mt-0.5 font-[family-name:var(--font-poppins)] text-base font-bold text-[#1E1B4B]">
                      {metric.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-3 space-y-2">
                {activeTab.rows.map((row, idx) => {
                  const isTopRow = idx === 0;
                  const isPercentMatch = row.status.includes("%");
                  return (
                    <div
                      key={row.title}
                      className={`flex items-center justify-between gap-3 rounded-[14px] px-3.5 py-2 ${
                        isTopRow ? "bg-[#ECEAF9]/55" : "bg-[#F5F6FB]/85"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#1E1B4B]">{row.title}</p>
                        <p className="truncate text-xs text-[#4E4B73]">{row.subtitle}</p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          isPercentMatch || isTopRow
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-white text-[#5B5896]"
                        }`}
                      >
                        {row.status}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bottom Spotlight Strip (Tier 3 Midnight Indigo) */}
            <div className="mt-3 flex items-center justify-between gap-3 rounded-[16px] bg-[#1E1B4B] px-4 py-3 text-white">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#C8BCF8]">
                  Live Pipeline
                </p>
                <p className="truncate text-xs font-semibold text-white/95 sm:text-sm">
                  Auto-ranked against role rubric &amp; synced to PH HRIS
                </p>
              </div>
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-[#ECEAF9]">
                <BadgeCheck className="h-4.5 w-4.5" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
