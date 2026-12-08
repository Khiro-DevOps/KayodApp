"use client";

import { useState } from "react";
import { Banknote } from "lucide-react";
import type { EmployeePayslip } from "@/lib/types";
import PayslipDetailModal from "./_components/PayslipDetailModal";
import { PortalHeroBanner, PortalHeroStatTile } from "@/components/pwa/PortalHeroBanner";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { Pagination, paginateItems, DEFAULT_PAGE_SIZE } from "@/components/ui/Pagination";

interface EmployeePayslipsClientProps {
  payslips: EmployeePayslip[];
  employeeName: string;
  employeeIdNumber: string;
  jobTitle: string;
  companyName?: string;
}

function formatPHP(amount: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatDateRange(startDateStr?: string, endDateStr?: string): string {
  if (!startDateStr || !endDateStr) return "N/A";
  const start = new Date(startDateStr).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
  });
  const end = new Date(endDateStr).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return `${start} – ${end}`;
}

function formatDate(dateStr?: string): string {
  if (!dateStr) return "N/A";
  return new Date(dateStr).toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function EmployeePayslipsClient({
  payslips,
  employeeName,
  employeeIdNumber,
  jobTitle,
  companyName,
}: EmployeePayslipsClientProps) {
  const [selectedPayslip, setSelectedPayslip] = useState<EmployeePayslip | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const latestPayslip = payslips.length > 0 ? payslips[0] : null;

  // Calculate YTD Net Pay Summary
  const ytdEarnings = payslips.reduce((sum, p) => sum + Number(p.net_pay || 0), 0);

  return (
    <div className="w-full min-w-0 flex flex-col space-y-6">
      <PortalHeroBanner
        title="My Payslips"
        subtitle="View your itemized paystubs, statutory contributions, and net earnings history."
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          <PortalHeroStatTile
            label="Latest Net Pay"
            value={latestPayslip ? formatPHP(Number(latestPayslip.net_pay)) : "₱0.00"}
            sublabel={latestPayslip ? formatDate(latestPayslip.pay_date) : "None yet"}
            className="col-span-2 sm:col-span-1"
          />
          <PortalHeroStatTile
            label="Published Payslips"
            value={payslips.length}
            sublabel={`YTD: ${formatPHP(ytdEarnings)}`}
          />
          <PortalHeroStatTile
            label="Pay Cadence"
            value="Semi-Monthly"
            sublabel="15th & 30th"
          />
        </div>
      </PortalHeroBanner>

      <div className="space-y-6 min-w-0">

      {payslips.length === 0 ? (
        /* Empty State */
        <div className="rounded-3xl border border-dashed border-[#e6e4f0] bg-white p-8 text-center shadow-xs">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#f7f6fc] text-[#1F195E]">
            <span className="material-symbols-outlined text-[32px]">payments</span>
          </div>
          <h3 className="mt-4 text-base font-bold text-[#171542]">No Payslips Issued Yet</h3>
          <p className="mt-1.5 text-xs text-[#5d5a75] leading-relaxed">
            Your itemized digital paystubs will appear here once payroll is processed by HR.
          </p>
        </div>
      ) : (
        <>
          {/* Featured Latest Net Pay Card */}
          <WorkspaceCard variant="glass" className="p-6">
            <div className="flex items-center justify-between border-b border-[#1E1B4B]/[0.08] pb-4">
              <div className="flex items-center gap-3">
                <WorkspaceIconBadge tone="indigo">
                  <Banknote className="h-5 w-5" />
                </WorkspaceIconBadge>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#5B5896]">
                  LATEST NET TAKE-HOME PAY
                </span>
              </div>
              {latestPayslip && (
                <span className="whitespace-nowrap shrink-0 inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-emerald-700 border border-emerald-200">
                  PUBLISHED
                </span>
              )}
            </div>

            <div className="mt-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-3xl sm:text-4xl font-black tracking-tight text-[#1E1B4B]">
                  {latestPayslip ? formatPHP(Number(latestPayslip.net_pay)) : "₱0.00"}
                </p>
                {latestPayslip && (
                  <p className="mt-1 text-xs text-[#5B5896] font-medium">
                    Pay Period: {formatDateRange(latestPayslip.payroll_period_start, latestPayslip.payroll_period_end)}
                  </p>
                )}
              </div>

              <div className="border-t sm:border-t-0 border-[#1E1B4B]/[0.08] pt-3 sm:pt-0 sm:text-right">
                <p className="text-[10px] uppercase font-semibold text-[#5B5896]">YTD Net Earnings</p>
                <p className="text-lg font-bold text-emerald-700">{formatPHP(ytdEarnings)}</p>
              </div>
            </div>

            {latestPayslip && (
              <div className="mt-5 border-t border-[#1E1B4B]/[0.08] pt-4">
                <button
                  type="button"
                  onClick={() => setSelectedPayslip(latestPayslip)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#2a2666] active:scale-[0.99] cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">receipt_long</span>
                  View &amp; Print Breakdown
                </button>
              </div>
            )}
          </WorkspaceCard>

          {/* Historical Payslips Responsive Grid */}
          <div className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#5d5a75]">
              Payslip History ({payslips.length})
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
              {paginateItems(payslips, currentPage, DEFAULT_PAGE_SIZE).map((slip) => (
                <div
                  key={slip.id}
                  className="flex flex-col justify-between gap-4 rounded-2xl border border-[#e6e4f0] bg-white p-4 sm:p-6 transition-all hover:border-[#cfcaf8] hover:shadow-xs"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="truncate text-sm font-bold text-[#171542]">
                        {formatDateRange(slip.payroll_period_start, slip.payroll_period_end)}
                      </p>
                      <p className="text-xs text-[#5d5a75]">
                        Pay Date: {formatDate(slip.pay_date)}
                      </p>
                    </div>
                    <span className="whitespace-nowrap shrink-0 inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-emerald-700">
                      Published
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-3 border-t border-[#f0eef7] pt-3">
                    <div>
                      <p className="text-[11px] font-medium text-[#5d5a75]">Net Pay</p>
                      <p className="text-lg font-extrabold text-[#171542]">
                        {formatPHP(Number(slip.net_pay))}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedPayslip(slip)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#f7f6fc] px-3.5 py-2 text-xs font-semibold text-[#1F195E] transition-colors hover:bg-[#e9e5ff]"
                    >
                      <span className="material-symbols-outlined text-[16px]">receipt_long</span>
                      <span>View &amp; Print Breakdown</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <Pagination
              currentPage={currentPage}
              totalItems={payslips.length}
              pageSize={DEFAULT_PAGE_SIZE}
              onPageChange={setCurrentPage}
              itemLabel="payslips"
            />
          </div>
        </>
      )}
      </div>

      {/* Payslip Detail Drawer / Modal */}
      {selectedPayslip && (
        <PayslipDetailModal
          payslip={selectedPayslip}
          employeeName={employeeName}
          employeeIdNumber={employeeIdNumber}
          jobTitle={jobTitle}
          companyName={companyName}
          onClose={() => setSelectedPayslip(null)}
        />
      )}
    </div>
  );
}
