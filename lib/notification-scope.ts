export type NotificationPortalScope = "applicant" | "employee" | "hr";

const EMPLOYEE_ONLY_TYPES = new Set([
  "leave_status_changed",
  "payroll_processed",
  "schedule_published",
  "hire_confirmed",
  "welcome",
]);

export function isValidPortalScope(
  value: unknown
): value is NotificationPortalScope {
  return value === "applicant" || value === "employee" || value === "hr";
}

export function inferNotificationPortalScope(params: {
  portalScope?: string | null;
  actionUrl?: string | null;
  type?: string | null;
}): NotificationPortalScope {
  if (isValidPortalScope(params.portalScope)) {
    return params.portalScope;
  }

  const url = String(params.actionUrl ?? "").trim().toLowerCase();
  const type = String(params.type ?? "").trim().toLowerCase();

  if (url.startsWith("/hr")) {
    return "hr";
  }
  if (url.startsWith("/employee")) {
    return "employee";
  }
  if (url.startsWith("/applicant") || url.startsWith("/job-offer")) {
    return "applicant";
  }
  if (EMPLOYEE_ONLY_TYPES.has(type)) {
    return "employee";
  }
  if (type === "application_submitted") {
    return "hr";
  }
  return "applicant";
}

export function resolveActivePortalScopeFromPathname(
  pathname?: string | null,
  fallbackRole?: string | null
): NotificationPortalScope {
  const path = String(pathname ?? "").trim().toLowerCase();
  if (path.startsWith("/hr")) {
    return "hr";
  }
  if (path.startsWith("/employee")) {
    return "employee";
  }
  if (path.startsWith("/applicant")) {
    return "applicant";
  }

  const role = String(fallbackRole ?? "").trim().toLowerCase();
  if (role === "employee") {
    return "employee";
  }
  if (role === "hr" || role === "hr_manager" || role === "admin") {
    return "hr";
  }
  return "applicant";
}

export function filterNotificationsForPortal<
  T extends {
    id: string;
    portal_scope?: string | null;
    action_url?: string | null;
    type?: string | null;
  },
>(items: T[], scope: NotificationPortalScope): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    if (!item?.id || seen.has(item.id)) continue;
    const itemScope = inferNotificationPortalScope({
      portalScope: item.portal_scope,
      actionUrl: item.action_url,
      type: item.type,
    });
    if (itemScope !== scope) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

function formatContractDateShort(value: string | null | undefined): string {
  if (!value) return "Start Date";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export interface SeparationTransitionCopy {
  category:
    | "voluntary_resignation"
    | "authorized_cause"
    | "end_of_contract"
    | "just_cause_termination";
  title: string;
  body: string;
}

export function buildSeparationTransitionNotification(params: {
  separationType?: string | null;
  reason?: string | null;
  companyName?: string | null;
  positionTitle?: string | null;
  startDate?: string | null;
  lastWorkingDay?: string | null;
}): SeparationTransitionCopy {
  const rawType = `${params.separationType ?? ""} ${params.reason ?? ""}`
    .trim()
    .toLowerCase();
  const companyName = params.companyName?.trim() || "your previous employer";
  const positionTitle = params.positionTitle?.trim() || "Employee";
  const startDateLabel = params.startDate
    ? formatContractDateShort(params.startDate)
    : "Hire Date";
  const lwdLabel = params.lastWorkingDay
    ? formatContractDateShort(params.lastWorkingDay)
    : "Separation Date";

  if (
    rawType.includes("voluntary_resignation") ||
    rawType.includes("resignation")
  ) {
    return {
      category: "voluntary_resignation",
      title: "Applicant Portal Ready & Work Experience Added",
      body: `Thank you for your time with ${companyName}. Your Applicant Portal is active again, and your verified role as ${positionTitle} (${startDateLabel} – ${lwdLabel}) has been added to your account's work experience. Your COE and Final Pay records remain available in your Profile.`,
    };
  }

  if (
    rawType.includes("authorized_cause") ||
    rawType.includes("redundancy") ||
    rawType.includes("retrenchment") ||
    rawType.includes("layoff") ||
    rawType.includes("closure")
  ) {
    return {
      category: "authorized_cause",
      title: "Career Transition Support & Verified Work Experience",
      body: `We appreciate your contributions to ${companyName}. Your Applicant Portal is ready to support your next opportunity, and your verified tenure as ${positionTitle} (${startDateLabel} – ${lwdLabel}) is saved in your account's work experience. You can access your COE and Final Pay documents anytime in your Profile.`,
    };
  }

  if (
    rawType.includes("end_of_contract") ||
    rawType.includes("contract_completion") ||
    rawType.includes("fixed_term")
  ) {
    return {
      category: "end_of_contract",
      title: "Contract Completed — Applicant Portal & Experience Updated",
      body: `Thank you for completing your engagement with ${companyName}. Your Applicant Portal is active for new roles, and your verified experience as ${positionTitle} (${startDateLabel} – ${lwdLabel}) is recorded on your account.`,
    };
  }

  return {
    category: "just_cause_termination",
    title: "Account Transitioned to Applicant Portal",
    body: `Your employment with ${companyName} concluded on ${lwdLabel}, and your account has been transitioned back to the Applicant Portal. Your verified work experience (${positionTitle}, ${startDateLabel} – ${lwdLabel}) and separation records remain accessible in your Profile.`,
  };
}
