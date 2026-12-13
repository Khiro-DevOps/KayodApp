"use client";

import type { JobPosting } from "@/lib/types";
import JobDetailContent from "@/components/jobs/job-detail-content";
import { PwaModal } from "@/components/ui/PwaModal";

interface JobDetailModalProps {
  job: JobPosting | null;
  onClose: () => void;
  appliedJobIds?: string[];
  applicationsMap: Record<string, { hasApplied: boolean; matchScore: number | null }>;
  estimatedMatchScore?: number | null;
  isCandidate: boolean;
  hasResume?: boolean;
  onApplicationSubmitted?: (jobId: string) => void;
  onRequireResume?: (jobTitle: string) => void;
}

export default function JobDetailModal({
  job,
  onClose,
  appliedJobIds,
  applicationsMap,
  estimatedMatchScore = null,
  isCandidate,
  hasResume = true,
  onApplicationSubmitted,
  onRequireResume,
}: JobDetailModalProps) {
  if (!job) return null;

  const appState = applicationsMap[job.id] || { hasApplied: false, matchScore: null };
  const isApplied = Boolean(
    appState.hasApplied || (appliedJobIds && appliedJobIds.includes(job.id))
  );
  const resolvedScore = appState.matchScore ?? estimatedMatchScore ?? null;

  return (
    <PwaModal
      open={Boolean(job)}
      onClose={onClose}
      hideHeader
      size="lg"
    >
      <JobDetailContent
        job={job}
        hasApplied={isApplied}
        matchScore={resolvedScore}
        isCandidate={isCandidate}
        hasResume={hasResume}
        onClose={onClose}
        onApplicationSubmitted={onApplicationSubmitted}
        onRequireResume={onRequireResume}
      />
    </PwaModal>
  );
}
