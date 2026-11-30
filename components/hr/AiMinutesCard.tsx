"use client";

import { Sparkles, CheckCircle2, AlertTriangle, ListChecks, ArrowRight } from "lucide-react";
import { parseAiInterviewMinutes, type AiInterviewMinutes } from "@/lib/interview-minutes";
import { formatPhtDate, formatPhtTime } from "@/lib/interview-date";

interface AiMinutesCardProps {
  minutes: AiInterviewMinutes | unknown;
  title?: string;
  hrRating?: unknown;
}

export function resolveHrRatingBadge(rating: unknown): {
  label: "Bad" | "Average" | "Good";
  className: string;
} | null {
  if (typeof rating === "string") {
    const key = rating.trim().toLowerCase();
    if (key === "poor" || key === "bad") {
      return { label: "Bad", className: "border-rose-200 bg-rose-50 text-rose-700" };
    }
    if (key === "avg" || key === "average") {
      return { label: "Average", className: "border-amber-200 bg-amber-50 text-amber-800" };
    }
    if (key === "excel" || key === "good" || key === "excellent") {
      return { label: "Good", className: "border-emerald-200 bg-emerald-50 text-emerald-700" };
    }
  }
  if (typeof rating === "number" && !Number.isNaN(rating)) {
    if (rating <= 2) {
      return { label: "Bad", className: "border-rose-200 bg-rose-50 text-rose-700" };
    }
    if (rating === 3) {
      return { label: "Average", className: "border-amber-200 bg-amber-50 text-amber-800" };
    }
    if (rating >= 4) {
      return { label: "Good", className: "border-emerald-200 bg-emerald-50 text-emerald-700" };
    }
  }
  return null;
}

export default function AiMinutesCard({
  minutes,
  title = "AI Interview Minutes",
  hrRating,
}: AiMinutesCardProps) {
  const parsed = parseAiInterviewMinutes(minutes);
  const ratingBadge = resolveHrRatingBadge(hrRating);
  if (!parsed && !ratingBadge) return null;

  return (
    <section className="rounded-2xl border border-indigo-100 bg-white p-4 shadow-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#EDE9F9] text-[#1C1A4E]">
            <Sparkles className="h-4 w-4" />
          </div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#1C1A4E]">{title}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {ratingBadge ? (
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${ratingBadge.className}`}
            >
              HR Score: {ratingBadge.label}
            </span>
          ) : null}
          {parsed?.generated_at ? (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-medium text-slate-600">
              {formatPhtDate(parsed.generated_at)} · {formatPhtTime(parsed.generated_at)} PHT
            </span>
          ) : null}
        </div>
      </div>

      {!parsed ? null : (
        <>

      {parsed.summary ? (
        <div className="rounded-xl bg-[#F7F5F0]/80 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Summary</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-800">{parsed.summary}</p>
        </div>
      ) : null}

      {parsed.key_discussion_points.length > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
            <ListChecks className="h-3.5 w-3.5 text-[#1C1A4E]" />
            <span>Key Discussion Points</span>
          </div>
          <ul className="space-y-1 pl-4 text-xs text-slate-700 list-disc">
            {parsed.key_discussion_points.map((point, idx) => (
              <li key={idx}>{point}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {parsed.candidate_strengths.length > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Candidate Strengths</span>
          </div>
          <ul className="space-y-1 pl-4 text-xs text-slate-700 list-disc">
            {parsed.candidate_strengths.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {parsed.red_flags.length > 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>Red Flags / Risks</span>
          </div>
          <ul className="space-y-1 pl-4 text-xs text-amber-900 list-disc">
            {parsed.red_flags.map((flag, idx) => (
              <li key={idx}>{flag}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {parsed.recommended_next_steps ? (
        <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">
            <ArrowRight className="h-3.5 w-3.5" />
            <span>Recommended Next Steps</span>
          </div>
          <p className="mt-1 text-xs font-medium text-slate-800">
            {parsed.recommended_next_steps}
          </p>
        </div>
      ) : null}
        </>
      )}
    </section>
  );
}
