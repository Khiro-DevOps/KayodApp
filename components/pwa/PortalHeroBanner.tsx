import type { ReactNode } from "react";

interface PortalHeroBannerProps {
  eyebrow?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  avatar?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}

/**
 * Unified Midnight Indigo (#1E1B4B) hero banner:
 * - Mobile (< lg): Flush full-bleed top canopy connected seamlessly to the #1E1B4B header (rounded-b-[28px]).
 * - Desktop (lg:): Padded floating card (rounded-[24px]) with ambient indigo glow.
 */
export function PortalHeroBanner({
  eyebrow,
  title,
  subtitle,
  avatar,
  badge,
  actions,
  children,
  className = "",
}: PortalHeroBannerProps) {
  return (
    <section
      className={`relative overflow-hidden bg-[#1E1B4B] text-white -mx-4 -mt-px rounded-none rounded-b-[28px] border-0 ring-0 shadow-none lg:mx-0 lg:mt-0 lg:rounded-[24px] lg:border lg:border-white/10 lg:ring-1 lg:ring-white/10 lg:shadow-[0_20px_44px_-12px_rgba(30,27,75,0.28)] p-5 sm:p-7 ${className}`}
    >

      <div className="relative z-10 space-y-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 items-center gap-4">
            {avatar ? <div className="shrink-0">{avatar}</div> : null}
            <div className="min-w-0">
              {eyebrow ? (
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-indigo-200/80">
                  {eyebrow}
                </p>
              ) : null}
              <h1 className="truncate text-2xl font-bold tracking-tight text-white sm:text-3xl">
                {title}
              </h1>
              {subtitle ? (
                <div className="mt-1 text-sm text-white/75">{subtitle}</div>
              ) : null}
            </div>
          </div>

          {(badge || actions) ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              {badge}
              {actions}
            </div>
          ) : null}
        </div>

        {children ? <div>{children}</div> : null}
      </div>
    </section>
  );
}

interface PortalHeroStatTileProps {
  label: string;
  value: ReactNode;
  sublabel?: ReactNode;
  icon?: ReactNode;
  className?: string;
}

export function PortalHeroStatTile({
  label,
  value,
  sublabel,
  icon,
  className = "",
}: PortalHeroStatTileProps) {
  return (
    <div
      className={`rounded-2xl bg-white/[0.08] border border-white/12 p-4 backdrop-blur-md text-white flex flex-col justify-between ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-indigo-200/80">{label}</p>
        {icon ? (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white">
            {icon}
          </span>
        ) : null}
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <p className="text-xl font-bold tracking-tight text-white sm:text-2xl truncate">
          {value}
        </p>
        {sublabel ? (
          <span className="text-[11px] font-medium text-indigo-200/80 shrink-0">
            {sublabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}
