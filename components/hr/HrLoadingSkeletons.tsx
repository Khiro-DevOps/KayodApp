import type { ReactNode } from "react";

/**
 * Exact 1:1 geometry mirror of `PageHeroHeader` from `@/components/ui/option-b-surfaces`.
 */
function HrHeroHeaderSkeleton({
  hasEyebrow = true,
  hasAction = true,
}: {
  hasEyebrow?: boolean;
  hasAction?: boolean;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-2">
        {hasEyebrow && (
          <div className="h-6 w-28 animate-pulse rounded-full bg-[#EDE9F9]" />
        )}
        <div className="h-8 w-56 max-w-full animate-pulse rounded-lg bg-indigo-100/90 sm:h-9 sm:w-72" />
        <div className="h-4 w-72 max-w-full animate-pulse rounded bg-slate-200/80" />
      </div>
      {hasAction && (
        <div className="flex shrink-0 items-center gap-3">
          <div className="h-10 w-36 animate-pulse rounded-xl bg-[#1E1B4B]/20" />
        </div>
      )}
    </div>
  );
}

/**
 * Exact 1:1 geometry mirror of `GlassStatTile` / `KpiCard`.
 */
function HrKpiGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div
      className={`grid gap-4 ${
        count === 3
          ? "grid-cols-1 sm:grid-cols-3"
          : "grid-cols-2 lg:grid-cols-4"
      }`}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-3xl border border-indigo-100/80 bg-white/80 p-4 shadow-[0_8px_30px_rgb(30,27,75,0.04)]"
        >
          <div className="mb-3 flex items-start justify-between gap-2">
            <div className="h-10 w-10 animate-pulse rounded-xl bg-[#ECEAF9]" />
            <div className="h-5 w-14 animate-pulse rounded-full bg-slate-100" />
          </div>
          <div className="rounded-2xl border border-slate-100 bg-white/90 px-4 py-3 space-y-2">
            <div className="h-3 w-24 animate-pulse rounded bg-slate-200/80" />
            <div className="h-7 w-16 animate-pulse rounded bg-indigo-100/90" />
          </div>
        </div>
      ))}
    </div>
  );
}

