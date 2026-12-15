"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Download,
  FileCheck2,
  Laptop,
  Loader2,
  Sparkles,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import PageContainer from "@/components/ui/page-container";
import { PortalHeroBanner } from "@/components/pwa/PortalHeroBanner";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { confirmApplicantToEmployeeTransition } from "@/app/actions/offers";

interface ConfirmTransitionClientProps {
  offerId: string;
  applicationId: string;
  companyName: string;
  jobTitle: string;
  departmentName: string;
  workSetup: string;
  startDate: string | null;
  baseSalary: number;
  monthlyAllowance: number;
  attendanceIncentive: number;
  signedContractUrl: string | null;
  hrSignerName: string | null;
  alreadyOnboarded: boolean;
}

function formatPhp(amount: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatDisplayDate(iso: string | null): string {
  if (!iso) return "To be confirmed";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export default function ConfirmTransitionClient({
  offerId,
  applicationId,
  companyName,
  jobTitle,
  departmentName,
  workSetup,
  startDate,
  baseSalary,
  monthlyAllowance,
  attendanceIncentive,
  signedContractUrl,
  hrSignerName,
  alreadyOnboarded,
}: ConfirmTransitionClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const totalMonthly = baseSalary + monthlyAllowance + attendanceIncentive;

  const handleConfirm = () => {
    setErrorMsg(null);
    startTransition(async () => {
      const res = await confirmApplicantToEmployeeTransition(offerId);
      if (!res.success) {
        const message = res.error ?? "Could not activate Employee Portal.";
        setErrorMsg(message);
        toast.error(message);
        return;
      }

      toast.success("Employee Portal activated! Welcome aboard.");
      router.replace(res.redirectTo ?? "/employee/onboarding");
      router.refresh();
    });
  };

  if (alreadyOnboarded) {
    return (
      <PageContainer>
        <div className="w-full min-w-0 space-y-6 pb-8">
          <PortalHeroBanner
            eyebrow={`Onboarding Active · ${companyName}`}
            title="You're Already Onboarded"
            subtitle={`Your Employee Portal for ${jobTitle} at ${companyName} is already active.`}
            allowWrap
          />

          <WorkspaceCard variant="glass" className="p-6 sm:p-8 space-y-5">
            <div className="flex items-start gap-3">
              <WorkspaceIconBadge tone="emerald">
                <CheckCircle2 className="h-5 w-5" />
              </WorkspaceIconBadge>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-[#1E1B4B]">
                  Employee Transition Completed
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  You have already confirmed your contract and activated your Employee Portal. You can continue your onboarding checklist or download your dual-signed contract anytime.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/employee/onboarding"
                className="inline-flex items-center gap-2 rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs sm:text-sm font-semibold text-white transition-colors hover:bg-[#2a2666]"
              >
                <span>Open Employee Portal</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              {signedContractUrl ? (
                <a
                  href={signedContractUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl border border-[#1E1B4B]/15 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#1E1B4B] transition-colors hover:bg-[#EDE9F9]/50"
                >
                  <Download className="h-4 w-4" />
                  <span>Download Signed Contract</span>
                </a>
              ) : null}
            </div>
          </WorkspaceCard>
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <div className="w-full min-w-0 space-y-6 pb-8">
        <PortalHeroBanner
          eyebrow={`Offer Countersigned · ${companyName}`}
          title={`Welcome to ${companyName}!`}
          subtitle={
            hrSignerName
              ? `${hrSignerName} has countersigned your employment contract for ${jobTitle}. Review your offer summary and confirm to activate your Employee Portal.`
              : `HR has countersigned your employment contract for ${jobTitle}. Review your offer summary and confirm to activate your Employee Portal.`
          }
          allowWrap
          badge={
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/20 px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider text-emerald-100">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Dual-Signed &amp; Ready</span>
            </span>
          }
        />

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)] items-start">
          {/* Left: Offer & Role Summary */}
          <WorkspaceCard variant="glass" className="p-5 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#1E1B4B]/[0.07] pb-4">
              <div className="flex items-center gap-3">
                <WorkspaceIconBadge tone="indigo">
                  <FileCheck2 className="h-5 w-5" />
                </WorkspaceIconBadge>
                <div>
                  <h2 className="text-base font-bold text-[#1E1B4B]">
                    Confirmed Employment Summary
                  </h2>
                  <p className="text-xs text-slate-500">
                    Your role and compensation details from the dual-signed contract
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-[#1E1B4B]/[0.07] bg-[#F8F9FC] p-4">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <Building2 className="h-3.5 w-3.5 text-[#1E1B4B]" />
                  <span>Company &amp; Department</span>
                </p>
                <p className="mt-1.5 text-sm font-bold text-[#1E1B4B]">{companyName}</p>
                <p className="mt-0.5 text-xs text-slate-600">{departmentName}</p>
              </div>

              <div className="rounded-2xl border border-[#1E1B4B]/[0.07] bg-[#F8F9FC] p-4">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <Laptop className="h-3.5 w-3.5 text-[#1E1B4B]" />
                  <span>Position &amp; Work Setup</span>
                </p>
                <p className="mt-1.5 text-sm font-bold text-[#1E1B4B]">{jobTitle}</p>
                <p className="mt-0.5 text-xs capitalize text-slate-600">{workSetup}</p>
              </div>

              <div className="rounded-2xl border border-[#1E1B4B]/[0.07] bg-[#F8F9FC] p-4">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <CalendarDays className="h-3.5 w-3.5 text-[#1E1B4B]" />
                  <span>Target Start Date</span>
                </p>
                <p className="mt-1.5 text-sm font-bold text-[#1E1B4B]">
                  {formatDisplayDate(startDate)}
                </p>
              </div>

              <div className="rounded-2xl border border-[#1E1B4B]/[0.07] bg-[#F8F9FC] p-4">
                <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  <Wallet className="h-3.5 w-3.5 text-[#1E1B4B]" />
                  <span>Monthly Compensation</span>
                </p>
                <p className="mt-1.5 text-sm font-bold text-[#1E1B4B]">
                  {formatPhp(totalMonthly)} / month
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Base {formatPhp(baseSalary)}
                  {monthlyAllowance > 0 ? ` + ${formatPhp(monthlyAllowance)} allowance` : ""}
                  {attendanceIncentive > 0 ? ` + ${formatPhp(attendanceIncentive)} incentive` : ""}
                </p>
              </div>
            </div>

            {signedContractUrl ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-100 bg-[#EDE9F9]/50 p-4">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#1E1B4B]">
                    Dual-Signed Employment Contract (PDF)
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    Signed by both you and {companyName}. Download a copy for your records.
                  </p>
                </div>
                <a
                  href={signedContractUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#1E1B4B]/15 bg-white px-3.5 py-2 text-xs font-semibold text-[#1E1B4B] transition-colors hover:bg-[#1E1B4B] hover:text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>View / Download PDF</span>
                </a>
              </div>
            ) : null}
          </WorkspaceCard>

          {/* Right: Activation CTA */}
          <WorkspaceCard variant="midnight" className="p-6 space-y-5">
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-indigo-200/80">
                Final Step
              </p>
              <h2 className="text-lg font-bold text-white">
                Activate Employee Portal
              </h2>
              <p className="text-xs leading-relaxed text-indigo-200/85">
                Confirming will transition your account to an active employee of{" "}
                <span className="font-semibold text-white">{companyName}</span>,
                provision your schedule and leave balances, and take you to your
                onboarding checklist.
              </p>
            </div>

            {errorMsg ? (
              <div className="rounded-xl border border-rose-400/40 bg-rose-500/20 px-3.5 py-2.5 text-xs text-rose-100">
                {errorMsg}
              </div>
            ) : null}

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={isPending}
                onClick={handleConfirm}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-bold text-[#1E1B4B] shadow-md transition-colors hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Activating Employee Portal...</span>
                  </>
                ) : (
                  <>
                    <span>Confirm &amp; Activate Employee Portal</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>

              <Link
                href={`/applicant/offer/${encodeURIComponent(applicationId)}`}
                className="inline-flex w-full items-center justify-center rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-indigo-100 transition-colors hover:bg-white/10"
              >
                Review Full 7-Section Contract
              </Link>
            </div>
          </WorkspaceCard>
        </div>
      </div>
    </PageContainer>
  );
}
