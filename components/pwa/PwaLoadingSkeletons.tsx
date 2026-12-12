import PageContainer from "@/components/ui/page-container";

function HeroSkeleton({ statCount = 0, hasAvatar = false, hasAction = false }: {
  statCount?: number;
  hasAvatar?: boolean;
  hasAction?: boolean;
}) {
  return (
    <div className="relative -mx-4 overflow-hidden rounded-b-[28px] bg-[#1E1B4B] px-5 pt-5 pb-6 text-white shadow-[0_14px_36px_-10px_rgba(30,27,75,0.34)] lg:mx-0 lg:rounded-[28px] lg:px-7 lg:py-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3.5 min-w-0">
          {hasAvatar && (
            <div className="h-12 w-12 shrink-0 animate-pulse rounded-2xl bg-white/15 sm:h-14 sm:w-14" />
          )}
          <div className="space-y-2 min-w-0 flex-1">
            <div className="h-6 w-48 max-w-full animate-pulse rounded-lg bg-white/20" />
            <div className="h-3.5 w-64 max-w-full animate-pulse rounded-md bg-white/12" />
          </div>
        </div>
        {hasAction && (
          <div className="h-10 w-36 shrink-0 animate-pulse rounded-xl bg-white/18" />
        )}
      </div>

      {statCount > 0 && (
        <div
          className={`mt-5 grid gap-2.5 ${
            statCount === 4
              ? "grid-cols-2 sm:grid-cols-4"
              : statCount === 3
                ? "grid-cols-3"
                : "grid-cols-2"
          }`}
        >
          {Array.from({ length: statCount }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-2xl border border-white/10 bg-white/10 p-3 space-y-2"
            >
              <div className="h-3 w-16 animate-pulse rounded bg-white/20" />
              <div className="h-5 w-12 animate-pulse rounded bg-white/25" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function CardSkeleton({
  rows = 3,
  className = "",
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <div
      className={`rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] space-y-4 ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="h-4 w-36 animate-pulse rounded-md bg-indigo-100/80" />
        <div className="h-6 w-20 animate-pulse rounded-full bg-slate-100" />
      </div>
      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-[#F7F6FC]/70 p-3.5"
          >
            <div className="space-y-2 flex-1 min-w-0">
              <div className="h-3.5 w-3/4 animate-pulse rounded bg-slate-200/80" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-slate-200/60" />
            </div>
            <div className="h-6 w-16 shrink-0 animate-pulse rounded-full bg-indigo-100/70" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <PageContainer>
      <div className="space-y-6 min-w-0">
        <HeroSkeleton statCount={3} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="h-9 w-9 animate-pulse rounded-xl bg-indigo-100/80" />
                <div className="h-5 w-16 animate-pulse rounded-full bg-slate-100" />
              </div>
              <div className="h-3.5 w-28 animate-pulse rounded bg-slate-200/80" />
              <div className="h-6 w-24 animate-pulse rounded bg-indigo-100/80" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <CardSkeleton rows={3} />
          <CardSkeleton rows={3} />
        </div>
      </div>
    </PageContainer>
  );
}

export function ScheduleSkeleton() {
  return (
    <PageContainer>
      <div className="space-y-6 min-w-0">
        <HeroSkeleton statCount={3} hasAction />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-5 rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] space-y-4">
            <div className="flex items-center justify-between">
              <div className="h-4 w-32 animate-pulse rounded bg-indigo-100/80" />
              <div className="h-6 w-20 animate-pulse rounded-full bg-emerald-100/80" />
            </div>
            <div className="h-14 w-full animate-pulse rounded-2xl bg-[#F5F6FB]" />
            <div className="h-12 w-full animate-pulse rounded-2xl bg-indigo-100/70" />
          </div>
          <div className="lg:col-span-7 rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] space-y-4">
            <div className="h-4 w-40 animate-pulse rounded bg-indigo-100/80" />
            <div className="grid grid-cols-7 gap-2">
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="h-20 animate-pulse rounded-2xl bg-[#F5F6FB]" />
              ))}
            </div>
          </div>
        </div>
        <CardSkeleton rows={4} />
      </div>
    </PageContainer>
  );
}

export function ListPageSkeleton({
  statCount = 3,
  hasAction = false,
  hasFilterBar = false,
  rows = 5,
}: {
  statCount?: number;
  hasAction?: boolean;
  hasFilterBar?: boolean;
  rows?: number;
}) {
  return (
    <PageContainer>
      <div className="space-y-6 min-w-0">
        <HeroSkeleton statCount={statCount} hasAction={hasAction} />
        {hasFilterBar && (
          <div className="flex flex-wrap items-center gap-2.5 rounded-[20px] border border-[#1E1B4B]/[0.08] bg-white p-3.5 shadow-[0_8px_24px_-8px_rgba(30,27,75,0.05)]">
            <div className="h-10 flex-1 min-w-[180px] animate-pulse rounded-xl bg-[#F5F6FB]" />
            <div className="h-10 w-28 animate-pulse rounded-xl bg-[#F5F6FB]" />
            <div className="h-10 w-28 animate-pulse rounded-xl bg-[#F5F6FB]" />
          </div>
        )}
        <CardSkeleton rows={rows} />
      </div>
    </PageContainer>
  );
}

export function MasterDetailSkeleton() {
  return (
    <PageContainer>
      <div className="space-y-6 min-w-0">
        <HeroSkeleton statCount={3} />
        <div className="flex flex-wrap items-center gap-2">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-9 w-24 animate-pulse rounded-full bg-white border border-[#1E1B4B]/[0.08]" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="xl:col-span-7 space-y-3">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="h-4 w-48 animate-pulse rounded bg-indigo-100/80" />
                  <div className="h-6 w-20 animate-pulse rounded-full bg-indigo-50" />
                </div>
                <div className="h-3.5 w-64 max-w-full animate-pulse rounded bg-slate-200/70" />
              </div>
            ))}
          </div>
          <div className="hidden xl:block xl:col-span-5">
            <CardSkeleton rows={4} />
          </div>
        </div>
      </div>
    </PageContainer>
  );
}

export function DetailPageSkeleton({ showPipeline = false }: { showPipeline?: boolean }) {
  return (
    <PageContainer>
      <div className="space-y-6 min-w-0">
        <HeroSkeleton hasAction />
        {showPipeline && (
          <div className="rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-5 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)]">
            <div className="grid grid-cols-4 gap-3">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="space-y-2">
                  <div className="h-2.5 w-full animate-pulse rounded-full bg-indigo-100/80" />
                  <div className="h-3 w-16 animate-pulse rounded bg-slate-200/70" />
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-8 space-y-5">
            <CardSkeleton rows={4} />
            <CardSkeleton rows={3} />
          </div>
          <div className="lg:col-span-4 space-y-5">
            <CardSkeleton rows={3} />
          </div>
        </div>
      </div>
    </PageContainer>
  );
}

export function ProfileSkeleton() {
  return (
    <PageContainer>
      <div className="space-y-6 min-w-0">
        <HeroSkeleton hasAvatar hasAction />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5 rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-5 sm:p-6 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] space-y-4">
            <div className="h-5 w-36 animate-pulse rounded bg-indigo-100/80" />
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <div className="h-3 w-24 animate-pulse rounded bg-slate-200/70" />
                <div className="h-10 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
              </div>
            ))}
            <div className="h-11 w-full animate-pulse rounded-xl bg-indigo-100/80" />
          </div>
          <div className="lg:col-span-7 space-y-5">
            <CardSkeleton rows={3} />
            <CardSkeleton rows={2} />
          </div>
        </div>
      </div>
    </PageContainer>
  );
}

export function FormPageSkeleton() {
  return (
    <PageContainer>
      <div className="space-y-6 min-w-0">
        <HeroSkeleton />
        <div className="rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-6 shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)] space-y-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <div className="h-3.5 w-32 animate-pulse rounded bg-slate-200/80" />
              <div className="h-11 w-full animate-pulse rounded-xl bg-[#F5F6FB]" />
            </div>
          ))}
          <div className="flex justify-end gap-3 pt-2">
            <div className="h-10 w-24 animate-pulse rounded-xl bg-slate-100" />
            <div className="h-10 w-36 animate-pulse rounded-xl bg-indigo-100/80" />
          </div>
        </div>
      </div>
    </PageContainer>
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
        <div className="h-8 w-24 animate-pulse rounded-full bg-indigo-50" />
      </div>
      <div className="flex-1 rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-4 shadow-sm flex items-center justify-center">
        <div className="h-16 w-16 animate-pulse rounded-full bg-indigo-100/80" />
      </div>
      <div className="mx-auto flex items-center gap-3 rounded-full border border-[#1E1B4B]/[0.08] bg-white px-5 py-3 shadow-sm">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-10 w-10 animate-pulse rounded-full bg-slate-100" />
        ))}
      </div>
    </div>
  );
}
