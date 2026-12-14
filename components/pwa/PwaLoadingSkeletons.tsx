import type { ReactNode } from "react";

/**
 * Exact 1:1 geometry mirror of `PortalHeroBanner` from `@/components/pwa/PortalHeroBanner`:
 * - Mobile: `-mx-4 -mt-px rounded-b-[28px] p-5`
 * - Desktop: `lg:mx-0 lg:mt-0 lg:rounded-[24px] sm:p-7`
 */
function HeroBannerSkeleton({
  hasEyebrow = false,
  hasBackPill = false,
  hasAvatar = false,
  hasAction = false,
  actionLayout = "single",
  keepBadgeRightOnMobile = false,
  className = "",
  children,
}: {
  hasEyebrow?: boolean;
  hasBackPill?: boolean;
  hasAvatar?: boolean;
  hasAction?: boolean;
  actionLayout?: "single" | "dual-mobile" | "profile-badge" | "signout-only";
  keepBadgeRightOnMobile?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section
      className={`relative overflow-hidden bg-[#1E1B4B] text-white -mx-4 -mt-px rounded-none rounded-b-[28px] border-0 ring-0 shadow-none lg:mx-0 lg:mt-0 lg:rounded-[24px] lg:border lg:border-white/10 lg:ring-1 lg:ring-white/10 lg:shadow-[0_20px_44px_-12px_rgba(30,27,75,0.28)] p-5 sm:p-7 ${className}`.trim()}
    >
      <div className="relative z-10 space-y-5">
        {hasBackPill && (
          <div className="-mb-2 h-7 w-44 animate-pulse rounded-full bg-white/15" />
        )}
        <div
          className={`flex justify-between gap-3 sm:gap-4 ${
            keepBadgeRightOnMobile
              ? "flex-row items-start"
              : "flex-col sm:flex-row sm:items-center"
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
            {hasAvatar && (
              <div className="h-12 w-12 shrink-0 animate-pulse rounded-full border border-white/20 bg-white/15 sm:h-14 sm:w-14" />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              {hasEyebrow && (
                <div className="h-3 w-28 animate-pulse rounded bg-white/15" />
              )}
              <div className="h-7 w-44 max-w-full animate-pulse rounded-lg bg-white/20 sm:h-8 sm:w-60" />
              {actionLayout !== "signout-only" && (
                <div className="h-3.5 w-56 max-w-full animate-pulse rounded bg-white/12 sm:h-4 sm:w-72" />
              )}
            </div>
          </div>

          {hasAction && actionLayout === "single" && (
            <div className="h-9 w-28 sm:h-10 sm:w-36 shrink-0 animate-pulse rounded-xl bg-white/20" />
          )}

          {hasAction && actionLayout === "dual-mobile" && (
            <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto shrink-0">
              <div className="h-10 w-full sm:w-32 animate-pulse rounded-xl bg-white/15" />
              <div className="h-10 w-full sm:w-32 animate-pulse rounded-xl bg-white/20" />
            </div>
          )}

          {hasAction && actionLayout === "profile-badge" && (
            <div className="flex flex-col items-start sm:items-end gap-2 shrink-0">
              <div className="h-6 w-40 animate-pulse rounded-full bg-white/12" />
              <div className="h-7 w-24 animate-pulse rounded-full bg-white/15" />
            </div>
          )}

          {hasAction && actionLayout === "signout-only" && (
            <div className="h-8 w-24 shrink-0 animate-pulse rounded-lg bg-white/15" />
          )}
        </div>

        {children ? <div>{children}</div> : null}
      </div>
    </section>
  );
}

/**
 * Exact 1:1 geometry mirror of `PortalHeroStatTile`:
 * `rounded-2xl bg-[#27245E] border border-[#3B377C] p-4`
 */
function HeroStatTileSkeleton({
  hasSublabel = true,
  className = "",
}: {
  hasSublabel?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`min-w-0 rounded-2xl bg-[#27245E] border border-[#3B377C] p-4 flex flex-col justify-between ${className}`}
    >
      <div className="h-3.5 w-24 max-w-[80%] animate-pulse rounded bg-white/15" />
      <div className="mt-2.5 flex items-baseline justify-between gap-2">
        <div className="h-7 w-20 animate-pulse rounded-md bg-white/25 sm:h-8" />
        {hasSublabel && (
          <div className="h-3 w-16 shrink-0 animate-pulse rounded bg-white/12" />
        )}
      </div>
    </div>
  );
}

function GlassCardSkeleton({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] ${className}`}
    >
      {children}
    </div>
  );
}

// ============================================================
// EMPLOYEE PORTAL — 1:1 SKELETONS
// ============================================================

export function EmployeeDashboardSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      <HeroBannerSkeleton hasEyebrow>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
        </div>
      </HeroBannerSkeleton>

      {/* Pre-Employment Requirements Card (Single-line CTA) */}
      <GlassCardSkeleton className="p-4 sm:p-5 lg:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-indigo-50" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="h-3 w-44 animate-pulse rounded bg-slate-200/80" />
              <div className="h-3.5 w-52 max-w-full animate-pulse rounded bg-slate-200/60" />
            </div>
          </div>
          <div className="h-9 w-36 shrink-0 animate-pulse rounded-full bg-[#1E1B4B]/20" />
        </div>
        <div className="h-2 w-full animate-pulse rounded-full bg-[#e9e5ff]" />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-11 w-full animate-pulse rounded-xl bg-[#F8F9FC]" />
          ))}
        </div>
      </GlassCardSkeleton>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6 min-w-0 items-start">
        {/* Left Column (lg:col-span-7): Leave Balance + Latest Payslip, then Quick Actions */}
        <div className="lg:col-span-7 space-y-4 lg:space-y-6 min-w-0">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:gap-5 items-stretch min-w-0">
            {[0, 1].map((i) => (
              <GlassCardSkeleton
                key={i}
                className={`p-4 sm:p-5 lg:p-6 space-y-4 border-t-2 ${
                  i === 0 ? "border-t-[#1E1B4B]" : "border-t-emerald-500"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <div className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
                    <div className="space-y-1.5 flex-1">
                      <div className="h-3 w-24 animate-pulse rounded bg-slate-200/80" />
                      <div className="h-3 w-20 animate-pulse rounded bg-slate-200/60" />
                    </div>
                  </div>
                  <div className="h-4 w-20 shrink-0 animate-pulse rounded bg-indigo-100/80" />
                </div>
                <div className="rounded-2xl border border-[#e6e4f0] bg-[#F8F9FC] p-4 space-y-2">
                  <div className="h-8 w-24 animate-pulse rounded-lg bg-indigo-100/80" />
                  <div className="h-3 w-40 max-w-full animate-pulse rounded bg-slate-200/60" />
                </div>
                <div className="flex gap-1.5 pt-2 border-t border-slate-100">
                  <div className="h-6 w-20 animate-pulse rounded-full bg-slate-100" />
                  <div className="h-6 w-20 animate-pulse rounded-full bg-slate-100" />
                </div>
              </GlassCardSkeleton>
            ))}
          </div>

          <GlassCardSkeleton className="p-4 sm:p-5 lg:p-6 space-y-4">
            <div className="space-y-1.5">
              <div className="h-3 w-28 animate-pulse rounded bg-slate-200/80" />
              <div className="h-3 w-52 animate-pulse rounded bg-slate-200/60" />
            </div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="rounded-3xl border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] p-4 space-y-3"
                >
                  <div className="h-11 w-11 animate-pulse rounded-2xl bg-[#ECEAF9]" />
                  <div className="space-y-1.5">
                    <div className="h-4 w-20 animate-pulse rounded bg-indigo-100/80" />
                    <div className="h-3 w-16 animate-pulse rounded bg-slate-200/70" />
                  </div>
                </div>
              ))}
            </div>
          </GlassCardSkeleton>
        </div>

        {/* Right Column (lg:col-span-5): Recent Activity + Need Help (NO Upcoming Meeting) */}
        <div className="lg:col-span-5 space-y-4 lg:space-y-6 min-w-0">
          <GlassCardSkeleton className="p-4 sm:p-5 lg:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="h-3 w-28 animate-pulse rounded bg-slate-200/80" />
                <div className="h-3 w-44 animate-pulse rounded bg-slate-200/60" />
              </div>
              <div className="h-4 w-16 shrink-0 animate-pulse rounded bg-indigo-100/80" />
            </div>
            <div className="space-y-2.5">
              {[0, 1].map((i) => (
                <div key={i} className="h-16 w-full animate-pulse rounded-2xl bg-[#F8F9FC]" />
              ))}
            </div>
          </GlassCardSkeleton>

          <GlassCardSkeleton className="p-4 sm:p-5 lg:p-6 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="h-3 w-20 animate-pulse rounded bg-slate-200/80" />
              <div className="h-7 w-24 shrink-0 animate-pulse rounded-full bg-[#1E1B4B]/20" />
            </div>
            <div className="h-3.5 w-full animate-pulse rounded bg-slate-200/70" />
            <div className="h-3.5 w-3/4 animate-pulse rounded bg-slate-200/60" />
          </GlassCardSkeleton>
        </div>
      </section>
    </div>
  );
}

