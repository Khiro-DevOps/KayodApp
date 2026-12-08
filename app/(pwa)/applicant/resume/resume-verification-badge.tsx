"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, ShieldAlert, ShieldCheck } from "lucide-react";
import type {
  FabricationViolation,
  ResumeVerificationSummary,
} from "@/lib/resume/fabrication-guard";

interface ResumeVerificationBadgeProps {
  verification: ResumeVerificationSummary | null | undefined;
}

export function extractVerificationFromGeneratedContent(
  generatedContent: unknown
): ResumeVerificationSummary | null {
  if (!generatedContent || typeof generatedContent !== "object") return null;
  const record = generatedContent as Record<string, unknown>;
  const raw = record.verification;
  if (!raw || typeof raw !== "object") return null;

  const v = raw as Record<string, unknown>;
  const status = v.status;
  if (status !== "verified" && status !== "sanitized" && status !== "flagged") {
    return null;
  }

  return {
    status,
    removedCount: typeof v.removedCount === "number" ? v.removedCount : 0,
    score: typeof v.score === "number" ? v.score : 100,
    violations: Array.isArray(v.violations) ? (v.violations as FabricationViolation[]) : [],
    removedViolations: Array.isArray(v.removedViolations)
      ? (v.removedViolations as FabricationViolation[])
      : [],
  };
}

export default function ResumeVerificationBadge({
  verification,
}: ResumeVerificationBadgeProps) {
  const [expanded, setExpanded] = useState(false);

  if (!verification) return null;

  const isVerified = verification.status === "verified";
  const isSanitized = verification.status === "sanitized";

  const detailItems: Array<FabricationViolation & { action: "removed" | "flagged" }> = [
    ...(verification.removedViolations ?? []).map((item) => ({
      ...item,
      action: "removed" as const,
    })),
    ...(verification.violations ?? []).map((item) => ({
      ...item,
      action: "flagged" as const,
    })),
  ];

  const hasDetails = !isVerified && detailItems.length > 0;

  const label = isVerified
    ? "Verified against source"
    : isSanitized
      ? `Sanitized · ${verification.removedCount} unverified ${
          verification.removedCount === 1 ? "claim" : "claims"
        } removed`
      : verification.removedCount > 0
        ? `Sanitized · ${verification.removedCount} removed · ${verification.violations.length} flagged`
        : `Flagged · ${verification.violations.length} unverified ${
            verification.violations.length === 1 ? "claim" : "claims"
          }`;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {isVerified ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>{label}</span>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => hasDetails && setExpanded((prev) => !prev)}
            disabled={!hasDetails}
            aria-expanded={hasDetails ? expanded : undefined}
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100/80 disabled:cursor-default"
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>{label}</span>
            {hasDetails &&
              (expanded ? (
                <ChevronUp className="h-3.5 w-3.5 shrink-0 text-amber-700" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-amber-700" />
              ))}
          </button>
        )}
      </div>

      {hasDetails && expanded && (
        <div className="rounded-xl border border-[#1E1B4B]/10 bg-[#F7F6FC] p-3 text-xs text-[#1E1B4B]">
          <p className="mb-2 font-semibold text-[#1E1B4B]">
            Source Grounding Audit Details
          </p>
          <ul className="space-y-1.5">
            {detailItems.map((item, idx) => (
              <li
                key={`${item.section}-${item.field}-${item.generatedValue}-${idx}`}
                className="flex items-start justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-2.5 py-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-[#F5F6FB] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#1E1B4B]">
                      {item.section}
                    </span>
                    <span className="truncate font-medium text-slate-900">
                      {item.generatedValue}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">{item.reason}</p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    item.action === "removed"
                      ? "bg-amber-100 text-amber-900"
                      : "bg-red-50 text-red-700"
                  }`}
                >
                  {item.action === "removed" ? "Removed" : "Review"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
