"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Briefcase,
  Building2,
  Calendar,
  Clock,
  DollarSign,
  Eye,
  FileText,
  Layers,
  MapPin,
  Pencil,
  Send,
  ShieldCheck,
  User,
  Users,
} from "lucide-react";
import { PageHeroHeader } from "@/components/ui/option-b-surfaces";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import ContractPdfPreviewModal from "@/components/job-offer/ContractPdfPreviewModal";
import {
  countersignAndConfirmHireAction,
  extendOrReissueOfferAction,
  previewJobOfferBlueprintPdfAction,
  sendBulkZeroTouchOffersAction,
  withdrawExpiredOfferAction,
} from "@/app/actions/offers";
import { formatOfferExpirationPht } from "@/lib/offer-expiration";
import {
  getCanonicalOfferMeta,
  resolveCanonicalOfferStage,
} from "@/lib/offer-status";
import { isJobOwnedByUser } from "@/lib/hr-offers-scope";

export type OfferDirectoryStatus =
  | "Pending Approval"
  | "Sent"
  | "Negotiating"
  | "Candidate Signed"
  | "Hired"
  | "Expired"
  | "Draft"
  | "Declined";

export type OfferStatusFilter =
  | "All"
  | "Sent"
  | "Candidate Signed"
  | "Hired"
  | "Closed";

export interface HRJobOfferBlueprintItem {
  jobId: string;
  title: string;
  department: string;
  workSetup: string;
  scheduleSummary: string;
  basicSalary: number;
  monthlyAllowanceTotal: number;
  currency: string;
  policyTags: Array<{ id: string; label: string }>;
  awaitingApplicationIds: string[];
  awaitingCount: number;
  createdBy?: string | null;
  postedBy?: string | null;
  recruiterId?: string | null;
  hiringManagerId?: string | null;
  ownerName?: string | null;
}

export interface HROfferListItem {
  id: string;
  applicationId: string;
  jobId: string;
  jobTitle: string;
  jobCreatedBy?: string | null;
  jobPostedBy?: string | null;
  jobRecruiterId?: string | null;
  jobHiringManagerId?: string | null;
  offerCreatedBy?: string | null;
  offerHrId?: string | null;
  ownerName?: string | null;
  candidateName: string;
  candidateEmail: string;
  rawOfferStatus: string;
  rawApplicationStatus: string;
  normalizedCategory: OfferDirectoryStatus;
  approvalStatus?: string | null;
  salaryLocked?: boolean;
  pendingNegotiationsCount: number;
  totalNegotiationsCount: number;
  salary: number | null;
  currency: string;
  startDate: string | null;
  expiresAt?: string | null;
  candidateSignedAt?: string | null;
  hrCountersignedAt?: string | null;
  workSetup: string | null;
  updatedAt: string;
}

export interface HROfferJobOption {
  id: string;
  title: string;
}

interface HROffersListClientProps {
  offers: HROfferListItem[];
  blueprints: HRJobOfferBlueprintItem[];
  jobOptions: HROfferJobOption[];
  currentUserId?: string;
  currentHrRole?: string;
  hasHrSignatureOnFile?: boolean;
  initialScope?: "mine" | "all";
}

const STATUS_TABS: OfferStatusFilter[] = [
  "All",
  "Sent",
  "Candidate Signed",
  "Hired",
  "Closed",
];

function mapCategoryToFilterTab(
  category: OfferDirectoryStatus
): Exclude<OfferStatusFilter, "All"> {
  switch (category) {
    case "Candidate Signed":
      return "Candidate Signed";
    case "Hired":
      return "Hired";
    case "Expired":
    case "Declined":
      return "Closed";
    case "Sent":
    case "Pending Approval":
    case "Negotiating":
    case "Draft":
    default:
      return "Sent";
  }
}

function getStatusBadgeClasses(status: OfferDirectoryStatus): string {
  switch (status) {
    case "Candidate Signed":
      return "border-amber-200 bg-amber-50 text-amber-800";
    case "Hired":
      return "border-emerald-200 bg-emerald-100 text-emerald-800";
    case "Expired":
      return "border-rose-200 bg-rose-50 text-rose-700";
    case "Pending Approval":
      return "border-amber-300 bg-amber-100 text-amber-900";
    case "Negotiating":
      return "border-blue-200 bg-blue-50 text-blue-700";
    case "Sent":
      return "border-indigo-200 bg-indigo-50 text-indigo-700";
    case "Declined":
      return "border-red-200 bg-red-50 text-red-700";
    case "Draft":
    default:
      return "border-slate-200 bg-slate-100 text-slate-700";
  }
}

