"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { getOfferSummary } from "@/app/(auth)/actions/offer-actions";
import {
  countersignAndConfirmHireAction,
  extendOrReissueOfferAction,
  sendZeroTouchStandardOfferAction,
  withdrawExpiredOfferAction,
} from "@/app/actions/offers";
import { formatOfferExpirationPht } from "@/lib/offer-expiration";
import {
  getCanonicalOfferMeta,
  resolveCanonicalOfferStage,
} from "@/lib/offer-status";
import type { ApplicationHubCard } from "@/app/(dashboard)/hr/applicants/applications-kanban-board";
import type { InterviewScheduleItem } from "@/components/hr/HRInterviewCardSection";
import type { TechnicalScorecardRecord } from "@/lib/technical-interviews";
import AiMinutesCard from "@/components/hr/AiMinutesCard";
import {
  CandidateHeaderSection,
  CoverLetterSection,
  InterviewNotesScorecardSection,
  MatchBreakdownSection,
  MetadataGridSection,
  ResumePreviewSection,
  TechnicalScorecardSummarySection,
} from "./shared";

export interface OfferStageBodyProps {
  application: ApplicationHubCard;
  currentHrRole?: string;
  hasHrSignatureOnFile?: boolean;
  interview?: InterviewScheduleItem | null;
  technicalInterview?: InterviewScheduleItem | null;
  technicalScorecard?: TechnicalScorecardRecord | null;
  scoreDisplay?: string | null;
  onReject: (applicationId: string) => void;
  onOpenFullApplication: (applicationId: string) => void;
}

