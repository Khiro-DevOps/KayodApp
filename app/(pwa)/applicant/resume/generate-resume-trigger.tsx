"use client";

import { FilePlus2 } from "lucide-react";

export default function GenerateResumeTrigger({ onClick }: { onClick?: () => void }) {
  const triggerGeneration = () => {
    onClick?.();
  };

  return (
    <button
      type="button"
      onClick={triggerGeneration}
      className="inline-flex items-center gap-1.5 bg-white text-[#1E1B4B] hover:bg-slate-100 font-semibold text-xs sm:text-sm px-3.5 py-2 rounded-xl shadow-sm whitespace-nowrap transition-colors cursor-pointer"
    >
      <FilePlus2 className="h-4 w-4 shrink-0" />
      <span>Build my resume</span>
    </button>
  );
}
