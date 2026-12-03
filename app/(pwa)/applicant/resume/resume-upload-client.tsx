"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";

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

  function handleDrop(e: React.DragEvent<HTMLLabelElement>) {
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
    <div className="rounded-[16px] bg-[#F8F9FC] border border-[#1E1B4B]/[0.06] p-4 space-y-4">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-text-primary">Upload Resume</h2>
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
              isLimitReached
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : "border-slate-200 bg-slate-100 text-slate-700"
            }`}
          >
            {resumeCount} / 3 Resumes Used
          </span>
        </div>
        <p className="text-sm text-text-secondary">
          Upload your own PDF resume directly anytime (0 AI quota used), or optionally enhance with Kayod AI ({aiGenerationsUsed} / 3 AI generations used).
        </p>
      </div>

      {isLimitReached && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900">
          Maximum of 3 saved resume slots reached. Delete an existing resume to free up a slot.
        </div>
      )}

      <form onSubmit={handleUpload} className="space-y-3">
        <label
          htmlFor="resume-upload"
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
          className={`flex min-h-36 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface-bg px-4 py-5 text-center transition-colors ${
            isLimitReached
              ? "cursor-not-allowed opacity-60"
              : "cursor-pointer hover:border-primary hover:bg-primary-light/30"
          }`}
        >
          <span className="material-symbols-outlined text-3xl text-primary">upload_file</span>
          <span className="mt-2 text-sm font-medium text-text-primary">Drag and drop your file here</span>
          <span className="mt-1 text-xs text-text-secondary">PDF, DOC, DOCX, or TXT (max 5MB)</span>
          <span className="mt-3 rounded-lg bg-primary px-3 py-2 text-xs font-medium text-white">Browse Files</span>
          <input
            id="resume-upload"
            ref={fileInputRef}
            type="file"
            accept=".pdf,.doc,.docx,.txt"
            disabled={isLimitReached}
            onChange={handleFileChange}
            className="sr-only"
          />
        </label>

        {selectedFileName && <p className="truncate text-xs text-text-secondary">Selected: {selectedFileName}</p>}

        <label
          className={`flex items-start gap-2 rounded-lg border border-border bg-white px-3 py-2 text-xs ${
            isAiExhausted ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
          }`}
        >
          <input
            type="checkbox"
            checked={useAi && !isAiExhausted}
            disabled={isAiExhausted || isLimitReached}
            onChange={(e) => setUseAi(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-primary focus:ring-primary"
          />
          <span className="text-slate-700">
            Format &amp; enhance with Kayod AI (uses 1 of 3 AI generations).{" "}
            {isAiExhausted
              ? "AI quota reached — direct static PDF upload remains available."
              : "Leave unchecked for direct PDF upload."}
          </span>
        </label>

        {error && <p className="text-xs text-danger">{error}</p>}
        {success && (
          <p className="text-xs text-green-600">
            ✅ Resume uploaded successfully!
          </p>
        )}

        <button
          type="submit"
          disabled={uploading || isLimitReached}
          className="w-full rounded-xl bg-primary py-2.5 text-sm font-medium text-white transition-colors hover:bg-primary-dark disabled:cursor-not-allowed disabled:opacity-50"
        >
          {uploading ? "Uploading..." : "Upload"}
        </button>
      </form>
    </div>
  );
}