function HrSurfaceCardSkeleton({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-3xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-xs ${className}`}
    >
      {children}
    </div>
  );
}

export function HrDashboardSkeleton() {
  return (
    <div className="w-full min-w-0 space-y-6">
      <HrHeroHeaderSkeleton hasEyebrow hasAction />
      <HrKpiGridSkeleton count={4} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <HrSurfaceCardSkeleton className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <div className="h-5 w-44 animate-pulse rounded bg-indigo-100/90" />
            <div className="h-6 w-20 animate-pulse rounded-full bg-[#ECEAF9]" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="rounded-2xl bg-[#F7F6FC] p-3.5 space-y-2">
                <div className="h-3 w-16 animate-pulse rounded bg-slate-200/80" />
                <div className="h-6 w-12 animate-pulse rounded bg-indigo-100/90" />
              </div>
            ))}
          </div>
          <div className="h-44 w-full animate-pulse rounded-2xl bg-[#F5F6FB]" />
        </HrSurfaceCardSkeleton>

        <HrSurfaceCardSkeleton className="lg:col-span-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="h-5 w-40 animate-pulse rounded bg-indigo-100/90" />
            <div className="h-4 w-16 animate-pulse rounded bg-slate-100" />
          </div>
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="flex items-center gap-3 rounded-2xl border border-slate-100 bg-[#F7F6FC]/70 p-3.5"
            >
              <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-[#ECEAF9]" />
              <div className="flex-1 space-y-1.5 min-w-0">
                <div className="h-3.5 w-36 animate-pulse rounded bg-indigo-100/80" />
                <div className="h-3 w-48 max-w-full animate-pulse rounded bg-slate-200/70" />
              </div>
              <div className="h-6 w-14 shrink-0 animate-pulse rounded-full bg-emerald-100/80" />
            </div>
          ))}
        </HrSurfaceCardSkeleton>
      </div>
    </div>
  );
}

export function HrTablePageSkeleton({
  kpiCount = 4,
  hasAction = true,
  rows = 6,
}: {
  kpiCount?: number;
  hasAction?: boolean;
  rows?: number;
}) {
  return (
    <div className="w-full min-w-0 space-y-6">
      <HrHeroHeaderSkeleton hasEyebrow hasAction={hasAction} />
      {kpiCount > 0 && <HrKpiGridSkeleton count={kpiCount} />}

      {/* Filter / Search Bar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-indigo-100/80 bg-white/85 p-3.5 shadow-xs">
        <div className="h-10 flex-1 min-w-[200px] animate-pulse rounded-xl bg-[#F5F6FB]" />
        <div className="h-10 w-32 animate-pulse rounded-xl bg-[#F5F6FB]" />
        <div className="h-10 w-32 animate-pulse rounded-xl bg-[#F5F6FB]" />
      </div>

      {/* Table / List Surface */}
      <HrSurfaceCardSkeleton className="p-4 sm:p-5 space-y-3">
        <div className="hidden sm:grid grid-cols-12 gap-3 border-b border-slate-100 pb-3 px-2">
          <div className="col-span-4 h-3.5 w-24 animate-pulse rounded bg-slate-200/80" />
          <div className="col-span-3 h-3.5 w-20 animate-pulse rounded bg-slate-200/80" />
          <div className="col-span-3 h-3.5 w-20 animate-pulse rounded bg-slate-200/80" />
          <div className="col-span-2 h-3.5 w-16 ml-auto animate-pulse rounded bg-slate-200/80" />
        </div>
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="flex flex-col sm:grid sm:grid-cols-12 sm:items-center gap-3 rounded-2xl border border-slate-100 bg-[#F7F6FC]/60 p-3.5"
          >
            <div className="sm:col-span-4 flex items-center gap-3 min-w-0">
              <div className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
              <div className="space-y-1.5 flex-1 min-w-0">
                <div className="h-3.5 w-36 animate-pulse rounded bg-indigo-100/90" />
                <div className="h-3 w-28 animate-pulse rounded bg-slate-200/70" />
              </div>
            </div>
            <div className="sm:col-span-3 h-3.5 w-28 animate-pulse rounded bg-slate-200/70" />
            <div className="sm:col-span-3 h-6 w-20 animate-pulse rounded-full bg-[#ECEAF9]" />
            <div className="sm:col-span-2 h-8 w-20 sm:ml-auto animate-pulse rounded-xl bg-white border border-slate-200/80" />
          </div>
        ))}
      </HrSurfaceCardSkeleton>
    </div>
  );
}

export function HrDetailPageSkeleton() {
  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="h-4 w-32 animate-pulse rounded bg-slate-200/80" />
      <HrHeroHeaderSkeleton hasEyebrow hasAction />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8 space-y-6">
          <HrSurfaceCardSkeleton className="space-y-4">
            <div className="h-5 w-44 animate-pulse rounded bg-indigo-100/90" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="rounded-2xl bg-[#F7F6FC] p-3.5 space-y-1.5">
                  <div className="h-3 w-20 animate-pulse rounded bg-slate-200/80" />
                  <div className="h-4 w-36 animate-pulse rounded bg-indigo-100/80" />
                </div>
              ))}
            </div>
          </HrSurfaceCardSkeleton>
          <HrSurfaceCardSkeleton className="space-y-3">
            <div className="h-5 w-40 animate-pulse rounded bg-indigo-100/90" />
            <div className="h-36 w-full animate-pulse rounded-2xl bg-[#F5F6FB]" />
          </HrSurfaceCardSkeleton>
        </div>
        <div className="lg:col-span-4 space-y-6">
          <HrSurfaceCardSkeleton className="space-y-4">
            <div className="h-5 w-36 animate-pulse rounded bg-indigo-100/90" />
            <div className="h-24 w-full animate-pulse rounded-2xl bg-[#F7F6FC]" />
            <div className="h-11 w-full animate-pulse rounded-xl bg-[#1E1B4B]/20" />
          </HrSurfaceCardSkeleton>
        </div>
      </div>
    </div>
  );
}

export function HrFormPageSkeleton() {
  return (
    <div className="w-full min-w-0 space-y-6">
      <HrHeroHeaderSkeleton hasEyebrow hasAction={false} />
      <HrSurfaceCardSkeleton className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2">
              <div className="h-3.5 w-28 animate-pulse rounded bg-slate-200/80" />
              <div className="h-11 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <div className="h-3.5 w-36 animate-pulse rounded bg-slate-200/80" />
          <div className="h-28 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
        </div>
        <div className="flex justify-end gap-3 pt-2">
          <div className="h-10 w-24 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-10 w-36 animate-pulse rounded-xl bg-[#1E1B4B]/20" />
        </div>
      </HrSurfaceCardSkeleton>
    </div>
  );
}

export function HrReportsPageSkeleton() {
  return (
    <div className="w-full min-w-0 space-y-6">
      <HrHeroHeaderSkeleton hasEyebrow hasAction />
      <HrKpiGridSkeleton count={4} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <HrSurfaceCardSkeleton key={i} className="space-y-4">
            <div className="h-5 w-44 animate-pulse rounded bg-indigo-100/90" />
            <div className="h-56 w-full animate-pulse rounded-2xl bg-[#F5F6FB]" />
          </HrSurfaceCardSkeleton>
        ))}
      </div>
    </div>
  );
}

export function HrNotificationsPageSkeleton() {
  return (
    <div className="w-full min-w-0 space-y-6">
      <HrHeroHeaderSkeleton hasEyebrow hasAction />
      <HrSurfaceCardSkeleton className="p-4 space-y-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="flex items-start gap-3 rounded-2xl border border-slate-100 bg-[#F7F6FC]/60 p-3.5"
          >
            <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
            <div className="flex-1 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="h-3.5 w-44 animate-pulse rounded bg-indigo-100/90" />
                <div className="h-3 w-14 animate-pulse rounded bg-slate-200/80" />
              </div>
              <div className="h-3 w-3/4 animate-pulse rounded bg-slate-200/70" />
            </div>
          </div>
        ))}
      </HrSurfaceCardSkeleton>
    </div>
  );
}

export function HrMorePageSkeleton() {
  return (
    <div className="w-full min-w-0 space-y-6">
      <HrHeroHeaderSkeleton hasEyebrow hasAction={false} />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <HrSurfaceCardSkeleton key={i} className="p-5 space-y-3">
            <div className="h-10 w-10 animate-pulse rounded-xl bg-[#ECEAF9]" />
            <div className="h-4 w-36 animate-pulse rounded bg-indigo-100/90" />
            <div className="h-3 w-52 max-w-full animate-pulse rounded bg-slate-200/70" />
          </HrSurfaceCardSkeleton>
        ))}
      </div>
    </div>
  );
}
