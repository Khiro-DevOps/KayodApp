"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, X } from "lucide-react";

interface HireConfirmationModalProps {
  applicationId: string;
  candidateName: string;
  jobTitle: string;
  isConfirmed: boolean;
}

export default function HireConfirmationModal({
  applicationId,
  candidateName,
  jobTitle,
  isConfirmed,
}: HireConfirmationModalProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmHire() {
    setIsSubmitting(true);
    setError(null);

    try {
      const response = await fetch(`/api/hr/confirm-hire/${applicationId}`, {
        method: "POST",
      });

      const payload = (await response.json()) as { error?: string };

      if (!response.ok) {
        throw new Error(payload.error || "Failed to confirm hire");
      }

      setOpen(false);
      router.refresh();
    } catch (confirmationError) {
      setError(confirmationError instanceof Error ? confirmationError.message : "Failed to confirm hire");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isConfirmed) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
        Hire confirmed for {candidateName} on {jobTitle}.
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center justify-center rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-700"
      >
        Confirm hire
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="hire-confirmation-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!isSubmitting) setOpen(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Pipeline Stage Transition
                </p>
                <h3
                  id="hire-confirmation-modal-title"
                  className="mt-1 text-lg font-bold text-[#1E1B4B]"
                >
                  Confirm Hire
                </h3>
                <p className="mt-0.5 text-sm text-slate-500">
                  Move this applicant into active employee status.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={isSubmitting}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50/80 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#1E1B4B]">
                    {candidateName}
                  </p>
                  <p className="truncate text-xs text-slate-500">{jobTitle}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-600">
                    Offer Signed
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                    Hired
                  </span>
                </div>
              </div>
            </div>

            {error && (
              <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
                {error}
              </div>
            )}

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                disabled={isSubmitting}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmHire()}
                disabled={isSubmitting}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1E1B4B] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2E2A6E] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {isSubmitting ? "Confirming..." : "Confirm Hire"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}