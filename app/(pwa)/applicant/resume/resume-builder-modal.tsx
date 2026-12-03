"use client";

import { useEffect, useState } from "react";
import type { Profile, Resume } from "@/lib/types";
import GenerateResumeTrigger from "./generate-resume-trigger";
import ResumeBuilderClient from "./resume-builder-client";

export interface ResumePrefill {
  fullName: string;
  email: string;
  phone: string;
  location: string;
}

interface ResumeBuilderModalProps {
  resumes: Resume[];
  profile: Profile | null;
  prefill?: ResumePrefill;
  aiGenerationsUsed?: number;
}

export default function ResumeBuilderModal({
  resumes,
  profile,
  prefill,
  aiGenerationsUsed = 0,
}: ResumeBuilderModalProps) {
  const [isOpen, setIsOpen] = useState(false);
  const resumeCount = resumes.length;
  const isLimitReached = resumeCount >= 3;
  const isAiExhausted = aiGenerationsUsed >= 3;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  return (
    <>
      <GenerateResumeTrigger onClick={() => setIsOpen(true)} />

      {isOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-[#1E1B4B]/45 p-4 text-slate-900 backdrop-blur-xs sm:p-8"
          onClick={() => setIsOpen(false)}
          role="presentation"
        >
          <div
            className="w-full max-w-3xl rounded-[24px] border border-[#1E1B4B]/[0.08] bg-[#F5F6FB] p-4 shadow-[0_24px_48px_-12px_rgba(30,27,75,0.25)] sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="text-lg font-semibold text-text-primary">Build your resume</h2>
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      isAiExhausted
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-indigo-200 bg-indigo-50 text-indigo-800"
                    }`}
                  >
                    AI Resume Generations: {aiGenerationsUsed} / 3 Used
                  </span>
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      isLimitReached
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-slate-200 bg-slate-100 text-slate-700"
                    }`}
                  >
                    Saved Resumes: {resumeCount} / 3 Slots
                  </span>
                </div>
                <p className="text-sm text-text-secondary">
                  Applicants get 3 AI-assisted generations per account and can always upload their own PDF resumes directly anytime.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-text-secondary transition-colors hover:bg-card-bg"
                aria-label="Close resume builder"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
            <ResumeBuilderClient
              resumes={resumes}
              profile={profile}
              prefill={prefill}
              aiGenerationsUsed={aiGenerationsUsed}
            />
          </div>
        </div>
      )}
    </>
  );
}
