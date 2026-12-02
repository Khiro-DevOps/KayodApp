"use client";

import { useEffect as useModalEscapeEffect, useState as useFilterState } from "react";
import { CheckCircle2, Clock, Eye, FileText, ShieldCheck, X, XCircle } from "lucide-react";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";

import { useState, useEffect, useTransition } from "react";
import { toast } from "sonner";
import {
  getEmployeeOnboardingProgress,
  reviewOnboardingDocument,
  getSignedDocumentUrl,
} from "@/app/actions/onboarding-documents";
import type {
  EmployeeOnboardingProgress,
  OnboardingDocumentItem,
  EmployeeOnboardingDocument,
} from "@/lib/types";

interface HROnboardingDocumentsSectionProps {
  employeeId: string;
}

export default function HROnboardingDocumentsSection({
  employeeId,
}: HROnboardingDocumentsSectionProps) {
  const [progress, setProgress] = useState<EmployeeOnboardingProgress | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPending, startTransition] = useTransition();

  // Rejection modal state
  const [rejectingDoc, setRejectingDoc] = useState<EmployeeOnboardingDocument | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");

  // Document preview modal state
  const [previewDoc, setPreviewDoc] = useState<EmployeeOnboardingDocument | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);

  const fetchProgress = async () => {
    setIsLoading(true);
    try {
      const res = await getEmployeeOnboardingProgress(employeeId);
      if (res.success && res.data) {
        setProgress(res.data);
      } else {
        toast.error(res.error || "Failed to load employee onboarding documents");
      }
    } catch {
      toast.error("Error fetching onboarding documents");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchProgress();
  }, [employeeId]);

  const handleApprove = (docId: string) => {
    startTransition(async () => {
      try {
        const res = await reviewOnboardingDocument(docId, "approved");
        if (res.success) {
          toast.success("Document approved successfully");
          fetchProgress();
        } else {
          toast.error(res.error || "Failed to approve document");
        }
      } catch {
        toast.error("Error approving document");
      }
    });
  };

  const handleOpenRejectModal = (doc: EmployeeOnboardingDocument) => {
    setRejectingDoc(doc);
    setRejectionReason("");
  };

  const handleConfirmReject = () => {
    if (!rejectingDoc) return;
    if (!rejectionReason.trim()) {
      toast.error("Please enter a reason for rejection");
      return;
    }

    startTransition(async () => {
      try {
        const res = await reviewOnboardingDocument(
          rejectingDoc.id,
          "rejected",
          rejectionReason
        );
        if (res.success) {
          toast.success("Document rejected with feedback");
          setRejectingDoc(null);
          setRejectionReason("");
          fetchProgress();
        } else {
          toast.error(res.error || "Failed to reject document");
        }
      } catch {
        toast.error("Error rejecting document");
      }
    });
  };

  const handlePreview = async (doc: EmployeeOnboardingDocument) => {
    setPreviewDoc(doc);
    setIsLoadingPreview(true);
    try {
      const res = await getSignedDocumentUrl(doc.file_path);
      if (res.success && res.data) {
        setPreviewUrl(res.data);
      } else {
        toast.error(res.error || "Failed to load document preview");
        setPreviewDoc(null);
      }
    } catch {
      toast.error("Failed to load document preview");
      setPreviewDoc(null);
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const [statusFilter, setStatusFilter] = useFilterState<
    "all" | "pending" | "submitted" | "approved" | "rejected"
  >("all");

  useModalEscapeEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (rejectingDoc) {
        setRejectingDoc(null);
      } else if (previewDoc) {
        setPreviewDoc(null);
        setPreviewUrl(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [rejectingDoc, previewDoc]);

  if (isLoading) {
    return (
      <WorkspaceCard variant="glass" className="p-8 text-center">
        <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-[#1E1B4B] border-t-transparent" />
        <p className="mt-2 text-xs text-[#5B5896]">Loading onboarding documents...</p>
      </WorkspaceCard>
    );
  }

  if (!progress) {
    return (
      <WorkspaceCard variant="glass" className="p-8 text-center text-sm text-[#5B5896]">
        No onboarding document records available for this employee.
      </WorkspaceCard>
    );
  }

  const { items, completionPercentage, approvedCount, totalRequirements, counts } = progress;

  const filteredItems =
    statusFilter === "all"
      ? items
      : items.filter((item: OnboardingDocumentItem) => item.status === statusFilter);

  const getFileTypeLabel = (fileName: string, mimeType?: string | null) => {
    if (mimeType?.includes("pdf") || fileName.toLowerCase().endsWith(".pdf")) return "PDF";
    if (mimeType?.startsWith("image/")) {
      const subtype = mimeType.split("/")[1]?.toUpperCase();
      return subtype || "IMAGE";
    }
    const ext = fileName.split(".").pop()?.toUpperCase();
    return ext && ext.length <= 5 ? ext : "FILE";
  };

  const filterPills: Array<{
    key: "all" | "pending" | "submitted" | "approved" | "rejected";
    label: string;
    count: number;
  }> = [
    { key: "all", label: "All", count: items.length },
    { key: "pending", label: "Pending", count: counts.pending },
    { key: "submitted", label: "Review", count: counts.submitted },
    { key: "approved", label: "Approved", count: counts.approved },
    { key: "rejected", label: "Rejected", count: counts.rejected },
  ];

  return (
    <div className="space-y-4">
      {/* Tier 3 Midnight Indigo Progress Header */}
      <WorkspaceCard variant="midnight" className="p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <WorkspaceIconBadge
              tone="indigo"
              className="bg-white/10 text-white border border-white/15 shrink-0"
            >
              <ShieldCheck className="h-4 w-4" />
            </WorkspaceIconBadge>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-white">
                Onboarding Verification
              </h2>
              <p className="text-xs text-white/70 mt-0.5">
                Philippine employment requirements
              </p>
            </div>
          </div>
          <div className="text-right shrink-0">
            <span className="text-2xl font-bold text-white tabular-nums">
              {completionPercentage}%
            </span>
            <p className="text-[11px] text-white/70 font-medium tabular-nums">
              {approvedCount} / {totalRequirements} Approved
            </p>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="w-full bg-white/15 rounded-full h-2 overflow-hidden">
          <div
            className="bg-emerald-400 h-full rounded-full transition-all duration-500"
            style={{ width: `${completionPercentage}%` }}
          />
        </div>

        {/* Clickable Filter Pills */}
        <div className="flex items-center gap-1.5 flex-nowrap overflow-x-auto pt-0.5">
          {filterPills.map((pill) => {
            const active = statusFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setStatusFilter(pill.key)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? "bg-white text-[#1E1B4B] shadow-xs"
                    : "bg-white/10 text-white/85 hover:bg-white/20 border border-white/10"
                }`}
              >
                <span>{pill.label}</span>
                <span className={active ? "text-[#5B5896]" : "text-white/70"}>
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>
      </WorkspaceCard>

      {/* Tier 1 Glass Document Queue */}
      <WorkspaceCard variant="glass" className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-[#1E1B4B]/[0.08] pb-3">
          <h3 className="text-sm font-bold text-[#1E1B4B]">
            Document Requirements Queue ({filteredItems.length})
          </h3>
          {statusFilter !== "all" && (
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              className="text-xs font-semibold text-[#5B5896] hover:text-[#1E1B4B]"
            >
              Show all
            </button>
          )}
        </div>

        {filteredItems.length === 0 ? (
          <div className="rounded-[16px] border border-dashed border-[#1E1B4B]/15 bg-[#F8F9FC] p-6 text-center text-xs text-[#5B5896]">
            No documents match this filter.
          </div>
        ) : (
          <div className="max-h-[520px] overflow-y-auto pr-1 space-y-2.5">
            {filteredItems.map((item: OnboardingDocumentItem) => {
              const { requirement, document, status } = item;

              return (
                <WorkspaceCard
                  key={requirement.id}
                  variant="inset"
                  className="p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[#1E1B4B] text-[13px] leading-snug">
                          {requirement.document_name}
                        </span>
                        {requirement.is_required && (
                          <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-700">
                            Required
                          </span>
                        )}
                      </div>
                      {requirement.description && (
                        <p className="text-[11px] text-[#5B5896] leading-relaxed">
                          {requirement.description}
                        </p>
                      )}
                    </div>

                    {/* Status Badge */}
                    <div className="shrink-0">
                      {status === "approved" && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="h-3 w-3" />
                          Approved
                        </span>
                      )}
                      {status === "rejected" && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                          <XCircle className="h-3 w-3" />
                          Rejected
                        </span>
                      )}
                      {status === "submitted" && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                          <Clock className="h-3 w-3" />
                          Needs Review
                        </span>
                      )}
                      {status === "pending" && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                          Pending Upload
                        </span>
                      )}
                    </div>
                  </div>

                  {document && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#1E1B4B]/[0.06]">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="h-3.5 w-3.5 text-[#5B5896] shrink-0" />
                        <span className="text-[11px] font-medium text-[#1E1B4B] truncate max-w-[180px]">
                          {document.file_name}
                        </span>
                        <span className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-[#ECEAF9] text-[#1E1B4B] shrink-0">
                          {getFileTypeLabel(document.file_name, document.mime_type)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handlePreview(document)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#1E1B4B]/10 bg-white text-[#1E1B4B] text-xs font-semibold hover:bg-[#ECEAF9] transition-colors"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Preview
                        </button>

                        {status === "submitted" && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleApprove(document.id)}
                              disabled={isPending}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenRejectModal(document)}
                              disabled={isPending}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {status === "rejected" && document?.rejection_reason && (
                    <div className="text-xs text-rose-700 bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                      <strong>Rejection Note:</strong> {document.rejection_reason}
                    </div>
                  )}
                </WorkspaceCard>
              );
            })}
          </div>
        )}
      </WorkspaceCard>

      {/* Rejection Modal */}
      {rejectingDoc && (
        <div
          onClick={() => setRejectingDoc(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-[#1E1B4B]/40 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[24px] bg-white border border-[#1E1B4B]/10 shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#1E1B4B]/[0.08] pb-3">
              <h4 className="font-bold text-[#1E1B4B] text-base">
                Reject Document Submission
              </h4>
              <button
                type="button"
                onClick={() => setRejectingDoc(null)}
                className="h-8 w-8 rounded-full flex items-center justify-center text-[#5B5896] hover:bg-[#ECEAF9] transition-colors"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-[#5B5896]">
              Please state why this document is being rejected (e.g. blurred image, expired clearance, wrong document format). The employee will be notified and can re-upload.
            </p>

            <div>
              <label className="block text-xs font-semibold text-[#1E1B4B] mb-1.5">
                Rejection Reason <span className="text-rose-600">*</span>
              </label>
              <textarea
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Enter rejection reason for the employee..."
                rows={3}
                className="w-full rounded-xl border border-[#1E1B4B]/15 bg-[#F8F9FC] p-3 text-xs text-[#1E1B4B] focus:outline-none focus:ring-2 focus:ring-rose-500/40"
              />
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setRejectingDoc(null)}
                className="px-4 py-2 rounded-xl border border-[#1E1B4B]/15 text-[#5B5896] text-xs font-semibold hover:bg-[#F8F9FC]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReject}
                disabled={isPending || !rejectionReason.trim()}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors disabled:opacity-50"
              >
                {isPending ? "Rejecting..." : "Confirm Rejection"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Wide Backdrop-Dismissible Document Preview Modal */}
      {previewDoc && (
        <div
          onClick={() => {
            setPreviewDoc(null);
            setPreviewUrl(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-[#1E1B4B]/40 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[calc(100vh-4rem)] h-[85vh] flex flex-col overflow-hidden rounded-[24px] bg-white shadow-2xl border border-[#1E1B4B]/10"
          >
            <div className="flex items-center justify-between border-b border-[#1E1B4B]/[0.08] px-6 py-4 bg-white">
              <div className="min-w-0 pr-4">
                <div className="flex items-center gap-2">
                  <h4 className="font-bold text-[#1E1B4B] text-sm truncate">
                    {previewDoc.file_name}
                  </h4>
                  <span className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-[#ECEAF9] text-[#1E1B4B] shrink-0">
                    {getFileTypeLabel(previewDoc.file_name, previewDoc.mime_type)}
                  </span>
                </div>
                <p className="text-[11px] text-[#5B5896]">
                  Signed URL preview &bull; Valid for 15 minutes
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPreviewDoc(null);
                  setPreviewUrl(null);
                }}
                className="h-8 w-8 rounded-full flex items-center justify-center text-[#5B5896] hover:bg-[#ECEAF9] transition-colors shrink-0"
                aria-label="Close preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 bg-slate-950 overflow-auto p-4 flex items-center justify-center">
              {isLoadingPreview ? (
                <div className="text-white text-xs flex items-center gap-2">
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  Generating preview URL...
                </div>
              ) : previewUrl ? (
                previewDoc.mime_type?.includes("pdf") ||
                previewDoc.file_name.toLowerCase().endsWith(".pdf") ? (
                  <iframe
                    src={previewUrl}
                    className="w-full h-full rounded-xl border-0 bg-white"
                    title="Document Preview"
                  />
                ) : (
                  <img
                    src={previewUrl}
                    alt="Document preview"
                    className="max-h-full max-w-full object-contain rounded-xl shadow-lg"
                  />
                )
              ) : (
                <p className="text-rose-400 text-xs">Failed to load preview</p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E1B4B]/[0.08] bg-[#F8F9FC] px-6 py-3.5">
              <span className="text-xs text-[#5B5896]">
                Current status:{" "}
                <strong className="capitalize text-[#1E1B4B]">
                  {previewDoc.status === "submitted" ? "Needs Review" : previewDoc.status}
                </strong>
              </span>
              <div className="flex items-center gap-2">
                {previewDoc.status !== "rejected" && (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => {
                      const doc = previewDoc;
                      setPreviewDoc(null);
                      setPreviewUrl(null);
                      handleOpenRejectModal(doc);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors disabled:opacity-50"
                  >
                    Reject
                  </button>
                )}
                {previewDoc.status !== "approved" && (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={async () => {
                      await handleApprove(previewDoc.id);
                      setPreviewDoc(null);
                      setPreviewUrl(null);
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50"
                  >
                    Approve Document
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDoc(null);
                    setPreviewUrl(null);
                  }}
                  className="px-3.5 py-2 rounded-xl border border-[#1E1B4B]/15 bg-white text-[#1E1B4B] text-xs font-semibold hover:bg-[#ECEAF9] transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
