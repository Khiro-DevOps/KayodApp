"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { notFound } from "next/navigation";
import { toast } from "sonner";
import DevRoleToggle from "@/components/dev/DevRoleToggle";
import { resetApplicantTestData } from "@/app/actions/debug";
import {
  getDevUserApplicationsAction,
  type DevApplicationSummary,
} from "@/app/actions/dev-role-toggle";
import {
  getStageForStatus,
  getStatusesForStage,
  UI_STAGES,
  type UiStageKey,
} from "@/lib/application-stages";

const ALL_STATUSES = UI_STAGES.flatMap((stage) =>
  getStatusesForStage(stage.key)
);

const OPEN_STAGES = UI_STAGES.slice(
  0,
  UI_STAGES.findIndex(
    (stage) => stage.key === "hired" || stage.key === "closed"
  )
);

const PRESET_STATUS_KEYS = [
  "offer_declined",
  "offer_expired",
  "withdrawn",
] as const;

const PRESET_STATUSES = PRESET_STATUS_KEYS.filter((status) =>
  ALL_STATUSES.includes(status)
);

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getCanonicalStatus(stageKey: UiStageKey): string | undefined {
  return getStatusesForStage(stageKey)[0];
}

export default function DevToolsPage() {
  const [isPending, startTransition] = useTransition();
  const [applicationId, setApplicationId] = useState("");
  const [email, setEmail] = useState("");
  const [userApps, setUserApps] = useState<DevApplicationSummary[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [activeStage, setActiveStage] = useState<UiStageKey | null>(null);
  const [activeStatus, setActiveStatus] = useState<string | null>(null);
  const [activeTechSubStage, setActiveTechSubStage] = useState<
    "default" | "proposal" | "confirmed" | null
  >(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [resetTargetId, setResetTargetId] = useState("");
  const [deleteOffboardingRows, setDeleteOffboardingRows] = useState(false);

  const loadUserApplications = useCallback(async (targetEmail?: string) => {
    setLoadingApps(true);
    try {
      const res = await getDevUserApplicationsAction(targetEmail);
      if (res.success && res.applications) {
        setUserApps(res.applications);
      }
    } finally {
      setLoadingApps(false);
    }
  }, []);

  useEffect(() => {
    void loadUserApplications();
  }, [loadUserApplications]);

  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  const trimmedAppId = applicationId.trim();
  const isValidUuid = UUID_REGEX.test(trimmedAppId);
  const controlsDisabled = !isValidUuid || isPending;

  const clearMessages = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const postStatus = (targetStatus: string, targetStageKey?: UiStageKey) => {
    clearMessages();

    if (!isValidUuid) {
      const message = "Enter a valid application UUID first.";
      setErrorMsg(message);
      toast.error(message);
      return;
    }

    startTransition(async () => {
      try {
        const response = await fetch("/dev/control", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            action: "update_stage",
            applicationId: trimmedAppId,
            stage: targetStatus,
          }),
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
          const message =
            result.error ?? "Failed to update application stage.";

          setErrorMsg(message);
          toast.error(message);
          return;
        }

        const resolvedStage =
          targetStageKey ?? getStageForStatus(targetStatus);
        setActiveStage(resolvedStage);
        setActiveStatus(targetStatus);
        if (resolvedStage !== "technical_interview") {
          setActiveTechSubStage(null);
        }

        const message =
          result.message ??
          `Application moved to ${targetStatus}.`;

        setSuccessMsg(message);
        toast.success(message);
        void loadUserApplications(email);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Failed to update application stage.";

        setErrorMsg(message);
        toast.error(message);
      }
    });
  };

  const postTechnicalSubStage = (
    subStage: "default" | "proposal" | "confirmed"
  ) => {
    clearMessages();

    if (!isValidUuid) {
      const message = "Enter a valid application UUID first.";
      setErrorMsg(message);
      toast.error(message);
      return;
    }

    startTransition(async () => {
      try {
        const response = await fetch("/dev/control", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            action: "set_technical_interview_stage",
            applicationId: trimmedAppId,
            subStage,
          }),
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
          const message =
            result.error ?? "Failed to update technical interview stage.";
          setErrorMsg(message);
          toast.error(message);
          return;
        }

        setActiveStage("technical_interview");
        setActiveStatus("technical_interview");
        setActiveTechSubStage(subStage);

        const message =
          result.message ?? `Technical Interview updated to ${subStage}.`;
        setSuccessMsg(message);
        toast.success(message);
        void loadUserApplications(email);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Failed to update technical interview stage.";
        setErrorMsg(message);
        toast.error(message);
      }
    });
  };

  const handleNextStage = () => {
    if (OPEN_STAGES.length === 0) return;
    const currentIndex = activeStage
      ? OPEN_STAGES.findIndex((stage) => stage.key === activeStage)
      : -1;
    const nextStage =
      OPEN_STAGES[(currentIndex + 1) % OPEN_STAGES.length];
    const canonical = getCanonicalStatus(nextStage.key);
    if (!canonical) return;
    postStatus(canonical, nextStage.key);
  };

  const handleResetInterviewState = () => {
    clearMessages();

    if (!isValidUuid) {
      const message = "Enter a valid application UUID first.";
      setErrorMsg(message);
      toast.error(message);
      return;
    }

    startTransition(async () => {
      try {
        const response = await fetch("/dev/control", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "reset_interview_state",
            applicationId: trimmedAppId,
          }),
        });
        const result = await response.json();

        if (!response.ok || !result.success) {
          const message = result.error ?? "Failed to reset interview state.";
          setErrorMsg(message);
          toast.error(message);
          return;
        }

        const message = result.message ?? "Interview state reset.";
        setSuccessMsg(message);
        toast.success(message);
        void loadUserApplications(email);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Failed to reset interview state.";
        setErrorMsg(message);
        toast.error(message);
      }
    });
  };

  const handleResetOfferTest = () => {
    clearMessages();

    startTransition(async () => {
      try {
        const response = await fetch("/api/dev/reset-application", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            applicationId: isValidUuid ? trimmedAppId : undefined,
          }),
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
          const message = result.error ?? "Failed to reset offer test.";
          setErrorMsg(message);
          toast.error(message);
          return;
        }

        setActiveStage("offer");
        setActiveStatus("offer");
        const message = "Offer chain reset to 'offer' stage.";
        setSuccessMsg(message);
        toast.success(message);
        void loadUserApplications(email);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Failed to reset offer test.";
        setErrorMsg(message);
        toast.error(message);
      }
    });
  };

  const handleReset = () => {
    clearMessages();

    const target = email.trim() || "the currently authenticated account";

    if (
      !window.confirm(
        `Are you sure you want to delete test application data for ${target}?`
      )
    ) {
      return;
    }

    startTransition(async () => {
      const result = await resetApplicantTestData(
        email.trim() || undefined
      );

      if (!result.success) {
        const message = result.error ?? "Failed to reset test data.";
        setErrorMsg(message);
        toast.error(message);
        return;
      }

      const message =
        result.message ??
        "Test application data reset successfully.";

      setSuccessMsg(message);
      toast.success(message);
    });
  };

  return (
    <main className="min-h-screen bg-slate-950 px-6 py-10 text-white">
      <div className="mx-auto max-w-5xl">
        <div className="mb-8">
          <h1 className="text-3xl font-bold">
            🛠 Centralized Dev Control Matrix
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Development-only controls for testing the Kayod hiring workflow.
          </p>
        </div>

        <section className="mb-6 rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl">
          <h2 className="text-xl font-semibold">
            1. Set Application Stage
          </h2>

          <p className="mt-1 text-sm text-slate-400">
            Change the pipeline stage of a specific application.
          </p>

          <div className="mt-5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-sm font-medium text-slate-300">
                Your Applications (includes hired &amp; closed)
              </label>
              <button
                type="button"
                disabled={loadingApps}
                onClick={() => void loadUserApplications(email)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-xs font-medium text-slate-300 hover:border-purple-500/60 hover:text-white disabled:opacity-50"
              >
                {loadingApps ? "Loading..." : "Refresh List"}
              </button>
            </div>
            {userApps.length > 0 ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {userApps.map((app) => {
                  const selected = trimmedAppId === app.id;
                  return (
                    <button
                      key={app.id}
                      type="button"
                      onClick={() => {
                        setApplicationId(app.id);
                        setActiveStatus(app.status);
                        setActiveStage(getStageForStatus(app.status));
                        clearMessages();
                      }}
                      className={`rounded-xl border p-3 text-left transition ${selected
                        ? "border-purple-500 bg-purple-950/40"
                        : "border-slate-800 bg-slate-950 hover:border-slate-700"
                        }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-white">
                          {app.jobTitle}
                        </span>
                        <span className="shrink-0 rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-bold uppercase text-purple-300">
                          {app.status}
                        </span>
                      </div>
                      <p className="mt-1 truncate font-mono text-[11px] text-slate-400">
                        {app.id}
                      </p>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                {loadingApps
                  ? "Loading applications..."
                  : "No job applications found for this account."}
              </p>
            )}
          </div>

          <div className="mt-5">
            <label className="mb-2 block text-sm font-medium text-slate-300">
              Application UUID
            </label>

            <input
              type="text"
              value={applicationId}
              onChange={(event) => setApplicationId(event.target.value)}
              placeholder="Enter application UUID"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 text-sm outline-none transition focus:border-purple-500"
            />
          </div>

          <div className="mt-5">
            <label className="mb-2 block text-sm font-medium text-slate-300">
              Stage
            </label>
            <div className="flex flex-wrap gap-2">
              {UI_STAGES.map((stage) => {
                const canonical = getCanonicalStatus(stage.key);
                const isActive = activeStage === stage.key;
                return (
                  <button
                    key={stage.key}
                    type="button"
                    disabled={controlsDisabled || !canonical}
                    aria-pressed={isActive}
                    onClick={() => {
                      if (canonical) {
                        postStatus(canonical, stage.key);
                      }
                    }}
                    className={`rounded-lg border px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${isActive
                      ? "border-purple-500 bg-purple-600 text-white"
                      : "border-slate-700 bg-slate-950 text-slate-200 hover:border-purple-500/60 hover:bg-slate-800"
                      }`}
                  >
                    {stage.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={controlsDisabled}
              onClick={handleResetInterviewState}
              className="rounded-lg border border-sky-500/40 bg-sky-950/60 px-4 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-900/70 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Reset Interview State
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={handleResetOfferTest}
              className="rounded-lg border border-amber-500/40 bg-amber-950/60 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-900/70 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Reset Offer Stage (Clean Default)
            </button>
          </div>

          <div className="mt-5">
            <label className="mb-2 block text-sm font-medium text-slate-300">
              Sub-status
            </label>
            {activeStage === "technical_interview" ? (
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { key: "default", label: "default", isDefault: true },
                    { key: "proposal", label: "proposal", isDefault: false },
                    {
                      key: "confirmed",
                      label: "confirmed interview",
                      isDefault: false,
                    },
                  ] as const
                ).map((item) => {
                  const isSelected = activeTechSubStage === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      disabled={controlsDisabled}
                      aria-pressed={isSelected}
                      onClick={() => postTechnicalSubStage(item.key)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${isSelected
                        ? "border-purple-400 bg-purple-600 text-white"
                        : "border-slate-700 bg-slate-950 text-slate-300 hover:border-purple-500/60 hover:bg-slate-800"
                        }`}
                    >
                      <span>{item.label}</span>
                      {item.isDefault && (
                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                          default
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : activeStage ? (
              <div className="flex flex-wrap gap-2">
                {getStatusesForStage(activeStage).map((status) => {
                  const canonical = getCanonicalStatus(activeStage);
                  const isDefault = status === canonical;
                  const isSelected = activeStatus === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      disabled={controlsDisabled}
                      aria-pressed={isSelected}
                      onClick={() => postStatus(status, activeStage)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${isSelected
                        ? "border-purple-400 bg-purple-600 text-white"
                        : "border-slate-700 bg-slate-950 text-slate-300 hover:border-purple-500/60 hover:bg-slate-800"
                        }`}
                    >
                      <span>{status}</span>
                      {isDefault && (
                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                          default
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                No stage selected yet. Set a stage to choose a sub-status.
              </p>
            )}
          </div>

          <div className="mt-5">
            <label className="mb-2 block text-sm font-medium text-slate-300">
              Presets
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={controlsDisabled}
                onClick={handleNextStage}
                className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Next stage
              </button>

              {PRESET_STATUSES.map((status) => (
                <button
                  key={status}
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => postStatus(status)}
                  className={`rounded-lg border px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${activeStatus === status
                    ? "border-purple-500 bg-purple-600 text-white"
                    : "border-slate-700 bg-slate-950 text-slate-200 hover:border-purple-500/60 hover:bg-slate-800"
                    }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          {errorMsg && (
            <div className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="mt-4 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
              {successMsg}
            </div>
          )}

          <p className="mt-4 text-xs text-slate-400">
            Raw status write only. No employee or offer rows are created, no notifications are sent, no hire or offer logic runs.
          </p>
        </section>

        <section className="mb-6 rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl">
          <h2 className="text-xl font-semibold">
            2. Account Role Switcher
          </h2>

          <p className="mt-1 text-sm text-slate-400">
            Enter an email to change that account&apos;s development role.
            Leave it empty to use the currently authenticated account.
          </p>

          <div className="mt-5">
            <label className="mb-2 block text-sm font-medium text-slate-300">
              Account Email
            </label>

            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="example@email.com"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 text-sm outline-none transition focus:border-purple-500"
            />
          </div>

          <div className="mt-5">
            <DevRoleToggle
              email={email}
              onSuccess={(message) => {
                setErrorMsg(null);
                setSuccessMsg(message);
              }}
              onError={(message) => {
                setSuccessMsg(null);
                setErrorMsg(message);
              }}
            />
          </div>
        </section>

        <section className="rounded-2xl border border-red-900/60 bg-slate-900 p-6 shadow-xl">
          <h2 className="text-xl font-semibold text-red-300">
            3. Reset Test Data
          </h2>

          <p className="mt-1 text-sm text-slate-400">
            Deletes the selected account&apos;s job applications and
            interview schedules. The profile and uploaded resumes remain.
          </p>

          <button
            type="button"
            disabled={isPending}
            onClick={handleReset}
            className="mt-5 rounded-lg bg-red-600 px-5 py-3 text-sm font-semibold transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isPending ? "Resetting..." : "Reset Test Data"}
          </button>
        </section>

        <section className="mt-6 rounded-2xl border border-indigo-800/60 bg-slate-900 p-6 shadow-xl">
          <h2 className="text-xl font-semibold text-indigo-200">
            4. Reset Employee Status to Active
          </h2>

          <p className="mt-1 text-sm text-slate-400">
            Resets an <code className="text-indigo-300">onboarding</code> or{" "}
            <code className="text-indigo-300">separated</code> employee back to{" "}
            <code className="text-indigo-300">active</code> and cancels (or deletes) their
            offboarding cases for clean re-testing. Leave Employee/User ID blank to target
            the Account Email above or current user.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Employee ID or User ID (optional)
              </label>
              <input
                type="text"
                value={resetTargetId}
                onChange={(e) => setResetTargetId(e.target.value)}
                placeholder="UUID (employee_id or user_id)"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
              />
            </div>

            <label className="flex items-center gap-2.5 pt-5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={deleteOffboardingRows}
                onChange={(e) => setDeleteOffboardingRows(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-950 text-indigo-500"
              />
              Delete test offboarding_cases rows (instead of marking cancelled)
            </label>
          </div>

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={isPending}
              onClick={() => {
                clearMessages();
                startTransition(async () => {
                  const trimmed = resetTargetId.trim();
                  const res = await fetch("/dev/control", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      action: "reset_employee_active",
                      employee_id: trimmed || undefined,
                      email: email.trim() || undefined,
                      delete_offboarding_cases: deleteOffboardingRows,
                    }),
                  });
                  const json = await res.json();
                  if (!res.ok || !json.success) {
                    const msg = json.error ?? "Failed to reset employee status.";
                    setErrorMsg(msg);
                    toast.error(msg);
                    return;
                  }
                  setSuccessMsg(json.message);
                  toast.success(json.message);
                });
              }}
              className="rounded-lg bg-[#1C1A4E] border border-indigo-400/40 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-900 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPending ? "Resetting..." : "Reset Employee Status to Active"}
            </button>

            <button
              type="button"
              disabled={isPending}
              onClick={() => {
                clearMessages();
                startTransition(async () => {
                  const trimmed = resetTargetId.trim();
                  const res = await fetch("/dev/control", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      action: "simulate_offboarding_lwd",
                      employee_id: trimmed || undefined,
                      email: email.trim() || undefined,
                    }),
                  });
                  const json = await res.json();
                  if (!res.ok || !json.success) {
                    const msg = json.error ?? "Failed to simulate Last Working Day.";
                    setErrorMsg(msg);
                    toast.error(msg);
                    return;
                  }
                  setSuccessMsg(json.message);
                  toast.success(json.message);
                });
              }}
              className="rounded-lg border border-amber-500/50 bg-amber-950/50 px-5 py-2.5 text-sm font-semibold text-amber-200 transition hover:bg-amber-900/60 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Simulate Last Working Day Reached
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}