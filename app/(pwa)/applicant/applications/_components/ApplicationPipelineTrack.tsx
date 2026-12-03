"use client";

import type { ReactNode } from "react";
import {
  Calendar,
  Check,
  CheckCircle2,
  FileSignature,
  FileText,
  Search,
  XCircle,
} from "lucide-react";

export const APPLICANT_PIPELINE_STAGES = [
  {
    key: "new_screening",
    label: "New & Screening",
    shortSubtext: "Application & review",
    subtext: "We have received your application and our hiring team is reviewing your profile.",
    icon: FileText,
  },
  {
    key: "hr_interview",
    label: "HR Interview",
    shortSubtext: "Initial HR call",
    subtext: "Initial HR & culture alignment interview with our recruitment team.",
    icon: Search,
  },
  {
    key: "technical_interview",
    label: "Technical Interview",
    shortSubtext: "Technical panel",
    subtext: "Live technical evaluation with the hiring team / supervisor.",
    icon: Calendar,
  },
  {
    key: "offer",
    label: "Offer",
    shortSubtext: "Contract & onboarding",
    subtext: "Review contract terms and sign onboarding documents.",
    icon: FileSignature,
  },
  {
    key: "hired",
    label: "Hired",
    shortSubtext: "Welcome aboard",
    subtext: "Your hire is confirmed! Welcome aboard.",
    icon: CheckCircle2,
  },
  {
    key: "rejected",
    label: "Closed",
    shortSubtext: "Process concluded",
    subtext: "Application process concluded.",
    icon: XCircle,
  },
] as const;

export function getApplicantStageKey(status: string | null | undefined): string {
  const cleanStatus = String(status ?? "new_screening").toLowerCase().trim();

  switch (cleanStatus) {
    case "new_screening":
    case "new":
    case "submitted":
    case "applied":
    case "draft":
    case "screening":
    case "under_review":
    case "shortlisted":
      return "new_screening";

    case "hr_interview":
    case "interview":
    case "interviewing":
    case "interview_scheduled":
    case "interviewed":
    case "scheduled":
      return "hr_interview";

    case "technical_interview":
      return "technical_interview";

    case "offer":
    case "offer_sent":
    case "negotiating":
    case "offer_accepted":
    case "offer_declined":
    case "offer_expired":
    case "pre-employment":
    case "pre_employment":
    case "negotiation_pending":
      return "offer";

    case "hired":
    case "hire_confirmed":
      return "hired";

    case "rejected":
    case "withdrawn":
      return "rejected";

    default:
      return cleanStatus;
  }
}

interface ApplicationPipelineTrackProps {
  status: string | null | undefined;
  offerStatus?: string | null;
  compact?: boolean;
  stageActions?: Partial<Record<string, ReactNode>>;
}

