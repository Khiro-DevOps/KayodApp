"use client";

import { useState } from "react";
import type { Profile, Resume } from "@/lib/types";
import { PwaModal } from "@/components/ui/PwaModal";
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

  return (
    <>
      <GenerateResumeTrigger onClick={() => setIsOpen(true)} />

      <PwaModal
        open={isOpen}
        onClose={() => setIsOpen(false)}
        maxWidthClass="sm:max-w-3xl"
        closeAriaLabel="Close resume builder"
        bodyClassName="bg-[#F5F6FB]"
        title={
          <div className="flex flex-wrap items-center gap-2">
            <span>Build your resume</span>
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                isAiExhausted
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : "border-indigo-200 bg-indigo-50 text-indigo-800"
              }`}
            >
              AI: {aiGenerationsUsed}/3
            </span>
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                isLimitReached
                  ? "border-amber-200 bg-amber-50 text-amber-800"
                  : "border-slate-200 bg-slate-100 text-slate-700"
              }`}
            >
              Saved: {resumeCount}/3
            </span>
          </div>
        }
        subtitle="Applicants get 3 AI-assisted generations per account and can always upload their own PDF resumes directly anytime."
      >
        <ResumeBuilderClient
          resumes={resumes}
          profile={profile}
          prefill={prefill}
          aiGenerationsUsed={aiGenerationsUsed}
        />
      </PwaModal>
    </>
  );
}