export function EmployeePayslipsSkeleton() {
  return (
    <div className="w-full min-w-0 flex flex-col space-y-6">
      {/* Exact 1:1 Hero: col-span-2 top tile + 2 half-width tiles below on mobile; 3 cols on sm+ */}
      <HeroBannerSkeleton>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          <HeroStatTileSkeleton className="col-span-2 sm:col-span-1" />
          <HeroStatTileSkeleton />
          <HeroStatTileSkeleton />
        </div>
      </HeroBannerSkeleton>

      <div className="space-y-6 min-w-0">
        {/* Featured Latest Net Take-Home Pay Card */}
        <GlassCardSkeleton className="p-6">
          <div className="flex items-center justify-between border-b border-[#1E1B4B]/[0.08] pb-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 animate-pulse rounded-xl bg-[#ECEAF9]" />
              <div className="h-3.5 w-44 animate-pulse rounded bg-slate-200/80" />
            </div>
            <div className="h-6 w-20 animate-pulse rounded-full bg-emerald-100/80" />
          </div>

          <div className="mt-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-2.5">
              <div className="h-10 w-36 animate-pulse rounded-xl bg-indigo-100/90 sm:h-11" />
              <div className="h-3.5 w-48 animate-pulse rounded bg-slate-200/70" />
              <div className="pt-2 space-y-1.5">
                <div className="h-3 w-28 animate-pulse rounded bg-slate-200/70" />
                <div className="h-5 w-24 animate-pulse rounded bg-emerald-100/80" />
              </div>
            </div>
            <div className="h-12 w-full sm:w-52 animate-pulse rounded-2xl bg-[#1E1B4B]/20" />
          </div>
        </GlassCardSkeleton>

        {/* Payslip History Section */}
        <div className="space-y-3">
          <div className="h-3.5 w-32 animate-pulse rounded bg-slate-200/80" />
          {[0, 1, 2].map((i) => (
            <GlassCardSkeleton key={i} className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-44 animate-pulse rounded bg-indigo-100/80" />
                  <div className="h-3 w-32 animate-pulse rounded bg-slate-200/70" />
                </div>
                <div className="text-right space-y-1.5">
                  <div className="h-5 w-24 animate-pulse rounded bg-indigo-100/90" />
                  <div className="h-5 w-16 ml-auto animate-pulse rounded-full bg-emerald-100/80" />
                </div>
              </div>
            </GlassCardSkeleton>
          ))}
        </div>
      </div>
    </div>
  );
}

