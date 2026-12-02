"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { WorkspaceCard } from "@/components/hr/WorkspaceCard";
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
    <WorkspaceCard
      variant="glass"
      role="button"
      tabIndex={0}
      onClick={() => router.push("/hr/profile/details")}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          router.push("/hr/profile/details");
        }
      }}
      className="group cursor-pointer space-y-5 p-6 transition-all hover:border-[#1E1B4B]/25 hover:shadow-md"
    >
      {/* Top Identity Row + Log Out */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4 min-w-0">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#1E1B4B] text-white font-bold text-xl shadow-xs">
            {displayName.charAt(0).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-bold text-lg text-[#1E1B4B] truncate">{displayName}</p>
            <p className="text-sm text-[#5B5896] truncate">{displayEmail}</p>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <span className="rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-xs font-semibold text-[#1E1B4B] capitalize">
                {roleLabel}
              </span>
              <span className="text-xs text-[#5B5896]">&bull; {companyName}</span>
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
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 transition-colors"
            >
              Log Out
            </button>
          </form>
        </div>
      </div>

      {/* Personal & Contact Details Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-[#1E1B4B]/[0.08]">
        <WorkspaceCard variant="inset" className="p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">Contact Phone</p>
          <p className="text-sm font-semibold text-[#1E1B4B] mt-0.5">{displayPhone}</p>
        </WorkspaceCard>
        <WorkspaceCard variant="inset" className="p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">Birthdate / Age</p>
          <p className="text-sm font-semibold text-[#1E1B4B] mt-0.5">
            {dateOfBirth || "Not set"} {age ? `(${age} yrs)` : ""}
          </p>
        </WorkspaceCard>
        <WorkspaceCard variant="inset" className="p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">Address</p>
          <p className="text-sm font-semibold text-[#1E1B4B] mt-0.5 truncate">
            {address || "Not set"}
          </p>
        </WorkspaceCard>
        <WorkspaceCard variant="inset" className="p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#5B5896]">City / Country</p>
          <p className="text-sm font-semibold text-[#1E1B4B] mt-0.5 truncate">
            {[city, country].filter(Boolean).join(", ") || "Philippines"}
          </p>
        </WorkspaceCard>
      </div>

      {/* Edit Link Footer */}
      <div className="flex items-center justify-end border-t border-[#1E1B4B]/[0.06] pt-3">
        <Link
          href="/hr/profile/details"
          onClick={(e) => e.stopPropagation()}
          className="text-xs font-bold text-[#1E1B4B] group-hover:underline"
        >
          Edit Personal &amp; Account Details →
        </Link>
      </div>
    </WorkspaceCard>
  );
}
