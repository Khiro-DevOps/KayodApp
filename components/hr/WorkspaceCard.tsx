import type { HTMLAttributes, ReactNode } from "react";

export type WorkspaceCardVariant = "glass" | "inset" | "midnight";
export type WorkspaceIconTone = "indigo" | "amber" | "emerald" | "rose" | "violet";

export interface WorkspaceCardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: WorkspaceCardVariant;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<WorkspaceCardVariant, string> = {
  glass:
    "bg-white rounded-[24px] border border-[#1E1B4B]/[0.08] shadow-[0_12px_32px_-8px_rgba(30,27,75,0.06)]",
  inset:
    "bg-[#F8F9FC] rounded-[16px] border border-[#1E1B4B]/[0.06]",
  midnight:
    "bg-[#1E1B4B] text-white rounded-[24px] border border-white/10 shadow-[0_20px_44px_-12px_rgba(30,27,75,0.28)] relative overflow-hidden",
};

export function WorkspaceCard({
  variant = "glass",
  className = "",
  children,
  ...props
}: WorkspaceCardProps) {
  if (variant === "midnight") {
    return (
      <div className={`${VARIANT_CLASSES.midnight} ${className}`} {...props}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-indigo-500/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 -left-10 h-40 w-40 rounded-full bg-indigo-400/10 blur-3xl"
        />
        <div className="relative z-10 h-full">{children}</div>
      </div>
    );
  }

  return (
    <div className={`${VARIANT_CLASSES[variant]} ${className}`} {...props}>
      {children}
    </div>
  );
}

export interface WorkspaceIconBadgeProps {
  tone?: WorkspaceIconTone;
  children: ReactNode;
  className?: string;
}

const TONE_CLASSES: Record<WorkspaceIconTone, string> = {
  indigo: "bg-[#ECEAF9] text-[#1E1B4B]",
  amber: "bg-amber-50 text-amber-700 border border-amber-200/70",
  emerald: "bg-emerald-50 text-emerald-700 border border-emerald-200/70",
  rose: "bg-rose-50 text-rose-700 border border-rose-200/70",
  violet: "bg-violet-50 text-violet-700 border border-violet-200/70",
};

export function WorkspaceIconBadge({
  tone = "indigo",
  children,
  className = "",
}: WorkspaceIconBadgeProps) {
  return (
    <div
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </div>
  );
}