export function ApplicationPipelineTrack({
  status,
  offerStatus,
  compact = false,
  stageActions,
}: ApplicationPipelineTrackProps) {
  const normalizedOfferStatus = String(offerStatus ?? "").toUpperCase();
  const isAlreadySignedOffer =
    normalizedOfferStatus === "SIGNED" || normalizedOfferStatus === "HIRED";
  const isSentJobOffer =
    normalizedOfferStatus === "SENT" ||
    normalizedOfferStatus === "NEGOTIATING" ||
    isAlreadySignedOffer;

  const applicationStageKey = getApplicantStageKey(status);
  const currentStageKey =
    applicationStageKey === "hired" ||
    applicationStageKey === "rejected" ||
    normalizedOfferStatus === "HIRED"
      ? applicationStageKey === "rejected"
        ? "rejected"
        : "hired"
      : isSentJobOffer
        ? "offer"
        : applicationStageKey;

  const isRejected = currentStageKey === "rejected";
  const visibleStages = APPLICANT_PIPELINE_STAGES.filter((stage) =>
    stage.key === "rejected" ? isRejected : true
  );

  const currentStageIndex = visibleStages.findIndex((stage) => stage.key === currentStageKey);
  const activeIndex = currentStageIndex === -1 ? 0 : currentStageIndex;

  const stepperFillPercent =
    visibleStages.length > 1
      ? Math.min(100, Math.max(0, (activeIndex / (visibleStages.length - 1)) * 100))
      : 100;

  const edgeInsetPercent = 50 / visibleStages.length;

  return (
    <>
      {/* Desktop Continuous Horizontal Pipeline Track */}
      <div className={compact ? "pt-1 pb-1" : "hidden md:block pt-2 pb-1"}>
        <div className="relative">
          {/* Continuous Track Line Spanning First Circle to Last Circle */}
          <div
            className="absolute top-5 h-[3px] rounded-full bg-[#1E1B4B]/15 overflow-hidden"
            style={{
              left: `${edgeInsetPercent}%`,
              right: `${edgeInsetPercent}%`,
            }}
          >
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                isRejected
                  ? "bg-gradient-to-r from-[#1E1B4B] to-rose-500"
                  : "bg-[#1E1B4B]"
              }`}
              style={{ width: `${stepperFillPercent}%` }}
            />
          </div>

          <div
            className="relative grid gap-2"
            style={{
              gridTemplateColumns: `repeat(${visibleStages.length}, minmax(0, 1fr))`,
            }}
          >
            {visibleStages.map((stage, idx) => {
              const Icon = stage.icon;
              const isRejectedNode = stage.key === "rejected";
              const isCompleted = isRejected
                ? idx < activeIndex && !isRejectedNode
                : idx < activeIndex;
              const isActive = idx === activeIndex;
              const action = stageActions?.[stage.key];

              return (
                <div
                  key={stage.key}
                  className="flex flex-col items-center text-center px-1"
                >
                  {isRejectedNode && isActive ? (
                    <div className="relative z-10 flex h-10 w-10 items-center justify-center rounded-full bg-rose-600 text-white ring-4 ring-rose-100 shadow-sm">
                      <XCircle className="h-5 w-5" />
                    </div>
                  ) : isCompleted ? (
                    <div className="relative z-10 flex h-10 w-10 items-center justify-center rounded-full bg-[#1E1B4B] text-white shadow-xs">
                      <Check className="h-5 w-5" />
                    </div>
                  ) : isActive ? (
                    <div className="relative z-10 flex h-10 w-10 items-center justify-center rounded-full bg-[#4F46E5] text-white ring-4 ring-[#ECEAF9] shadow-sm">
                      <Icon className="h-5 w-5" />
                    </div>
                  ) : (
                    <div className="relative z-10 flex h-10 w-10 items-center justify-center rounded-full border-2 border-[#1E1B4B]/15 bg-white text-[#5B5896]">
                      <Icon className="h-4 w-4" />
                    </div>
                  )}

                  <p
                    className={`mt-2.5 text-xs font-bold ${
                      isActive
                        ? isRejected
                          ? "text-rose-700"
                          : "text-[#1E1B4B]"
                        : isCompleted
                          ? "text-[#1E1B4B]"
                          : "text-[#5B5896]/70"
                    }`}
                  >
                    {stage.label}
                  </p>
                  {!compact && (
                    <p
                      className={`mt-0.5 text-[11px] leading-snug ${
                        isActive || isCompleted ? "text-[#5B5896]" : "text-[#5B5896]/60"
                      }`}
                    >
                      {stage.shortSubtext}
                    </p>
                  )}
                  {!compact && isActive && action ? (
                    <div className="mt-2">{action}</div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Mobile (< md): Vertical Connected Timeline (No Boxed Cards, Same Open Timeline Design) */}
      {!compact && (
        <div className="md:hidden relative py-1">
          <div className="space-y-6">
            {visibleStages.map((stage, idx) => {
              const Icon = stage.icon;
              const isRejectedNode = stage.key === "rejected";
              const isCompleted = isRejected
                ? idx < activeIndex && !isRejectedNode
                : idx < activeIndex;
              const isActive = idx === activeIndex;
              const isLast = idx === visibleStages.length - 1;
              const isSegmentCompleted = idx < activeIndex;
              const action = stageActions?.[stage.key];

              return (
                <div key={stage.key} className="relative flex items-start gap-3.5">
                  {/* Left Rail: Continuous Vertical Track Line + Circular Node */}
                  <div className="relative flex flex-col items-center shrink-0">
                    {!isLast && (
                      <div
                        aria-hidden="true"
                        className={`absolute top-9 w-[3px] rounded-full ${
                          isSegmentCompleted
                            ? isRejected && idx === activeIndex - 1
                              ? "bg-gradient-to-b from-[#1E1B4B] to-rose-500"
                              : "bg-[#1E1B4B]"
                            : "bg-[#1E1B4B]/15"
                        }`}
                        style={{ height: "calc(100% + 1.5rem - 1.125rem)" }}
                      />
                    )}

                    {isRejectedNode && isActive ? (
                      <div className="relative z-10 flex h-9 w-9 items-center justify-center rounded-full bg-rose-600 text-white ring-4 ring-rose-100 shadow-sm">
                        <XCircle className="h-4 w-4" />
                      </div>
                    ) : isCompleted ? (
                      <div className="relative z-10 flex h-9 w-9 items-center justify-center rounded-full bg-[#1E1B4B] text-white shadow-xs">
                        <Check className="h-4 w-4" />
                      </div>
                    ) : isActive ? (
                      <div className="relative z-10 flex h-9 w-9 items-center justify-center rounded-full bg-[#4F46E5] text-white ring-4 ring-[#ECEAF9] shadow-sm">
                        <Icon className="h-4 w-4" />
                      </div>
                    ) : (
                      <div className="relative z-10 flex h-9 w-9 items-center justify-center rounded-full border-2 border-[#1E1B4B]/15 bg-white text-[#5B5896]">
                        <Icon className="h-4 w-4" />
                      </div>
                    )}
                  </div>

                  {/* Center Content */}
                  <div className="flex-1 min-w-0 pt-0.5">
                    <p
                      className={`text-sm font-semibold ${
                        isActive
                          ? isRejected
                            ? "text-rose-700"
                            : "text-[#1E1B4B]"
                          : isCompleted
                            ? "text-[#1E1B4B]"
                            : "text-slate-400"
                      }`}
                    >
                      {stage.label}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 leading-snug">
                      {isActive
                        ? isRejected
                          ? "Application process concluded."
                          : stage.subtext
                        : isCompleted
                          ? "Completed"
                          : stage.shortSubtext}
                    </p>
                  </div>

                  {/* Right Side: Contextual Action or Status Pill */}
                  <div className="shrink-0 ml-auto pt-0.5">
                    {isActive && action ? (
                      action
                    ) : isActive ? (
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white ${
                          isRejected ? "bg-rose-600" : "bg-[#1E1B4B]"
                        }`}
                      >
                        {isRejected ? "Closed" : "Active"}
                      </span>
                    ) : isCompleted ? (
                      <span className="inline-flex items-center rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-[10px] font-semibold text-[#1E1B4B]">
                        Done
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
