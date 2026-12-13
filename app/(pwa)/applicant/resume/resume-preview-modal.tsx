"use client";

import { useEffect, useState } from "react";
import { Resume } from "@/lib/types";
import { PwaModal } from "@/components/ui/PwaModal";
import ResumeVerificationBadge, {
  extractVerificationFromGeneratedContent,
} from "./resume-verification-badge";

interface ResumePreviewModalProps {
  resume: Resume | null;
  onClose: () => void;
}

export default function ResumePreviewModal({
  resume,
  onClose,
}: ResumePreviewModalProps) {
  const [pdfStatus, setPdfStatus] = useState<"idle" | "checking" | "ready" | "error">("idle");
  const [pdfError, setPdfError] = useState<string | null>(null);

  const cleanHtml =
    resume?.generated_content &&
    typeof (resume.generated_content as Record<string, unknown>).html === "string"
      ? ((resume.generated_content as Record<string, unknown>).html as string)
      : null;

  const hasPdfPreview = Boolean(resume?.pdf_url);
  const downloadEndpoint = resume ? `/api/resume/${resume.id}/download` : "";
  const inlinePreviewEndpoint = resume ? `/api/resume/${resume.id}/download?inline=1` : "";

  useEffect(() => {
    if (!resume || cleanHtml || !hasPdfPreview) {
      setPdfStatus("idle");
      setPdfError(null);
      return;
    }

    let cancelled = false;
    setPdfStatus("checking");
    setPdfError(null);

    fetch(inlinePreviewEndpoint, { method: "HEAD" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          setPdfStatus("ready");
          return;
        }
        setPdfStatus("error");
        setPdfError("This resume PDF file is unavailable or empty. Please re-upload it.");
      })
      .catch(() => {
        if (cancelled) return;
        setPdfStatus("error");
        setPdfError("Failed to load PDF preview.");
      });

    return () => {
      cancelled = true;
    };
  }, [resume, cleanHtml, hasPdfPreview, inlinePreviewEndpoint]);

  if (!resume) return null;

  const verification = extractVerificationFromGeneratedContent(resume.generated_content);

  return (
    <PwaModal
      open={Boolean(resume)}
      onClose={onClose}
      maxWidthClass="sm:max-w-4xl"
      bodyClassName="p-0 sm:p-0"
      title={resume.title || "Resume Preview"}
      subtitle={
        <div className="space-y-1.5">
          <p>Created {new Date(resume.created_at).toLocaleDateString()}</p>
          {verification ? <ResumeVerificationBadge verification={verification} /> : null}
        </div>
      }
      footer={
        cleanHtml || hasPdfPreview ? (
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Close
            </button>
            {hasPdfPreview && pdfStatus === "ready" ? (
              <a
                href={inlinePreviewEndpoint}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-[#1E1B4B] hover:bg-slate-50 transition-colors"
              >
                Open in new tab
              </a>
            ) : null}
            {cleanHtml || pdfStatus === "ready" ? (
              <a
                href={downloadEndpoint}
                download={`${resume.title || "resume"}.pdf`}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E1B4B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#2d2b68] transition-colors"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  className="h-4 w-4"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
                </svg>
                Download PDF
              </a>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {cleanHtml ? (
        <div className="bg-white">
          <iframe
            srcDoc={cleanHtml}
            sandbox=""
            className="h-[65dvh] w-full border-0 sm:h-[68dvh]"
            title={`Resume preview: ${resume.title}`}
          />
        </div>
      ) : hasPdfPreview ? (
        pdfStatus === "checking" || pdfStatus === "idle" ? (
          <div className="flex items-center justify-center p-12">
            <div className="text-center">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-border border-t-primary" />
              <p className="mt-4 text-sm text-text-secondary">Loading preview...</p>
            </div>
          </div>
        ) : pdfStatus === "error" ? (
          <div className="p-6 sm:p-8">
            <div className="mx-auto max-w-md rounded-2xl border border-amber-200 bg-amber-50/60 p-6 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  className="h-5 w-5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z"
                  />
                </svg>
              </div>
              <h4 className="mt-3 text-sm font-semibold text-[#1E1B4B]">
                Resume PDF Unavailable
              </h4>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                {pdfError ||
                  "This resume PDF file is unavailable or empty. Please re-upload your PDF."}
              </p>
              <div className="mt-5 flex flex-col-reverse sm:flex-row sm:justify-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full sm:w-auto rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    const fileInput = document.querySelector<HTMLInputElement>(
                      'input[type="file"]'
                    );
                    fileInput?.scrollIntoView({ behavior: "smooth", block: "center" });
                  }}
                  className="w-full sm:w-auto rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2d2b68] transition-colors cursor-pointer"
                >
                  Re-upload
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-white">
            <iframe
              src={inlinePreviewEndpoint}
              className="h-[65dvh] w-full border-0 sm:h-[68dvh]"
              title={`Resume preview: ${resume.title}`}
            />
          </div>
        )
      ) : (
        <div className="flex items-center justify-center p-12">
          <p className="text-sm text-text-secondary">
            This resume has not been generated yet
          </p>
        </div>
      )}
    </PwaModal>
  );
}
