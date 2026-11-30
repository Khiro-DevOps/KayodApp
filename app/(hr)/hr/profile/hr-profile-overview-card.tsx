"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { logout } from "@/app/(auth)/actions";

interface HrProfileOverviewCardProps {
  displayName: string;
  displayEmail: string;
  displayPhone: string;
  roleLabel: string;
  companyName: string;
  dateOfBirth: string | null;
  age: string;
  address: string | null;
  city: string | null;
  country: string | null;
}

export default function HrProfileOverviewCard({
  displayName,
  displayEmail,
  displayPhone,
  roleLabel,
  companyName,
  dateOfBirth,
  age,
  address,
  city,
  country,
}: HrProfileOverviewCardProps) {
  const router = useRouter();

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => router.push("/hr/profile/details")}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          router.push("/hr/profile/details");
        }
      }}
      className="group cursor-pointer space-y-5 rounded-2xl border border-border bg-card-bg p-6 shadow-sm transition-all hover:border-[#1C1A4E]/40 hover:shadow-md"
    >
      {/* Top Identity Row + Log Out */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4 min-w-0">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#1C1A4E] text-white font-bold text-xl shadow-xs">
            {displayName.charAt(0).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-lg text-text-main truncate">{displayName}</p>
            <p className="text-sm text-text-muted truncate">{displayEmail}</p>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-[#1C1A4E] capitalize">
                {roleLabel}
              </span>
              <span className="text-xs text-text-muted">• {companyName}</span>
            </div>
          </div>
        </div>

        <div
          className="flex items-center gap-3 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <form action={logout}>
            <button
              type="submit"
              className="rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 transition-colors"
            >
              Log Out
            </button>
          </form>
        </div>
      </div>

      {/* Personal & Contact Details Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-border">
        <div className="rounded-xl bg-surface-bg border border-border/50 p-3">
          <p className="text-[11px] uppercase tracking-wider text-text-muted">Contact Phone</p>
          <p className="text-sm font-medium text-text-main mt-0.5">{displayPhone}</p>
        </div>
        <div className="rounded-xl bg-surface-bg border border-border/50 p-3">
          <p className="text-[11px] uppercase tracking-wider text-text-muted">Birthdate / Age</p>
          <p className="text-sm font-medium text-text-main mt-0.5">
            {dateOfBirth || "Not set"} {age ? `(${age} yrs)` : ""}
          </p>
        </div>
        <div className="rounded-xl bg-surface-bg border border-border/50 p-3">
          <p className="text-[11px] uppercase tracking-wider text-text-muted">Address</p>
          <p className="text-sm font-medium text-text-main mt-0.5 truncate">
            {address || "Not set"}
          </p>
        </div>
        <div className="rounded-xl bg-surface-bg border border-border/50 p-3">
          <p className="text-[11px] uppercase tracking-wider text-text-muted">City / Country</p>
          <p className="text-sm font-medium text-text-main mt-0.5 truncate">
            {[city, country].filter(Boolean).join(", ") || "Philippines"}
          </p>
        </div>
      </div>

      {/* Edit Link Footer */}
      <div className="flex items-center justify-end border-t border-border/60 pt-3">
        <Link
          href="/hr/profile/details"
          onClick={(e) => e.stopPropagation()}
          className="text-xs font-bold text-[#1C1A4E] group-hover:underline"
        >
          Edit Personal &amp; Account Details →
        </Link>
      </div>
    </div>
  );
}
