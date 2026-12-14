"use client";

import { useEffect, useState } from "react";
import { Resume } from "@/lib/types";
import ResumeCard from "./resume-card";
import ResumePreviewModal from "./resume-preview-modal";

interface ResumeListClientProps {
  resumes: Resume[];
}

export default function ResumeListClient({ resumes }: ResumeListClientProps) {
  const [items, setItems] = useState<Resume[]>(resumes);
  const [selectedResume, setSelectedResume] = useState<Resume | null>(null);

  useEffect(() => {
    setItems(resumes);
  }, [resumes]);

  function handleRenamed(id: string, nextTitle: string) {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, title: nextTitle } : item)),
    );
    setSelectedResume((prev) =>
      prev?.id === id ? { ...prev, title: nextTitle } : prev,
    );
  }

  function handleDeleted(id: string) {
    setItems((prev) => prev.filter((item) => item.id !== id));
    setSelectedResume((prev) => (prev?.id === id ? null : prev));
  }

  return (
    <>
      {!items || items.length === 0 ? (
        <p className="text-xs text-text-secondary">No resumes yet</p>
      ) : (
        <div className="space-y-2.5 max-h-[600px] overflow-y-auto">
          {items.map((resume) => (
            <ResumeCard
              key={resume.id}
              resume={resume}
              isSelected={selectedResume?.id === resume.id}
              onSelect={setSelectedResume}
              onRenamed={handleRenamed}
              onDeleted={handleDeleted}
            />
          ))}
        </div>
      )}

      {/* Preview Modal */}
      <ResumePreviewModal
        resume={selectedResume}
        onClose={() => setSelectedResume(null)}
      />
    </>
  );
}
