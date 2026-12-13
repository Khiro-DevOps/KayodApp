"use client";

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
  if (!resume) return null;

  const cleanHtml =
    resume.generated_content &&
      typeof (resume.generated_content as Record<string, unknown>).html === "string"
      ? ((resume.generated_content as Record<string, unknown>).html as string)
      : null;

  const verification = extractVerificationFromGeneratedContent(resume.generated_content);

  const downloadEndpoint = `/api/resume/${resume.id}/download`;
  const inlinePreviewEndpoint = `/api/resume/${resume.id}/download?inline=1`;
  const hasPdfPreview = Boolean(resume.pdf_url);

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
            {hasPdfPreview ? (
              <a
                href={inlinePreviewEndpoint}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-[#1E1B4B] hover:bg-slate-50 transition-colors"
              >
                Open in new tab
              </a>
            ) : null}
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
      ) : hasPdfPreview ? (
        <div className="bg-white">
          <iframe
            src={inlinePreviewEndpoint}
            className="h-[65dvh] w-full border-0 sm:h-[68dvh]"
            title={`Resume preview: ${resume.title}`}
          />
        </div>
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
