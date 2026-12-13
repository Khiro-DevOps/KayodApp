"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileText, Loader2, ShieldCheck, X } from "lucide-react";
import { getJobOfferContractUrlAction } from "@/app/actions/offers";

export interface ContractPdfPreviewModalProps {
  open: boolean;
  onClose: () => void;
  offerIdOrApplicationId: string;
  preferSigned?: boolean;
  title?: string;
  /** Optional loader override (e.g. legacy record-copy generator). */
  loader?: (id: string) => Promise<{
    success: boolean;
    url?: string | null;
    isSigned?: boolean;
    sha256?: string | null;
    fileName?: string;
    error?: string;
  }>;
}

export default function ContractPdfPreviewModal({
  open,
  onClose,
  offerIdOrApplicationId,
  preferSigned = true,
  title = "Employment Contract",
  loader,
}: ContractPdfPreviewModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [sha256, setSha256] = useState<string | null>(null);
  const [isSigned, setIsSigned] = useState(false);
  const [fileName, setFileName] = useState("Employment-Contract.pdf");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    setUrl(null);
    const run = loader
      ? loader(offerIdOrApplicationId)
      : getJobOfferContractUrlAction({ offerIdOrApplicationId, preferSigned });
    void run
      .then((res) => {
        if (!active) return;
        if (!res.success || !res.url) {
          setError(res.error || "Unable to load contract PDF.");
          return;
        }
        setUrl(res.url);
        setSha256(res.sha256 ?? null);
        setIsSigned(Boolean(res.isSigned));
        setFileName(res.fileName || "Employment-Contract.pdf");
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load PDF.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, offerIdOrApplicationId, preferSigned, loader]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1C1A4E]/60 p-4 pt-6 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl sm:h-[90vh] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#1C1A4E] px-4 py-3.5 text-white sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <FileText className="h-5 w-5 shrink-0" />
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold sm:text-base">{title}</h2>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                    isSigned ? "bg-emerald-400/90 text-emerald-950" : "bg-amber-300 text-amber-950"
                  }`}
                >
                  {isSigned ? "Signed" : "Draft / Unsigned"}
                </span>
                {sha256 && (
                  <span
                    title={sha256}
                    className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 font-mono text-[10px]"
                  >
                    <ShieldCheck className="h-3 w-3" />
                    SHA-256 {sha256.slice(0, 10)}…{sha256.slice(-6)}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {url && (
              <a
                href={url}
                download={fileName}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-[#1C1A4E] hover:bg-indigo-50"
              >
                <Download className="h-3.5 w-3.5" />
                Download PDF
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close contract preview"
              className="rounded-xl p-2 text-white/90 hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="relative flex-1 bg-slate-100">
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm font-medium text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin" />
              Preparing contract preview...
            </div>
          )}
          {error && !loading && (
            <div className="m-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-700">
              {error}
            </div>
          )}
          {url && !loading && (
            <iframe
              title={title}
              src={`${url}${url.startsWith("data:") ? "" : "#toolbar=0&navpanes=0"}`}
              className="h-full w-full border-0"
            />
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
