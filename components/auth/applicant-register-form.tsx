"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useActionState, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Loader2, Upload } from "lucide-react";
import { register } from "@/app/(auth)/actions";
import { safeNext } from "@/lib/safe-redirect";
import { PH_CITIES, PH_PROVINCES } from "@/lib/ph-locations";
import { AuthOrbitingCarouselPanel } from "@/components/auth/AuthShowcase";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";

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

  const [step, setStep] = useState<1 | 2>(1);
  const [stepError, setStepError] = useState<string | null>(null);

  // Step 1 state
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [workSetup, setWorkSetup] = useState("remote");
  const [resumeFileName, setResumeFileName] = useState<string | null>(null);

  // Step 2 state
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [gender, setGender] = useState("");
  const [civilStatus, setCivilStatus] = useState("");
  const [address, setAddress] = useState("");
  const [selectedProvinceId, setSelectedProvinceId] = useState("");
  const [selectedCityId, setSelectedCityId] = useState("");
  const [privacyConsent, setPrivacyConsent] = useState(false);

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
    "min-h-[40px] w-full rounded-[12px] border border-[#1E1B4B]/12 bg-[#F5F6FB] px-3.5 py-2 text-sm text-[#1E1B4B] placeholder:text-[#4E4B73]/60 outline-none transition-colors focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/10";

  function handleContinueStep1() {
    setStepError(null);
    if (!firstName.trim() || !lastName.trim()) {
      setStepError("Please enter your first and last name.");
      return;
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setStepError("Please enter a valid email address.");
      return;
    }
    if (!phone.trim()) {
      setStepError("Please enter your phone number.");
      return;
    }
    if (password.length < 8) {
      setStepError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setStepError("Passwords do not match.");
      return;
    }
    setStep(2);
  }

  const displayedError = stepError || state.error || error;

  return (
    <div className="relative z-10 grid w-full max-w-5xl grid-cols-1 overflow-hidden rounded-[24px] border border-[#1E1B4B]/10 bg-white shadow-[0_20px_50px_rgba(30,27,75,0.08)] lg:h-[680px] lg:grid-cols-12">
      {/* Left White Column: Fixed non-scrolling split layout */}
      <div className="flex h-full flex-col justify-between bg-white p-6 sm:p-8 lg:col-span-6 lg:p-9">
        {/* Pinned Top Header */}
        <div className="shrink-0 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <Link
              href="/"
              className="inline-flex min-h-[40px] items-center gap-2 font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B]"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[#1E1B4B] text-sm font-extrabold text-white">
                K
              </span>
              <span>Kayod</span>
            </Link>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center rounded-full border border-[#1E1B4B]/10 bg-[#F5F6FB] px-3 py-1 text-[11px] font-bold text-[#1E1B4B]">
                Step {step} of 2
              </span>
              <Link
                href="/jobs"
                className="inline-flex min-h-[34px] items-center rounded-full bg-[#ECEAF9] px-3.5 text-xs font-semibold text-[#5B5896] transition-colors hover:bg-[#DFDCFF]"
              >
                Browse jobs
              </Link>
            </div>
          </div>

          <div>
            <h1 className="font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B]">
              Create Applicant Account
            </h1>
            <p className="mt-0.5 text-sm text-[#4E4B73]">
              {step === 1
                ? "Step 1: Set up your account credentials and resume."
                : "Step 2: Complete your personal and address details."}
            </p>
          </div>
        </div>

        {/* Middle Form Body (Fixed height, zero internal scroll) */}
        <div className="my-auto py-3">
          {displayedError ? (
            <div
              role="alert"
              className="mb-3 rounded-[12px] border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700"
            >
              {displayedError}
            </div>
          ) : null}

          <form
            action={formAction}
            aria-label="Applicant registration form"
          >
            <input type="hidden" name="role" value="candidate" />
            <input type="hidden" name="next" value={next} />
            <input type="hidden" name="country" value="Philippines" />
            <input type="hidden" name="city" value={selectedCityName} />
            <input type="hidden" name="privacy_consent_version" value="v1.0" />

            {/* Step 1: Account & Credentials */}
            <div className={step === 1 ? "space-y-3" : "hidden"}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="first_name" className="block text-xs font-semibold text-[#1E1B4B]">
                    First name *
                  </label>
                  <input
                    id="first_name"
                    name="first_name"
                    type="text"
                    required
                    autoComplete="given-name"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="Juan"
                    className={lightInputClass}
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="last_name" className="block text-xs font-semibold text-[#1E1B4B]">
                    Last name *
                  </label>
                  <input
                    id="last_name"
                    name="last_name"
                    type="text"
                    required
                    autoComplete="family-name"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="Dela Cruz"
                    className={lightInputClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="email" className="block text-xs font-semibold text-[#1E1B4B]">
                    Email *
                  </label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className={lightInputClass}
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="phone" className="block text-xs font-semibold text-[#1E1B4B]">
                    Phone number *
                  </label>
                  <input
                    id="phone"
                    name="phone"
                    type="tel"
                    required
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="09XXXXXXXXX"
                    className={lightInputClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="password" className="block text-xs font-semibold text-[#1E1B4B]">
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
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className={`${lightInputClass} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-1 top-1/2 flex h-[34px] w-[34px] -translate-y-1/2 items-center justify-center rounded-[10px] text-[#4E4B73] transition-colors hover:bg-[#ECEAF9] hover:text-[#1E1B4B]"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="confirm_password"
                    className="block text-xs font-semibold text-[#1E1B4B]"
                  >
                    Confirm password *
                  </label>
                  <input
                    id="confirm_password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
                    className={lightInputClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="work_setup" className="block text-xs font-semibold text-[#1E1B4B]">
                    Preferred work setup
                  </label>
                  <WorkspaceSelect
                    id="work_setup"
                    name="work_setup"
                    value={workSetup}
                    onChange={setWorkSetup}
                    triggerClassName="min-h-[40px] py-2 text-sm"
                    options={[
                      { value: "remote", label: "Remote" },
                      { value: "wfh", label: "Work from home" },
                      { value: "hybrid", label: "Hybrid" },
                      { value: "onsite", label: "On-site" },
                    ]}
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="resume_file" className="block text-xs font-semibold text-[#1E1B4B]">
                    Resume <span className="font-normal text-[#4E4B73]">(optional, PDF/TXT)</span>
                  </label>
                  <label
                    htmlFor="resume_file"
                    className="flex min-h-[40px] cursor-pointer items-center justify-between gap-2 rounded-[12px] border border-dashed border-[#5B5896]/40 bg-[#F5F6FB] px-3 py-2 text-xs font-medium text-[#4E4B73] transition-colors hover:border-[#1E1B4B] hover:bg-[#ECEAF9]/50"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Upload className="h-3.5 w-3.5 shrink-0 text-[#1E1B4B]" />
                      <span className="truncate">{resumeFileName || "Upload resume"}</span>
                    </span>
                    <span className="shrink-0 rounded-full bg-[#ECEAF9] px-2 py-0.5 text-[10px] font-semibold text-[#5B5896]">
                      File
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
              </div>

              <button
                type="button"
                onClick={handleContinueStep1}
                className="mt-1 inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#1E1B4B] px-5 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-colors hover:bg-[#282463]"
              >
                <span>Continue</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            {/* Step 2: Personal & Address Details */}
            <div className={step === 2 ? "space-y-3" : "hidden"}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor="date_of_birth"
                    className="block text-xs font-semibold text-[#1E1B4B]"
                  >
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

                <div className="space-y-1">
                  <label htmlFor="age" className="block text-xs font-semibold text-[#1E1B4B]">
                    Age
                  </label>
                  <input
                    id="age"
                    name="age"
                    type="text"
                    readOnly
                    value={computedAge}
                    placeholder="Auto-calculated"
                    className={`min-h-[40px] w-full rounded-[12px] border px-3.5 py-2 text-sm outline-none ${
                      isUnderage
                        ? "border-rose-300 bg-rose-50 text-rose-700"
                        : "border-[#1E1B4B]/10 bg-[#ECEAF9]/40 text-[#4E4B73]"
                    }`}
                  />
                  {isUnderage ? (
                    <p className="text-[11px] font-medium text-rose-600">
                      Must be at least 18 years old.
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="gender" className="block text-xs font-semibold text-[#1E1B4B]">
                    Gender / Sex *
                  </label>
                  <WorkspaceSelect
                    id="gender"
                    name="gender"
                    required
                    value={gender}
                    onChange={setGender}
                    placeholder="Select gender"
                    triggerClassName="min-h-[40px] py-2 text-sm"
                    options={[
                      { value: "male", label: "Male" },
                      { value: "female", label: "Female" },
                      { value: "prefer_not_to_say", label: "Prefer not to say" },
                    ]}
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="civil_status"
                    className="block text-xs font-semibold text-[#1E1B4B]"
                  >
                    Civil Status *
                  </label>
                  <WorkspaceSelect
                    id="civil_status"
                    name="civil_status"
                    required
                    value={civilStatus}
                    onChange={setCivilStatus}
                    placeholder="Select civil status"
                    triggerClassName="min-h-[40px] py-2 text-sm"
                    options={[
                      { value: "single", label: "Single" },
                      { value: "married", label: "Married" },
                      { value: "widowed", label: "Widowed" },
                      { value: "separated", label: "Separated" },
                    ]}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="address" className="block text-xs font-semibold text-[#1E1B4B]">
                  Street / Barangay Address *
                </label>
                <input
                  id="address"
                  name="address"
                  type="text"
                  required
                  autoComplete="street-address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="e.g. 123 Mabini St., Brgy. Poblacion"
                  className={lightInputClass}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor="province_id"
                    className="block text-xs font-semibold text-[#1E1B4B]"
                  >
                    Province
                  </label>
                  <WorkspaceSelect
                    id="province_id"
                    name="province_id"
                    value={selectedProvinceId}
                    onChange={(val) => {
                      setSelectedProvinceId(val);
                      setSelectedCityId("");
                    }}
                    placeholder="Select province"
                    triggerClassName="min-h-[40px] py-2 text-sm"
                    options={effectiveProvinces.map((province) => ({
                      value: province.id,
                      label: province.name,
                    }))}
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="city_id" className="block text-xs font-semibold text-[#1E1B4B]">
                    City / Municipality
                  </label>
                  <WorkspaceSelect
                    id="city_id"
                    name="city_id"
                    value={selectedCityId}
                    onChange={setSelectedCityId}
                    placeholder="Select city"
                    triggerClassName="min-h-[40px] py-2 text-sm"
                    options={filteredCities.map((city) => ({
                      value: city.id,
                      label: city.name,
                    }))}
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-[12px] border border-[#1E1B4B]/10 bg-[#F5F6FB] px-3 py-2.5 text-[11px] leading-snug text-[#4E4B73]">
                <input
                  type="checkbox"
                  name="privacy_consent"
                  value="on"
                  required
                  checked={privacyConsent}
                  onChange={(e) => setPrivacyConsent(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#1E1B4B]/20 accent-[#1E1B4B]"
                />
                <span>
                  I agree to Kayod&apos;s Privacy Notice (v1.0) and consent to the processing of my
                  profile and application details for recruitment.
                </span>
              </label>

              <div className="flex items-center gap-2.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setStepError(null);
                    setStep(1);
                  }}
                  className="inline-flex min-h-[46px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[14px] border border-[#1E1B4B]/15 bg-white px-4 py-2.5 text-sm font-semibold text-[#1E1B4B] transition-colors hover:bg-[#F5F6FB]"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Back</span>
                </button>

                <button
                  type="submit"
                  disabled={pending || isUnderage}
                  className="inline-flex min-h-[46px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#1E1B4B] px-5 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-colors hover:bg-[#282463] disabled:cursor-not-allowed disabled:opacity-60"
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
              </div>
            </div>
          </form>
        </div>

        {/* Pinned Footer */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#1E1B4B]/8 pt-4 text-[11.5px] text-[#4E4B73]">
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
      <div className="lg:col-span-6">
        <AuthOrbitingCarouselPanel />
      </div>
    </div>
  );
}
