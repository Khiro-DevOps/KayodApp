"use client";

import { useEffect, useState } from "react";
import { Resume } from "@/lib/types";
import { getResumeSignedUrl } from "@/app/(dashboard)/resume/get-signed-url";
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
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!resume) {
      setSignedUrl(null);
      return;
    }

    const fetchSignedUrl = async () => {
      setLoading(true);
      setError(null);
      try {
        const url = await getResumeSignedUrl(resume.id);
        setSignedUrl(url);
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "Failed to load resume";
        setError(errorMessage);
        console.error("Error fetching signed URL:", err);
      } finally {
        setLoading(false);
      }
    };

    fetchSignedUrl();
  }, [resume]);

  if (!resume) return null;

  const cleanHtml =
    resume.generated_content &&
    typeof (resume.generated_content as Record<string, unknown>).html === "string"
      ? ((resume.generated_content as Record<string, unknown>).html as string)
      : null;

  const verification = extractVerificationFromGeneratedContent(resume.generated_content);

  const downloadEndpoint = `/api/resume/${resume.id}/download`;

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
        (signedUrl || cleanHtml || resume.pdf_url) ? (
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              Close
            </button>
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
      ) : loading ? (
        <div className="flex items-center justify-center p-12">
          <div className="text-center">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-border border-t-primary" />
            <p className="mt-4 text-sm text-text-secondary">Loading preview...</p>
          </div>
        </div>
      ) : error ? (
        <div className="flex items-center justify-center p-12">
          <div className="text-center">
            <div className="mx-auto h-12 w-12 rounded-full bg-red-50 flex items-center justify-center">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                className="h-6 w-6 text-red-600"
              >
                <circle cx="12" cy="12" r="10" />
                <path d="M12 8v4M12 16h.01" />
              </svg>
            </div>
            <p className="mt-3 text-sm font-medium text-text-primary">
              Failed to load preview
            </p>
            <p className="mt-1 text-xs text-text-secondary">{error}</p>
            {resume.pdf_url && (
              <a
                href={resume.pdf_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-block rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary/90 transition-colors"
              >
                Open in new tab
              </a>
            )}
          </div>
        </div>
      ) : signedUrl ? (
        <div className="bg-white">
          <iframe
            src={signedUrl}
            className="h-[65dvh] w-full sm:h-[68dvh]"
            title={`Resume preview: ${resume.title}`}
          />
        </div>
      ) : (
        <div className="flex items-center justify-center p-12">
          <p className="text-sm text-text-secondary">
            {resume.pdf_url
              ? "No preview available"
              : "This resume has not been generated yet"}
          </p>
        </div>
      )}
    </PwaModal>
  );
}