function formatCurrency(amount: number | null, currency: string): string {
  if (amount == null) {
    return "To be confirmed";
  }
  try {
    return new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: currency || "PHP",
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency || "PHP"} ${amount.toLocaleString()}`;
  }
}

function formatShortDate(value: string | null): string {
  if (!value) {
    return "To be confirmed";
  }
  try {
    return new Intl.DateTimeFormat("en-PH", {
      dateStyle: "medium",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

export default function HROffersListClient({
  offers,
  blueprints,
  jobOptions,
  currentUserId,
  currentHrRole = "recruiter",
  hasHrSignatureOnFile = false,
  initialScope = "all",
}: HROffersListClientProps) {
  const router = useRouter();
  const [activeHubTab, setActiveHubTab] = useState<"blueprints" | "candidates">(
    "blueprints"
  );
  const [scope, setScope] = useState<"mine" | "all">(initialScope);
  const [selectedJobId, setSelectedJobId] = useState<string>("all");
  const [selectedStatus, setSelectedStatus] = useState<OfferStatusFilter>("All");
  const [bulkSendingJobId, setBulkSendingJobId] = useState<string | null>(null);
  const [busyOfferId, setBusyOfferId] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    kind: "blueprint" | "offer";
    id: string;
    title: string;
  } | null>(null);

  const PAGE_SIZE = 6;
  const [blueprintPage, setBlueprintPage] = useState(1);
  const [offerPage, setOfferPage] = useState(1);

  const isHrAdmin = currentHrRole === "hr_admin";

  function handleScopeChange(nextScope: "mine" | "all") {
    setScope(nextScope);
    router.replace(`/hr/offers?scope=${nextScope}`, { scroll: false });
  }

  const scopeFilteredBlueprints = useMemo(() => {
    const byScope =
      scope === "all" || !currentUserId
        ? blueprints
        : blueprints.filter((bp) =>
            isJobOwnedByUser(
              {
                created_by: bp.createdBy,
                posted_by: bp.postedBy,
                recruiter_id: bp.recruiterId,
                hiring_manager_id: bp.hiringManagerId,
              },
              currentUserId
            )
          );
    if (selectedJobId === "all") return byScope;
    return byScope.filter((bp) => bp.jobId === selectedJobId);
  }, [blueprints, scope, currentUserId, selectedJobId]);

  const scopeFilteredOffers = useMemo(() => {
    if (scope === "all" || !currentUserId) {
      return offers;
    }
    return offers.filter(
      (offer) =>
        isJobOwnedByUser(
          {
            created_by: offer.jobCreatedBy,
            posted_by: offer.jobPostedBy,
            recruiter_id: offer.jobRecruiterId,
            hiring_manager_id: offer.jobHiringManagerId,
          },
          currentUserId
        ) ||
        offer.offerCreatedBy === currentUserId ||
        offer.offerHrId === currentUserId
    );
  }, [offers, scope, currentUserId]);

  const jobFilteredOffers = useMemo(() => {
    if (selectedJobId === "all") {
      return scopeFilteredOffers;
    }
    return scopeFilteredOffers.filter((offer) => offer.jobId === selectedJobId);
  }, [scopeFilteredOffers, selectedJobId]);

  const statusCounts = useMemo(() => {
    const counts: Record<OfferStatusFilter, number> = {
      All: jobFilteredOffers.length,
      Sent: 0,
      "Candidate Signed": 0,
      Hired: 0,
      Closed: 0,
    };
    for (const offer of jobFilteredOffers) {
      const tab = mapCategoryToFilterTab(offer.normalizedCategory);
      counts[tab] = (counts[tab] ?? 0) + 1;
    }
    return counts;
  }, [jobFilteredOffers]);

  const filteredOffers = useMemo(() => {
    if (selectedStatus === "All") {
      return jobFilteredOffers;
    }
    return jobFilteredOffers.filter(
      (offer) => mapCategoryToFilterTab(offer.normalizedCategory) === selectedStatus
    );
  }, [jobFilteredOffers, selectedStatus]);

  const totalAwaitingStandardOffers = useMemo(
    () =>
      scopeFilteredBlueprints.reduce((sum, bp) => sum + bp.awaitingCount, 0),
    [scopeFilteredBlueprints]
  );

  useEffect(() => {
    setBlueprintPage(1);
  }, [scope, selectedJobId, scopeFilteredBlueprints.length]);

  useEffect(() => {
    setOfferPage(1);
  }, [scope, selectedJobId, selectedStatus, filteredOffers.length]);

  const blueprintTotalPages = Math.max(1, Math.ceil(scopeFilteredBlueprints.length / PAGE_SIZE));
  const safeBlueprintPage = Math.min(blueprintPage, blueprintTotalPages);
  const paginatedBlueprints = useMemo(() => {
    const start = (safeBlueprintPage - 1) * PAGE_SIZE;
    return scopeFilteredBlueprints.slice(start, start + PAGE_SIZE);
  }, [scopeFilteredBlueprints, safeBlueprintPage]);

  const offerTotalPages = Math.max(1, Math.ceil(filteredOffers.length / PAGE_SIZE));
  const safeOfferPage = Math.min(offerPage, offerTotalPages);
  const paginatedOffers = useMemo(() => {
    const start = (safeOfferPage - 1) * PAGE_SIZE;
    return filteredOffers.slice(start, start + PAGE_SIZE);
  }, [filteredOffers, safeOfferPage]);

  const handleBulkSendStandard = async (bp: HRJobOfferBlueprintItem) => {
    if (bp.awaitingApplicationIds.length === 0) return;
    try {
      setBulkSendingJobId(bp.jobId);
      const res = await sendBulkZeroTouchOffersAction(bp.awaitingApplicationIds);
      if (res.sentCount > 0) {
        toast.success(
          `Issued ${res.sentCount} standard offer${res.sentCount === 1 ? "" : "s"} for ${bp.title}.`
        );
      }
      if (res.failed.length > 0) {
        toast.error(
          `${res.failed.length} offer(s) could not be sent: ${res.failed[0]?.reason ?? "Check job compensation"}`
        );
      }
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to send standard offers."
      );
    } finally {
      setBulkSendingJobId(null);
    }
  };

  const handleCountersignAndHire = async (offerId: string) => {
    setBusyOfferId(offerId);
    try {
      const res = await countersignAndConfirmHireAction(offerId);
      if (!res.success) {
        toast.error(res.error || "Failed to countersign and confirm hire.");
        return;
      }
      toast.success("Contract dual-signed and candidate moved to Hired!");
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to countersign contract."
      );
    } finally {
      setBusyOfferId(null);
    }
  };

  const handleExtendOffer = async (offerId: string) => {
    setBusyOfferId(offerId);
    try {
      const res = await extendOrReissueOfferAction(offerId, 5);
      if (!res.success) {
        toast.error(res.error || "Failed to extend offer.");
        return;
      }
      toast.success("Offer extended & re-issued (+5 days).");
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to extend offer."
      );
    } finally {
      setBusyOfferId(null);
    }
  };

  const handleWithdrawExpired = async (offerId: string) => {
    setBusyOfferId(offerId);
    try {
      const res = await withdrawExpiredOfferAction(offerId);
      if (!res.success) {
        toast.error(res.error || "Failed to release slot.");
        return;
      }
      toast.success("Expired offer withdrawn and slot released.");
      router.refresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to withdraw offer."
      );
    } finally {
      setBusyOfferId(null);
    }
  };

  return (
    <div className="space-y-6">
      <ContractPdfPreviewModal
        open={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        offerIdOrApplicationId={previewTarget?.id ?? ""}
        preferSigned={previewTarget?.kind === "offer"}
        title={previewTarget?.title ?? "Employment Contract"}
        loader={
          previewTarget?.kind === "blueprint"
            ? (id) => previewJobOfferBlueprintPdfAction(id)
            : undefined
        }
      />

      <PageHeroHeader
        eyebrow="OFFER & CONTRACT MANAGEMENT"
        title="Job Offer Blueprints & Candidate Offers"
        subtitle="Configure role-level standard offer packages once per job listing, preview 7-section contracts, and track issued candidate offers."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[#1E1B4B]/10 bg-white p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => handleScopeChange("mine")}
                className={`rounded-lg px-3 py-1.5 transition-colors ${
                  scope === "mine"
                    ? "bg-[#1E1B4B] text-white"
                    : "text-slate-600 hover:text-[#1E1B4B]"
                }`}
              >
                My Jobs
              </button>
              <button
                type="button"
                onClick={() => handleScopeChange("all")}
                className={`rounded-lg px-3 py-1.5 transition-colors ${
                  scope === "all"
                    ? "bg-[#1E1B4B] text-white"
                    : "text-slate-600 hover:text-[#1E1B4B]"
                }`}
              >
                All Company
              </button>
            </div>
            <select
              id="hr-offers-job-filter"
              aria-label="Filter by role"
              value={selectedJobId}
              onChange={(event) => setSelectedJobId(event.target.value)}
              className="rounded-xl border border-[#1E1B4B]/10 bg-white px-3 py-2 text-xs font-semibold text-[#1E1B4B] focus:border-[#1E1B4B] focus:outline-none"
            >
              <option value="all">All Job Postings</option>
              {jobOptions.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                </option>
              ))}
            </select>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="indigo">
              <Layers className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Role Blueprints
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {scopeFilteredBlueprints.length}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="violet">
              <Users className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Awaiting Standard Offer
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {totalAwaitingStandardOffers}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="amber">
              <Clock className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Pending / Sent Offers
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {statusCounts.Sent}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>

        <WorkspaceCard variant="glass" className="p-4">
          <div className="mb-3 flex items-start justify-between gap-2">
            <WorkspaceIconBadge tone="emerald">
              <DollarSign className="h-5 w-5" />
            </WorkspaceIconBadge>
          </div>
          <WorkspaceCard variant="inset" className="px-4 py-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Signed &amp; Hired
            </h3>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[#1E1B4B]">
              {statusCounts["Candidate Signed"] + statusCounts.Hired}
            </p>
          </WorkspaceCard>
        </WorkspaceCard>
      </div>

      {/* Top-Level Two-Level Hub Tabs */}
      <WorkspaceCard variant="glass" className="flex flex-wrap items-center justify-between gap-3 p-2">
        <div
          className="inline-flex flex-wrap gap-2"
          role="tablist"
          aria-label="Offer Hub Sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeHubTab === "blueprints"}
            onClick={() => setActiveHubTab("blueprints")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              activeHubTab === "blueprints"
                ? "bg-[#1E1B4B] text-white shadow-xs"
                : "text-slate-600 hover:bg-[#ECEAF9]/60 hover:text-[#1E1B4B]"
            }`}
          >
            <Layers className="h-4 w-4" />
            <span>Job Offer Blueprints (By Role)</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs ${
                activeHubTab === "blueprints"
                  ? "bg-white/20 text-white"
                  : "bg-[#ECEAF9] text-[#1E1B4B]"
              }`}
            >
              {scopeFilteredBlueprints.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeHubTab === "candidates"}
            onClick={() => setActiveHubTab("candidates")}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              activeHubTab === "candidates"
                ? "bg-[#1E1B4B] text-white shadow-xs"
                : "text-slate-600 hover:bg-[#ECEAF9]/60 hover:text-[#1E1B4B]"
            }`}
          >
            <FileText className="h-4 w-4" />
            <span>Candidate Offers (Issued &amp; Exceptions)</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs ${
                activeHubTab === "candidates"
                  ? "bg-white/20 text-white"
                  : "bg-[#ECEAF9] text-[#1E1B4B]"
              }`}
            >
              {statusCounts.All}
            </span>
          </button>
        </div>
      </WorkspaceCard>

      {/* TAB 1 — Job Offer Blueprints (By Role) */}
      {activeHubTab === "blueprints" && (
        <>
          {scopeFilteredBlueprints.length === 0 ? (
            <WorkspaceCard variant="glass" className="border-dashed p-10 text-center">
              <Briefcase className="mx-auto h-10 w-10 text-text-secondary" />
              <h2 className="mt-3 text-base font-semibold text-[#1E1B4B]">
                No active role blueprints
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                Create or open a job posting to configure its standard offer blueprint.
              </p>
            </WorkspaceCard>
          ) : (
            <div className="space-y-5">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
              {paginatedBlueprints.map((bp) => {
                const isSending = bulkSendingJobId === bp.jobId;
                return (
                  <WorkspaceCard
                    key={bp.jobId}
                    variant="glass"
                    className="flex flex-col justify-between p-5 transition-shadow hover:shadow-md"
                  >
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="truncate text-base font-bold text-[#1E1B4B]">
                            {bp.title}
                          </h2>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                            <span className="inline-flex items-center gap-1">
                              <Building2 className="h-3.5 w-3.5" />
                              {bp.department}
                            </span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 capitalize">
                              <MapPin className="h-3.5 w-3.5" />
                              {bp.workSetup}
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <Link
                            href={`/hr/offers/blueprint/${encodeURIComponent(bp.jobId)}`}
                            title="Edit Blueprint"
                            aria-label={`Edit Blueprint for ${bp.title}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#1E1B4B]/10 text-[#5B5896] transition-colors hover:bg-[#ECEAF9]/60 hover:text-[#1E1B4B]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Link>
                          <span
                            className={`whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              bp.awaitingCount > 0
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                : "border-slate-200 bg-slate-50 text-slate-600"
                            }`}
                          >
                            {bp.awaitingCount} in Offer Stage
                          </span>
                        </div>
                      </div>

                      <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 space-y-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500">Standard Basic Salary</span>
                          <span className="font-bold text-[#1E1B4B]">
                            {bp.basicSalary > 0
                              ? `${formatCurrency(bp.basicSalary, bp.currency)} / mo`
                              : "Not configured"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500">Monthly De Minimis Allowances</span>
                          <span className="font-semibold text-slate-800">
                            {formatCurrency(bp.monthlyAllowanceTotal, bp.currency)} / mo
                          </span>
                        </div>
                        <div className="border-t border-slate-200/70 pt-2 text-[11px] text-slate-600">
                          <span className="font-semibold text-slate-700">Schedule: </span>
                          {bp.scheduleSummary}
                        </div>
                      </div>

                      {bp.policyTags.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                            <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" />
                            Attached Tier 2 Policy Tags
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {bp.policyTags.slice(0, 4).map((tag) => (
                              <span
                                key={tag.id}
                                className="rounded-full border border-indigo-200 bg-indigo-50/80 px-2.5 py-0.5 text-[11px] font-medium text-[#1E1B4B]"
                              >
                                {tag.label}
                              </span>
                            ))}
                            {bp.policyTags.length > 4 && (
                              <span className="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                +{bp.policyTags.length - 4} more
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="mt-5 grid grid-cols-2 gap-2.5 border-t border-[#1E1B4B]/[0.07] pt-3.5">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewTarget({
                            kind: "blueprint",
                            id: bp.jobId,
                            title: `Offer Blueprint — ${bp.title}`,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1E1B4B]/20 bg-white px-3 py-2 text-xs font-semibold text-[#1E1B4B] transition-colors hover:bg-[#ECEAF9]/50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Preview PDF
                      </button>

                      <button
                        type="button"
                        disabled={bp.awaitingCount === 0 || isSending || bp.basicSalary <= 0}
                        onClick={() => handleBulkSendStandard(bp)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Send className="h-3.5 w-3.5" />
                        {isSending
                          ? "Sending..."
                          : `Send Offers (${bp.awaitingCount})`}
                      </button>
                    </div>
                  </WorkspaceCard>
                );
              })}
            </div>
            {blueprintTotalPages > 1 && (
              <WorkspaceCard variant="glass" className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <p className="text-xs font-medium text-text-muted">
                  Showing {(safeBlueprintPage - 1) * PAGE_SIZE + 1}–{Math.min(safeBlueprintPage * PAGE_SIZE, scopeFilteredBlueprints.length)} of {scopeFilteredBlueprints.length}
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeBlueprintPage <= 1}
                    onClick={() => setBlueprintPage((p) => Math.max(1, p - 1))}
                    className="rounded-xl border border-[#1E1B4B]/10 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] hover:bg-[#F8F9FC] disabled:opacity-40"
                  >
                    Previous
                  </button>
                  {Array.from({ length: blueprintTotalPages }, (_, idx) => idx + 1).map((pageNum) => (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => setBlueprintPage(pageNum)}
                      className={`h-8 min-w-[32px] rounded-xl px-2.5 text-xs font-semibold transition-colors ${
                        pageNum === safeBlueprintPage
                          ? "bg-[#1E1B4B] text-white"
                          : "border border-[#1E1B4B]/10 bg-white text-[#1E1B4B] hover:bg-[#F8F9FC]"
                      }`}
                    >
                      {pageNum}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={safeBlueprintPage >= blueprintTotalPages}
                    onClick={() => setBlueprintPage((p) => Math.min(blueprintTotalPages, p + 1))}
                    className="rounded-xl border border-[#1E1B4B]/10 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] hover:bg-[#F8F9FC] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </WorkspaceCard>
            )}
            </div>
          )}
        </>
      )}

      {/* TAB 2 — Candidate Offers (Issued & Exceptions) */}
      {activeHubTab === "candidates" && (
        <>
          <WorkspaceCard
            variant="glass"
            className="flex flex-wrap items-center gap-2 p-2"
            role="tablist"
            aria-label="Filter offers by status"
          >
            {STATUS_TABS.map((tab) => {
              const isActive = selectedStatus === tab;
              const isCandidateSignedAttention =
                tab === "Candidate Signed" && statusCounts[tab] > 0 && !isActive;
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setSelectedStatus(tab)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-4 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "border-[#1E1B4B] bg-[#1E1B4B] text-white"
                      : isCandidateSignedAttention
                        ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                        : "border-slate-200/80 bg-white text-text-secondary hover:text-[#1E1B4B]"
                  }`}
                >
                  <span>{tab}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${
                      isActive
                        ? "bg-white/20 text-white"
                        : isCandidateSignedAttention
                          ? "bg-amber-200 text-amber-950 font-bold"
                          : "bg-[#EDE9F9] text-[#1E1B4B]"
                    }`}
                  >
                    {statusCounts[tab]}
                  </span>
                </button>
              );
            })}
          </WorkspaceCard>

          {filteredOffers.length === 0 ? (
            <WorkspaceCard variant="glass" className="border-dashed p-10 text-center">
              <FileText className="mx-auto h-10 w-10 text-text-secondary" />
              <h2 className="mt-3 text-base font-semibold text-[#1E1B4B]">
                No matching job offers
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                No offers match the selected job posting and status filter.
              </p>
            </WorkspaceCard>
          ) : (
            <div className="space-y-5">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
              {paginatedOffers.map((offer) => (
                <WorkspaceCard
                  key={offer.id}
                  variant="glass"
                  className="flex flex-col justify-between p-5 transition-shadow hover:shadow-md"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <User className="h-4 w-4 shrink-0 text-text-secondary" />
                          <h2 className="truncate text-base font-semibold text-text-primary">
                            {offer.candidateName}
                          </h2>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-text-secondary">
                          {offer.candidateEmail || "No email provided"}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {(() => {
                          const meta = getCanonicalOfferMeta({
                            status: offer.rawOfferStatus,
                            candidate_signed_at: offer.candidateSignedAt,
                            hr_countersigned_at: offer.hrCountersignedAt,
                            expires_at: offer.expiresAt,
                            approval_status: offer.approvalStatus,
                          });
                          return (
                            <span
                              className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${meta.badgeClassName}`}
                            >
                              {meta.label}
                            </span>
                          );
                        })()}
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-background p-3 space-y-2 text-sm">
                      <div className="flex items-center justify-between gap-2 text-text-primary font-medium">
                        <div className="flex min-w-0 items-center gap-2">
                          <Briefcase className="h-4 w-4 shrink-0 text-text-secondary" />
                          <span className="truncate">{offer.jobTitle}</span>
                        </div>
                        <span className="shrink-0 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-[#1E1B4B]">
                          Owner: {offer.ownerName || "HR Team"}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-1 text-xs text-text-secondary">
                        <div className="flex items-center gap-1.5">
                          <DollarSign className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate font-medium text-text-primary">
                            {offer.salaryLocked
                              ? "Locked in 201 File"
                              : formatCurrency(offer.salary, offer.currency)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Calendar className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            {formatShortDate(offer.startDate)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            {offer.workSetup || "On-Site"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            Updated {formatShortDate(offer.updatedAt)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {offer.normalizedCategory === "Sent" && offer.expiresAt && (
                      <p className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-800">
                        Offer Sent — Expires {formatOfferExpirationPht(offer.expiresAt)}
                      </p>
                    )}

                    {offer.normalizedCategory === "Candidate Signed" && !isHrAdmin && (
                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">
                        Candidate Signed — Awaiting HR Admin
                      </p>
                    )}

                    {offer.normalizedCategory === "Expired" && (
                      <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800">
                        Offer Expired{offer.expiresAt ? ` (${formatOfferExpirationPht(offer.expiresAt)})` : ""}
                      </p>
                    )}

                    {offer.normalizedCategory === "Hired" && (
                      <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                        Dual-Signed &amp; Hired
                      </p>
                    )}

                    {offer.pendingNegotiationsCount > 0 && (
                      <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700">
                        {offer.pendingNegotiationsCount} pending negotiation request
                        {offer.pendingNegotiationsCount === 1 ? "" : "s"} awaiting HR
                        response
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewTarget({
                            kind: "offer",
                            id: offer.id,
                            title: `Employment Contract — ${offer.candidateName}`,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] hover:bg-indigo-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Preview Contract PDF
                      </button>

                      {resolveCanonicalOfferStage({
                        status: offer.rawOfferStatus,
                        candidate_signed_at: offer.candidateSignedAt,
                        hr_countersigned_at: offer.hrCountersignedAt,
                        expires_at: offer.expiresAt,
                      }) === "CANDIDATE_SIGNED" &&
                        isHrAdmin &&
                        (hasHrSignatureOnFile ? (
                          <button
                            type="button"
                            disabled={busyOfferId === offer.id}
                            onClick={() => handleCountersignAndHire(offer.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {busyOfferId === offer.id
                              ? "Countersigning..."
                              : "Countersign & Confirm Hire"}
                          </button>
                        ) : (
                          <Link
                            href="/hr/policies"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100"
                          >
                            Upload HR Signature
                          </Link>
                        ))}

                      {offer.normalizedCategory === "Expired" && (
                        <>
                          <button
                            type="button"
                            disabled={busyOfferId === offer.id}
                            onClick={() => handleExtendOffer(offer.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            {busyOfferId === offer.id
                              ? "Extending..."
                              : "Extend / Re-Issue (+5d)"}
                          </button>
                          <button
                            type="button"
                            disabled={busyOfferId === offer.id}
                            onClick={() => handleWithdrawExpired(offer.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                          >
                            Release Slot
                          </button>
                        </>
                      )}
                    </div>

                    <Link
                      href={`/hr/offers/${encodeURIComponent(offer.applicationId)}`}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-900"
                    >
                      <span>Open Offer</span>
                    </Link>
                  </div>
                </WorkspaceCard>
              ))}
            </div>
            {offerTotalPages > 1 && (
              <WorkspaceCard variant="glass" className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <p className="text-xs font-medium text-text-muted">
                  Showing {(safeOfferPage - 1) * PAGE_SIZE + 1}–{Math.min(safeOfferPage * PAGE_SIZE, filteredOffers.length)} of {filteredOffers.length}
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeOfferPage <= 1}
                    onClick={() => setOfferPage((p) => Math.max(1, p - 1))}
                    className="rounded-xl border border-[#1E1B4B]/10 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] hover:bg-[#F8F9FC] disabled:opacity-40"
                  >
                    Previous
                  </button>
                  {Array.from({ length: offerTotalPages }, (_, idx) => idx + 1).map((pageNum) => (
                    <button
                      key={pageNum}
                      type="button"
                      onClick={() => setOfferPage(pageNum)}
                      className={`h-8 min-w-[32px] rounded-xl px-2.5 text-xs font-semibold transition-colors ${
                        pageNum === safeOfferPage
                          ? "bg-[#1E1B4B] text-white"
                          : "border border-[#1E1B4B]/10 bg-white text-[#1E1B4B] hover:bg-[#F8F9FC]"
                      }`}
                    >
                      {pageNum}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={safeOfferPage >= offerTotalPages}
                    onClick={() => setOfferPage((p) => Math.min(offerTotalPages, p + 1))}
                    className="rounded-xl border border-[#1E1B4B]/10 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] hover:bg-[#F8F9FC] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </WorkspaceCard>
            )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
