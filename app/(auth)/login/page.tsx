"use client";

import Link from "next/link";
import { KayodLogo } from "@/components/brand/KayodLogo";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useActionState, useEffect, useState } from "react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import {
  AuthOrbitalRings,
  AuthOrbitingCarouselPanel,
} from "@/components/auth/AuthShowcase";
import { login } from "../actions";

export default function LoginPage() {
  return (
    <Suspense>
      <AuthOrbitalRings />
      <div className="relative z-10 flex min-h-[calc(100dvh-3rem)] items-center justify-center py-4 sm:py-8">
        <LoginForm />
      </div>
    </Suspense>
  );
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const error = searchParams.get("error");
  const next = searchParams.get("next") ?? "";
  const [showPassword, setShowPassword] = useState(false);

  const [state, formAction, pending] = useActionState(login, {
    error: null,
    success: false,
  });

  useEffect(() => {
    if (state.success) {
      router.replace("/dashboard");
    }
  }, [router, state.success]);

  const registerHref = next
    ? `/register?next=${encodeURIComponent(next)}`
    : "/register";

  return (
    <div className="relative z-10 grid w-full max-w-5xl grid-cols-1 overflow-hidden rounded-[24px] border border-[#1E1B4B]/10 bg-white shadow-[0_20px_50px_rgba(30,27,75,0.08)] lg:grid-cols-12">
      {/* Left Panel: Clean White Auth Card */}
      <div className="flex flex-col justify-between bg-white p-6 sm:p-8 lg:col-span-6 lg:p-10">
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center transition-opacity hover:opacity-90"
            >
              <KayodLogo variant="onLight" size="md" />
            </Link>
            <Link
              href="/jobs"
              className="inline-flex min-h-[38px] items-center rounded-full bg-[#ECEAF9] px-4 text-xs font-semibold text-[#5B5896] transition-colors hover:bg-[#DFDCFF]"
            >
              Browse jobs
            </Link>
          </div>

          <div>
            <h1 className="font-[family-name:var(--font-poppins)] text-2xl font-bold tracking-tight text-[#1E1B4B] sm:text-3xl">
              Welcome Back
            </h1>
            <p className="mt-1 text-sm text-[#4E4B73]">
              Log in to your Kayod HR, employee, or applicant account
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

          <form action={formAction} className="space-y-4">
            <input type="hidden" name="next" value={next} />

            <div className="space-y-1.5">
              <label htmlFor="email" className="block text-sm font-semibold text-[#1E1B4B]">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                placeholder="you@example.com"
                className="min-h-[44px] w-full rounded-[12px] border border-[#1E1B4B]/12 bg-[#F5F6FB] px-4 py-2.5 text-sm text-[#1E1B4B] placeholder:text-[#4E4B73]/60 outline-none transition-colors focus:border-[#5B5896] focus:bg-white focus:ring-2 focus:ring-[#5B5896]/15"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="password" className="block text-sm font-semibold text-[#1E1B4B]">
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  className="inline-flex min-h-[32px] items-center text-xs font-semibold text-[#5B5896] transition-colors hover:text-[#1E1B4B] hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  maxLength={72}
                  placeholder="Enter your password"
                  className="min-h-[44px] w-full rounded-[12px] border border-[#1E1B4B]/12 bg-[#F5F6FB] py-2.5 pl-4 pr-12 text-sm text-[#1E1B4B] placeholder:text-[#4E4B73]/60 outline-none transition-colors focus:border-[#5B5896] focus:bg-white focus:ring-2 focus:ring-[#5B5896]/15"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-1 top-1/2 flex h-[38px] w-[38px] -translate-y-1/2 items-center justify-center rounded-[10px] text-[#4E4B73] transition-colors hover:bg-[#ECEAF9] hover:text-[#1E1B4B]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={pending}
              className="inline-flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-[14px] bg-[#1E1B4B] px-5 py-3 font-[family-name:var(--font-poppins)] text-sm font-semibold text-white transition-colors hover:bg-[#2C2866] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span>{pending ? "Logging in..." : "Log In"}</span>
              {!pending ? <ArrowRight className="h-4 w-4" /> : null}
            </button>
          </form>
        </div>

        <div className="mt-6 space-y-2 border-t border-[#1E1B4B]/8 pt-4 text-center text-sm text-[#4E4B73]">
          <p>
            New here?{" "}
            <Link
              href={registerHref}
              className="font-semibold text-[#1E1B4B] transition-colors hover:text-[#5B5896] hover:underline"
            >
              Create an account
            </Link>
          </p>
          <p className="text-xs text-[#4E4B73]/85">
            <Link
              href="/"
              className="font-medium text-[#5B5896] transition-colors hover:text-[#1E1B4B] hover:underline"
            >
              Back to Home
            </Link>
            <span className="mx-2 text-[#1E1B4B]/20" aria-hidden="true">
              /
            </span>
            <Link
              href="/jobs"
              className="font-medium text-[#5B5896] transition-colors hover:text-[#1E1B4B] hover:underline"
            >
              Browse Jobs
            </Link>
          </p>
        </div>
      </div>

      {/* Right Panel: Shared 5-Card Animated Orbiting Carousel */}
      <div className="lg:col-span-6">
        <AuthOrbitingCarouselPanel />
      </div>
    </div>
  );
}
