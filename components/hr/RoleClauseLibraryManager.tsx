"use client";

import { useState } from "react";
import { toast } from "sonner";
import { WorkspaceCard } from "@/components/hr/WorkspaceCard";
import {
  Check,
  Edit3,
  Layers,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  DEFAULT_ROLE_CLAUSE_LIBRARY,
  POLICY_CONTRACT_SECTION_META,
  type PolicyContractSection,
  type RolePolicyClauseTag,
} from "@/lib/job-offer-contract-pdf";
import { saveRoleClauseLibraryAction } from "@/app/actions/company-policies";

export interface RoleClauseLibraryManagerProps {
  companyName: string;
  initialClauses: RolePolicyClauseTag[];
  canEdit: boolean;
}

const SECTION_KEYS: PolicyContractSection[] = [
  "section_1_probation",
  "section_2_operations",
  "section_5_confidentiality",
  "section_6_additional",
];

export default function RoleClauseLibraryManager({
  companyName,
  initialClauses,
  canEdit,
}: RoleClauseLibraryManagerProps) {
  const [clauses, setClauses] = useState<RolePolicyClauseTag[]>(initialClauses);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [draftLabel, setDraftLabel] = useState("");
  const [draftSection, setDraftSection] = useState<PolicyContractSection>(
    "section_2_operations"
  );
  const [draftText, setDraftText] = useState("");

  const persistLibrary = async (
    updated: RolePolicyClauseTag[],
    successMsg: string
  ) => {
    setSaving(true);
    try {
      const res = await saveRoleClauseLibraryAction(updated);
      if (!res.success) {
        toast.error(res.error || "Failed to save Role Clause Library.");
        return false;
      }
      if (res.roleClauseLibrary) {
        setClauses(res.roleClauseLibrary);
      } else {
        setClauses(updated);
      }
      toast.success(successMsg);
      return true;
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to save Role Clause Library."
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleStartCreate = () => {
    setEditingId(null);
    setDraftLabel("");
    setDraftSection("section_2_operations");
    setDraftText("");
    setShowCreateForm(true);
  };

  const handleStartEdit = (clause: RolePolicyClauseTag) => {
    setShowCreateForm(false);
    setEditingId(clause.id);
    setDraftLabel(clause.label);
    setDraftSection(clause.contract_section);
    setDraftText(clause.clause_text);
  };

  const handleCancelForm = () => {
    setEditingId(null);
    setShowCreateForm(false);
    setDraftLabel("");
    setDraftText("");
  };

  const handleSaveClause = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    if (!draftLabel.trim() || !draftText.trim()) {
      toast.error("Please provide both a Policy Tag title and legal clause text.");
      return;
    }

    if (editingId) {
      const updated = clauses.map((c) =>
        c.id === editingId
          ? {
              ...c,
              label: draftLabel.trim(),
              contract_section: draftSection,
              clause_text: draftText.trim(),
            }
          : c
      );
      const ok = await persistLibrary(updated, "Policy Tag updated");
      if (ok) handleCancelForm();
    } else {
      const slug = draftLabel
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "")
        .slice(0, 32);
      const newClause: RolePolicyClauseTag = {
        id: `tag_${slug}_${Date.now().toString(36)}`,
        label: draftLabel.trim(),
        contract_section: draftSection,
        clause_text: draftText.trim(),
        is_active: true,
      };
      const updated = [newClause, ...clauses];
      const ok = await persistLibrary(
        updated,
        "New Policy Tag added to Role Clause Library"
      );
      if (ok) handleCancelForm();
    }
  };

  const handleToggleActive = async (id: string) => {
    if (!canEdit) return;
    const updated = clauses.map((c) =>
      c.id === id ? { ...c, is_active: !c.is_active } : c
    );
    await persistLibrary(updated, "Policy Tag visibility updated");
  };

  const handleDelete = async (id: string) => {
    if (!canEdit) return;
    if (clauses.length <= 1) {
      toast.error("At least one Policy Tag must remain in the library.");
      return;
    }
    const updated = clauses.filter((c) => c.id !== id);
    await persistLibrary(updated, "Policy Tag removed from library");
  };

  const handleRestoreDefaults = async () => {
    if (!canEdit) return;
    await persistLibrary(
      DEFAULT_ROLE_CLAUSE_LIBRARY,
      "Restored default Philippine Role Policy Tags"
    );
  };

  return (
    <WorkspaceCard
      variant="glass"
      id="role-clause-library"
      className="p-5 sm:p-6 space-y-6"
    >
      <div className="flex flex-col gap-4 border-b border-slate-100 pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50/80 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#1C1A4E]">
            <Layers className="h-3.5 w-3.5" />
            Tier 2 — Reusable Role Policy Tag Library
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-[#1C1A4E]">
            Role Clause Library ({companyName})
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 max-w-3xl">
            Define pre-approved, modular Policy Tags (e.g.,{" "}
            <span className="font-semibold text-slate-800">
              No Mobile Phones on Production Floor
            </span>{" "}
            for CSRs vs.{" "}
            <span className="font-semibold text-slate-800">
              Managerial Floor Device Authorization
            </span>{" "}
            for Team Leads). Recruiters attach these tags to Job Listings so they
            can brief candidates during interviews while legal wording remains
            governed by HR Admin.
          </p>
        </div>

        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRestoreDefaults}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {clauses.length === 0
                ? "Load Starter Philippine Tech/Operations Clauses"
                : "Reset Default PH Library"}
            </button>
            <button
              type="button"
              onClick={handleStartCreate}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-indigo-950 transition-colors disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              New Policy Tag
            </button>
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900">
            <Lock className="h-3.5 w-3.5" />
            Legal Text Locked (HR Admin Managed)
          </div>
        )}
      </div>

      {/* Create / Edit Modal or Inline Card */}
      {(showCreateForm || editingId) && canEdit && (
        <form
          onSubmit={handleSaveClause}
          className="rounded-2xl border-2 border-[#1C1A4E]/25 bg-indigo-50/40 p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#1C1A4E]">
              {editingId ? "Edit Policy Tag" : "Create New Policy Tag"}
            </h3>
            <button
              type="button"
              onClick={handleCancelForm}
              className="rounded-lg p-1 text-slate-500 hover:bg-slate-200/60"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-700">
                Policy Tag Title (Visible to Recruiters & Candidates)
              </label>
              <input
                type="text"
                required
                value={draftLabel}
                onChange={(e) => setDraftLabel(e.target.value)}
                placeholder="e.g., No Mobile Phones on Production Floor (Clean Desk)"
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-[#1C1A4E]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-700">
                Target Contract PDF Section
              </label>
              <select
                value={draftSection}
                onChange={(e) =>
                  setDraftSection(e.target.value as PolicyContractSection)
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-[#1C1A4E]"
              >
                {SECTION_KEYS.map((secKey) => (
                  <option key={secKey} value={secKey}>
                    {POLICY_CONTRACT_SECTION_META[secKey].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-700">
              Approved Legal Clause Text (Injected into 7-Section PDF)
            </label>
            <textarea
              rows={4}
              required
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder="Write the binding Philippine employment contract clause..."
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 leading-relaxed outline-none focus:border-[#1C1A4E]"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleCancelForm}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-4 py-2 text-xs font-bold text-white hover:bg-indigo-950 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "Saving..." : "Save Policy Tag"}
            </button>
          </div>
        </form>
      )}

      {/* Clauses List */}
      {clauses.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-indigo-200 bg-indigo-50/40 p-6 text-center space-y-3">
          <p className="text-sm font-semibold text-[#1C1A4E]">
            No Role Policy Tags configured yet
          </p>
          <p className="text-xs text-slate-600 max-w-xl mx-auto">
            Populate your Tier 2 Role Clause Library with starter Philippine Tech, BPO, Operations, Hybrid/Remote, and Confidentiality clauses so Auto-Match Role Policies can attach them to job postings.
          </p>
          {canEdit && (
            <button
              type="button"
              onClick={handleRestoreDefaults}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-indigo-950 transition-colors disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Load Starter Philippine Tech/Operations Clauses
            </button>
          )}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4">
        {clauses.map((clause) => {
          const sectionMeta =
            POLICY_CONTRACT_SECTION_META[clause.contract_section] ||
            POLICY_CONTRACT_SECTION_META.section_2_operations;

          return (
            <div
              key={clause.id}
              className={`rounded-2xl border p-4 sm:p-5 transition-colors ${
                clause.is_active
                  ? "border-slate-200 bg-slate-50/50"
                  : "border-slate-200/60 bg-slate-100/50 opacity-65"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1C1A4E]">
                      <Tag className="h-3.5 w-3.5 text-indigo-600" />
                      {clause.label}
                    </span>
                    <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">
                      {sectionMeta.shortLabel}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        clause.is_active
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {clause.is_active ? "Active" : "Inactive"}
                    </span>
                  </div>
                </div>

                {canEdit && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleActive(clause.id)}
                      disabled={saving}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Check className="h-3 w-3" />
                      {clause.is_active ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartEdit(clause)}
                      disabled={saving}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Edit3 className="h-3 w-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(clause.id)}
                      disabled={saving}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3 w-3" />
                      Delete
                    </button>
                  </div>
                )}
              </div>

              <p className="mt-2.5 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
                {clause.clause_text}
              </p>
            </div>
          );
        })}
      </div>
    </WorkspaceCard>
  );
}
