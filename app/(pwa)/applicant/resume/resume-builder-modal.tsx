"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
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
          className="fixed inset-0 z-[120] flex items-end justify-center bg-[#1E1B4B]/50 p-0 pt-16 text-slate-900 backdrop-blur-xs sm:items-center sm:px-6 sm:pt-20 sm:pb-6"
          onClick={() => setIsOpen(false)}
          role="presentation"
        >
          <div
            className="flex max-h-[86dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-[24px] border border-[#1E1B4B]/[0.08] bg-[#F5F6FB] shadow-[0_24px_48px_-12px_rgba(30,27,75,0.28)] sm:max-h-[calc(100vh-7rem)] sm:rounded-[24px]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sticky Header */}
            <div className="shrink-0 border-b border-slate-200/80 bg-[#F5F6FB] px-4 py-3.5 sm:px-6 sm:py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-text-primary sm:text-lg">
                      Build your resume
                    </h2>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold sm:text-xs ${
                        isAiExhausted
                          ? "border-amber-200 bg-amber-50 text-amber-800"
                          : "border-indigo-200 bg-indigo-50 text-indigo-800"
                      }`}
                    >
                      AI Resume Generations: {aiGenerationsUsed} / 3 Used
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold sm:text-xs ${
                        isLimitReached
                          ? "border-amber-200 bg-amber-50 text-amber-800"
                          : "border-slate-200 bg-slate-100 text-slate-700"
                      }`}
                    >
                      Saved Resumes: {resumeCount} / 3 Slots
                    </span>
                  </div>
                  <p className="text-xs text-text-secondary sm:text-sm">
                    Applicants get 3 AI-assisted generations per account and can always upload their own PDF resumes directly anytime.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-100 sm:h-9 sm:w-9"
                  aria-label="Close resume builder"
                >
                  <X className="h-4 w-4 sm:h-5 sm:w-5" />
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
              <ResumeBuilderClient
                resumes={resumes}
                profile={profile}
                prefill={prefill}
                aiGenerationsUsed={aiGenerationsUsed}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
