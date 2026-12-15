"use client";

import { useState, useTransition } from "react";
import { Banknote, Check, Copy, Link2, Loader2, Trash2, UserPlus } from "lucide-react";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";
import {
  generateHrInviteAction,
  revokeHrInviteAction,
  type HrInvitePayFrequency,
  type PendingTenantInvite,
} from "@/app/(hr)/hr/profile/invite-actions";
import {
  HR_DEFAULT_DEPARTMENT_NAME,
  HR_DEFAULT_POSITION_TITLES,
  HR_ROLE_DESCRIPTIONS,
  HR_ROLE_LABELS,
  HR_SUB_ROLES,
  isHrSubRole,
  type HrSubRole,
} from "@/lib/rbac/permissions";

type TeamHrInvitesCardProps = {
  initialInvites: PendingTenantInvite[];
};

const PAY_FREQUENCY_OPTIONS: Array<{ value: HrInvitePayFrequency; label: string }> = [
  { value: "monthly", label: "Monthly" },
  { value: "semi_monthly", label: "Semi-Monthly" },
];

function formatPhpCurrency(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  const hasCents = Math.round(num * 100) % 100 !== 0;
  return `₱${num.toLocaleString("en-PH", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

function formatPayFrequencyLabel(freq: string | null | undefined): string {
  return freq === "monthly" ? "Monthly" : "Semi-Monthly";
}

export default function TeamHrInvitesCard({ initialInvites }: TeamHrInvitesCardProps) {
  const [invites, setInvites] = useState<PendingTenantInvite[]>(initialInvites);
  const [emailInput, setEmailInput] = useState("");
  const [selectedRole, setSelectedRole] = useState<HrSubRole>("hr_generalist");
  const [monthlyBaseSalary, setMonthlyBaseSalary] = useState("");
  const [monthlyAllowance, setMonthlyAllowance] = useState("0");
  const [perfectAttendanceIncentive, setPerfectAttendanceIncentive] = useState("0");
  const [payFrequency, setPayFrequency] = useState<HrInvitePayFrequency>("semi_monthly");
  const [generatedLink, setGeneratedLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [revokingId, setRevokingId] = useState<string | null>(null);

  function buildFullInviteUrl(invitePath: string): string {
    if (typeof window === "undefined") {
      return invitePath;
    }
    return `${window.location.origin}${invitePath}`;
  }

  function handleGenerate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setGeneratedLink(null);
    setCopied(false);

    const targetEmail = emailInput.trim().toLowerCase();
    if (!targetEmail) {
      setError("Please enter a work email address.");
      return;
    }

    const parsedBaseSalary = Number(monthlyBaseSalary);
    if (!monthlyBaseSalary.trim() || !Number.isFinite(parsedBaseSalary) || parsedBaseSalary <= 0) {
      setError("Monthly Base Salary is required and must be greater than ₱0.");
      return;
    }

    const parsedAllowance =
      monthlyAllowance.trim() === "" ? 0 : Number(monthlyAllowance);
    if (!Number.isFinite(parsedAllowance) || parsedAllowance < 0) {
      setError("Monthly Allowance must be ₱0 or greater.");
      return;
    }

    const parsedIncentive =
      perfectAttendanceIncentive.trim() === ""
        ? 0
        : Number(perfectAttendanceIncentive);
    if (!Number.isFinite(parsedIncentive) || parsedIncentive < 0) {
      setError("Perfect Attendance Incentive must be ₱0 or greater.");
      return;
    }

    startTransition(async () => {
      const res = await generateHrInviteAction(targetEmail, selectedRole, {
        monthly_base_salary: parsedBaseSalary,
        monthly_allowance: parsedAllowance,
        perfect_attendance_incentive: parsedIncentive,
        pay_frequency: payFrequency,
      });
      if (!res.success || !res.invitePath || !res.invite) {
        setError(res.error || "Failed to generate invite link.");
        return;
      }

      const fullUrl = buildFullInviteUrl(res.invitePath);
      setGeneratedLink(fullUrl);
      setEmailInput("");
      setSelectedRole("hr_generalist");
      setMonthlyBaseSalary("");
      setMonthlyAllowance("0");
      setPerfectAttendanceIncentive("0");
      setPayFrequency("semi_monthly");
      setInvites((prev) => {
        const filtered = prev.filter((item) => item.id !== res.invite!.id);
        return [res.invite!, ...filtered];
      });
    });
  }

  async function handleCopy() {
    if (!generatedLink) return;
    try {
      await navigator.clipboard.writeText(generatedLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  function handleRevoke(inviteId: string) {
    setError(null);
    setRevokingId(inviteId);
    startTransition(async () => {
      const res = await revokeHrInviteAction(inviteId);
      setRevokingId(null);
      if (!res.success) {
        setError(res.error || "Failed to revoke invite.");
        return;
      }
      setInvites((prev) => prev.filter((item) => item.id !== inviteId));
    });
  }

  return (
    <WorkspaceCard variant="glass" className="space-y-4 p-6">
      <div className="flex items-start justify-between gap-4 border-b border-[#1E1B4B]/[0.08] pb-4">
        <div className="flex items-center gap-3">
          <WorkspaceIconBadge tone="violet">
            <UserPlus className="h-4 w-4" />
          </WorkspaceIconBadge>
          <div>
            <h2 className="text-base font-bold text-[#1E1B4B]">Team &amp; HR Invites</h2>
            <p className="text-xs text-[#5B5896]">
              Invite another HR Manager to your company workspace. Links expire in 7 days and are shown only once.
            </p>
          </div>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      ) : null}

      <form onSubmit={handleGenerate} className="space-y-3.5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <input
            type="email"
            required
            aria-label="Colleague work email"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            placeholder="colleague@company.com"
            className="flex-1 rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3.5 py-2.5 text-sm text-[#1E1B4B] outline-none focus:border-[#1E1B4B] focus:bg-white"
          />
          <WorkspaceSelect
            ariaLabel="Workspace Role"
            value={selectedRole}
            onChange={(val) => setSelectedRole(val as HrSubRole)}
            options={HR_SUB_ROLES.map((roleKey) => ({
              value: roleKey,
              label: HR_ROLE_LABELS[roleKey],
              description: HR_ROLE_DESCRIPTIONS[roleKey],
            }))}
            className="sm:w-56 shrink-0"
          />
        </div>

        <div className="space-y-1 text-xs text-text-muted">
          <p>
            <span className="font-semibold text-text-main">
              {HR_ROLE_LABELS[selectedRole]}:
            </span>{" "}
            {HR_ROLE_DESCRIPTIONS[selectedRole]}
          </p>
          <p className="text-[11px] text-[#5B5896]">
            Auto-provisioned employee profile:{" "}
            <span className="font-semibold text-[#1E1B4B]">
              {HR_DEFAULT_POSITION_TITLES[selectedRole]}
            </span>{" "}
            &bull; {HR_DEFAULT_DEPARTMENT_NAME} Department (reports to you)
          </p>
        </div>

        {/* Compact Per-Invite Compensation Section */}
        <div className="space-y-3 rounded-xl border border-[#1E1B4B]/10 bg-[#F8F9FC] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Banknote className="h-3.5 w-3.5 text-[#1E1B4B]" />
              <span className="text-xs font-bold uppercase tracking-wider text-[#1E1B4B]">
                Compensation
              </span>
            </div>
            <span className="text-[11px] text-[#5B5896]">
              Applied automatically to payroll upon invite acceptance
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <label
                htmlFor="invite_monthly_base_salary"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]"
              >
                Monthly Base Salary (₱) *
              </label>
              <input
                id="invite_monthly_base_salary"
                name="monthly_base_salary"
                type="number"
                min="0.01"
                step="0.01"
                required
                disabled={isPending}
                value={monthlyBaseSalary}
                onChange={(e) => setMonthlyBaseSalary(e.target.value)}
                placeholder="e.g. 35000"
                className="w-full rounded-xl border border-[#1E1B4B]/12 bg-white px-3 py-2 text-sm font-semibold text-[#1E1B4B] outline-none focus:border-[#1E1B4B] disabled:opacity-60"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="invite_monthly_allowance"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]"
              >
                Monthly Allowance (₱)
              </label>
              <input
                id="invite_monthly_allowance"
                name="monthly_allowance"
                type="number"
                min="0"
                step="0.01"
                disabled={isPending}
                value={monthlyAllowance}
                onChange={(e) => setMonthlyAllowance(e.target.value)}
                placeholder="0"
                className="w-full rounded-xl border border-[#1E1B4B]/12 bg-white px-3 py-2 text-sm font-semibold text-[#1E1B4B] outline-none focus:border-[#1E1B4B] disabled:opacity-60"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="invite_perfect_attendance_incentive"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]"
              >
                Perfect Attendance Incentive (₱)
              </label>
              <input
                id="invite_perfect_attendance_incentive"
                name="perfect_attendance_incentive"
                type="number"
                min="0"
                step="0.01"
                disabled={isPending}
                value={perfectAttendanceIncentive}
                onChange={(e) => setPerfectAttendanceIncentive(e.target.value)}
                placeholder="0"
                className="w-full rounded-xl border border-[#1E1B4B]/12 bg-white px-3 py-2 text-sm font-semibold text-[#1E1B4B] outline-none focus:border-[#1E1B4B] disabled:opacity-60"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="invite_pay_frequency"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]"
              >
                Pay Frequency
              </label>
              <WorkspaceSelect
                id="invite_pay_frequency"
                name="pay_frequency"
                disabled={isPending}
                value={payFrequency}
                onChange={(val) => setPayFrequency(val as HrInvitePayFrequency)}
                options={PAY_FREQUENCY_OPTIONS}
                triggerClassName="min-h-[38px] py-2 text-sm bg-white"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex h-[42px] items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-xl bg-[#1E1B4B] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#1E1B4B]/90 disabled:opacity-60"
          >
            {isPending && !revokingId ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Generating...</span>
              </>
            ) : (
              <>
                <Link2 className="h-4 w-4" />
                <span>Generate Invite Link</span>
              </>
            )}
          </button>
        </div>
      </form>

      {generatedLink ? (
        <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
          <p className="text-xs font-semibold text-emerald-900">
            One-time invite link generated — copy and share it now:
          </p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={generatedLink}
              className="flex-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Link</span>
                </>
              )}
            </button>
          </div>
        </div>
      ) : null}

      <div className="space-y-2 pt-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#5B5896]">
          Pending Invites ({invites.length})
        </p>
        {invites.length === 0 ? (
          <WorkspaceCard variant="inset" className="border-dashed px-3 py-4 text-center text-xs text-[#5B5896]">
            No pending HR invites.
          </WorkspaceCard>
        ) : (
          <WorkspaceCard variant="inset" className="divide-y divide-[#1E1B4B]/[0.06] overflow-hidden">
            {invites.map((inv) => {
              const roleKey: HrSubRole = isHrSubRole(inv.invited_hr_role)
                ? inv.invited_hr_role
                : "hr_generalist";
              const baseSalary = Number(inv.monthly_base_salary ?? 0);
              const allowance = Number(inv.monthly_allowance ?? 0);
              const incentive = Number(inv.perfect_attendance_incentive ?? 0);
              const freqLabel = formatPayFrequencyLabel(inv.pay_frequency);

              return (
                <div
                  key={inv.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate font-semibold text-[#1E1B4B]">
                        {inv.invited_email}
                      </p>
                      <span className="inline-flex items-center rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E1B4B]">
                        {HR_ROLE_LABELS[roleKey]}
                      </span>
                      <span className="inline-flex items-center rounded-full border border-[#1E1B4B]/10 bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#5B5896]">
                        {freqLabel}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-[#1E1B4B]/85">
                      Base:{" "}
                      <span className="font-semibold text-[#1E1B4B]">
                        {baseSalary > 0 ? `${formatPhpCurrency(baseSalary)}/mo` : "Not set"}
                      </span>
                      {" "}&bull; Allowance: {formatPhpCurrency(allowance)}
                      {" "}&bull; Attendance Incentive: {formatPhpCurrency(incentive)}
                    </p>
                    <p className="text-[11px] text-[#5B5896]">
                      Expires {new Date(inv.expires_at).toLocaleDateString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRevoke(inv.id)}
                    disabled={isPending && revokingId === inv.id}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Revoke</span>
                  </button>
                </div>
              );
            })}
          </WorkspaceCard>
        )}
      </div>
    </WorkspaceCard>
  );
}