function humaniseOfferStatus(status: string | null | undefined): string {
  const raw = String(status ?? "").trim();
  if (!raw) return "Unknown";
  return raw
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function getOfferBadgeClass(status: string | null | undefined): string {
  const upper = String(status ?? "").trim().toUpperCase();
  switch (upper) {
    case "ACCEPTED":
    case "SIGNED":
    case "FINALIZED":
    case "HIRED":
    case "HIRE_CONFIRMED":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "DECLINED":
      return "bg-red-50 text-red-700 border-red-200";
    case "EXPIRED":
      return "bg-slate-100 text-slate-700 border-slate-200";
    case "SENT":
    case "PENDING_SIGNATURE":
      return "bg-primary-light text-primary-dark border-primary/20";
    case "DRAFT":
    case "NEGOTIATING":
    case "NEGOTIATION_PENDING":
    case "REVISED":
    case "PENDING_REVIEW":
    default:
      return "bg-amber-50 text-amber-700 border-amber-200";
  }
}

export default function OfferStageBody({
  application,
  currentHrRole = "recruiter",
  hasHrSignatureOnFile = false,
  interview,
  technicalInterview,
  technicalScorecard,
  scoreDisplay,
  onOpenFullApplication,
}: OfferStageBodyProps) {
  const router = useRouter();
  const [summary, setSummary] = useState<{
    exists: boolean;
    offerId?: string | null;
    status: string | null;
    applicationStatus: string | null;
  } | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [sendingZeroTouch, setSendingZeroTouch] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const candidateSource = application.candidate ?? application.profiles;
  const rawProfile = Array.isArray(candidateSource)
    ? candidateSource[0]
    : candidateSource;
  const candidateName =
    [rawProfile?.first_name, rawProfile?.last_name].filter(Boolean).join(" ").trim() ||
    "Candidate";

  const isHrAdmin = currentHrRole === "hr_admin";
  const resolvedOfferId = summary?.offerId ?? application.offer_id ?? null;
  const canonicalMeta = getCanonicalOfferMeta({
    status: summary?.status ?? application.offer_status,
    candidate_signed_at: application.offer_candidate_signed_at,
    hr_countersigned_at: application.offer_hr_countersigned_at,
    expires_at: application.offer_expires_at,
  });
  const canonicalStage = resolveCanonicalOfferStage({
    status: summary?.status ?? application.offer_status,
    candidate_signed_at: application.offer_candidate_signed_at,
    hr_countersigned_at: application.offer_hr_countersigned_at,
    expires_at: application.offer_expires_at,
  });

  const isContractSigned = canonicalStage === "CANDIDATE_SIGNED";
  const isExpiredOffer = canonicalStage === "EXPIRED";
  const isHireConfirmed =
    summary?.applicationStatus === "hired" || canonicalStage === "FULLY_SIGNED";

  useEffect(() => {
    let active = true;
    getOfferSummary(application.id)
      .then((res) => {
        if (!active) return;
        setSummary(res);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load offer summary");
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [application.id]);

  return (
    <div className="flex flex-1 flex-col min-h-0">
      <div className="flex-1 overflow-y-auto p-6 modern-scrollbar space-y-8">
        <CandidateHeaderSection application={application} stageKey="offer" scoreDisplay={scoreDisplay} />

        <section className="rounded-xl border border-card-border bg-surface p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-outline">
              Offer Status
            </h3>
            {!loading && !error && summary?.exists && (
              <div className="flex items-center gap-1.5">
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${canonicalMeta.badgeClassName}`}
                >
                  {canonicalMeta.label}
                </span>
              </div>
            )}
          </div>

          {loading ? (
            <p className="text-xs text-secondary">Loading offer summary...</p>
          ) : error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          ) : summary?.exists ? (
            <div className="flex flex-col gap-2">
              {isHireConfirmed ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-center text-xs font-bold text-emerald-800">
                  Dual-Signed &amp; Hired
                </div>
              ) : isContractSigned ? (
                <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/90 p-3.5">
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-amber-950">
                      Candidate E-Signed — Ready for HR Admin Countersignature
                    </p>
                    {application.offer_candidate_signed_at && (
                      <p className="text-[11px] text-amber-800">
                        Signed on{" "}
                        {formatOfferExpirationPht(
                          application.offer_candidate_signed_at
                        )}
                      </p>
                    )}
                  </div>
                  {isHrAdmin && resolvedOfferId ? (
                    hasHrSignatureOnFile ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={async () => {
                          setBusyAction(true);
                          try {
                            const res =
                              await countersignAndConfirmHireAction(resolvedOfferId);
                            if (!res.success) {
                              toast.error(
                                res.error ||
                                  "Failed to countersign and confirm hire."
                              );
                              return;
                            }
                            toast.success(
                              "Contract dual-signed and candidate moved to Hired!"
                            );
                            setSummary((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    status: "FULLY_SIGNED",
                                    applicationStatus: "hired",
                                  }
                                : prev
                            );
                            router.refresh();
                          } finally {
                            setBusyAction(false);
                          }
                        }}
                        className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
                      >
                        {busyAction
                          ? "Countersigning..."
                          : "Countersign & Confirm Hire (Stamp Signature)"}
                      </button>
                    ) : (
                      <Link
                        href="/hr/policies"
                        className="block w-full rounded-lg border border-amber-300 bg-white px-4 py-2 text-center text-xs font-bold text-amber-900 hover:bg-amber-100"
                      >
                        Upload HR Admin Signature on /hr/policies First
                      </Link>
                    )
                  ) : (
                    <div className="rounded-lg border border-amber-200 bg-white px-3 py-2 text-center text-xs font-semibold text-amber-800">
                      Awaiting HR Admin Countersignature
                    </div>
                  )}
                </div>
              ) : isExpiredOffer && resolvedOfferId ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={async () => {
                      setBusyAction(true);
                      try {
                        const res = await extendOrReissueOfferAction(resolvedOfferId, 5);
                        if (!res.success) {
                          toast.error(res.error || "Failed to extend offer.");
                          return;
                        }
                        toast.success("Offer extended & re-issued (+5 days).");
                        setSummary((prev) => (prev ? { ...prev, status: "SENT" } : prev));
                        router.refresh();
                      } finally {
                        setBusyAction(false);
                      }
                    }}
                    className="flex-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-60"
                  >
                    Extend / Re-Issue (+5d)
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={async () => {
                      setBusyAction(true);
                      try {
                        const res = await withdrawExpiredOfferAction(resolvedOfferId);
                        if (!res.success) {
                          toast.error(res.error || "Failed to release slot.");
                          return;
                        }
                        toast.success("Expired offer withdrawn and slot released.");
                        router.refresh();
                      } finally {
                        setBusyAction(false);
                      }
                    }}
                    className="shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-60"
                  >
                    Release Slot
                  </button>
                </div>
              ) : null}
              <button
                type="button"
                onClick={() => router.push(`/hr/offers/${application.id}`)}
                className="w-full rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-primary-dark"
              >
                Open offer
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={sendingZeroTouch}
                onClick={async () => {
                  setSendingZeroTouch(true);
                  try {
                    const res = await sendZeroTouchStandardOfferAction(application.id);
                    if (!res.success) {
                      toast.error(res.error ?? "Failed to send standard offer.");
                      return;
                    }
                    const salaryFormatted =
                      typeof res.baseSalary === "number" && res.baseSalary > 0
                        ? ` (₱${res.baseSalary.toLocaleString()}/mo)`
                        : "";
                    toast.success(
                      `Standard offer & contract sent to ${res.candidateName ?? candidateName}${salaryFormatted}`
                    );
                    setSummary({
                      exists: true,
                      status: res.status === "pending_approval" ? "PENDING_APPROVAL" : "SENT",
                      applicationStatus: "offer",
                    });
                    router.refresh();
                  } catch (err) {
                    toast.error(
                      err instanceof Error ? err.message : "Failed to send standard offer."
                    );
                  } finally {
                    setSendingZeroTouch(false);
                  }
                }}
                className="w-full rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-primary-dark disabled:opacity-60"
              >
                {sendingZeroTouch ? "Sending Standard Offer..." : "Quick Send Standard Offer"}
              </button>
              <button
                type="button"
                onClick={() => router.push(`/hr/offers/${application.id}`)}
                className="w-full rounded-lg border border-border bg-white px-4 py-2 text-xs font-semibold text-text-main transition-colors hover:bg-surface-bg"
              >
                Customize Offer Terms
              </button>
            </div>
          )}
        </section>

        <MatchBreakdownSection application={application} stageKey="offer" scoreDisplay={scoreDisplay} />
        <InterviewNotesScorecardSection interview={interview} />
        <TechnicalScorecardSummarySection technicalScorecard={technicalScorecard} />
        <AiMinutesCard
          minutes={interview?.ai_minutes}
          title="HR Interview AI Minutes"
          hrRating={interview?.scorecard?.rating}
        />
        <AiMinutesCard minutes={technicalInterview?.ai_minutes} title="Technical Interview AI Minutes" />
        <MetadataGridSection application={application} />
        <ResumePreviewSection application={application} onOpenFullApplication={onOpenFullApplication} />
        <CoverLetterSection application={application} />
      </div>
    </div>
  );
}
