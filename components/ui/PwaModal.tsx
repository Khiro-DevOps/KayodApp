"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface PwaModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  headerIcon?: ReactNode;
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
 * - Mobile (< 640px): Native bottom sheet (`items-end`, `w-full`, `rounded-t-2xl`, drag handle, `max-h-[90dvh]`)
 * - Desktop (>= 640px): Centered dialog (`sm:items-center`, `sm:max-w-lg`, `sm:rounded-2xl`, `sm:max-h-[85dvh]`)
 * - 3-zone sticky layout: sticky header, scrollable body, sticky safe-area footer
 * - Locks body scroll and supports Escape-to-close while open
 */
export function PwaModal({
  open,
  onClose,
  title,
  subtitle,
  headerIcon,
  children,
  footer,
  maxWidthClass = "sm:max-w-lg",
  bodyClassName = "",
  closeDisabled = false,
  closeAriaLabel = "Close modal",
}: PwaModalProps) {
  const [mounted, setMounted] = useState(false);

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

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={() => {
        if (!closeDisabled) onClose();
      }}
    >
      <div
        className={`flex w-full ${maxWidthClass} max-h-[90dvh] sm:max-h-[85dvh] flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-[#1E1B4B]/10 bg-white text-slate-900 shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile bottom-sheet drag handle */}
        <div
          aria-hidden="true"
          className="mx-auto mt-2.5 mb-1 h-1 w-10 shrink-0 rounded-full bg-slate-300 sm:hidden"
        />

        {/* Sticky Header */}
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

        {/* Scrollable Body */}
        <div
          className={`min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 ${bodyClassName}`.trim()}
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