export function EmployeeScheduleSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      {/* Hero with action buttons + 3 stat tiles */}
      <HeroBannerSkeleton hasAction actionLayout="dual-mobile">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
          <HeroStatTileSkeleton />
          <HeroStatTileSkeleton />
          <HeroStatTileSkeleton />
        </div>
      </HeroBannerSkeleton>

      {/* Balanced 12-Col Grid: Left (lg:col-span-5) Clock-In + Geofence, Right (lg:col-span-7) Weekly Calendar + Recent Logs */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12 lg:gap-6 min-w-0">
        {/* Left Column (lg:col-span-5) */}
        <div className="lg:col-span-5 space-y-4 lg:space-y-6 min-w-0">
          {/* Clock-In / Overtime Card */}
          <GlassCardSkeleton className="p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2">
              <div className="h-6 w-36 animate-pulse rounded-full bg-[#ECEAF9]" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="h-11 w-full animate-pulse rounded-xl bg-indigo-50" />
              <div className="h-11 w-full animate-pulse rounded-xl bg-[#1E1B4B]/20" />
            </div>
          </GlassCardSkeleton>

          {/* Workspace Location & Geofence Card */}
          <GlassCardSkeleton className="p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 flex-1">
                <div className="h-3 w-44 animate-pulse rounded bg-slate-200/80" />
                <div className="h-3 w-32 animate-pulse rounded bg-slate-200/60" />
              </div>
              <div className="h-7 w-24 shrink-0 animate-pulse rounded-xl bg-slate-100" />
            </div>
            <div className="h-52 w-full animate-pulse rounded-2xl bg-[#F5F6FB]" />
            <div className="h-16 w-full animate-pulse rounded-xl bg-[#F8F9FC]" />
            {/* Compact horizontal telemetry status bar */}
            <div className="h-9 w-full animate-pulse rounded-xl bg-slate-100/80" />
          </GlassCardSkeleton>
        </div>

        {/* Right Column (lg:col-span-7) */}
        <div className="lg:col-span-7 space-y-4 lg:space-y-6 min-w-0">
          {/* Personal Weekly Shift Calendar */}
          <GlassCardSkeleton className="p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 flex-1">
                <div className="h-3 w-48 animate-pulse rounded bg-slate-200/80" />
                <div className="h-3 w-28 animate-pulse rounded bg-slate-200/60" />
              </div>
              <div className="h-8 w-28 shrink-0 animate-pulse rounded-xl bg-slate-100" />
            </div>
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-xl bg-[#F5F6FB]" />
              ))}
            </div>
            <div className="rounded-2xl border border-[#1E1B4B]/[0.08] bg-[#F8F9FC] p-4 sm:p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 flex-1">
                  <div className="h-11 w-11 shrink-0 animate-pulse rounded-xl bg-[#1E1B4B]/20" />
                  <div className="space-y-1.5 flex-1">
                    <div className="h-4 w-32 animate-pulse rounded bg-indigo-100/80" />
                    <div className="h-3 w-40 animate-pulse rounded bg-slate-200/70" />
                  </div>
                </div>
                <div className="h-5 w-20 shrink-0 animate-pulse rounded-full bg-emerald-100/80" />
              </div>
              <div className="h-5 w-44 animate-pulse rounded bg-indigo-100/80" />
              <div className="h-3 w-52 animate-pulse rounded bg-slate-200/60" />
            </div>
          </GlassCardSkeleton>

          {/* Recent Attendance Logs (3 rows + View All) */}
          <GlassCardSkeleton className="p-4 sm:p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 flex-1">
                <div className="h-3 w-40 animate-pulse rounded bg-slate-200/80" />
                <div className="h-3 w-48 animate-pulse rounded bg-slate-200/60" />
              </div>
              <div className="h-7 w-16 shrink-0 animate-pulse rounded-xl bg-slate-100" />
            </div>
            <div className="divide-y divide-slate-100">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center justify-between gap-3 py-3">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex items-center gap-2">
                      <div className="h-4 w-24 animate-pulse rounded bg-indigo-100/80" />
                      <div className="h-5 w-16 animate-pulse rounded-full bg-emerald-100/70" />
                    </div>
                    <div className="h-3 w-36 animate-pulse rounded bg-slate-200/70" />
                  </div>
                  <div className="h-6 w-14 shrink-0 animate-pulse rounded-full bg-[#ECEAF9]" />
                </div>
              ))}
            </div>
          </GlassCardSkeleton>
        </div>
      </div>
    </div>
  );
}

export function EmployeeLeavesSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      {/* Exact 1:1 Hero: title left + top-right + Request Leave button + 3 stat tiles */}
      <HeroBannerSkeleton hasAction actionLayout="single" keepBadgeRightOnMobile>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          <HeroStatTileSkeleton />
          <HeroStatTileSkeleton />
          <HeroStatTileSkeleton className="col-span-2 sm:col-span-1" />
        </div>
      </HeroBannerSkeleton>

      {/* 12-Col Grid: Left (lg:col-span-8) Leave Credits (no duplicate CTA) + History, Right (lg:col-span-4) PH Holidays */}
      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-12 min-w-0 items-start">
        <div className="lg:col-span-8 space-y-6 min-w-0">
          <GlassCardSkeleton className="p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="h-10 w-10 animate-pulse rounded-xl bg-[#ECEAF9]" />
              <div className="space-y-1.5">
                <div className="h-4 w-28 animate-pulse rounded bg-indigo-100/80" />
                <div className="h-3 w-36 animate-pulse rounded bg-slate-200/70" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="rounded-2xl bg-[#F8F9FC] p-3 space-y-2 text-center">
                  <div className="h-3 w-12 mx-auto animate-pulse rounded bg-slate-200/80" />
                  <div className="h-6 w-10 mx-auto animate-pulse rounded bg-indigo-100/90" />
                </div>
              ))}
            </div>
          </GlassCardSkeleton>

          <GlassCardSkeleton className="p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="h-5 w-40 animate-pulse rounded bg-indigo-100/80" />
              <div className="flex gap-1.5">
                <div className="h-7 w-14 animate-pulse rounded-xl bg-[#ECEAF9]" />
                <div className="h-7 w-20 animate-pulse rounded-xl bg-slate-100" />
                <div className="h-7 w-20 animate-pulse rounded-xl bg-slate-100" />
              </div>
            </div>
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-[#F8F9FC] p-4"
              >
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-44 animate-pulse rounded bg-indigo-100/80" />
                  <div className="h-3 w-56 max-w-full animate-pulse rounded bg-slate-200/70" />
                </div>
                <div className="h-6 w-20 shrink-0 animate-pulse rounded-full bg-amber-100/70" />
              </div>
            ))}
          </GlassCardSkeleton>
        </div>

        <div className="lg:col-span-4 min-w-0">
          <GlassCardSkeleton className="p-5 space-y-4">
            <div className="h-5 w-40 animate-pulse rounded bg-indigo-100/80" />
            <div className="h-44 w-full animate-pulse rounded-2xl bg-[#F8F9FC]" />
          </GlassCardSkeleton>
        </div>
      </div>
    </div>
  );
}

