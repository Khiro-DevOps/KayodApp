import React from "react";

export type KayodLogoVariant = "onLight" | "onDark" | "badge";
export type KayodLogoSize = "sm" | "md" | "lg";

export interface KayodLogoProps {
  variant?: KayodLogoVariant;
  size?: KayodLogoSize;
  showWordmark?: boolean;
  className?: string;
  markClassName?: string;
  wordmarkClassName?: string;
}

const SIZE_MAP: Record<
  KayodLogoSize,
  { box: string; badgePadding: string; text: string; gap: string }
> = {
  sm: {
    box: "h-7 w-7",
    badgePadding: "p-1 rounded-lg",
    text: "text-lg",
    gap: "gap-2",
  },
  md: {
    box: "h-8 w-8",
    badgePadding: "p-1 rounded-[10px]",
    text: "text-xl",
    gap: "gap-2.5",
  },
  lg: {
    box: "h-10 w-10",
    badgePadding: "p-1.5 rounded-xl",
    text: "text-2xl",
    gap: "gap-3",
  },
};

export function KayodLogo({
  variant = "onLight",
  size = "md",
  showWordmark = true,
  className = "",
  markClassName = "",
  wordmarkClassName = "",
}: KayodLogoProps) {
  const s = SIZE_MAP[size];
  const src =
    variant === "onDark"
      ? "/images/kayod-logo-white.png"
      : "/images/kayod-logo.png";

  const wordmarkColor =
    variant === "onLight" ? "text-[#1E1B4B]" : "text-white";

  return (
    <span
      aria-label={!showWordmark ? "Kayod" : undefined}
      className={`inline-flex shrink-0 items-center ${s.gap} font-[family-name:var(--font-poppins)] font-bold tracking-tight ${className}`}
    >
      <span
        className={`inline-flex shrink-0 items-center justify-center ${s.box} ${
          variant === "badge" ? `bg-white shadow-xs ${s.badgePadding}` : ""
        } ${markClassName}`}
      >
        <img
          src={src}
          alt="Kayod"
          className="h-full w-full object-contain select-none"
          draggable={false}
        />
      </span>
      {showWordmark ? (
        <span className={`${s.text} leading-none ${wordmarkColor} ${wordmarkClassName}`}>
          Kayod
        </span>
      ) : null}
    </span>
  );
}

export default KayodLogo;
