"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export type PwaModalVariant = "sheet" | "card";
export type PwaModalSize = "sm" | "md" | "lg";

const SIZE_CLASSES: Record<PwaModalSize, string> = {
  sm: "max-w-sm",
  md: "max-w-xl",
  lg: "max-w-3xl lg:max-w-4xl",
};

export interface PwaModalProps {
  open: boolean;
  onClose: () => void;
  variant?: PwaModalVariant;
  size?: PwaModalSize;
  title?: ReactNode;
  subtitle?: ReactNode;
  headerIcon?: ReactNode;
  hideHeader?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  maxWidthClass?: string;
  bodyClassName?: string;
  closeDisabled?: boolean;
  closeAriaLabel?: string;
}

/**
 * Standardized PWA Modal:
 * - Rendered via `createPortal(..., document.body)` at `z-[70]` (strictly above top & bottom navbars)
 * - Centered floating card on both mobile & desktop (`flex items-center justify-center p-4 sm:p-6 md:p-8`, `rounded-3xl`)
 * - Size presets: `sm` (`max-w-sm`), `md` (`max-w-xl`), `lg` (`max-w-3xl lg:max-w-4xl`)
 * - Locks body scroll and supports Escape-to-close while open
 */
export function PwaModal({
  open,
  onClose,
  variant = "sheet",
  size,
  title,
  subtitle,
  headerIcon,
  hideHeader = false,
  children,
  footer,
  maxWidthClass,
  bodyClassName = "",
  closeDisabled = false,
  closeAriaLabel = "Close modal",
}: PwaModalProps) {
  const [mounted, setMounted] = useState(false);
  const resolvedSize: PwaModalSize = size ?? (variant === "card" ? "sm" : "md");
  const widthClass = maxWidthClass ?? SIZE_CLASSES[resolvedSize];

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !closeDisabled) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose, closeDisabled]);

  if (!open || !mounted) return null;

  if (variant === "card") {
    return createPortal(
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4 sm:p-6 md:p-8"
        onClick={() => {
          if (!closeDisabled) onClose();
        }}
      >
        <div
          className={`w-full ${widthClass} rounded-3xl overflow-hidden bg-white text-slate-900 shadow-2xl`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Midnight Indigo Top Hero Header Band */}
          <div className="bg-[#1E1B4B] px-6 pt-7 pb-6 flex flex-col items-center justify-center relative">
            <button
              type="button"
              disabled={closeDisabled}
              onClick={onClose}
              aria-label={closeAriaLabel}
              className="h-8 w-8 rounded-full bg-white/15 text-white hover:bg-white/25 flex items-center justify-center absolute top-3.5 right-3.5 transition-colors disabled:opacity-40 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
            {headerIcon ? (
              <div className="h-14 w-14 rounded-2xl bg-white/15 text-white flex items-center justify-center">
                {headerIcon}
              </div>
            ) : null}
          </div>

          {/* Clean Centered White Body */}
          <div className={`px-6 pt-5 pb-6 text-center ${bodyClassName}`.trim()}>
            {title ? (
              <h3 className="text-lg font-bold text-slate-900 leading-snug">
                {title}
              </h3>
            ) : null}
            {subtitle ? (
              <div className="mt-1 text-xs font-medium text-slate-400">
                {subtitle}
              </div>
            ) : null}
            {children ? (
              <div className="mt-2 text-sm text-slate-500 leading-relaxed">
                {children}
              </div>
            ) : null}
            {footer ? (
              <div className="mt-5 flex flex-col gap-2">
                {footer}
              </div>
            ) : null}
          </div>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4 sm:p-6 md:p-8"
      onClick={() => {
        if (!closeDisabled) onClose();
      }}
    >
      <div
        className={`flex w-full ${widthClass} max-h-[82dvh] sm:max-h-[88dvh] flex-col overflow-hidden rounded-3xl border border-[#1E1B4B]/10 bg-white text-slate-900 shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        {!hideHeader && (
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-6 sm:py-4">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              {headerIcon ? <div className="shrink-0">{headerIcon}</div> : null}
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-[#1E1B4B] leading-snug">
                  {title}
                </h3>
                {subtitle ? (
                  <div className="mt-0.5 text-xs text-slate-500 leading-relaxed">
                    {subtitle}
                  </div>
                ) : null}
              </div>
            </div>
            <button
              type="button"
              disabled={closeDisabled}
              onClick={onClose}
              aria-label={closeAriaLabel}
              className="shrink-0 rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>
        )}

        {/* Scrollable Body */}
        <div
          className={
            hideHeader
              ? `min-h-0 flex-1 flex flex-col overflow-hidden ${bodyClassName}`.trim()
              : `min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 ${bodyClassName}`.trim()
          }
        >
          {children}
        </div>

        {/* Sticky Footer */}
        {footer ? (
          <div className="shrink-0 border-t border-slate-100 bg-white px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
