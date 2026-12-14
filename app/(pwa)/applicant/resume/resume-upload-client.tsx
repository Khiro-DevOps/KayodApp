"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileText, UploadCloud, X } from "lucide-react";

interface ResumeUploadClientProps {
  resumeCount?: number;
  aiGenerationsUsed?: number;
}

export default function ResumeUploadClient({
  resumeCount = 0,
  aiGenerationsUsed = 0,
}: ResumeUploadClientProps) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState("");
  const [useAi, setUseAi] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const isLimitReached = resumeCount >= 3;
  const isAiExhausted = aiGenerationsUsed >= 3;
  const aiRemaining = Math.max(0, 3 - aiGenerationsUsed);
  const effectiveUseAi = useAi && !isAiExhausted;

  async function handleUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    if (isLimitReached) {
      setError("Maximum of 3 resumes reached. Delete an existing resume first.");
      return;
    }

    const file = fileInputRef.current?.files?.[0];
    if (!file) {
      setError("Please select a file");
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("use_ai", useAi && !isAiExhausted ? "true" : "false");

      const res = await fetch("/api/upload-resume", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Upload failed");
        return;
      }

      if (fileInputRef.current) fileInputRef.current.value = "";
      setSelectedFileName("");
      setSuccess(true);
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setSelectedFileName(e.target.files?.[0]?.name ?? "");
  }

  function clearSelectedFile() {
    if (fileInputRef.current) fileInputRef.current.value = "";
    setSelectedFileName("");
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (isLimitReached) return;
    const file = e.dataTransfer.files[0];
    if (!file || !fileInputRef.current) return;

    const transfer = new DataTransfer();
    transfer.items.add(file);
    fileInputRef.current.files = transfer.files;
    setSelectedFileName(file.name);
  }

  return (
    <div className="space-y-3">
      {isLimitReached && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900">
          Maximum of 3 saved resume slots reached. Delete an existing resume to free up a slot.
        </div>
      )}

      <form onSubmit={handleUpload} className="space-y-3">
        <div
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#1E1B4B]/20 bg-[#F8F9FC] px-4 py-6 text-center transition-colors ${
            isLimitReached
              ? "cursor-not-allowed opacity-60"
              : "hover:border-[#1E1B4B]/40 hover:bg-[#EDE9F9]/30"
          }`}
        >
          <label
            htmlFor="resume-upload"
            className={`inline-flex items-center gap-2 rounded-xl border border-[#1E1B4B]/15 bg-white px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-[#1E1B4B] shadow-2xs transition-colors ${
              isLimitReached
                ? "cursor-not-allowed"
                : "cursor-pointer hover:border-[#1E1B4B]/35 hover:bg-[#EDE9F9]/50"
            }`}
          >
            <UploadCloud className="h-4 w-4 text-[#1E1B4B]" />
            <span>Browse File to Upload</span>
          </label>
          <span className="mt-2 text-[11px] text-slate-500">
            Drag &amp; drop or browse · PDF, DOC, DOCX, or TXT (max 5MB)
          </span>

          {selectedFileName && (
            <div className="mt-4 flex max-w-full flex-wrap items-center justify-center gap-2">
              <span className="text-xs font-medium text-slate-500">Selected:</span>
              <div className="inline-flex max-w-full items-center gap-2 rounded-lg border border-indigo-200 bg-[#EDE9F9] px-3 py-1.5 text-xs font-semibold text-[#1E1B4B]">
                <FileText className="h-3.5 w-3.5 shrink-0 text-[#1E1B4B]" />
                <span className="max-w-[200px] truncate">{selectedFileName}</span>
                <button
                  type="button"
                  aria-label="Remove selected file"
                  onClick={clearSelectedFile}
                  className="rounded p-0.5 text-[#1E1B4B]/70 transition-colors hover:bg-[#1E1B4B]/10 hover:text-[#1E1B4B]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          <input
            id="resume-upload"
            ref={fileInputRef}
            type="file"
            accept=".pdf,.doc,.docx,.txt"
            disabled={isLimitReached}
            onChange={handleFileChange}
            className="sr-only"
          />
        </div>

        <div
          role="radiogroup"
          aria-label="Resume upload mode"
          className="grid grid-cols-1 gap-2"
        >
          <button
            type="button"
            role="radio"
            aria-checked={!effectiveUseAi}
            disabled={isLimitReached}
            onClick={() => setUseAi(false)}
            className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all ${
              !effectiveUseAi
                ? "border-[#1E1B4B] bg-white ring-2 ring-[#1E1B4B]/10 shadow-xs"
                : "border-slate-200 bg-[#F8F9FC] hover:border-slate-300 hover:bg-white"
            } ${isLimitReached ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
          >
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                !effectiveUseAi
                  ? "border-[#1E1B4B] bg-[#1E1B4B]"
                  : "border-slate-300 bg-white"
              }`}
            >
              {!effectiveUseAi && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-semibold text-[#1E1B4B]">
                  Upload My Resume As-Is
                </span>
                <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                  0 AI credits
                </span>
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                Stores your original PDF untouched and extracts text for Kayod job matching. Available at any quota level.
              </p>
            </div>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={effectiveUseAi}
            disabled={isAiExhausted || isLimitReached}
            onClick={() => setUseAi(true)}
            className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all ${
              effectiveUseAi
                ? "border-[#1E1B4B] bg-white ring-2 ring-[#1E1B4B]/10 shadow-xs"
                : "border-slate-200 bg-[#F8F9FC] hover:border-slate-300 hover:bg-white"
            } ${isAiExhausted || isLimitReached ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
          >
            <span
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                effectiveUseAi
                  ? "border-[#1E1B4B] bg-[#1E1B4B]"
                  : "border-slate-300 bg-white"
              }`}
            >
              {effectiveUseAi && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-semibold text-[#1E1B4B]">
                  Upload &amp; Enhance with Kayod AI
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    isAiExhausted
                      ? "bg-slate-100 border border-slate-200 text-slate-600"
                      : "bg-[#ECEAF9] text-[#1E1B4B]"
                  }`}
                >
                  {isAiExhausted ? "0/3 left" : `${aiRemaining}/3 left`}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                {isAiExhausted
                  ? "AI generation quota reached — choose Upload My Resume As-Is above to upload directly."
                  : "Formats your resume into Kayod's verified template with anti-fabrication checks (uses 1 credit)."}
              </p>
            </div>
          </button>
        </div>

        {error && <p className="text-xs text-danger">{error}</p>}
        {success && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>Resume uploaded successfully!</span>
          </div>
        )}

        <button
          type="submit"
          disabled={uploading || isLimitReached}
          className="w-full rounded-xl bg-[#1E1B4B] py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#2a2666] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {uploading
            ? effectiveUseAi
              ? "Enhancing & Uploading..."
              : "Uploading..."
            : effectiveUseAi
              ? "Upload & Enhance with Kayod AI"
              : "Upload My Resume As-Is"}
        </button>
      </form>
    </div>
  );
}