"use client";

import Link from "next/link";
import { useState } from "react";
import { WithdrawModal } from "./WithdrawModal";
import { getDisplayMatchScore } from "@/lib/match-scoring";
import { MatchScorePill } from "@/components/ui/match-score-pill";


export interface ApplicationTrackerCardData {
  id: string;
  status: string;
  matchScore: number | null;
  submittedAt: string;
  rejectionReason?: string | null;
  documentsUrl?: string | null;
  documentsOpenCount?: number;
  interview?: {
    id: string;
    interview_type?: string | null;
    scheduled_at?: string | null;
    duration_minutes?: number | null;
    status: string;
    room_name?: string | null;
  } | null;
  job: {
    title: string;
    department?: string | null;
    workMode?: string | null;
    locationName?: string | null;
    companyName?: string | null;
  };
}

interface ApplicationTrackerCardProps {
  application: ApplicationTrackerCardData;
  isSelected?: boolean;
  onSelect?: () => void;
}

function getStatusBadge(status: string): { label: string; className: string } {
  switch (status.toLowerCase()) {
    case "rejected":
    case "offer_declined":
      return { label: status.toLowerCase() === "offer_declined" ? "Offer Declined" : "Not Selected", className: "border-rose-200/80 bg-rose-50 text-rose-700" };
    case "withdrawn":
      return { label: "Withdrawn", className: "border-rose-200/80 bg-rose-50 text-rose-700" };
    case "hired":
    case "hire_confirmed":
      return { label: "Hired", className: "border-emerald-200/80 bg-emerald-50 text-emerald-700" };
    case "offer":
    case "offer_sent":
    case "offer_accepted":
    case "negotiating":
    case "pre_employment":
      return { label: "Offer & Contract", className: "border-emerald-200/80 bg-emerald-50 text-emerald-700" };
    case "interview":
    case "interview_scheduled":
    case "interviewed":
      return { label: "Interview", className: "border-indigo-200/80 bg-indigo-50 text-indigo-700" };
    case "screening":
    case "under_review":
    case "shortlisted":
      return { label: "Screening", className: "border-indigo-200/80 bg-indigo-50 text-indigo-700" };
    default:
      return { label: "Applied", className: "border-slate-200/80 bg-slate-100 text-slate-700" };
  }
}

export function ApplicationTrackerCard({
  application,
  isSelected = false,
  onSelect,
}: ApplicationTrackerCardProps) {
  const [isWithdrawOpen, setIsWithdrawOpen] = useState(false);

  const normalizedStatus = application.status.toLowerCase();
  const isTerminal = normalizedStatus === "rejected" || normalizedStatus === "withdrawn";
  const statusBadge = getStatusBadge(application.status);

  const formattedDate = new Date(application.submittedAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  const displayScore = getDisplayMatchScore({
    applied: true,
    stored: application.matchScore,
  });

  const getWorkModeBadge = (mode?: string | null) => {
    if (!mode) return null;
    const formatted = mode.replace(/[_-]+/g, " ");
    return (
      <span className="inline-flex items-center rounded-full border border-slate-200/80 bg-slate-50 px-2.5 py-0.5 text-xs font-medium capitalize text-slate-700">
        {formatted}
      </span>
    );
  };

  const detailHref = `/applicant/applications/${application.id}`;

  return (
    <>
      <div
        className={`relative w-full min-w-0 rounded-[24px] border bg-white p-5 transition-all cursor-pointer ${
          isSelected
            ? "xl:border-[#1E1B4B] xl:ring-2 xl:ring-[#1E1B4B]/15 xl:shadow-[0_14px_34px_-8px_rgba(30,27,75,0.14)] border-[#1E1B4B]/[0.08] shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)]"
            : "border-[#1E1B4B]/[0.08] shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] hover:border-[#1E1B4B]/30 hover:shadow-[0_14px_34px_-8px_rgba(30,27,75,0.10)]"
        }`}
      >
        <Link
          href={detailHref}
          prefetch={true}
          aria-label={`View application for ${application.job.title}`}
          onClick={(e) => {
            if (onSelect && typeof window !== "undefined" && window.innerWidth >= 1280) {
              e.preventDefault();
              onSelect();
            }
          }}
          className="absolute inset-0 z-0 rounded-[24px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E1B4B]"
        />
        <div className="relative z-10 pointer-events-none min-w-0">
          <div className="flex items-start justify-between gap-3 min-w-0">
            <div className="min-w-0 flex-1 space-y-1.5">
              <h3 className="text-base font-bold text-slate-900 truncate">
                {application.job.title}
              </h3>
              {application.job.companyName && (
                <p className="text-xs font-semibold text-[#1F195E] truncate">
                  {application.job.companyName}
                </p>
              )}
            </div>
            <span className={`shrink-0 whitespace-nowrap inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadge.className}`}>
              {statusBadge.label}
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 min-w-0">
            {getWorkModeBadge(application.job.workMode)}
            {displayScore.value !== null && (
              <MatchScorePill score={displayScore.value} suffix="match" />
            )}
            {application.job.locationName && (
              <span className="min-w-0 max-w-full text-xs text-slate-600 line-clamp-1">
                {application.job.locationName}
              </span>
            )}
          </div>

          <div className="border-t border-slate-100 pt-3 mt-3 flex items-center justify-between gap-2">
            <span className="text-xs text-slate-500">Applied {formattedDate}</span>
            {!isTerminal && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsWithdrawOpen(true);
                }}
                className="pointer-events-auto relative z-20 shrink-0 text-xs font-semibold text-rose-600 hover:bg-rose-50 px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer"
              >
                Withdraw
              </button>
            )}
          </div>
        </div>
      </div>

      <WithdrawModal
        isOpen={isWithdrawOpen}
        onClose={() => setIsWithdrawOpen(false)}
        applicationId={application.id}
        jobTitle={application.job.title}
      />
    </>
  );
}