export function EmployeeNewLeaveSkeleton() {
  return (
    <div className="w-full max-w-7xl mx-auto space-y-6 min-w-0">
      {/* Mobile full-bleed rounded-b-3xl hero, desktop rounded-2xl card */}
      <section className="-mx-4 -mt-px rounded-t-none rounded-b-3xl bg-[#1E1B4B] px-4 pt-4 pb-6 text-white md:mx-0 md:mt-0 md:rounded-2xl md:p-6 lg:p-8">
        <div className="space-y-3">
          <div className="h-6 w-28 animate-pulse rounded-full bg-white/15" />
          <div className="space-y-2">
            <div className="h-7 w-52 animate-pulse rounded-lg bg-white/20 sm:h-8 sm:w-64" />
            <div className="h-3.5 w-44 animate-pulse rounded bg-white/12" />
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:gap-4">
          {[0, 1].map((i) => (
            <div key={i} className="rounded-2xl bg-white/95 p-3 sm:p-4 space-y-2">
              <div className="h-3 w-24 animate-pulse rounded bg-slate-200" />
              <div className="h-7 w-12 animate-pulse rounded bg-indigo-100" />
              <div className="h-3 w-32 max-w-full animate-pulse rounded bg-slate-200/70" />
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <GlassCardSkeleton className="lg:col-span-8 p-6 space-y-5">
          <div className="space-y-1.5 border-b border-slate-100 pb-4">
            <div className="h-5 w-40 animate-pulse rounded bg-indigo-100/80" />
            <div className="h-3 w-64 max-w-full animate-pulse rounded bg-slate-200/70" />
          </div>
          <div className="h-11 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="h-11 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
            <div className="h-11 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
          </div>
          <div className="h-24 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
          <div className="h-12 w-full animate-pulse rounded-xl bg-[#1E1B4B]/20" />
        </GlassCardSkeleton>

        <GlassCardSkeleton className="lg:col-span-4 p-5 space-y-4">
          <div className="h-4 w-44 animate-pulse rounded bg-indigo-100/80" />
          <div className="h-16 w-full animate-pulse rounded-xl bg-[#F8F9FC]" />
          <div className="h-16 w-full animate-pulse rounded-xl bg-[#F8F9FC]" />
        </GlassCardSkeleton>
      </div>
    </div>
  );
}

export function EmployeeProfileSkeleton() {
  return (
    <div className="w-full min-w-0 space-y-6">
      {/* Exact 1:1 Hero: avatar + eyebrow + full name left, Sign Out top-right, full-width role + pills below */}
      <HeroBannerSkeleton
        hasEyebrow
        hasAvatar
        hasAction
        actionLayout="signout-only"
        keepBadgeRightOnMobile
        className="px-4 py-6 sm:px-6 sm:py-8"
      >
        <div className="space-y-2.5 border-t border-white/10 pt-3.5">
          <div className="h-4 w-64 max-w-full animate-pulse rounded bg-white/15" />
          <div className="flex flex-wrap gap-2">
            <div className="h-5 w-20 animate-pulse rounded-full bg-white/12" />
            <div className="h-5 w-16 animate-pulse rounded-full bg-emerald-400/20" />
            <div className="h-5 w-36 animate-pulse rounded-full bg-white/12" />
          </div>
        </div>
      </HeroBannerSkeleton>

      <div className="grid w-full grid-cols-1 gap-6 lg:grid-cols-12 items-stretch min-w-0">
        {/* Left (lg:col-span-5): Editable Personal Details */}
        <GlassCardSkeleton className="lg:col-span-5 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="h-5 w-32 animate-pulse rounded bg-indigo-100/80" />
            <div className="h-6 w-16 animate-pulse rounded-full bg-[#ECEAF9]" />
          </div>
          {[0, 1].map((i) => (
            <div key={i} className="space-y-1.5">
              <div className="h-3 w-28 animate-pulse rounded bg-slate-200/80" />
              <div className="h-10 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
            </div>
          ))}
          <div className="space-y-1.5">
            <div className="h-3 w-32 animate-pulse rounded bg-slate-200/80" />
            <div className="h-24 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
          </div>
          <div className="h-11 w-full animate-pulse rounded-xl bg-[#1E1B4B]/20" />
        </GlassCardSkeleton>

        {/* Right (lg:col-span-7): HR-Assigned Employment Details */}
        <GlassCardSkeleton className="lg:col-span-7 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="h-5 w-48 animate-pulse rounded bg-indigo-100/80" />
            <div className="h-6 w-24 animate-pulse rounded-full bg-slate-100" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="rounded-2xl bg-[#F8F9FC] p-3.5 space-y-1.5">
                <div className="h-3 w-20 animate-pulse rounded bg-slate-200/80" />
                <div className="h-4 w-32 animate-pulse rounded bg-indigo-100/80" />
              </div>
            ))}
          </div>
        </GlassCardSkeleton>
      </div>

      {/* WFH / Remote Residence Geofence Card */}
      <GlassCardSkeleton className="p-4 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-start gap-2.5 flex-1">
            <div className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
            <div className="space-y-1.5 flex-1">
              <div className="h-3.5 w-48 animate-pulse rounded bg-slate-200/80" />
              <div className="h-3 w-64 max-w-full animate-pulse rounded bg-slate-200/60" />
            </div>
          </div>
          <div className="h-6 w-20 shrink-0 animate-pulse rounded-full bg-amber-100/80" />
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="h-10 flex-1 animate-pulse rounded-xl bg-[#F5F6FB]" />
          <div className="h-10 w-full sm:w-36 animate-pulse rounded-xl bg-slate-100" />
        </div>
        <div className="h-[240px] sm:h-[280px] w-full animate-pulse rounded-2xl bg-[#F5F6FB]" />
      </GlassCardSkeleton>
    </div>
  );
}

