import type { ReactNode } from "react";

export interface CardHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}

/**
 * Universal Card Header (Title Left, Action/Badge Right).
 * Guarantees `min-w-0 flex-1` on the left text block and `shrink-0` on the right
 * action/badge so headings never squish awkwardly on 360px mobile viewports.
 */
export function CardHeader({
  title,
  subtitle,
  badge,
  action,
  icon,
  className = "",
}: CardHeaderProps) {
  return (
    <div className={`flex items-start justify-between gap-3 min-w-0 ${className}`.trim()}>
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        {icon ? <div className="shrink-0">{icon}</div> : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#5B5896] leading-snug">
              {title}
            </h2>
            {badge ? <span className="shrink-0">{badge}</span> : null}
          </div>
          {subtitle ? (
            <div className="mt-0.5 text-xs text-slate-500 leading-snug break-words">
              {subtitle}
            </div>
          ) : null}
        </div>
      </div>

      {action ? <div className="shrink-0 flex items-center gap-2">{action}</div> : null}
    </div>
  );
}
