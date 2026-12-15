"use client";

import React, { useEffect, useState, useTransition } from "react";
import { ArrowRight, CheckSquare, Loader2, X } from "lucide-react";
import type { RequiredDocumentDraft } from "@/lib/pre-employment-actions";
import { moveApplicantToPreEmployment } from "@/lib/pre-employment-actions";

export default function MoveToPreEmploymentModal({
  isOpen,
  onClose,
  docs = [],
  applicationId,
  jobPostingId,
  candidateName,
  fromStage = "Offer Accepted",
  toStage = "Pre-employment",
}: {
  isOpen: boolean;
  onClose: () => void;
  docs?: RequiredDocumentDraft[];
  applicationId?: string;
  jobPostingId?: string;
  candidateName?: string;
  fromStage?: string;
  toStage?: string;
}) {
  const [deadline, setDeadline] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [localDocs, setLocalDocs] = useState<RequiredDocumentDraft[]>(docs);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    setLocalDocs(docs);
  }, [docs]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      await moveApplicantToPreEmployment(formData);
      onClose();
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-preemployment-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!isPending) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Pipeline Stage Transition
            </p>
            <h3
              id="move-preemployment-modal-title"
              className="mt-1 text-lg font-bold text-[#1E1B4B]"
            >
              Move to Pre-employment
            </h3>
            <p className="mt-0.5 text-sm text-slate-500">
              Set the submission deadline, instructions, and required document checklist.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Stage Transition Summary */}
        <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50/80 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">
                {candidateName ? "Candidate" : "Stage Move"}
              </p>
              <p className="text-sm font-semibold text-[#1E1B4B]">
                {candidateName || "Applicant Record"}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-600">
                {fromStage}
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-[#1E1B4B]">
                {toStage}
              </span>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <input type="hidden" name="application_id" value={applicationId ?? ""} />
          <input type="hidden" name="job_posting_id" value={jobPostingId ?? ""} />
          <input type="hidden" name="documents_json" value={JSON.stringify(localDocs)} />

          <div>
            <label
              htmlFor="doc_deadline"
              className="mb-1.5 block text-xs font-semibold text-slate-700"
            >
              Submission deadline
            </label>
            <input
              id="doc_deadline"
              name="doc_deadline"
              type="datetime-local"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition-colors focus:border-[#1E1B4B] focus:ring-2 focus:ring-[#1E1B4B]/10"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
            />
          </div>

          <div>
            <label
              htmlFor="doc_submission_note"
              className="mb-1.5 block text-xs font-semibold text-slate-700"
            >
              Instructions (optional)
            </label>
            <textarea
              id="doc_submission_note"
              name="doc_submission_note"
              rows={3}
              placeholder="Add any pre-employment submission notes for the candidate..."
              className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-800 outline-none transition-colors focus:border-[#1E1B4B] focus:ring-2 focus:ring-[#1E1B4B]/10"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <CheckSquare className="h-3.5 w-3.5 text-[#1E1B4B]" />
                Checklist (editable)
              </span>
              <span className="text-[11px] font-medium text-slate-400">
                {localDocs.filter((d) => d.is_required).length} required
              </span>
            </div>
            <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
              {localDocs.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-3 py-3 text-center text-xs text-slate-500">
                  No pre-employment documents configured.
                </p>
              ) : (
                localDocs.map((d, i) => (
                  <div key={i} className="flex items-center gap-2.5">
                    <input
                      className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition-colors focus:border-[#1E1B4B] focus:ring-2 focus:ring-[#1E1B4B]/10"
                      value={d.name}
                      onChange={(e) =>
                        setLocalDocs(
                          localDocs.map((x, j) =>
                            j === i ? { ...x, name: e.target.value } : x
                          )
                        )
                      }
                    />
                    <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 rounded border-slate-300 text-[#1E1B4B] focus:ring-[#1E1B4B]"
                        checked={!!d.is_required}
                        onChange={(e) =>
                          setLocalDocs(
                            localDocs.map((x, j) =>
                              j === i ? { ...x, is_required: e.target.checked } : x
                            )
                          )
                        }
                      />
                      Required
                    </label>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={isPending}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1E1B4B] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2E2A6E] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {isPending ? "Moving..." : "Move to Pre-employment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
