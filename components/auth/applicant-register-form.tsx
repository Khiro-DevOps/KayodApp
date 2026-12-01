"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useActionState, useEffect, useMemo, useState } from "react";
import { ArrowRight, Eye, EyeOff, Loader2, Upload } from "lucide-react";
import { register } from "@/app/(auth)/actions";
import { safeNext } from "@/lib/safe-redirect";
import { PH_CITIES, PH_PROVINCES } from "@/lib/ph-locations";
import { AuthOrbitingCarouselPanel } from "@/components/auth/AuthShowcase";

export interface ProvinceOption {
  id: string;
  name: string;
}

export interface CityOption {
  id: string;
  name: string;
  province_id: string | null;
}

interface ApplicantRegisterFormProps {
  provinces?: ProvinceOption[];
  cities?: CityOption[];
}

export default function ApplicantRegisterForm({
  provinces = [],
  cities = [],
}: ApplicantRegisterFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const error = searchParams.get("error");
  const next = searchParams.get("next") ?? "";
  const [selectedProvinceId, setSelectedProvinceId] = useState("");
  const [selectedCityId, setSelectedCityId] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [resumeFileName, setResumeFileName] = useState<string | null>(null);

  const computedAge = useMemo(() => {
    if (!dateOfBirth) return "";
    const dob = new Date(dateOfBirth);
    if (Number.isNaN(dob.getTime())) return "";
    const today = new Date();
    let age = today.getFullYear() - dob.getFullYear();
    const m = today.getMonth() - dob.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
      age--;
    }
    return age >= 0 ? String(age) : "";
  }, [dateOfBirth]);

  const isUnderage = computedAge !== "" && Number(computedAge) < 18;

  const [state, formAction, pending] = useActionState(register, {
    error: null,
    success: false,
  });

  useEffect(() => {
    if (state.success) {
      router.replace(safeNext(next, "candidate"));
    }
  }, [next, router, state.success]);

  const effectiveProvinces = provinces.length > 0 ? provinces : PH_PROVINCES;
  const effectiveCities = cities.length > 0 ? cities : PH_CITIES;

  const filteredCities = useMemo(() => {
    if (!selectedProvinceId) return effectiveCities;
    return effectiveCities.filter((city) => city.province_id === selectedProvinceId);
  }, [effectiveCities, selectedProvinceId]);

  const selectedCityName = useMemo(() => {
    return effectiveCities.find((city) => city.id === selectedCityId)?.name ?? "";
  }, [effectiveCities, selectedCityId]);

  const loginHref = next ? `/login?next=${encodeURIComponent(next)}` : "/login";

  const lightInputClass =
    "min-h-[42px] w-full rounded-[12px] border border-[#1E1B4B]/12 bg-[#F5F6FB] px-3.5 py-2 text-sm text-[#1E1B4B] placeholder:text-[#4E4B73]/60 outline-none transition-colors focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/10";

  return (
    <div className="relative z-10 grid h-[84vh] max-h-[740px] w-full max-w-5xl grid-cols-1 overflow-hidden rounded-[28px] border border-[#1E1B4B]/10 bg-white shadow-xl lg:grid-cols-2">
      {/* Left White Column */}
      <div className="flex h-full min-h-0 flex-col bg-white p-8 sm:p-10">
        {/* Pinned Header */}
        <div className="flex shrink-0 items-center justify-between">
          <Link
            href="/"
            className="inline-flex min-h-[40px] items-center gap-2 font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B]"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#1E1B4B] text-sm font-extrabold text-white">
              K
            </span>
            <span>Kayod</span>
          </Link>
          <Link
            href="/jobs"
            className="inline-flex min-h-[36px] items-center rounded-full bg-[#ECEAF9] px-4 text-xs font-semibold text-[#5B5896] transition-colors hover:bg-[#DFDCFF]"
          >
            Browse jobs
          </Link>
        </div>

        {/* Internally Scrollable Form Area */}
        <div className="mt-5 flex-1 min-h-0 space-y-4 overflow-y-auto pr-2">
          <div>
            <h1 className="font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B]">
              Create Applicant Account
            </h1>
            <p className="mt-1 text-sm text-[#4E4B73]">
              Start applying to verified roles across the Philippines.
            </p>
          </div>

          {(error || state.error) && (
            <div
              role="alert"
              className="rounded-[12px] border border-error/25 bg-error-bg px-4 py-3 text-sm font-medium text-error"
            >
              {state.error || error}
            </div>
          )}

          <form
            action={formAction}
            className="space-y-4"
            aria-label="Applicant registration form"
          >
            <input type="hidden" name="role" value="candidate" />
            <input type="hidden" name="next" value={next} />
            <input type="hidden" name="country" value="Philippines" />
            <input type="hidden" name="city" value={selectedCityName} />
            <input type="hidden" name="privacy_consent_version" value="v1.0" />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="first_name" className="block text-sm font-semibold text-[#1E1B4B]">
                  First name *
                </label>
                <input
                  id="first_name"
                  name="first_name"
                  type="text"
                  required
                  autoComplete="given-name"
                  placeholder="Juan"
                  className={lightInputClass}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="last_name" className="block text-sm font-semibold text-[#1E1B4B]">
                  Last name *
                </label>
                <input
                  id="last_name"
                  name="last_name"
                  type="text"
                  required
                  autoComplete="family-name"
                  placeholder="Dela Cruz"
                  className={lightInputClass}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="email" className="block text-sm font-semibold text-[#1E1B4B]">
                  Email *
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  className={lightInputClass}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="phone" className="block text-sm font-semibold text-[#1E1B4B]">
                  Phone number *
                </label>
                <input
                  id="phone"
                  name="phone"
                  type="tel"
                  required
                  autoComplete="tel"
                  placeholder="09XXXXXXXXX"
                  className={lightInputClass}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="password" className="block text-sm font-semibold text-[#1E1B4B]">
                Password *
              </label>
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  className={`${lightInputClass} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-1 top-1/2 flex h-[36px] w-[36px] -translate-y-1/2 items-center justify-center rounded-[10px] text-[#4E4B73] transition-colors hover:bg-[#ECEAF9] hover:text-[#1E1B4B]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="date_of_birth" className="block text-sm font-semibold text-[#1E1B4B]">
                  Date of Birth *
                </label>
                <input
                  id="date_of_birth"
                  name="date_of_birth"
                  type="date"
                  required
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  max={new Date().toISOString().split("T")[0]}
                  className={lightInputClass}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="age" className="block text-sm font-semibold text-[#1E1B4B]">
                  Age
                </label>
                <input
                  id="age"
                  name="age"
                  type="text"
                  readOnly
                  value={computedAge}
                  placeholder="Auto-calculated"
                  className={`min-h-[42px] w-full rounded-[12px] border px-3.5 py-2 text-sm outline-none ${isUnderage
                      ? "border-rose-300 bg-rose-50 text-rose-700"
                      : "border-[#1E1B4B]/10 bg-[#ECEAF9]/40 text-[#4E4B73]"
                    }`}
                />
                {isUnderage ? (
                  <p className="text-xs font-medium text-rose-600">
                    Must be at least 18 years old to register.
                  </p>
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="gender" className="block text-sm font-semibold text-[#1E1B4B]">
                  Gender / Sex *
                </label>
                <select
                  id="gender"
                  name="gender"
                  required
                  defaultValue=""
                  className={lightInputClass}
                >
                  <option value="" disabled>
                    Select gender
                  </option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="prefer_not_to_say">Prefer not to say</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="civil_status" className="block text-sm font-semibold text-[#1E1B4B]">
                  Civil Status *
                </label>
                <select
                  id="civil_status"
                  name="civil_status"
                  required
                  defaultValue=""
                  className={lightInputClass}
                >
                  <option value="" disabled>
                    Select civil status
                  </option>
                  <option value="single">Single</option>
                  <option value="married">Married</option>
                  <option value="widowed">Widowed</option>
                  <option value="separated">Separated</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="address" className="block text-sm font-semibold text-[#1E1B4B]">
                Street / Barangay Address *
              </label>
              <input
                id="address"
                name="address"
                type="text"
                required
                autoComplete="street-address"
                placeholder="e.g. 123 Mabini St., Brgy. Poblacion"
                className={lightInputClass}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="province_id" className="block text-sm font-semibold text-[#1E1B4B]">
                  Province
                </label>
                <select
                  id="province_id"
                  name="province_id"
                  value={selectedProvinceId}
                  onChange={(e) => {
                    setSelectedProvinceId(e.target.value);
                    setSelectedCityId("");
                  }}
                  className={lightInputClass}
                >
                  <option value="">Select province</option>
                  {effectiveProvinces.map((province) => (
                    <option key={province.id} value={province.id}>
                      {province.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="city_id" className="block text-sm font-semibold text-[#1E1B4B]">
                  City / Municipality
                </label>
                <select
                  id="city_id"
                  name="city_id"
                  value={selectedCityId}
                  onChange={(e) => setSelectedCityId(e.target.value)}
                  className={lightInputClass}
                >
                  <option value="">Select city</option>
                  {filteredCities.map((city) => (
                    <option key={city.id} value={city.id}>
                      {city.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="work_setup" className="block text-sm font-semibold text-[#1E1B4B]">
                Preferred work setup
              </label>
              <select
                id="work_setup"
                name="work_setup"
                defaultValue="remote"
                className={lightInputClass}
              >
                <option value="remote">Remote</option>
                <option value="wfh">Work from home</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">On-site</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="resume_file" className="block text-sm font-semibold text-[#1E1B4B]">
                Resume <span className="font-normal text-[#4E4B73]">(optional, PDF or TXT)</span>
              </label>
              <label
                htmlFor="resume_file"
                className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-[12px] border border-dashed border-[#5B5896]/40 bg-[#F5F6FB] px-3.5 py-2 text-xs font-medium text-[#4E4B73] transition-colors hover:border-[#1E1B4B] hover:bg-[#ECEAF9]/50"
              >
                <span className="flex items-center gap-2 truncate">
                  <Upload className="h-4 w-4 shrink-0 text-[#1E1B4B]" />
                  <span className="truncate">
                    {resumeFileName || "Upload your resume to apply faster"}
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-[11px] font-semibold text-[#5B5896]">
                  Choose file
                </span>
              </label>
              <input
                id="resume_file"
                name="resume_file"
                type="file"
                accept=".pdf,.txt"
                onChange={(e) => setResumeFileName(e.target.files?.[0]?.name ?? null)}
                className="sr-only"
              />
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-[12px] border border-[#1E1B4B]/10 bg-[#F5F6FB] p-3 text-xs leading-relaxed text-[#4E4B73]">
              <input
                type="checkbox"
                name="privacy_consent"
                value="on"
                required
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#1E1B4B]/20 accent-[#1E1B4B]"
              />
              <span>
                I agree to Kayod&apos;s Privacy Notice (v1.0) and consent to the processing of my
                profile and application details for recruitment.
              </span>
            </label>

            <button
              type="submit"
              disabled={pending || isUnderage}
              className="inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#1E1B4B] px-5 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-colors hover:bg-[#282463] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Creating account...</span>
                </>
              ) : (
                <>
                  <span>Create Applicant Account</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        </div>

        {/* Pinned Footer */}
        <div className="mt-4 flex shrink-0 items-center justify-between gap-2 border-t border-[#1E1B4B]/8 pt-4 text-[11.5px] text-[#4E4B73]">
          <span className="whitespace-nowrap">
            Already have an account?{" "}
            <Link
              href={loginHref}
              className="font-semibold text-[#1E1B4B] hover:text-[#5B5896] hover:underline"
            >
              Log in
            </Link>
          </span>
          <Link
            href="/register/hr"
            className="whitespace-nowrap font-semibold text-[#5B5896] hover:text-[#1E1B4B] hover:underline"
          >
            Hiring for a company? HR Setup →
          </Link>
        </div>
      </div>

      {/* Right Panel: Shared 5-Card Animated Orbiting Carousel */}
      <AuthOrbitingCarouselPanel />
    </div>
  );
}