export function EmployeeTeamSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      <HeroBannerSkeleton>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
        </div>
      </HeroBannerSkeleton>

      {/* 4-tab bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-[20px] border border-slate-200 bg-white p-1.5">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className={`h-10 animate-pulse rounded-2xl ${i === 0 ? "bg-[#ECEAF9]" : "bg-[#F5F6FB]"}`}
          />
        ))}
      </div>

      {/* Team member cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <GlassCardSkeleton key={i} className="p-5 space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 shrink-0 animate-pulse rounded-2xl bg-[#ECEAF9]" />
              <div className="space-y-2 flex-1">
                <div className="h-4 w-36 animate-pulse rounded bg-indigo-100/80" />
                <div className="h-3 w-28 animate-pulse rounded bg-slate-200/70" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 rounded-2xl bg-[#F7F6FC] p-3">
              <div className="h-8 animate-pulse rounded bg-white" />
              <div className="h-8 animate-pulse rounded bg-white" />
            </div>
          </GlassCardSkeleton>
        ))}
      </div>
    </div>
  );
}

export function EmployeeOnboardingSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      <HeroBannerSkeleton>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
        </div>
      </HeroBannerSkeleton>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <GlassCardSkeleton key={i} className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="h-4 w-44 animate-pulse rounded bg-indigo-100/80" />
              <div className="h-6 w-20 animate-pulse rounded-full bg-[#ECEAF9]" />
            </div>
            <div className="h-3 w-3/4 animate-pulse rounded bg-slate-200/70" />
            <div className="h-10 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
          </GlassCardSkeleton>
        ))}
      </div>
    </div>
  );
}

export function EmployeeNoticesSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      <HeroBannerSkeleton />
      <div className="space-y-3.5">
        {[0, 1, 2].map((i) => (
          <GlassCardSkeleton key={i} className="p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="h-4 w-48 animate-pulse rounded bg-indigo-100/80" />
              <div className="h-6 w-24 animate-pulse rounded-full bg-amber-100/80" />
            </div>
            <div className="h-3.5 w-full animate-pulse rounded bg-slate-200/70" />
            <div className="h-3.5 w-2/3 animate-pulse rounded bg-slate-200/60" />
          </GlassCardSkeleton>
        ))}
      </div>
    </div>
  );
}

// ============================================================
// APPLICANT PORTAL — 1:1 SKELETONS
// ============================================================

export function ApplicantDashboardSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      {/* Exact 1:1 Hero: 4 stat tiles (grid-cols-2 md:grid-cols-4) */}
      <HeroBannerSkeleton hasEyebrow>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
        </div>
      </HeroBannerSkeleton>

      <section className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr] items-start min-w-0">
        {/* Left Column: Upcoming Interviews + Top AI Job Matches */}
        <div className="space-y-6 min-w-0">
          <GlassCardSkeleton className="p-4 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="h-3.5 w-32 animate-pulse rounded bg-indigo-100/80" />
                  <div className="h-3 w-44 animate-pulse rounded bg-slate-200/70" />
                </div>
              </div>
              <div className="h-6 w-16 shrink-0 animate-pulse rounded-lg bg-slate-100" />
            </div>
            {[0, 1].map((i) => (
              <div
                key={i}
                className="rounded-[16px] border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="h-4 w-44 animate-pulse rounded bg-indigo-100/80" />
                  <div className="h-5 w-16 animate-pulse rounded-full bg-white" />
                </div>
                <div className="h-3 w-36 animate-pulse rounded bg-slate-200/70" />
              </div>
            ))}
          </GlassCardSkeleton>

          <GlassCardSkeleton className="p-4 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="h-3.5 w-36 animate-pulse rounded bg-indigo-100/80" />
                  <div className="h-3 w-28 animate-pulse rounded bg-slate-200/70" />
                </div>
              </div>
              <div className="h-7 w-24 shrink-0 animate-pulse rounded-xl bg-[#1E1B4B]/15" />
            </div>
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="rounded-[16px] border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="h-4 w-48 animate-pulse rounded bg-indigo-100/90" />
                  <div className="h-6 w-20 animate-pulse rounded-full bg-emerald-100/80" />
                </div>
                <div className="h-3 w-40 animate-pulse rounded bg-slate-200/70" />
              </div>
            ))}
          </GlassCardSkeleton>
        </div>

        {/* Right Column: Application Journey */}
        <div className="space-y-6 min-w-0">
          <GlassCardSkeleton className="p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="h-3.5 w-36 animate-pulse rounded bg-indigo-100/80" />
                <div className="h-3 w-52 max-w-full animate-pulse rounded bg-slate-200/70" />
              </div>
              <div className="h-6 w-20 shrink-0 animate-pulse rounded-full bg-[#ECEAF9]" />
            </div>
            <div className="space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-4 rounded-[16px] border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] px-4 py-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
                    <div className="space-y-1.5">
                      <div className="h-3.5 w-24 animate-pulse rounded bg-indigo-100/80" />
                      <div className="h-3 w-16 animate-pulse rounded bg-slate-200/70" />
                    </div>
                  </div>
                  <div className="h-4 w-4 shrink-0 animate-pulse rounded bg-slate-200/70" />
                </div>
              ))}
            </div>
          </GlassCardSkeleton>
        </div>
      </section>
    </div>
  );
}

export function ApplicantJobsSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      {/* Exact 1:1 Hero: Browse Jobs banner with embedded Search + Filters bar */}
      <HeroBannerSkeleton>
        <div className="rounded-xl bg-white p-1.5 md:p-2.5 shadow-sm">
          <div className="flex items-center gap-2">
            <div className="h-9 flex-1 min-w-[140px] animate-pulse rounded-lg bg-[#F5F6FB]" />
            <div className="h-9 w-20 sm:w-24 shrink-0 animate-pulse rounded-lg bg-[#F5F6FB]" />
            <div className="hidden md:block h-9 w-24 shrink-0 animate-pulse rounded-lg bg-[#F5F6FB]" />
            <div className="hidden md:block h-9 w-24 shrink-0 animate-pulse rounded-lg bg-[#F5F6FB]" />
            <div className="h-9 w-14 md:w-20 shrink-0 animate-pulse rounded-lg bg-[#1E1B4B]/20" />
          </div>
        </div>
      </HeroBannerSkeleton>

      {/* Jobs For You Section */}
      <section className="space-y-5 min-w-0">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="h-4 w-28 animate-pulse rounded bg-indigo-100/80" />
            <div className="h-3 w-56 max-w-full animate-pulse rounded bg-slate-200/70" />
          </div>
          <div className="h-7 w-28 shrink-0 animate-pulse rounded-xl bg-[#1E1B4B]/15" />
        </div>
        <GlassCardSkeleton className="p-5 sm:p-6 flex flex-col items-center justify-center text-center gap-2.5">
          <div className="h-10 w-10 animate-pulse rounded-xl bg-[#ECEAF9]" />
          <div className="h-4 w-40 animate-pulse rounded bg-indigo-100/90" />
          <div className="h-3 w-64 max-w-full animate-pulse rounded bg-slate-200/70" />
        </GlassCardSkeleton>
      </section>

      {/* All Open Roles Section */}
      <section className="space-y-4 min-w-0">
        <div className="flex items-start justify-between gap-3">
          <div className="h-4 w-32 animate-pulse rounded bg-indigo-100/80" />
          <div className="h-6 w-24 shrink-0 animate-pulse rounded-full bg-[#ECEAF9]" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
          {[0, 1, 2, 3].map((i) => (
            <GlassCardSkeleton key={i} className="p-4 sm:p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="h-5 w-48 max-w-full animate-pulse rounded bg-indigo-100/90" />
                  <div className="h-3.5 w-36 animate-pulse rounded bg-slate-200/70" />
                </div>
                <div className="h-6 w-16 shrink-0 animate-pulse rounded-full bg-emerald-100/80" />
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="h-6 w-24 animate-pulse rounded-full bg-[#ECEAF9]" />
                <div className="h-6 w-24 animate-pulse rounded-full bg-slate-100" />
              </div>
            </GlassCardSkeleton>
          ))}
        </div>
      </section>
    </div>
  );
}

