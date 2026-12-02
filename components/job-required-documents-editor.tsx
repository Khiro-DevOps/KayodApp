"use client";

import { useEffect, useMemo, useState } from "react";
import type { RequiredDocumentDraft } from "@/lib/pre-employment-actions";
import { WorkspaceCard } from "@/components/hr/WorkspaceCard";

interface JobRequiredDocumentsEditorProps {
  name: string;
  initialDocuments: RequiredDocumentDraft[];
}

function createBlankDocument(): RequiredDocumentDraft {
  return {
    id:
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `doc-${Date.now()}`,
    name: "",
    is_required: true,
  };
}

export default function JobRequiredDocumentsEditor({
  name,
  initialDocuments,
}: JobRequiredDocumentsEditorProps) {
  const [documents, setDocuments] = useState<RequiredDocumentDraft[]>(
    initialDocuments.length > 0 ? initialDocuments : [createBlankDocument()]
  );

  useEffect(() => {
    if (initialDocuments.length > 0) {
      setDocuments(initialDocuments);
    }
  }, [initialDocuments]);

  const payload = useMemo(() => JSON.stringify(documents), [documents]);

  return (
    <WorkspaceCard variant="glass" className="p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#1E1B4B]">Required Documents</h2>
          <p className="text-xs text-text-muted">
            Compact checklist of pre-employment documents required for this role.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDocuments((current) => [...current, createBlankDocument()])}
          className="inline-flex items-center gap-1 rounded-xl border border-[#1E1B4B]/15 bg-[#ECEAF9]/70 px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] transition-colors hover:bg-[#ECEAF9]"
        >
          <span className="material-symbols-outlined text-[15px]">add</span>
          Add document
        </button>
      </div>

      <input type="hidden" name={name} value={payload} />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {documents.map((document, index) => (
          <WorkspaceCard
            key={document.id ?? `${document.name}-${index}`}
            variant="inset"
            className="flex items-center gap-2 px-3 py-2"
          >
            <input
              type="checkbox"
              title="Required"
              checked={document.is_required}
              onChange={(event) => {
                const checked = event.target.checked;
                setDocuments((current) =>
                  current.map((item, currentIndex) =>
                    currentIndex === index ? { ...item, is_required: checked } : item
                  )
                );
              }}
              className="h-4 w-4 shrink-0 rounded border-slate-300 text-[#1E1B4B] focus:ring-[#1E1B4B]/20"
            />
            <input
              type="text"
              value={document.name}
              onChange={(event) => {
                const nextName = event.target.value;
                setDocuments((current) =>
                  current.map((item, currentIndex) =>
                    currentIndex === index ? { ...item, name: nextName } : item
                  )
                );
              }}
              placeholder="Document name"
              className="min-w-0 flex-1 bg-transparent text-xs font-medium text-[#1E1B4B] outline-none placeholder:text-text-muted/70"
            />
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                document.is_required
                  ? "bg-[#ECEAF9] text-[#1E1B4B]"
                  : "bg-slate-200/70 text-slate-600"
              }`}
            >
              {document.is_required ? "Req" : "Opt"}
            </span>
            <button
              type="button"
              aria-label={`Remove ${document.name || "document"}`}
              onClick={() =>
                setDocuments((current) =>
                  current.filter((_, currentIndex) => currentIndex !== index)
                )
              }
              className="shrink-0 rounded-lg p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
            >
              <span className="material-symbols-outlined text-[15px]">close</span>
            </button>
          </WorkspaceCard>
        ))}
      </div>
    </WorkspaceCard>
  );
}
