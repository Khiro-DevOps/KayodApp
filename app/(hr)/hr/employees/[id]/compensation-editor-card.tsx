"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Banknote } from "lucide-react";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";
import { updateEmployeeCompensationAction } from "./employee-compensation-actions";

interface CompensationEditorCardProps {
  employeeId: string;
  initialBaseSalary: number;
  initialMonthlyAllowance?: number;
  initialAttendanceIncentive?: number;
  initialPayFrequency: string;
  currency?: string;
  isOwnRecord?: boolean;
  isWorkspaceOwner?: boolean;
}

export default function CompensationEditorCard({
  employeeId,
  initialBaseSalary,
  initialMonthlyAllowance = 0,
  initialAttendanceIncentive = 0,
  initialPayFrequency,
  currency = "PHP",
  isOwnRecord = false,
  isWorkspaceOwner = false,
}: CompensationEditorCardProps) {
  const router = useRouter();
  const isSelfEditBlocked = isOwnRecord && !isWorkspaceOwner;
  const isOwnerSelfEdit = isOwnRecord && isWorkspaceOwner;
  const [baseSalary, setBaseSalary] = useState<string>(
    String(initialBaseSalary > 0 ? initialBaseSalary : 35000)
  );
  const [monthlyAllowance, setMonthlyAllowance] = useState<string>(
    String(initialMonthlyAllowance > 0 ? initialMonthlyAllowance : 0)
  );
  const [attendanceIncentive, setAttendanceIncentive] = useState<string>(
    String(initialAttendanceIncentive > 0 ? initialAttendanceIncentive : 0)
  );
  const [payFrequency, setPayFrequency] = useState<string>(
    initialPayFrequency === "semi_monthly" ? "semi_monthly" : "monthly"
  );
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSelfEditBlocked) return;
    setSavedNotice(null);
    setErrorNotice(null);
    const formData = new FormData();
    formData.set("employee_id", employeeId);
    formData.set("base_salary", baseSalary);
    formData.set("monthly_allowance", monthlyAllowance);
    formData.set("attendance_incentive", attendanceIncentive);
    formData.set("pay_frequency", payFrequency);

    startTransition(async () => {
      const res = await updateEmployeeCompensationAction(formData);
      if (!res.ok) {
        const errText = res.error || "Failed to update compensation";
        setErrorNotice(errText);
        toast.error(errText);
        return;
      }
      const formattedSalary = Number(baseSalary).toLocaleString("en-PH", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      const formattedAllowance = (Number(monthlyAllowance) || 0).toLocaleString("en-PH", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      const formattedIncentive = (Number(attendanceIncentive) || 0).toLocaleString("en-PH", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      const freqLabel = payFrequency === "semi_monthly" ? "semi_monthly" : "monthly";
      const summary = `Saved: ₱${formattedSalary} (${freqLabel}) | Allowance: ₱${formattedAllowance} | Attendance Incentive: ₱${formattedIncentive}`;
      const message = res.warning ? `${summary} — ${res.warning}` : summary;
      toast.success(message);
      setSavedNotice(message);
      router.refresh();
    });
  };

  return (
    <WorkspaceCard variant="glass" className="p-6 space-y-5">
      <div className="flex flex-col gap-3 border-b border-[#1E1B4B]/[0.08] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <WorkspaceIconBadge tone="emerald">
            <Banknote className="h-4 w-4" />
          </WorkspaceIconBadge>
          <div>
            <h2 className="text-base font-bold text-[#1E1B4B]">
              Compensation &amp; Pay Frequency
            </h2>
            <p className="text-xs text-[#5B5896]">
              Configure monthly base salary and payroll release cadence for this employee.
            </p>
          </div>
        </div>
        <span className="inline-flex w-fit items-center rounded-full border border-[#1E1B4B]/10 bg-[#F8F9FC] px-3 py-1 text-[11px] font-semibold text-[#1E1B4B]">
          {currency}
        </span>
      </div>

      {isSelfEditBlocked ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs font-medium text-amber-900">
          Self-service guardrail: you cannot edit your own compensation or salary. Another authorized HR Admin must apply changes.
        </div>
      ) : null}

      {isOwnerSelfEdit ? (
        <div
          role="note"
          className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs font-medium text-amber-900"
        >
          You are editing your own compensation as Workspace Owner. Changes are logged for audit.
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="base_salary"
              className="block text-xs font-semibold uppercase tracking-wider text-[#5d5a75] mb-1.5"
            >
              Monthly Base Salary (₱)
            </label>
            <input
              id="base_salary"
              name="base_salary"
              type="number"
              min={0}
              step="0.01"
              required
              disabled={isSelfEditBlocked || isPending}
              value={baseSalary}
              onChange={(e) => setBaseSalary(e.target.value)}
              className="w-full rounded-xl border border-[#e6e4f0] bg-[#f7f6fc] px-3.5 py-2.5 text-sm font-semibold text-[#171542] outline-none focus:border-[#2d2b68] focus:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>

          <div>
            <label
              htmlFor="monthly_allowance"
              className="block text-xs font-semibold uppercase tracking-wider text-[#5d5a75] mb-1.5"
            >
              Monthly Allowance (₱)
            </label>
            <input
              id="monthly_allowance"
              name="monthly_allowance"
              type="number"
              min={0}
              step="0.01"
              disabled={isSelfEditBlocked || isPending}
              value={monthlyAllowance}
              onChange={(e) => setMonthlyAllowance(e.target.value)}
              className="w-full rounded-xl border border-[#e6e4f0] bg-[#f7f6fc] px-3.5 py-2.5 text-sm font-semibold text-[#171542] outline-none focus:border-[#2d2b68] focus:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>

          <div>
            <label
              htmlFor="attendance_incentive"
              className="block text-xs font-semibold uppercase tracking-wider text-[#5d5a75] mb-1.5"
            >
              Perfect Attendance Incentive (₱)
            </label>
            <input
              id="attendance_incentive"
              name="attendance_incentive"
              type="number"
              min={0}
              step="0.01"
              disabled={isSelfEditBlocked || isPending}
              value={attendanceIncentive}
              onChange={(e) => setAttendanceIncentive(e.target.value)}
              className="w-full rounded-xl border border-[#e6e4f0] bg-[#f7f6fc] px-3.5 py-2.5 text-sm font-semibold text-[#171542] outline-none focus:border-[#2d2b68] focus:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>

          <div>
            <label
              htmlFor="pay_frequency"
              className="block text-xs font-semibold uppercase tracking-wider text-[#5d5a75] mb-1.5"
            >
              Pay Frequency
            </label>
            <WorkspaceSelect
              id="pay_frequency"
              name="pay_frequency"
              disabled={isSelfEditBlocked || isPending}
              value={payFrequency}
              onChange={setPayFrequency}
              options={[
                { value: "monthly", label: "Monthly" },
                { value: "semi_monthly", label: "Semi-Monthly" },
              ]}
            />
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={isSelfEditBlocked || isPending}
            className="whitespace-nowrap shrink-0 rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E1B4B]/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isPending ? "Saving..." : "Save Compensation"}
          </button>
        </div>
      </form>

      {errorNotice && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800"
        >
          {errorNotice}
        </div>
      )}

      {savedNotice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800"
        >
          {savedNotice}
        </div>
      )}
    </WorkspaceCard>
  );
}
