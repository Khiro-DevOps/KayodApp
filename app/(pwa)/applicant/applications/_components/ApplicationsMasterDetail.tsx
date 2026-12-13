"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Briefcase,
  Calendar,
  ClipboardCheck,
  MapPin,
  Video,
} from "lucide-react";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { MatchScorePill } from "@/components/ui/match-score-pill";
import { Pagination, paginateItems, DEFAULT_PAGE_SIZE } from "@/components/ui/Pagination";
import { getDisplayMatchScore } from "@/lib/match-scoring";
import { formatInterviewStatus, formatInterviewType } from "@/lib/interview-labels";
import { isPastConfirmedInterview } from "@/lib/interview-guardrails";
import {
  ApplicationTrackerCard,
  type ApplicationTrackerCardData,
} from "./ApplicationTrackerCard";
import {
  ApplicationPipelineTrack,
  getApplicantStageKey,
} from "./ApplicationPipelineTrack";

export interface MasterDetailApplicationItem extends ApplicationTrackerCardData {
  offerStatus?: string | null;
  offerRouteId?: string | null;
}

interface ApplicationsMasterDetailProps {
  applications: MasterDetailApplicationItem[];
}

export function ApplicationsMasterDetail({
  applications,
}: ApplicationsMasterDetailProps) {
  const [selectedId, setSelectedId] = useState<string>(applications[0]?.id ?? "");
  const [currentPage, setCurrentPage] = useState(1);

  const selected =
    applications.find((app) => app.id === selectedId) ?? applications[0] ?? null;

  if (!selected) return null;

  const normalizedStatus = selected.status.toLowerCase();
  const stageKey = getApplicantStageKey(selected.status);
  const normalizedOfferStatus = String(selected.offerStatus ?? "").toUpperCase();
  const isSignedOffer =
    normalizedOfferStatus === "SIGNED" || normalizedOfferStatus === "HIRED";
  const hasActiveOffer =
    stageKey === "offer" ||
    normalizedOfferStatus === "SENT" ||
    normalizedOfferStatus === "NEGOTIATING" ||
    isSignedOffer;

  const displayScore = getDisplayMatchScore({
    applied: true,
    stored: selected.matchScore,
  });

  const interview = selected.interview;
  const interviewStatus = String(interview?.status ?? "").toLowerCase();
  const isUpcomingInterview =
    interview &&
    ["scheduled", "confirmed", "rescheduled"].includes(interviewStatus) &&
    !isPastConfirmedInterview({
      status: interview.status,
      scheduled_at: interview.scheduled_at,
    });

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-[#1E1B4B]">Your Applications</h2>
        <span className="text-xs font-medium text-[#5B5896] hidden xl:inline">
          Select an application to inspect live progress
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start min-w-0">
        {/* Left Column: Applications List */}
        <div className="xl:col-span-5 space-y-3 min-w-0">
          {paginateItems(applications, currentPage, DEFAULT_PAGE_SIZE).map((application) => (
            <ApplicationTrackerCard
              key={application.id}
              application={application}
              isSelected={selected.id === application.id}
              onSelect={() => setSelectedId(application.id)}
            />
          ))}
          {applications.length > DEFAULT_PAGE_SIZE && (
            <Pagination
              currentPage={currentPage}
              totalItems={applications.length}
              pageSize={DEFAULT_PAGE_SIZE}
              onPageChange={setCurrentPage}
              itemLabel="applications"
            />
          )}
        </div>

        {/* Right Column (Desktop xl+): Inline Live Application Track & Interview/Offer Inspector */}
        <div className="hidden xl:block xl:col-span-7 xl:sticky xl:top-6">
          <WorkspaceCard variant="glass" className="p-6 space-y-6">
            {/* Inspector Header */}
            <div className="flex items-start justify-between gap-4 border-b border-[#1E1B4B]/[0.08] pb-5">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1E1B4B]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#4F46E5]" />
                    Live Inspector
                  </span>
                  {displayScore.value !== null && (
                    <MatchScorePill score={displayScore.value} suffix="match" />
                  )}
                </div>
                <h3 className="text-xl font-bold text-[#1E1B4B] truncate">
                  {selected.job.title}
                </h3>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5B5896]">
                  {selected.job.companyName && (
                    <span className="font-semibold text-[#1E1B4B]">
                      {selected.job.companyName}
                    </span>
                  )}
                  {selected.job.locationName && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" />
                      {selected.job.locationName}
                    </span>
                  )}
                  {selected.job.workMode && (
                    <span className="inline-flex items-center gap-1 capitalize">
                      <Briefcase className="h-3.5 w-3.5" />
                      {selected.job.workMode.replace(/[_-]+/g, " ")}
                    </span>
                  )}
                </div>
              </div>

              <Link
                href={`/applicant/applications/${encodeURIComponent(selected.id)}`}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
              >
                <span>Full Details</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {/* Continuous Indigo 5-Stage Pipeline Track */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider text-[#5B5896]">
                  Application Track
                </p>
                <span className="text-xs font-semibold text-[#1E1B4B] capitalize">
                  {normalizedStatus.replace(/_/g, " ")}
                </span>
              </div>
              <WorkspaceCard variant="inset" className="p-4">
                <ApplicationPipelineTrack
                  status={selected.status}
                  offerStatus={selected.offerStatus}
                  compact
                />
              </WorkspaceCard>
            </div>

            {/* Offer & Onboarding Inspector */}
            {hasActiveOffer && (
              <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#1E1B4B]/12 bg-[#ECEAF9]/70 p-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1E1B4B] text-white">
                    <ClipboardCheck className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#1E1B4B]">
                      {isSignedOffer ? "Offer Contract Signed" : "Employment Offer Ready"}
                    </p>
                    <p className="text-xs text-[#5B5896] truncate">
                      {isSignedOffer
                        ? "Review your signed employment agreement anytime."
                        : "Review your compensation terms and complete digital signing."}
                    </p>
                  </div>
                </div>
                <Link
                  href={`/applicant/offer/${encodeURIComponent(selected.offerRouteId ?? selected.id)}`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
                >
                  {isSignedOffer ? "View Signed Offer" : "Review & Sign Offer"}
                </Link>
              </div>
            )}

            {/* Interview Inspector */}
            <div className="space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-[#5B5896]">
                Interview &amp; Next Steps
              </p>

              {interview ? (
                <WorkspaceCard variant="inset" className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <WorkspaceIconBadge tone="indigo">
                        <Calendar className="h-5 w-5" />
                      </WorkspaceIconBadge>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#1E1B4B] truncate">
                          {formatInterviewType(interview.interview_type ?? "hr_interview")}
                        </p>
                        <p className="text-xs text-[#5B5896]">
                          {interview.scheduled_at
                            ? new Date(interview.scheduled_at).toLocaleString("en-US", {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                                hour: "numeric",
                                minute: "2-digit",
                              })
                            : "Schedule pending confirmation"}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E1B4B]">
                      {formatInterviewStatus(interview.status)}
                    </span>
                  </div>

                  {isUpcomingInterview && (
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1E1B4B]/[0.06]">
                      <Link
                        href={`/applicant/interviews/${encodeURIComponent(interview.id)}/room`}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors"
                      >
                        <Video className="h-3.5 w-3.5" />
                        <span>Join Interview Room</span>
                      </Link>
                    </div>
                  )}
                </WorkspaceCard>
              ) : (
                <WorkspaceCard variant="inset" className="p-5 text-center space-y-2">
                  <p className="text-sm font-semibold text-[#1E1B4B]">
                    {normalizedStatus === "rejected" || normalizedStatus === "withdrawn"
                      ? "Application Closed"
                      : "Application Under Review"}
                  </p>
                  <p className="text-xs text-[#5B5896]">
                    {selected.rejectionReason
                      ? selected.rejectionReason
                      : "When the hiring team schedules an interview or sends an offer, action buttons will appear here."}
                  </p>
                </WorkspaceCard>
              )}
            </div>
          </WorkspaceCard>
        </div>
      </div>
    </section>
  );
}
