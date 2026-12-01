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
      className="snap-section flex flex-col justify-start bg-[#F5F6FB] px-4 pb-8 pt-24 text-[#1E1B4B] sm:px-6 lg:px-8 lg:pt-28"
    >
      <div className="mx-auto w-full max-w-7xl">
        <div className="max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#5B5896]">
            Talent Acquisition
          </p>
          <h2 className="mt-2 font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B] sm:text-3xl lg:text-4xl">
            Every hiring stage in one unified workspace
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#4E4B73] sm:text-base">
            Switch between AI screening, native video interviews, and dual-signed offers without
            duct-taping separate tools.
          </p>
        </div>

        {/* 3-Tab Switcher — #1E1B4B active button */}
        <div
          role="tablist"
          aria-label="Talent acquisition features"
          className="mt-4 inline-flex w-full flex-col gap-1.5 rounded-[16px] border border-[#1E1B4B]/8 bg-white p-1.5 shadow-[0_8px_28px_rgba(30,27,75,0.05)] sm:w-auto sm:flex-row"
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
                className={`inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-[12px] px-4 py-2 text-sm font-semibold transition-all ${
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

        {/* Interactive Split Showcase — 3-Tier WorkspaceCard System */}
        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-stretch">
          {/* Left Feature Card (Tier 1 + Tier 2) */}
          <div className="flex flex-col justify-between rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white/90 p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] backdrop-blur-xl sm:p-6 lg:col-span-5">
            <div>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#ECEAF9] text-[#1E1B4B]">
                <ActiveIcon className="h-5 w-5" />
              </div>
              <p className="mt-3 text-xs font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                {activeTab.eyebrow}
              </p>
              <h3 className="mt-1 font-[family-name:var(--font-poppins)] text-xl font-bold tracking-tight text-[#1E1B4B]">
                {activeTab.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#4E4B73]">
                {activeTab.description}
              </p>

              <ul className="mt-4 space-y-2">
                {activeTab.highlights.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-sm text-[#1E1B4B]">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-[#1E1B4B]/8 pt-3.5 text-xs font-medium text-[#4E4B73]">
              <span>Included in all Kayod workspaces</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/70 bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Live Sync
              </span>
            </div>
          </div>

          {/* Right Live Workspace Preview Card (Tier 1 + Tier 2 + Tier 3 Spotlight) */}
          <div className="flex flex-col justify-between rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white/90 p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] backdrop-blur-xl sm:p-6 lg:col-span-7">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E1B4B]/8 pb-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#5B5896]">
                    Live Workspace Preview
                  </p>
                  <h4 className="mt-0.5 font-[family-name:var(--font-poppins)] text-base font-bold text-[#1E1B4B] sm:text-lg">
                    {activeTab.previewHeader}
                  </h4>
                </div>
                <span className="inline-flex items-center rounded-full bg-[#ECEAF9] px-3 py-1 text-xs font-semibold text-[#1E1B4B]">
                  {activeTab.previewBadge}
                </span>
              </div>

              <div className="mt-3.5 grid grid-cols-3 gap-3">
                {activeTab.metrics.map((metric, idx) => (
                  <div
                    key={metric.label}
                    className={`rounded-[18px] border border-[#1E1B4B]/[0.06] p-3 ${
                      idx === 0 ? "bg-[#ECEAF9]/70" : "bg-[#F5F6FB]"
                    }`}
                  >
                    <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#5B5896]">
                      {metric.label}
                    </p>
                    <p className="mt-0.5 font-[family-name:var(--font-poppins)] text-base font-bold text-[#1E1B4B] sm:text-lg">
                      {metric.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-3.5 space-y-2">
                {activeTab.rows.map((row, idx) => {
                  const isTopRow = idx === 0;
                  const isPercentMatch = row.status.includes("%");
                  return (
                    <div
                      key={row.title}
                      className={`flex items-center justify-between gap-4 rounded-[14px] border px-4 py-2 ${
                        isTopRow
                          ? "border-[#1E1B4B]/15 bg-[#ECEAF9]/55"
                          : "border-[#1E1B4B]/[0.06] bg-[#F5F6FB]/80"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#1E1B4B]">{row.title}</p>
                        <p className="mt-0.5 truncate text-xs text-[#4E4B73]">{row.subtitle}</p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                          isPercentMatch || isTopRow
                            ? "border-emerald-200/80 bg-emerald-50 text-emerald-700"
                            : "border-[#1E1B4B]/10 bg-white text-[#5B5896]"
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
            <div className="mt-3.5 flex items-center justify-between gap-3 rounded-[18px] bg-[#1E1B4B] px-5 py-3.5 text-white">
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
