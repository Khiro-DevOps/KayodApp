"use client";

import { useEffect, useState } from "react";
import type { JobPosting } from "@/lib/types";
import JobDetailContent from "@/components/jobs/job-detail-content";

interface JobDetailModalProps {
  job: JobPosting | null;
  onClose: () => void;
  appliedJobIds?: string[];
  applicationsMap: Record<string, { hasApplied: boolean; matchScore: number | null }>;
  estimatedMatchScore?: number | null;
  isCandidate: boolean;
  onApplicationSubmitted?: (jobId: string) => void;
}

export default function JobDetailModal({
  job,
  onClose,
  appliedJobIds,
  applicationsMap,
  estimatedMatchScore = null,
  isCandidate,
  onApplicationSubmitted,
}: JobDetailModalProps) {
  useEffect(() => {
    if (!job) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    
    // Lock body scroll when modal is open
    const originalStyle = window.getComputedStyle(document.body).overflow;
    document.body.style.overflow = "hidden";

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = originalStyle;
    };
  }, [job, onClose]);

  if (!job) return null;

  const appState = applicationsMap[job.id] || { hasApplied: false, matchScore: null };
  const isApplied = Boolean(
    appState.hasApplied || (appliedJobIds && appliedJobIds.includes(job.id))
  );
  const resolvedScore = appState.matchScore ?? estimatedMatchScore ?? null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl max-h-[80dvh] flex flex-col overflow-hidden bg-white border border-slate-200 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <JobDetailContent
          job={job}
          hasApplied={isApplied}
          matchScore={resolvedScore}
          isCandidate={isCandidate}
          onClose={onClose}
          onApplicationSubmitted={onApplicationSubmitted}
        />
      </div>
    </div>
  );
}