export function ApplicantApplicationsSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      {/* Hero: 2 + 1 mobile stat grid, 3 columns from sm */}
      <HeroBannerSkeleton>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4">
          <HeroStatTileSkeleton />
          <HeroStatTileSkeleton />
          <HeroStatTileSkeleton className="col-span-2 sm:col-span-1" />
        </div>
      </HeroBannerSkeleton>

      {/* Section title */}
      <div className="h-6 w-44 animate-pulse rounded bg-indigo-100/90" />

      {/* Master-Detail List (no pagination skeleton) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="xl:col-span-5 space-y-3">
          {[0, 1, 2].map((i) => (
            <GlassCardSkeleton key={i} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-5 w-44 max-w-full animate-pulse rounded bg-indigo-100/90" />
                  <div className="h-3.5 w-28 animate-pulse rounded bg-slate-200/70" />
                </div>
                <div className="h-6 w-20 shrink-0 animate-pulse rounded-full bg-[#ECEAF9]" />
              </div>
              <div className="mt-2 flex items-center gap-2">
                <div className="h-6 w-16 animate-pulse rounded-full bg-slate-100" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-slate-100" />
                <div className="h-3.5 w-24 animate-pulse rounded bg-slate-200/70" />
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <div className="h-3.5 w-32 animate-pulse rounded bg-slate-200/70" />
                <div className="h-7 w-16 animate-pulse rounded-lg bg-rose-50" />
              </div>
            </GlassCardSkeleton>
          ))}
        </div>
        <div className="hidden xl:block xl:col-span-7">
          <GlassCardSkeleton className="p-6 space-y-4">
            <div className="h-5 w-44 animate-pulse rounded bg-indigo-100/90" />
            <div className="h-24 w-full animate-pulse rounded-2xl bg-[#F7F6FC]" />
            <div className="h-11 w-full animate-pulse rounded-xl bg-[#1E1B4B]/20" />
          </GlassCardSkeleton>
        </div>
      </div>
    </div>
  );
}

export function ApplicantResumeSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      {/* Exact 1:1 Hero: top-right white button placeholder + 3-column stat tiles */}
      <HeroBannerSkeleton hasAction actionLayout="single" keepBadgeRightOnMobile>
        <div className="grid grid-cols-3 gap-2 sm:gap-4">
          <HeroStatTileSkeleton hasSublabel={false} className="p-2.5 sm:p-4" />
          <HeroStatTileSkeleton hasSublabel={false} className="p-2.5 sm:p-4" />
          <HeroStatTileSkeleton hasSublabel={false} className="p-2.5 sm:p-4" />
        </div>
      </HeroBannerSkeleton>

      <div className="grid w-full grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(300px,0.85fr)] items-start min-w-0">
        <div className="space-y-6 min-w-0">
          {/* Your Resumes Card */}
          <GlassCardSkeleton className="p-4 sm:p-6 space-y-4">
            <div className="flex items-start gap-2.5">
              <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
              <div className="space-y-1.5 flex-1">
                <div className="h-3.5 w-36 animate-pulse rounded bg-indigo-100/90" />
                <div className="h-3 w-56 max-w-full animate-pulse rounded bg-slate-200/70" />
              </div>
            </div>
            <div className="space-y-2.5">
              {[0, 1].map((i) => (
                <div
                  key={i}
                  className="rounded-2xl border border-[#1E1B4B]/[0.06] bg-[#F8F9FC] p-3.5 sm:p-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="h-4 w-40 animate-pulse rounded bg-indigo-100/90" />
                        <div className="h-3 w-28 animate-pulse rounded bg-slate-200/70" />
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center justify-end gap-1.5">
                      <div className="h-8 w-20 animate-pulse rounded-xl bg-[#ECEAF9]" />
                      <div className="h-8 w-8 animate-pulse rounded-xl bg-slate-200/70" />
                      <div className="h-8 w-8 animate-pulse rounded-xl bg-rose-100/70" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </GlassCardSkeleton>

          {/* AI Match Readiness Card */}
          <GlassCardSkeleton className="p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="h-3.5 w-36 animate-pulse rounded bg-indigo-100/90" />
                  <div className="h-3 w-40 animate-pulse rounded bg-slate-200/70" />
                </div>
              </div>
              <div className="h-6 w-24 shrink-0 animate-pulse rounded-full bg-amber-100/80" />
            </div>
            <div className="h-16 w-full animate-pulse rounded-[16px] bg-[#F8F9FC]" />
            <div className="h-10 w-full animate-pulse rounded-xl bg-[#1E1B4B]/20" />
          </GlassCardSkeleton>
        </div>

        {/* Upload PDF Resume Card */}
        <div className="space-y-6 min-w-0">
          <GlassCardSkeleton className="p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-2.5">
              <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
              <div className="space-y-1.5 flex-1">
                <div className="h-3.5 w-36 animate-pulse rounded bg-indigo-100/90" />
                <div className="h-3 w-52 max-w-full animate-pulse rounded bg-slate-200/70" />
              </div>
            </div>
            <div className="h-32 w-full animate-pulse rounded-2xl border-2 border-dashed border-indigo-100 bg-[#F7F6FC]" />
            <div className="space-y-2.5">
              <div className="h-16 w-full animate-pulse rounded-xl border border-[#1E1B4B]/10 bg-[#F8F9FC]" />
              <div className="h-16 w-full animate-pulse rounded-xl border border-[#1E1B4B]/10 bg-[#F8F9FC]" />
            </div>
            <div className="h-10 w-full animate-pulse rounded-xl bg-[#1E1B4B]/20" />
          </GlassCardSkeleton>
        </div>
      </div>
    </div>
  );
}

export function ApplicantInterviewsSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      {/* Exact 1:1 Hero: grid-cols-3 gap-2.5 sm:gap-4 */}
      <HeroBannerSkeleton>
        <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
          <HeroStatTileSkeleton hasSublabel={false} />
        </div>
      </HeroBannerSkeleton>

      {/* Tabs */}
      <div className="flex items-center gap-2">
        <div className="h-9 w-28 animate-pulse rounded-full bg-[#ECEAF9]" />
        <div className="h-9 w-24 animate-pulse rounded-full bg-white border border-[#1E1B4B]/[0.08]" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {[0, 1].map((i) => (
          <GlassCardSkeleton key={i} className="p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="h-5 w-48 animate-pulse rounded bg-indigo-100/90" />
              <div className="h-6 w-24 animate-pulse rounded-full bg-[#ECEAF9]" />
            </div>
            <div className="h-3.5 w-52 animate-pulse rounded bg-slate-200/70" />
            <div className="h-10 w-full animate-pulse rounded-xl bg-[#1E1B4B]/15" />
          </GlassCardSkeleton>
        ))}
      </div>
    </div>
  );
}

