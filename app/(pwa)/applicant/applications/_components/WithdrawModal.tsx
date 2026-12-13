"use client";

import { useState, useTransition } from "react";
import { AlertCircle } from "lucide-react";
import { withdrawApplication } from "@/app/actions/applications";
import { PwaModal } from "@/components/ui/PwaModal";
import { toast } from "sonner";

interface WithdrawModalProps {
  isOpen: boolean;
  onClose: () => void;
  applicationId: string;
  jobTitle: string;
}

export function WithdrawModal({
  isOpen,
  onClose,
  applicationId,
  jobTitle,
}: WithdrawModalProps) {
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleConfirm = () => {
    setErrorMsg(null);
    startTransition(async () => {
      const res = await withdrawApplication(applicationId);
      if (res.success) {
        toast.success("Application withdrawn successfully.");
        onClose();
      } else {
        const msg = res.error || "Failed to withdraw application.";
        setErrorMsg(msg);
        toast.error(msg);
      }
    });
  };

  return (
    <PwaModal
      open={isOpen}
      onClose={onClose}
      variant="card"
      closeDisabled={isPending}
      title="Withdraw Application"
      subtitle={jobTitle}
      headerIcon={<AlertCircle className="h-7 w-7" />}
      footer={
        <>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isPending}
            className="w-full py-2.5 rounded-xl bg-[#1E1B4B] text-white text-sm font-semibold hover:bg-[#1E1B4B]/90 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {isPending ? "Withdrawing..." : "Confirm Withdrawal"}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            className="w-full py-2 text-xs font-medium text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </>
      }
    >
      <p>
        Withdrawing removes your profile from active consideration for this position. This action cannot be undone.
      </p>
      {errorMsg && (
        <div className="mt-3 rounded-xl bg-red-50 p-2.5 text-xs text-red-600 border border-red-200">
          {errorMsg}
        </div>
      )}
    </PwaModal>
  );
}
