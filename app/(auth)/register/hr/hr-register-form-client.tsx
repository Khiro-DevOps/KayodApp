"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Building2,
  CheckCircle2,
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldAlert,
  UserPlus,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  HR_DEFAULT_DEPARTMENT_NAME,
  HR_DEFAULT_POSITION_TITLES,
  HR_ROLE_LABELS,
} from "@/lib/rbac/permissions";
import {
  AuthOrbitalRings,
  AuthOrbitingCarouselPanel,
} from "@/components/auth/AuthShowcase";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";
import {
  acceptHrInviteAtomic,
  registerHrWorkspaceAtomic,
  validateHrInviteToken,
  type HrInviteValidationResult,
  type HrOnboardingPayFrequency,
} from "./actions";

type HrRegisterMode = "create" | "invite";

type HrRegisterFormClientProps = {
  inviteToken: string | null;
  inviteValidation: HrInviteValidationResult | null;
  initialMode?: HrRegisterMode;
};

type ValidInvite = Extract<HrInviteValidationResult, { valid: true }>;

function extractInviteToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return "";

  try {
    const parsed = new URL(trimmed);
    const param = parsed.searchParams.get("invite");
    if (param?.trim()) return param.trim();
  } catch {
    const match = trimmed.match(/[?&]invite=([^&#]+)/i);
    if (match?.[1]) {
      try {
        return decodeURIComponent(match[1]).trim();
      } catch {
        return match[1].trim();
      }
    }
  }

  return trimmed;
}

export default function HrRegisterFormClient({
  inviteToken,
  inviteValidation,
  initialMode = "create",
}: HrRegisterFormClientProps) {
  const router = useRouter();
  const supabase = createClient();

  const isUrlInviteMode = Boolean(inviteToken);
  const initialValidInvite: ValidInvite | null =
    inviteValidation && inviteValidation.valid ? inviteValidation : null;

  const [mode, setMode] = useState<HrRegisterMode>(
    isUrlInviteMode ? "invite" : initialMode
  );

  // Create Workspace 2-step state
  const [createStep, setCreateStep] = useState<1 | 2>(1);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCreatePassword, setShowCreatePassword] = useState(false);

  const [companyName, setCompanyName] = useState("");
  const [industry, setIndustry] = useState("");
  const [companySize, setCompanySize] = useState("");
  const [address, setAddress] = useState("");
  const [showOwnerCompensation, setShowOwnerCompensation] = useState(false);
  const [ownerBaseSalary, setOwnerBaseSalary] = useState("");
  const [ownerAllowance, setOwnerAllowance] = useState("");
  const [ownerIncentive, setOwnerIncentive] = useState("");
  const [ownerPayFrequency, setOwnerPayFrequency] =
    useState<HrOnboardingPayFrequency>("semi_monthly");

  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createSuccess, setCreateSuccess] = useState<string | null>(null);

  // Join via Invite state (parity personal credential fields)
  const [inviteInput, setInviteInput] = useState(inviteToken ?? "");
  const [activeToken, setActiveToken] = useState<string | null>(
    initialValidInvite && inviteToken ? inviteToken : null
  );
  const [validInvite, setValidInvite] = useState<ValidInvite | null>(initialValidInvite);
  const [validatingInvite, setValidatingInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const [inviteFirstName, setInviteFirstName] = useState("");
  const [inviteLastName, setInviteLastName] = useState("");
  const [invitePhone, setInvitePhone] = useState("");
  const [invitePassword, setInvitePassword] = useState("");
  const [inviteConfirmPassword, setInviteConfirmPassword] = useState("");
  const [showInvitePassword, setShowInvitePassword] = useState(false);
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);

  // If ?invite=<token> was passed in URL and is invalid/expired/used:
  // show "This invite link has expired" and DO NOT render Create New Workspace form.
  if (isUrlInviteMode && (!inviteValidation || !inviteValidation.valid)) {
    return (
      <>
        <AuthOrbitalRings />
        <div className="relative z-10 w-full max-w-md overflow-hidden rounded-[28px] border border-[#1E1B4B]/10 bg-[#1E1B4B] p-8 text-center text-white shadow-xl">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-500/20 text-red-200">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-[family-name:var(--font-poppins)] text-xl font-bold tracking-tight text-white">
            This invite link has expired
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-indigo-200">
            {inviteValidation && !inviteValidation.valid
              ? inviteValidation.error
              : "This invite link has expired. Ask your HR Manager for a new link."}
          </p>
          <div className="mt-6">
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center justify-center rounded-[12px] bg-white px-6 text-sm font-semibold text-[#1E1B4B] transition-colors hover:bg-indigo-50"
            >
              Return to Sign In
            </Link>
          </div>
        </div>
      </>
    );
  }

  async function handleValidateInvite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setInviteError(null);

    const extracted = extractInviteToken(inviteInput);
    if (!extracted) {
      setInviteError("Paste your invite link or token first.");
      return;
    }

    setValidatingInvite(true);
    try {
      const result = await validateHrInviteToken(extracted);
      if (!result.valid) {
        setValidInvite(null);
        setActiveToken(null);
        setInviteError(result.error || "This invite link has expired.");
        return;
      }

      setActiveToken(extracted);
      setValidInvite(result);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : "Unable to validate invite token.");
    } finally {
      setValidatingInvite(false);
    }
  }

  async function handleAcceptInvite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setInviteError(null);

    if (!validInvite || !activeToken) {
      setInviteError("Please validate an invite token first.");
      return;
    }

    if (invitePassword.length < 8) {
      setInviteError("Password must be at least 8 characters.");
      return;
    }

    if (invitePassword !== inviteConfirmPassword) {
      setInviteError("Passwords do not match.");
      return;
    }

    setInviteSubmitting(true);
    try {
      const res = await acceptHrInviteAtomic({
        inviteToken: activeToken,
        firstName: inviteFirstName,
        lastName: inviteLastName,
        phone: invitePhone,
        dateOfBirth: null,
        address: null,
        city: null,
        country: "Philippines",
        password: invitePassword,
      });

      if (!res.success) {
        setInviteError(
          res.error || "This invite link has expired. Ask your HR Manager for a new link."
        );
        setInviteSubmitting(false);
        return;
      }

      await supabase.auth.signOut();
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: validInvite.invitedEmail,
        password: invitePassword,
      });

      if (signInErr) {
        setInviteSuccess("Account created. Please sign in to continue.");
        router.push("/login");
        return;
      }

      router.replace("/hr");
      router.refresh();
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : "Unexpected registration error.");
      setInviteSubmitting(false);
    }
  }

  function handleContinueCreateStep1() {
    setCreateError(null);
    if (!firstName.trim() || !lastName.trim()) {
      setCreateError("Please enter your first and last name.");
      return;
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setCreateError("Please enter a valid work email address.");
      return;
    }
    if (password.length < 8) {
      setCreateError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setCreateError("Passwords do not match.");
      return;
    }
    setCreateStep(2);
  }

  async function handleCreateWorkspace(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setCreateError(null);

    if (!companyName.trim()) {
      setCreateError("Please enter your company name.");
      return;
    }

    const trimmedBase = ownerBaseSalary.trim();
    const trimmedAllowance = ownerAllowance.trim();
    const trimmedIncentive = ownerIncentive.trim();
    const hasOwnerCompensationInput =
      trimmedBase !== "" || trimmedAllowance !== "" || trimmedIncentive !== "";

    const parsedOwnerBase = trimmedBase === "" ? undefined : Number(trimmedBase);
    if (
      parsedOwnerBase !== undefined &&
      (!Number.isFinite(parsedOwnerBase) || parsedOwnerBase < 0)
    ) {
      setCreateError("Monthly base salary must be ₱0 or greater.");
      return;
    }

    const parsedOwnerAllowance =
      trimmedAllowance === "" ? undefined : Number(trimmedAllowance);
    if (
      parsedOwnerAllowance !== undefined &&
      (!Number.isFinite(parsedOwnerAllowance) || parsedOwnerAllowance < 0)
    ) {
      setCreateError("Monthly allowance must be ₱0 or greater.");
      return;
    }

    const parsedOwnerIncentive =
      trimmedIncentive === "" ? undefined : Number(trimmedIncentive);
    if (
      parsedOwnerIncentive !== undefined &&
      (!Number.isFinite(parsedOwnerIncentive) || parsedOwnerIncentive < 0)
    ) {
      setCreateError("Perfect attendance incentive must be ₱0 or greater.");
      return;
    }

    setCreateSubmitting(true);
    try {
      const res = await registerHrWorkspaceAtomic({
        companyName,
        industry,
        companySize,
        address,
        firstName,
        lastName,
        phone,
        email,
        password,
        ...(hasOwnerCompensationInput || showOwnerCompensation
          ? {
            monthlyBaseSalary: parsedOwnerBase,
            monthlyAllowance: parsedOwnerAllowance,
            perfectAttendanceIncentive: parsedOwnerIncentive,
            payFrequency: ownerPayFrequency,
          }
          : {}),
      });

      if (!res.success) {
        setCreateError(res.error || "Failed to create company workspace.");
        setCreateSubmitting(false);
        return;
      }

      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (signInErr) {
        setCreateSuccess("Workspace created. Please sign in to continue.");
        router.push("/login");
        return;
      }

      router.replace("/hr");
      router.refresh();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Unexpected registration error.");
      setCreateSubmitting(false);
    }
  }

  const lightInputClass =
    "min-h-[40px] w-full rounded-[12px] border border-[#1E1B4B]/12 bg-[#F5F6FB] px-3.5 py-2 text-sm text-[#1E1B4B] placeholder:text-[#4E4B73]/60 outline-none transition-colors focus:border-[#1E1B4B] focus:bg-white focus:ring-2 focus:ring-[#1E1B4B]/10";

  const renderInviteFormBody = () => (
    <div className="space-y-3">
      {inviteError ? (
        <div
          role="alert"
          className="rounded-[12px] border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700"
        >
          {inviteError}
        </div>
      ) : null}

      {inviteSuccess ? (
        <div className="flex items-center gap-2 rounded-[12px] border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{inviteSuccess}</span>
        </div>
      ) : null}

      {!validInvite ? (
        <form onSubmit={handleValidateInvite} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="inviteTokenInput" className="block text-xs font-semibold text-[#1E1B4B]">
              Invite Link or Token
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5B5896]" />
              <input
                id="inviteTokenInput"
                type="text"
                required
                value={inviteInput}
                onChange={(e) => setInviteInput(e.target.value)}
                placeholder="Paste invite URL or token"
                className={`${lightInputClass} pl-10`}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={validatingInvite}
            className="inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#1E1B4B] px-5 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-colors hover:bg-[#282463] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {validatingInvite ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Validating invite...</span>
              </>
            ) : (
              <>
                <span>Validate Invite</span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>
      ) : (
        <form onSubmit={handleAcceptInvite} className="space-y-3">
          {/* Compact Read-Only Company, HR Role & Pay Cadence Banner */}
          <div className="flex items-center justify-between gap-2 rounded-[14px] border border-[#1E1B4B]/12 bg-[#F5F6FB] px-4 py-2.5">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#5B5896]">
                Invited Workspace
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-bold text-[#1E1B4B]">
                  {validInvite.tenantName}
                </p>
                <span className="inline-flex items-center rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E1B4B]">
                  {HR_ROLE_LABELS[validInvite.invitedHrRole]}
                </span>
                <span className="inline-flex items-center rounded-full border border-[#1E1B4B]/10 bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#5B5896]">
                  {validInvite.payFrequency === "monthly" ? "Monthly Pay" : "Semi-Monthly Pay"}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-[#5B5896] truncate">
                {validInvite.defaultJobTitle || HR_DEFAULT_POSITION_TITLES[validInvite.invitedHrRole]}{" "}
                &bull; {HR_DEFAULT_DEPARTMENT_NAME}
                {validInvite.monthlyBaseSalary > 0
                  ? ` • ₱${validInvite.monthlyBaseSalary.toLocaleString("en-PH")}/mo base`
                  : ""}
              </p>
            </div>
            {!isUrlInviteMode ? (
              <button
                type="button"
                onClick={() => {
                  setValidInvite(null);
                  setActiveToken(null);
                  setInviteError(null);
                }}
                className="shrink-0 cursor-pointer text-xs font-semibold text-[#5B5896] underline-offset-2 hover:text-[#1E1B4B] hover:underline"
              >
                Change
              </button>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="inviteFirstName" className="block text-xs font-semibold text-[#1E1B4B]">
                First name *
              </label>
              <input
                id="inviteFirstName"
                type="text"
                required
                value={inviteFirstName}
                onChange={(e) => setInviteFirstName(e.target.value)}
                placeholder="Juan"
                className={lightInputClass}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="inviteLastName" className="block text-xs font-semibold text-[#1E1B4B]">
                Last name *
              </label>
              <input
                id="inviteLastName"
                type="text"
                required
                value={inviteLastName}
                onChange={(e) => setInviteLastName(e.target.value)}
                placeholder="Dela Cruz"
                className={lightInputClass}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="inviteEmail" className="block text-xs font-semibold text-[#1E1B4B]">
                Work email
              </label>
              <input
                id="inviteEmail"
                type="email"
                readOnly
                maxLength={254}
                value={validInvite.invitedEmail}
                className="min-h-[40px] w-full cursor-not-allowed rounded-[12px] border border-[#1E1B4B]/10 bg-[#ECEAF9]/50 px-3.5 py-2 text-sm text-[#4E4B73] outline-none"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="invitePhone" className="block text-xs font-semibold text-[#1E1B4B]">
                Phone number <span className="font-normal text-[#4E4B73]">(optional)</span>
              </label>
              <input
                id="invitePhone"
                type="tel"
                value={invitePhone}
                onChange={(e) => setInvitePhone(e.target.value)}
                placeholder="09XXXXXXXXX"
                className={lightInputClass}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="invitePassword" className="block text-xs font-semibold text-[#1E1B4B]">
                Password *
              </label>
              <div className="relative">
                <input
                  id="invitePassword"
                  type={showInvitePassword ? "text" : "password"}
                  required
                  minLength={8}
                  maxLength={72}
                  autoComplete="new-password"
                  value={invitePassword}
                  onChange={(e) => setInvitePassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className={`${lightInputClass} pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShowInvitePassword((prev) => !prev)}
                  aria-label={showInvitePassword ? "Hide password" : "Show password"}
                  className="absolute right-1 top-1/2 flex h-[34px] w-[34px] -translate-y-1/2 items-center justify-center rounded-[10px] text-[#4E4B73] transition-colors hover:bg-[#ECEAF9] hover:text-[#1E1B4B]"
                >
                  {showInvitePassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="inviteConfirmPassword"
                className="block text-xs font-semibold text-[#1E1B4B]"
              >
                Confirm password *
              </label>
              <input
                id="inviteConfirmPassword"
                type={showInvitePassword ? "text" : "password"}
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                value={inviteConfirmPassword}
                onChange={(e) => setInviteConfirmPassword(e.target.value)}
                placeholder="Repeat password"
                className={lightInputClass}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={inviteSubmitting}
            className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#1E1B4B] px-5 py-2 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-colors hover:bg-[#282463] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {inviteSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Joining Workspace...</span>
              </>
            ) : (
              <>
                <span>Verify &amp; Join {validInvite.tenantName}</span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>
      )}
    </div>
  );

  return (
    <>
      <AuthOrbitalRings />

      <div
        className={`relative z-10 grid w-full max-w-5xl grid-cols-1 overflow-hidden rounded-[24px] border border-[#1E1B4B]/10 bg-white shadow-[0_20px_50px_rgba(30,27,75,0.08)] lg:grid-cols-12 ${showOwnerCompensation && mode === "create" && createStep === 2
            ? "lg:min-h-[680px]"
            : "lg:h-[680px]"
          }`}
      >
        {/* Left White Column: Fixed non-scrolling split layout */}
        <div className="flex h-full flex-col justify-between bg-white p-6 sm:p-8 lg:col-span-6 lg:p-9">
          {/* Pinned Header */}
          <div className="shrink-0 space-y-3.5">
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
                {!isUrlInviteMode && mode === "create" ? (
                  <span className="inline-flex items-center rounded-full border border-[#1E1B4B]/10 bg-[#F5F6FB] px-3 py-1 text-[11px] font-bold text-[#1E1B4B]">
                    Step {createStep} of 2
                  </span>
                ) : null}
                <Link
                  href="/jobs"
                  className="inline-flex min-h-[34px] items-center rounded-full bg-[#ECEAF9] px-3.5 text-xs font-semibold text-[#5B5896] transition-colors hover:bg-[#DFDCFF]"
                >
                  Browse jobs
                </Link>
              </div>
            </div>

            {!isUrlInviteMode ? (
              <div
                role="tablist"
                aria-label="HR registration mode"
                className="grid grid-cols-2 gap-1 rounded-[14px] border border-[#1E1B4B]/10 bg-[#F5F6FB] p-1"
              >
                {(
                  [
                    { id: "create", label: "Create Workspace", icon: Building2 },
                    { id: "invite", label: "Join via Invite", icon: UserPlus },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = mode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setMode(tab.id);
                        setCreateError(null);
                        setInviteError(null);
                      }}
                      className={`inline-flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 py-1.5 text-xs font-semibold transition-all ${active
                        ? "bg-[#1E1B4B] text-white shadow-xs"
                        : "text-[#4E4B73] hover:bg-white hover:text-[#1E1B4B]"
                        }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div>
              <h1 className="font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B]">
                {mode === "invite"
                  ? validInvite
                    ? `Join ${validInvite.tenantName}`
                    : "Join Existing Company"
                  : "Create Company Workspace"}
              </h1>
              <p className="mt-0.5 text-sm text-[#4E4B73]">
                {mode === "invite"
                  ? validInvite
                    ? "Your invite is verified. Complete your HR profile below to join your team."
                    : "Have an invite link or token from your HR Manager? Paste it below to join."
                  : createStep === 1
                    ? "Step 1: Set up your primary HR Admin account credentials."
                    : "Step 2: Configure your company workspace details."}
              </p>
            </div>
          </div>

          {/* Middle Form Body (Fixed height, zero internal scroll) */}
          <div className="my-auto py-3">
            {mode === "invite" ? (
              renderInviteFormBody()
            ) : (
              <div className="space-y-3">
                {createError ? (
                  <div
                    role="alert"
                    className="rounded-[12px] border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700"
                  >
                    {createError}
                  </div>
                ) : null}

                {createSuccess ? (
                  <div className="flex items-center gap-2 rounded-[12px] border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>{createSuccess}</span>
                  </div>
                ) : null}

                <form
                  onSubmit={handleCreateWorkspace}
                  aria-label="Create company workspace form"
                >
                  {/* Step 1: Your HR Account */}
                  <div className={createStep === 1 ? "space-y-3" : "hidden"}>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label htmlFor="firstName" className="block text-xs font-semibold text-[#1E1B4B]">
                          First name *
                        </label>
                        <input
                          id="firstName"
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
                        <label htmlFor="lastName" className="block text-xs font-semibold text-[#1E1B4B]">
                          Last name *
                        </label>
                        <input
                          id="lastName"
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
                          Work email *
                        </label>
                        <input
                          id="email"
                          type="email"
                          required
                          maxLength={254}
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="hr@company.com"
                          className={lightInputClass}
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="phone" className="block text-xs font-semibold text-[#1E1B4B]">
                          Phone number <span className="font-normal text-[#4E4B73]">(optional)</span>
                        </label>
                        <input
                          id="phone"
                          type="tel"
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
                            type={showCreatePassword ? "text" : "password"}
                            required
                            minLength={8}
                            maxLength={72}
                            autoComplete="new-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="At least 8 characters"
                            className={`${lightInputClass} pr-10`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowCreatePassword((prev) => !prev)}
                            aria-label={showCreatePassword ? "Hide password" : "Show password"}
                            className="absolute right-1 top-1/2 flex h-[34px] w-[34px] -translate-y-1/2 items-center justify-center rounded-[10px] text-[#4E4B73] transition-colors hover:bg-[#ECEAF9] hover:text-[#1E1B4B]"
                          >
                            {showCreatePassword ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="confirmPassword"
                          className="block text-xs font-semibold text-[#1E1B4B]"
                        >
                          Confirm password *
                        </label>
                        <input
                          id="confirmPassword"
                          type={showCreatePassword ? "text" : "password"}
                          required
                          minLength={8}
                          maxLength={72}
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Repeat password"
                          className={lightInputClass}
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleContinueCreateStep1}
                      className="mt-1 inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#1E1B4B] px-5 py-2 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-colors hover:bg-[#282463]"
                    >
                      <span>Continue</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Step 2: Company Workspace */}
                  <div className={createStep === 2 ? "space-y-3" : "hidden"}>
                    <div className="space-y-1">
                      <label htmlFor="companyName" className="block text-xs font-semibold text-[#1E1B4B]">
                        Company name *
                      </label>
                      <input
                        id="companyName"
                        type="text"
                        required
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        placeholder="Enter your company name"
                        className={lightInputClass}
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label htmlFor="industry" className="block text-xs font-semibold text-[#1E1B4B]">
                          Industry
                        </label>
                        <input
                          id="industry"
                          type="text"
                          value={industry}
                          onChange={(e) => setIndustry(e.target.value)}
                          placeholder="e.g. Engineering, Tech"
                          className={lightInputClass}
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="companySize" className="block text-xs font-semibold text-[#1E1B4B]">
                          Company size
                        </label>
                        <WorkspaceSelect
                          id="companySize"
                          value={companySize}
                          onChange={setCompanySize}
                          placeholder="Select size"
                          triggerClassName="min-h-[40px] py-2 text-sm"
                          options={[
                            { value: "1-10", label: "1-10 employees" },
                            { value: "11-50", label: "11-50 employees" },
                            { value: "51-200", label: "51-200 employees" },
                            { value: "201-500", label: "201-500 employees" },
                            { value: "500+", label: "500+ employees" },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="address" className="block text-xs font-semibold text-[#1E1B4B]">
                        Company address
                      </label>
                      <input
                        id="address"
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Street, City, Country"
                        className={lightInputClass}
                      />
                    </div>

                    {/* Optional Collapsible Owner Compensation Section */}
                    <div className="rounded-[12px] border border-[#1E1B4B]/12 bg-[#F5F6FB]/75">
                      <button
                        type="button"
                        aria-expanded={showOwnerCompensation}
                        onClick={() => setShowOwnerCompensation((prev) => !prev)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                      >
                        <span className="flex items-center gap-2 text-xs font-semibold text-[#1E1B4B]">
                          <Banknote className="h-3.5 w-3.5 text-[#5B5896]" />
                          <span>Your Compensation (Optional)</span>
                        </span>
                        <span className="flex items-center gap-1.5 text-[11px] font-medium text-[#5B5896]">
                          <span>
                            {Number(ownerBaseSalary) > 0
                              ? `₱${Number(ownerBaseSalary).toLocaleString("en-PH")}/mo • ${ownerPayFrequency === "monthly" ? "Monthly" : "Semi-Monthly"
                              }`
                              : "Set now or later"}
                          </span>
                          <ChevronDown
                            className={`h-3.5 w-3.5 transition-transform ${showOwnerCompensation ? "rotate-180" : ""
                              }`}
                          />
                        </span>
                      </button>

                      {showOwnerCompensation ? (
                        <div className="grid grid-cols-1 gap-2.5 border-t border-[#1E1B4B]/10 px-3.5 py-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <label
                              htmlFor="ownerBaseSalary"
                              className="block text-[11px] font-semibold text-[#1E1B4B]"
                            >
                              Monthly Base Salary (₱)
                            </label>
                            <input
                              id="ownerBaseSalary"
                              type="number"
                              min="0"
                              step="0.01"
                              value={ownerBaseSalary}
                              onChange={(e) => setOwnerBaseSalary(e.target.value)}
                              placeholder="e.g. 50000"
                              className="min-h-[36px] w-full rounded-[10px] border border-[#1E1B4B]/12 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] placeholder:font-normal placeholder:text-[#4E4B73]/60 outline-none focus:border-[#1E1B4B]"
                            />
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor="ownerPayFrequency"
                              className="block text-[11px] font-semibold text-[#1E1B4B]"
                            >
                              Pay Frequency
                            </label>
                            <WorkspaceSelect
                              id="ownerPayFrequency"
                              value={ownerPayFrequency}
                              onChange={(val) =>
                                setOwnerPayFrequency(val as HrOnboardingPayFrequency)
                              }
                              triggerClassName="min-h-[36px] py-1.5 text-xs bg-white rounded-[10px]"
                              options={[
                                { value: "monthly", label: "Monthly" },
                                { value: "semi_monthly", label: "Semi-Monthly" },
                              ]}
                            />
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor="ownerAllowance"
                              className="block text-[11px] font-semibold text-[#1E1B4B]"
                            >
                              Monthly Allowance (₱)
                            </label>
                            <input
                              id="ownerAllowance"
                              type="number"
                              min="0"
                              step="0.01"
                              value={ownerAllowance}
                              onChange={(e) => setOwnerAllowance(e.target.value)}
                              placeholder="0"
                              className="min-h-[36px] w-full rounded-[10px] border border-[#1E1B4B]/12 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] placeholder:font-normal placeholder:text-[#4E4B73]/60 outline-none focus:border-[#1E1B4B]"
                            />
                          </div>

                          <div className="space-y-1">
                            <label
                              htmlFor="ownerIncentive"
                              className="block text-[11px] font-semibold text-[#1E1B4B]"
                            >
                              Perfect Attendance Incentive (₱)
                            </label>
                            <input
                              id="ownerIncentive"
                              type="number"
                              min="0"
                              step="0.01"
                              value={ownerIncentive}
                              onChange={(e) => setOwnerIncentive(e.target.value)}
                              placeholder="0"
                              className="min-h-[36px] w-full rounded-[10px] border border-[#1E1B4B]/12 bg-white px-3 py-1.5 text-xs font-semibold text-[#1E1B4B] placeholder:font-normal placeholder:text-[#4E4B73]/60 outline-none focus:border-[#1E1B4B]"
                            />
                          </div>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setCreateError(null);
                          setCreateStep(1);
                        }}
                        className="inline-flex min-h-[46px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[14px] border border-[#1E1B4B]/15 bg-white px-4 py-2.5 text-sm font-semibold text-[#1E1B4B] transition-colors hover:bg-[#F5F6FB]"
                      >
                        <ArrowLeft className="h-4 w-4" />
                        <span>Back</span>
                      </button>

                      <button
                        type="submit"
                        disabled={createSubmitting}
                        className="inline-flex min-h-[46px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#1E1B4B] px-5 py-2.5 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-colors hover:bg-[#282463] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {createSubmitting ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>Creating Workspace...</span>
                          </>
                        ) : (
                          <>
                            <span>Create Workspace</span>
                            <ArrowRight className="h-4 w-4" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            )}
          </div>

          {/* Pinned Footer */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#1E1B4B]/8 pt-4 text-[11.5px] text-[#4E4B73]">
            <span className="whitespace-nowrap">
              Already have an account?{" "}
              <Link href="/login" className="font-semibold text-[#1E1B4B] hover:text-[#5B5896] hover:underline">
                Log in
              </Link>
            </span>
            <Link
              href="/register"
              className="whitespace-nowrap font-semibold text-[#5B5896] hover:text-[#1E1B4B] hover:underline"
            >
              Looking for a job? Applicant Sign Up →
            </Link>
          </div>
        </div>

        {/* Right Panel: Shared 5-Card Animated Orbiting Carousel */}
        <div className="lg:col-span-6">
          <AuthOrbitingCarouselPanel />
        </div>
      </div>
    </>
  );
}