export function ApplicantProfileSkeleton() {
  return (
    <div className="w-full min-w-0 space-y-6">
      {/* Exact 1:1 Hero: avatar + eyebrow + full name left, Sign Out top-right, full-width email + pills below */}
      <HeroBannerSkeleton
        hasEyebrow
        hasAvatar
        hasAction
        actionLayout="signout-only"
        keepBadgeRightOnMobile
        className="px-4 py-6 sm:px-6 sm:py-8"
      >
        <div className="space-y-2.5 border-t border-white/10 pt-3.5">
          <div className="h-4 w-56 max-w-full animate-pulse rounded bg-white/15" />
          <div className="flex flex-wrap gap-2">
            <div className="h-5 w-20 animate-pulse rounded-full bg-white/12" />
            <div className="h-5 w-28 animate-pulse rounded-full bg-white/12" />
          </div>
        </div>
      </HeroBannerSkeleton>

      {/* 2-Column Equal-Size Desktop Grid */}
      <div className="grid w-full grid-cols-1 gap-6 lg:grid-cols-2 items-stretch min-w-0">
        {/* Left: Account Details (4 inset tiles) */}
        <GlassCardSkeleton className="p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 animate-pulse rounded-xl bg-[#ECEAF9]" />
            <div className="h-5 w-36 animate-pulse rounded bg-indigo-100/80" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="rounded-2xl bg-[#F7F6FC] p-3.5 space-y-1.5">
                <div className="h-3 w-20 animate-pulse rounded bg-slate-200/80" />
                <div className="h-4 w-44 animate-pulse rounded bg-indigo-100/80" />
              </div>
            ))}
          </div>
        </GlassCardSkeleton>

        {/* Right: Personal Details Form */}
        <GlassCardSkeleton className="p-5 sm:p-6 space-y-4">
          <div className="h-5 w-36 animate-pulse rounded bg-indigo-100/80" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="h-10 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
            <div className="h-10 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
          </div>
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-10 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
          ))}
          <div className="h-11 w-full animate-pulse rounded-xl bg-[#1E1B4B]/20" />
        </GlassCardSkeleton>
      </div>

      {/* My Resumes Link Bar */}
      <GlassCardSkeleton className="p-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 animate-pulse rounded-xl bg-[#ECEAF9]" />
          <div className="h-4 w-28 animate-pulse rounded bg-indigo-100/80" />
        </div>
        <div className="h-4 w-4 animate-pulse rounded bg-slate-200" />
      </GlassCardSkeleton>
    </div>
  );
}

// ============================================================
// SHARED DETAIL / FORM / NOTIFICATIONS / INTERVIEW ROOM
// ============================================================

