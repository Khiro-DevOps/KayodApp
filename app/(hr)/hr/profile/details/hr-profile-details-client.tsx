"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { UserCog } from "lucide-react";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import type { Profile } from "@/lib/types";

function calculateAgeFromBirthdate(value: string): string {
  if (!value) return "";
  const birthdate = new Date(value);
  if (Number.isNaN(birthdate.getTime())) return "";
  const today = new Date();
  let age = today.getFullYear() - birthdate.getFullYear();
  const monthDiff = today.getMonth() - birthdate.getMonth();
  const dayDiff = today.getDate() - birthdate.getDate();
  if (monthDiff < 0 || (monthDiff === 0 && dayDiff < 0)) {
    age -= 1;
  }
  return age >= 0 && age <= 120 ? String(age) : "";
}

export default function HrProfileDetailsClient({
  profile,
  email,
}: {
  profile: Profile | null;
  email: string;
}) {
  const router = useRouter();
  const [firstName, setFirstName] = useState(profile?.first_name ?? "");
  const [lastName, setLastName] = useState(profile?.last_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [dateOfBirth, setDateOfBirth] = useState(profile?.date_of_birth ?? "");
  const [age, setAge] = useState(() =>
    profile?.date_of_birth ? calculateAgeFromBirthdate(profile.date_of_birth) : ""
  );
  const [address, setAddress] = useState(profile?.address ?? "");
  const [city, setCity] = useState(profile?.city ?? "");
  const [country, setCountry] = useState(profile?.country ?? "Philippines");
  const [saving, setSaving] = useState(false);

  function onBirthdateChange(value: string) {
    setDateOfBirth(value);
    setAge(calculateAgeFromBirthdate(value));
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    try {
      const response = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          first_name: firstName,
          last_name: lastName,
          phone,
          date_of_birth: dateOfBirth || null,
          address,
          city,
          country,
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error || "Failed to update profile");
        return;
      }
      toast.success("Personal & account details saved.");
      router.refresh();
    } catch {
      toast.error("Unexpected error while saving profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <WorkspaceCard variant="glass" className="p-6">
      <form onSubmit={onSubmit} className="space-y-5">
        <div className="flex items-center gap-3 border-b border-[#1E1B4B]/[0.08] pb-4">
          <WorkspaceIconBadge tone="indigo">
            <UserCog className="h-4 w-4" />
          </WorkspaceIconBadge>
          <div>
            <h2 className="text-base font-bold text-[#1E1B4B]">
              Personal &amp; Account Details
            </h2>
            <p className="mt-0.5 text-xs text-[#5B5896]">
              Update your HR profile identity, contact information, and personal address.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#1E1B4B]">First Name</label>
            <input
              type="text"
              required
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className="w-full rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3.5 py-2.5 text-sm text-[#1E1B4B] outline-none focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/15"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#1E1B4B]">Last Name</label>
            <input
              type="text"
              required
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className="w-full rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3.5 py-2.5 text-sm text-[#1E1B4B] outline-none focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/15"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#1E1B4B]">Email Address</label>
            <input
              type="email"
              disabled
              value={email}
              className="w-full rounded-xl border border-[#1E1B4B]/10 bg-[#F8F9FC] px-3.5 py-2.5 text-sm text-[#5B5896] opacity-80"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#1E1B4B]">Contact Phone</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+63 9XX XXX XXXX"
              className="w-full rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3.5 py-2.5 text-sm text-[#1E1B4B] outline-none focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/15"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#1E1B4B]">Birthdate</label>
            <input
              type="date"
              value={dateOfBirth}
              onChange={(e) => onBirthdateChange(e.target.value)}
              className="w-full rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3.5 py-2.5 text-sm text-[#1E1B4B] outline-none focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/15"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#1E1B4B]">Age</label>
            <input
              type="text"
              readOnly
              value={age ? `${age} years old` : ""}
              placeholder="Auto-calculated from birthdate"
              className="w-full rounded-xl border border-[#1E1B4B]/10 bg-[#F8F9FC] px-3.5 py-2.5 text-sm text-[#5B5896]"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <label className="text-xs font-semibold text-[#1E1B4B]">Address</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street, Barangay"
              className="w-full rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3.5 py-2.5 text-sm text-[#1E1B4B] outline-none focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/15"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#1E1B4B]">City</label>
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g., Cebu City"
              className="w-full rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3.5 py-2.5 text-sm text-[#1E1B4B] outline-none focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/15"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#1E1B4B]">Country</label>
            <input
              type="text"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="w-full rounded-xl border border-[#1E1B4B]/12 bg-[#F8F9FC] px-3.5 py-2.5 text-sm text-[#1E1B4B] outline-none focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/15"
            />
          </div>
        </div>

        <div className="flex justify-end border-t border-[#1E1B4B]/[0.08] pt-4">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#1E1B4B]/90 disabled:opacity-50 transition-colors shadow-xs"
          >
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </form>
    </WorkspaceCard>
  );
}
