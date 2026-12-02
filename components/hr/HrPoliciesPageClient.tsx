"use client";

import { useState } from "react";
import { FileCheck2, Layers, ShieldAlert } from "lucide-react";
import { WorkspaceCard } from "@/components/hr/WorkspaceCard";
import CompanyPoliciesEditorCard from "@/components/hr/CompanyPoliciesEditorCard";
import RoleClauseLibraryManager from "@/components/hr/RoleClauseLibraryManager";
import type {
  CompanyPoliciesConfig,
  RolePolicyClauseTag,
} from "@/lib/job-offer-contract-pdf";

export interface HrPoliciesPageClientProps {
  companyName: string;
  initialPolicies: CompanyPoliciesConfig;
  initialRoleClauses: RolePolicyClauseTag[];
  canEditTier1: boolean;
  isHrAdmin: boolean;
  canManageHrSignature?: boolean;
  hrSignaturePreviewUrl?: string | null;
  hrRole: string;
  initialTab?: "company" | "library";
}

export default function HrPoliciesPageClient({
  companyName,
  initialPolicies,
  initialRoleClauses,
  canEditTier1,
  isHrAdmin,
  canManageHrSignature = false,
  hrSignaturePreviewUrl = null,
  hrRole,
  initialTab = "company",
}: HrPoliciesPageClientProps) {
  const [activeTab, setActiveTab] = useState<"company" | "library">(initialTab);

  return (
    <div className="space-y-6">
      {/* Flushed Navy Hero Banner (Tier 3 Midnight) */}
      <WorkspaceCard variant="midnight" className="p-6 sm:p-7">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-indigo-100">
              Philippine Labor Code Governance & Contract Engine
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
              Policies & Contract Clauses ({companyName})
            </h1>
            <p className="text-xs sm:text-sm text-indigo-100/85 max-w-3xl">
              Manage your 2-tier employment contract governance: Tier 1
              Company-Wide Baseline Policies (automatically inherited by every
              job listing) and Tier 2 Reusable Role Policy Tags (selected per
              position for zero-touch contract issuance).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="rounded-2xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white">
              Viewer Role:{" "}
              <strong className="uppercase">{hrRole.replace("_", " ")}</strong>
            </span>
          </div>
        </div>

        {/* Tab Switcher inside Hero */}
        <div className="mt-6 flex flex-wrap gap-2 border-t border-white/15 pt-4">
          <button
            type="button"
            onClick={() => setActiveTab("company")}
            className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-bold transition-colors ${
              activeTab === "company"
                ? "bg-white text-[#1C1A4E] shadow-xs"
                : "bg-white/10 text-indigo-100 hover:bg-white/15"
            }`}
          >
            <FileCheck2 className="h-4 w-4" />
            Tab 1 — Company-Wide Policies (Tier 1)
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("library")}
            className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs sm:text-sm font-bold transition-colors ${
              activeTab === "library"
                ? "bg-white text-[#1C1A4E] shadow-xs"
                : "bg-white/10 text-indigo-100 hover:bg-white/15"
            }`}
          >
            <Layers className="h-4 w-4" />
            Tab 2 — Role Clause Library (Tier 2 Policy Tags)
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                activeTab === "library"
                  ? "bg-indigo-100 text-[#1C1A4E]"
                  : "bg-white/15 text-white"
              }`}
            >
              {initialRoleClauses.length}
            </span>
          </button>
        </div>
      </WorkspaceCard>

      {!isHrAdmin && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-xs sm:text-sm text-amber-950">
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
          <div>
            <span className="font-bold">Governance Notice:</span> Legal policy
            wording is centrally managed by HR Admin. When creating or editing a
            Job Listing in <span className="font-semibold">Job Postings</span>,
            you can attach pre-approved Role Policy Tags so candidates are
            briefed during interviews and standard offers can be sent with zero
            touch.
          </div>
        </div>
      )}

      {activeTab === "company" ? (
        <CompanyPoliciesEditorCard
          companyName={companyName}
          initialPolicies={initialPolicies}
          canEdit={canEditTier1}
          canManageHrSignature={canManageHrSignature}
          initialSignaturePreviewUrl={hrSignaturePreviewUrl}
        />
      ) : (
        <RoleClauseLibraryManager
          companyName={companyName}
          initialClauses={initialRoleClauses}
          canEdit={isHrAdmin}
        />
      )}
    </div>
  );
}
