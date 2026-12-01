"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Building2, FileCheck2, Users } from "lucide-react";

export type HrSettingsTabKey = "branches" | "team";

export interface HrSettingsTabsClientProps {
  initialTab?: HrSettingsTabKey;
  branchesSlot: ReactNode;
  teamSlot?: ReactNode;
}

export default function HrSettingsTabsClient({
  initialTab = "branches",
  branchesSlot,
  teamSlot,
}: HrSettingsTabsClientProps) {
  const [activeTab, setActiveTab] = useState<HrSettingsTabKey>(initialTab);

  const tabs: Array<{
    key: HrSettingsTabKey;
    label: string;
    icon: typeof Building2;
  }> = [
    {
      key: "branches",
      label: "Office Branches",
      icon: Building2,
    },
    ...(teamSlot
      ? [
          {
            key: "team" as const,
            label: "HR Team & Invites",
            icon: Users,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div
        role="tablist"
        aria-label="Workspace Settings Tabs"
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-100/80 bg-white/85 p-2 shadow-xs backdrop-blur-md"
      >
        <div className="flex flex-wrap items-center gap-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-colors ${
                  isActive
                    ? "bg-[#1C1A4E] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-[#1C1A4E]"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <Link
          href="/hr/policies"
          className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-bold text-[#1C1A4E] hover:bg-indigo-100/80 transition-colors"
        >
          <FileCheck2 className="h-3.5 w-3.5" />
          Go to Policies & Clauses
        </Link>
      </div>

      {activeTab === "branches" && branchesSlot}
      {activeTab === "team" && teamSlot}
    </div>
  );
}