export function ApplicantApplicationDetailSkeleton() {
  return (
    <div className="w-full space-y-6 min-w-0">
      {/* Hero Skeleton: top-left back pill + top-right status pill, title/metadata, 5-segment bar */}
      <section className="relative overflow-hidden bg-[#1E1B4B] text-white -mx-4 -mt-px rounded-none rounded-b-[28px] border-0 ring-0 shadow-none lg:mx-0 lg:mt-0 lg:rounded-[24px] lg:border lg:border-white/10 lg:ring-1 lg:ring-white/10 lg:shadow-[0_20px_44px_-12px_rgba(30,27,75,0.28)] p-5 sm:p-7">
        <div className="relative z-10 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="h-7 w-40 animate-pulse rounded-full bg-white/15" />
            <div className="h-6 w-20 shrink-0 animate-pulse rounded-full bg-white/15" />
          </div>
          <div className="space-y-2">
            <div className="h-7 w-64 max-w-full animate-pulse rounded-lg bg-white/20 sm:h-8 sm:w-96" />
            <div className="h-4 w-56 max-w-full animate-pulse rounded bg-white/12" />
          </div>
          <div className="pt-1 space-y-2">
            <div className="h-3.5 w-44 animate-pulse rounded bg-white/15" />
            <div className="grid grid-cols-5 gap-1.5">
              {[0, 1, 2, 3, 4].map((seg) => (
                <div
                  key={seg}
                  className={`h-1.5 animate-pulse rounded-full ${
                    seg === 0 ? "bg-indigo-500/80" : "bg-white/15"
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 2-Column Desktop / Stacked Mobile Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pb-24 md:pb-8 items-start">
        <GlassCardSkeleton className="lg:col-span-2 p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="h-4 w-36 animate-pulse rounded bg-indigo-100/90" />
            <div className="h-6 w-28 shrink-0 animate-pulse rounded-full bg-indigo-50" />
          </div>

          {/* Active stage callout placeholder */}
          <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/70 p-4 sm:p-5">
            <div className="flex items-start gap-3.5">
              <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#4F46E5]/30" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="h-4 w-32 animate-pulse rounded bg-indigo-200/80" />
                  <div className="h-5 w-14 shrink-0 animate-pulse rounded-full bg-[#1E1B4B]/20" />
                </div>
                <div className="h-3.5 w-60 max-w-full animate-pulse rounded bg-indigo-100/80" />
                <div className="h-3 w-28 animate-pulse rounded bg-slate-200/80" />
              </div>
            </div>
          </div>

          {/* 4 vertical upcoming timeline rows */}
          <div className="space-y-5 pt-1">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-start gap-3.5">
                <div className="h-8 w-8 shrink-0 animate-pulse rounded-full border border-slate-200 bg-slate-100" />
                <div className="min-w-0 flex-1 space-y-1.5 pt-0.5">
                  <div className="h-4 w-32 animate-pulse rounded bg-slate-200/80" />
                  <div className="h-3 w-44 max-w-full animate-pulse rounded bg-slate-100" />
                </div>
              </div>
            ))}
          </div>
        </GlassCardSkeleton>

        {/* Application Summary Skeleton */}
        <div className="lg:col-span-1 rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 h-fit space-y-4">
          <div className="h-5 w-40 animate-pulse rounded bg-indigo-100/90" />
          <div className="space-y-3">
            {[0, 1, 2, 3, 4].map((row) => (
              <div key={row} className="flex items-center justify-between gap-3">
                <div className="h-3.5 w-20 animate-pulse rounded bg-slate-200/70" />
                <div className="h-3.5 w-28 animate-pulse rounded bg-slate-200/90" />
              </div>
            ))}
          </div>
          <div className="pt-2">
            <div className="h-10 w-full animate-pulse rounded-xl bg-rose-50" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function DetailPageSkeleton({ showPipeline = false }: { showPipeline?: boolean }) {
  return (
    <div className="space-y-6 min-w-0">
      <HeroBannerSkeleton hasAction />
      {showPipeline && (
        <GlassCardSkeleton className="p-5">
          <div className="grid grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="space-y-2">
                <div className="h-2.5 w-full animate-pulse rounded-full bg-[#ECEAF9]" />
                <div className="h-3 w-16 animate-pulse rounded bg-slate-200/70" />
              </div>
            ))}
          </div>
        </GlassCardSkeleton>
      )}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8 space-y-5">
          <GlassCardSkeleton className="p-5 space-y-3.5">
            <div className="h-5 w-44 animate-pulse rounded bg-indigo-100/80" />
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 w-full animate-pulse rounded-2xl bg-[#F7F6FC]" />
            ))}
          </GlassCardSkeleton>
        </div>
        <div className="lg:col-span-4 space-y-5">
          <GlassCardSkeleton className="p-5 space-y-3">
            <div className="h-5 w-36 animate-pulse rounded bg-indigo-100/80" />
            <div className="h-28 w-full animate-pulse rounded-2xl bg-[#F7F6FC]" />
            <div className="h-11 w-full animate-pulse rounded-xl bg-[#1E1B4B]/20" />
          </GlassCardSkeleton>
        </div>
      </div>
    </div>
  );
}

export function FormPageSkeleton() {
  return (
    <div className="space-y-6 min-w-0">
      <HeroBannerSkeleton />
      <GlassCardSkeleton className="p-5 sm:p-6 space-y-5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <div className="h-3.5 w-32 animate-pulse rounded bg-slate-200/80" />
            <div className="h-11 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
          </div>
        ))}
        <div className="flex justify-end gap-3 pt-2">
          <div className="h-10 w-24 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-10 w-36 animate-pulse rounded-xl bg-[#1E1B4B]/20" />
        </div>
      </GlassCardSkeleton>
    </div>
  );
}

export function NotificationsSkeleton() {
  return (
    <div className="w-full min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="h-7 w-36 animate-pulse rounded-lg bg-indigo-100/80" />
        <div className="inline-flex items-center gap-1 rounded-xl border border-[#1E1B4B]/[0.08] bg-white p-1">
          <div className="h-6 w-14 animate-pulse rounded-lg bg-[#1E1B4B]/20" />
          <div className="h-6 w-16 animate-pulse rounded-lg bg-slate-100" />
        </div>
      </div>

      <GlassCardSkeleton className="p-3 sm:p-4 space-y-2.5">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="flex items-start gap-3 rounded-2xl border border-[#1E1B4B]/[0.06] bg-[#F7F6FC]/60 p-3.5"
          >
            <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#ECEAF9]" />
            <div className="min-w-0 flex-1 space-y-2 pt-0.5">
              <div className="flex items-center justify-between gap-3">
                <div className="h-3.5 w-40 max-w-[65%] animate-pulse rounded bg-indigo-100/90" />
                <div className="h-3 w-12 shrink-0 animate-pulse rounded bg-slate-200/80" />
              </div>
              <div className="h-3 w-5/6 animate-pulse rounded bg-slate-200/70" />
            </div>
          </div>
        ))}

        <div className="flex flex-col items-center justify-center gap-2.5 border-t border-slate-100 pt-3">
          <div className="h-3 w-40 animate-pulse rounded bg-slate-200/70" />
          <div className="flex items-center gap-2">
            <div className="h-8 w-20 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-8 w-8 animate-pulse rounded-xl bg-[#1E1B4B]/20" />
            <div className="h-8 w-16 animate-pulse rounded-xl bg-slate-100" />
          </div>
        </div>
      </GlassCardSkeleton>
    </div>
  );
}

export function InterviewRoomSkeleton() {
  return (
    <div className="flex h-full min-h-[70vh] w-full flex-col gap-4 p-4 lg:p-6">
      <div className="flex items-center justify-between rounded-2xl border border-[#1E1B4B]/[0.08] bg-white px-4 py-3 shadow-sm">
        <div className="space-y-1.5">
          <div className="h-4 w-44 animate-pulse rounded bg-indigo-100/80" />
          <div className="h-3 w-28 animate-pulse rounded bg-slate-200/70" />
        </div>
        <div className="h-8 w-24 animate-pulse rounded-full bg-[#ECEAF9]" />
      </div>
      <div className="flex-1 rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-4 shadow-sm flex items-center justify-center">
        <div className="h-16 w-16 animate-pulse rounded-full bg-[#ECEAF9]" />
      </div>
      <div className="mx-auto flex items-center gap-3 rounded-full border border-[#1E1B4B]/[0.08] bg-white px-5 py-3 shadow-sm">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-10 w-10 animate-pulse rounded-full bg-slate-100" />
        ))}
      </div>
    </div>
  );
}

// Backwards-compatible aliases
export const DashboardSkeleton = EmployeeDashboardSkeleton;
export const ScheduleSkeleton = EmployeeScheduleSkeleton;
export const ProfileSkeleton = EmployeeProfileSkeleton;
