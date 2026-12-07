"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  Building2,
  Calendar,
  CalendarCheck2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  FileWarning,
  Home,
  Laptop,
  LogOut,
  Mail,
  Search,
  ShieldAlert,
  Users,
  Video,
  X,
} from "lucide-react";
import { JOB_LEVEL_LABELS, type JobLevel } from "@/lib/rbac/permissions";
import { getJobLevelBadgeClasses } from "@/lib/workforce-hierarchy";
import {
  ALL_WEEK_DAYS_SHORT,
  normalizeShortWorkDays,
} from "@/lib/schedule-policy";
import { validateAndClassifyOvertimeRequest } from "@/lib/shift-calculations";
import {
  assignTeamOvertimeAction,
  reviewGeofenceExceptionAction,
  reviewTeamLeaveRequestAction,
  reviewTeamOvertimeRequestAction,
  reviewTeamWorkModeRequestAction,
  saveWorkModeOverrideAction,
  updateDirectReportScheduleAction,
} from "./actions";
import { formatGeofenceCategoryLabel } from "@/lib/geofence-exceptions";
import SupervisorUndertimeQueue, {
  type SupervisorUndertimeItem,
} from "@/components/undertime/SupervisorUndertimeQueue";
import { getTodayPhtDayShort } from "@/lib/undertime";
import { OFFENSE_CATEGORIES, formatManilaDate, type IncidentStatus } from "@/lib/incident-reports";
import { createIncidentReportAction } from "@/app/actions/incident-reports";
import SupervisorTechnicalInterviewsCard, {
  type SupervisorTechnicalInterviewItem,
} from "@/components/interviews/SupervisorTechnicalInterviewsCard";
import { isTerminalApplicationStatus } from "@/lib/technical-interviews";
import TeamOffboardingPanel, {
  type TeamOffboardingCaseItem,
} from "@/components/offboarding/TeamOffboardingPanel";

export interface SupervisorFiledIncident {
  id: string;
  caseNumber: string;
  employeeId: string;
  employeeName: string;
  employeePosition: string;
  incidentDate: string;
  offenseCategory: string;
  policyViolated: string | null;
  description: string;
  status: IncidentStatus;
  nteIssuedAt: string | null;
  nteDeadlineAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface TeamGeofenceExceptionItem {
  id: string;
  attendanceLogId: string;
  employeeId: string;
  employeeName: string;
  jobTitle: string;
  distanceMeters: number;
  allowedRadiusMeters: number;
  gpsAccuracyMeters: number | null;
  justificationCategory: string;
  justificationNote: string;
  reviewStatus: "pending_tl_review" | "validated" | "escalated_ir";
  reviewerRemarks: string | null;
  createdAt: string;
}

function getSupervisorIncidentStatusMeta(status: IncidentStatus): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case "draft":
      return {
        label: "Pending HR Review",
        badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
      };
    case "nte_issued":
      return {
        label: "NTE Issued (Awaiting Explanation)",
        badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
      };
    case "explanation_submitted":
    case "under_review":
      return {
        label: "Under HR Review",
        badgeClass: "border-indigo-200 bg-indigo-50 text-indigo-800",
      };
    case "resolved":
    case "dismissed":
      return {
        label: "Closed by HR",
        badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
      };
  }
}

export interface TeamApprovalItem {
  id: string;
  kind: "leave" | "overtime" | "work_mode";
  employeeId: string;
  employeeName: string;
  employeeInitials: string;
  employeeJobTitle: string;
  badgeLabel: string;
  dateRangeLabel: string;
  reason: string | null;
  requiresDocVerification: boolean;
  overtimeType?: "regular_ot" | "rdot";
  createdAt: string | null;
}

export type TeamLiveShiftStatus =
  | "working"
  | "on_break"
  | "on_lunch"
  | "overbreak"
  | "clocked_out"
  | "not_clocked_in";

export interface TeamDirectReport {
  id: string;
  employeeNumber: string;
  fullName: string;
  initials: string;
  email: string | null;
  jobTitle: string;
  jobLevel: JobLevel;
  workMode: "onsite" | "hybrid" | "wfh";
  todayWorkMode: "onsite" | "wfh" | "off";
  isEmergencyOverride: boolean;
  overrideReason: string | null;
  hybridOnsiteDays: string[];
  shiftStart: string;
  shiftEnd: string;
  workDays: string[];
  dailyWorkModes?: Record<string, "onsite" | "wfh" | "rest">;
  employmentStatus: string;
  liveShiftStatus?: TeamLiveShiftStatus;
  departmentName: string | null;
}

function getLiveShiftStatusMeta(status?: TeamLiveShiftStatus): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  switch (status) {
    case "working":
      return {
        label: "Working",
        badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
        dotClass: "bg-emerald-500",
      };
    case "on_break":
      return {
        label: "On Break",
        badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
        dotClass: "bg-amber-500",
      };
    case "on_lunch":
      return {
        label: "On Lunch",
        badgeClass: "border-sky-200 bg-sky-50 text-sky-700",
        dotClass: "bg-sky-500",
      };
    case "overbreak":
      return {
        label: "Overbreak",
        badgeClass: "border-rose-300 bg-rose-50 text-rose-700 font-bold",
        dotClass: "bg-rose-500",
      };
    case "clocked_out":
      return {
        label: "Clocked Out",
        badgeClass: "border-slate-200 bg-slate-100 text-slate-600",
        dotClass: "bg-slate-400",
      };
    default:
      return {
        label: "Not Clocked In",
        badgeClass: "border-slate-200 bg-slate-50 text-slate-600",
        dotClass: "bg-slate-400",
      };
  }
}

type TeamSubTab = "roster" | "approvals" | "interviews" | "offboarding";
type WorkModeFilter = "All" | "Onsite" | "Hybrid" | "WFH";
type LiveStatusFilter = "all" | "working" | "on_break" | "on_lunch" | "overbreak" | "not_clocked_in";
type DrawerTab = "roster" | "override" | "ot" | "incident";

const FILTER_OPTIONS: WorkModeFilter[] = ["All", "Onsite", "Hybrid", "WFH"];

const QUICK_REASONS = [
  "Typhoon / transport disruption",
  "Urgent onsite client support",
  "Office power / network outage",
];

const DEFAULT_WEEK_DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
];

const SHORT_DAY_MAP: Record<string, string> = {
  monday: "Mon",
  mon: "Mon",
  tuesday: "Tue",
  tue: "Tue",
  wednesday: "Wed",
  wed: "Wed",
  thursday: "Thu",
  thu: "Thu",
  friday: "Fri",
  fri: "Fri",
  saturday: "Sat",
  sat: "Sat",
  sunday: "Sun",
  sun: "Sun",
};

function formatTime12h(timeStr?: string | null): string {
  if (!timeStr) return "08:00 AM";
  const parts = timeStr.split(":");
  const hRaw = parseInt(parts[0] ?? "", 10);
  if (Number.isNaN(hRaw)) return timeStr;
  const mStr = (parts[1] ?? "00").slice(0, 2).padStart(2, "0");
  const ampm = hRaw >= 12 ? "PM" : "AM";
  const h = hRaw % 12 || 12;
  return `${h < 10 ? `0${h}` : h}:${mStr} ${ampm}`;
}

function summarizeWorkDays(workDays: string[]): string {
  const list = workDays.length > 0 ? workDays : DEFAULT_WEEK_DAYS;
  const normalized = list.map(
    (d) => SHORT_DAY_MAP[d.trim().toLowerCase()] ?? d.slice(0, 3),
  );
  if (
    normalized.length === 5 &&
    normalized[0] === "Mon" &&
    normalized[1] === "Tue" &&
    normalized[2] === "Wed" &&
    normalized[3] === "Thu" &&
    normalized[4] === "Fri"
  ) {
    return "Mon–Fri";
  }
  if (
    normalized.length === 6 &&
    normalized[0] === "Mon" &&
    normalized[5] === "Sat"
  ) {
    return "Mon–Sat";
  }
  return normalized.join(", ");
}

function formatWorkModeLabel(mode: TeamDirectReport["workMode"]): string {
  if (mode === "wfh") return "WFH";
  if (mode === "hybrid") return "Hybrid";
  return "Onsite";
}

function getWorkModeBadgeClasses(mode: TeamDirectReport["workMode"]): string {
  if (mode === "wfh") {
    return "border-indigo-200 bg-indigo-50 text-indigo-700";
  }
  if (mode === "hybrid") {
    return "border-purple-200 bg-purple-50 text-purple-700";
  }
  return "border-slate-200 bg-slate-100 text-slate-700";
}

function formatTodayModeLabel(mode: TeamDirectReport["todayWorkMode"]): string {
  if (mode === "wfh") return "WFH Today";
  if (mode === "off") return "Rest Day";
  return "Onsite Today";
}

function getTodayModeBadgeClasses(
  mode: TeamDirectReport["todayWorkMode"],
): string {
  if (mode === "wfh") {
    return "border-indigo-200 bg-indigo-50 text-indigo-700";
  }
  if (mode === "off") {
    return "border-slate-200 bg-slate-100 text-slate-600";
  }
  return "border-emerald-200 bg-emerald-50 text-emerald-700";
}

export default function TeamHubClient({
  directReports,
  pendingApprovals = [],
  pendingUndertimes = [],
  filedIncidents = [],
  geofenceExceptions = [],
  technicalInterviews = [],
  teamOffboardingCases = [],
  initialTab = "roster",
  queryError = null,
  todayDateLabel = "",
}: {
  directReports: TeamDirectReport[];
  pendingApprovals?: TeamApprovalItem[];
  pendingUndertimes?: SupervisorUndertimeItem[];
  filedIncidents?: SupervisorFiledIncident[];
  geofenceExceptions?: TeamGeofenceExceptionItem[];
  technicalInterviews?: SupervisorTechnicalInterviewItem[];
  teamOffboardingCases?: TeamOffboardingCaseItem[];
  initialTab?: TeamSubTab;
  queryError?: string | null;
  todayDateLabel?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [activeTab, setActiveTab] = useState<TeamSubTab>(initialTab);
  const activeTechnicalInterviews = technicalInterviews.filter(
    (item) => !isTerminalApplicationStatus(item.applicationStatus)
  );
  const [approvalRemarks, setApprovalRemarks] = useState<Record<string, string>>({});
  const [processingApprovalId, setProcessingApprovalId] = useState<string | null>(null);
  const [processingGeofenceId, setProcessingGeofenceId] = useState<string | null>(null);
  const [escalatingExceptionId, setEscalatingExceptionId] = useState<string | null>(null);

  const pendingGeofenceExceptions = geofenceExceptions.filter(
    (g) => g.reviewStatus === "pending_tl_review"
  );
  const pendingGeofenceEmployeeIds = new Set(
    pendingGeofenceExceptions.map((g) => g.employeeId)
  );

  const handleValidateGeofenceException = (exc: TeamGeofenceExceptionItem) => {
    setProcessingGeofenceId(exc.id);
    startTransition(async () => {
      try {
        const res = await reviewGeofenceExceptionAction({
          exceptionId: exc.id,
          decision: "validated",
          remarks: (approvalRemarks[exc.id] ?? "").trim() || undefined,
        });
        if (!res.ok) {
          toast.error(res.error ?? "Failed to validate attendance.");
          return;
        }
        toast.success(`Validated out-of-zone attendance for ${exc.employeeName}.`);
        router.refresh();
      } finally {
        setProcessingGeofenceId(null);
      }
    });
  };

  const handleEscalateGeofenceToIncident = (exc: TeamGeofenceExceptionItem) => {
    const member = directReports.find((m) => m.id === exc.employeeId);
    if (!member) {
      toast.error("Direct report not found in active roster.");
      return;
    }
    setEscalatingExceptionId(exc.id);
    setIrTargetMember(member);
    setIrIncidentDate(exc.createdAt.slice(0, 10));
    setIrOffenseCategory(OFFENSE_CATEGORIES[0]);
    setIrPolicyViolated("Geofence Attendance Policy");
    setIrDescription(
      `Out-of-Zone Clock-In Escalation: ${exc.employeeName} clocked in ${exc.distanceMeters}m away from their ${exc.allowedRadiusMeters}m assigned workzone.\nReason Category: ${formatGeofenceCategoryLabel(exc.justificationCategory)}\nEmployee Note: ${exc.justificationNote}`
    );
    setIrEvidenceFiles([]);
  };

  const handleSupervisorApprovalDecision = (
    item: TeamApprovalItem,
    decision: "approve" | "reject",
  ) => {
    const remarks = (approvalRemarks[item.id] ?? "").trim();
    if (decision === "reject" && remarks.length < 3) {
      toast.error("Please enter a brief rejection reason (at least 3 characters).");
      return;
    }
    setProcessingApprovalId(item.id);
    startTransition(async () => {
      try {
        const res =
          item.kind === "leave"
            ? await reviewTeamLeaveRequestAction({
                requestId: item.id,
                decision,
                remarks,
              })
            : item.kind === "work_mode"
              ? await reviewTeamWorkModeRequestAction({
                  requestId: item.id,
                  decision,
                  remarks,
                })
              : await reviewTeamOvertimeRequestAction({
                  requestId: item.id,
                  decision,
                  remarks,
                });
        if (!res.ok) {
          toast.error(res.error || "Failed to process request.");
          return;
        }
        toast.success(
          decision === "approve"
            ? item.kind === "work_mode"
              ? `Approved ${item.employeeName}'s work mode change.`
              : `Approved & forwarded ${item.employeeName}'s ${item.kind} request to HR.`
            : `Rejected ${item.employeeName}'s ${item.kind.replace("_", " ")} request.`,
        );
        router.refresh();
      } finally {
        setProcessingApprovalId(null);
      }
    });
  };
  const [searchQuery, setSearchQuery] = useState("");
  const [modeFilter, setModeFilter] = useState<WorkModeFilter>("All");
  const [statusFilter, setStatusFilter] = useState<LiveStatusFilter>("all");
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("roster");
  const [incidentsOpen, setIncidentsOpen] = useState(false);

  // Supervisor Incident Report modal state
  const [irTargetMember, setIrTargetMember] = useState<TeamDirectReport | null>(null);
  const [irIncidentDate, setIrIncidentDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [irOffenseCategory, setIrOffenseCategory] = useState<string>(
    OFFENSE_CATEGORIES[0],
  );
  const [irPolicyViolated, setIrPolicyViolated] = useState("");
  const [irDescription, setIrDescription] = useState("");
  const [irEvidenceFiles, setIrEvidenceFiles] = useState<File[]>([]);
  const [expandedIncidentIds, setExpandedIncidentIds] = useState<Record<string, boolean>>({});

  const toggleIncidentExpanded = (id: string) => {
    setExpandedIncidentIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleOpenIrModal = (member: TeamDirectReport) => {
    setIrTargetMember(member);
    setIrIncidentDate(new Date().toISOString().slice(0, 10));
    setIrOffenseCategory(OFFENSE_CATEGORIES[0]);
    setIrPolicyViolated("");
    setIrDescription("");
    setIrEvidenceFiles([]);
  };

  const handleSubmitSupervisorIr = (e: React.FormEvent) => {
    e.preventDefault();
    if (!irTargetMember) return;

    const fd = new FormData();
    fd.set("employeeId", irTargetMember.id);
    fd.set("incidentDate", irIncidentDate);
    fd.set("offenseCategory", irOffenseCategory);
    if (irPolicyViolated.trim()) {
      fd.set("policyViolated", irPolicyViolated.trim());
    }
    fd.set("description", irDescription.trim());
    for (const file of irEvidenceFiles) {
      fd.append("evidence", file);
    }

    startTransition(async () => {
      const res = await createIncidentReportAction(fd);
      if (!res.success) {
        toast.error(res.error || "Failed to submit incident report.");
        return;
      }
      toast.success(
        res.message ||
          `Draft incident report filed for ${irTargetMember.fullName} and routed to HR.`,
      );
      if (escalatingExceptionId) {
        await reviewGeofenceExceptionAction({
          exceptionId: escalatingExceptionId,
          decision: "escalated_ir",
          remarks: "Escalated to HR Incident Report",
        });
        setEscalatingExceptionId(null);
      }
      setIrTargetMember(null);
      router.refresh();
    });
  };
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [overrideMode, setOverrideMode] = useState<"wfh" | "onsite">("wfh");
  const [overrideReason, setOverrideReason] = useState<string>("");
  const [isEditingSchedule, setIsEditingSchedule] = useState(false);
  const [isAssigningOt, setIsAssigningOt] = useState(false);
  const [otWorkDate, setOtWorkDate] = useState(
    todayDateLabel || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }),
  );
  const [otStartTime, setOtStartTime] = useState("08:00");
  const [otEndTime, setOtEndTime] = useState("17:00");
  const [otReason, setOtReason] = useState("");
  const [editShiftStart, setEditShiftStart] = useState("08:00");
  const [editShiftEnd, setEditShiftEnd] = useState("17:00");
  const [editDailyModes, setEditDailyModes] = useState<
    Record<string, "onsite" | "wfh" | "rest">
  >({
    Mon: "onsite",
    Tue: "onsite",
    Wed: "onsite",
    Thu: "onsite",
    Fri: "onsite",
    Sat: "rest",
    Sun: "rest",
  });

  const selectedMember = useMemo(
    () => directReports.find((m) => m.id === selectedMemberId) ?? null,
    [directReports, selectedMemberId],
  );

  const openMemberModal = (member: TeamDirectReport, initialDrawerTab: DrawerTab = "roster") => {
    setSelectedMemberId(member.id);
    setDrawerTab(initialDrawerTab);
    setOverrideMode(member.todayWorkMode === "wfh" ? "wfh" : "onsite");
    setOverrideReason(member.overrideReason ?? "");
    setIsEditingSchedule(true);
    setIsAssigningOt(true);
    setIrIncidentDate(new Date().toISOString().slice(0, 10));
    setIrOffenseCategory(OFFENSE_CATEGORIES[0]);
    setIrPolicyViolated("");
    setIrDescription("");
    setIrEvidenceFiles([]);
    const defaultDate =
      todayDateLabel || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    const memberCheck = validateAndClassifyOvertimeRequest({
      workDate: defaultDate,
      startTime: (member.shiftEnd || "17:00").slice(0, 5),
      endTime: (member.shiftEnd || "17:00").slice(0, 5),
      workDays: member.workDays,
      dailyWorkModes: member.dailyWorkModes ?? null,
      shiftStart: member.shiftStart,
      shiftEnd: member.shiftEnd,
    });
    setOtWorkDate(defaultDate);
    if (memberCheck.isRestDay) {
      setOtStartTime((member.shiftStart || "08:00").slice(0, 5));
      setOtEndTime((member.shiftEnd || "17:00").slice(0, 5));
    } else {
      const endHm = (member.shiftEnd || "17:00").slice(0, 5);
      const [h, m] = endHm.split(":").map(Number);
      const nextH = String(((Number.isFinite(h) ? h : 17) + 2) % 24).padStart(2, "0");
      setOtStartTime(endHm);
      setOtEndTime(`${nextH}:${String(Number.isFinite(m) ? m : 0).padStart(2, "0")}`);
    }
    setOtReason("");
    setEditShiftStart((member.shiftStart || "08:00").slice(0, 5));
    setEditShiftEnd((member.shiftEnd || "17:00").slice(0, 5));
    const normalizedDays = normalizeShortWorkDays(
      member.workDays.length > 0 ? member.workDays : DEFAULT_WEEK_DAYS,
    );
    const activeDays =
      normalizedDays.length > 0
        ? normalizedDays
        : ["Mon", "Tue", "Wed", "Thu", "Fri"];
    const hybridOnsiteNormalized = normalizeShortWorkDays(member.hybridOnsiteDays);
    const initialDaily: Record<string, "onsite" | "wfh" | "rest"> = {};
    for (const day of ALL_WEEK_DAYS_SHORT) {
      const saved = member.dailyWorkModes?.[day];
      if (saved === "onsite" || saved === "wfh" || saved === "rest") {
        initialDaily[day] = saved;
      } else if (!activeDays.includes(day)) {
        initialDaily[day] = "rest";
      } else if (member.workMode === "wfh") {
        initialDaily[day] = "wfh";
      } else if (member.workMode === "hybrid" && hybridOnsiteNormalized.length > 0) {
        initialDaily[day] = hybridOnsiteNormalized.includes(day) ? "onsite" : "wfh";
      } else {
        initialDaily[day] = "onsite";
      }
    }
    setEditDailyModes(initialDaily);
  };

  const memberOtGuardrail = useMemo(() => {
    if (!selectedMember) return null;
    return validateAndClassifyOvertimeRequest({
      workDate: otWorkDate,
      startTime: otStartTime,
      endTime: otEndTime,
      workDays: selectedMember.workDays,
      dailyWorkModes: selectedMember.dailyWorkModes ?? null,
      shiftStart: selectedMember.shiftStart,
      shiftEnd: selectedMember.shiftEnd,
    });
  }, [selectedMember, otWorkDate, otStartTime, otEndTime]);

  const handleAssignTeamOvertime = () => {
    if (!selectedMember || !memberOtGuardrail) return;
    if (!memberOtGuardrail.valid) {
      toast.error(memberOtGuardrail.error || "Invalid overtime window.");
      return;
    }
    startTransition(async () => {
      const res = await assignTeamOvertimeAction({
        employeeId: selectedMember.id,
        workDate: otWorkDate,
        startTime: otStartTime,
        endTime: otEndTime,
        overtimeType: memberOtGuardrail.resolvedType,
        reason: otReason,
      });
      if (!res.ok) {
        toast.error(res.error || "Failed to assign overtime.");
        return;
      }
      toast.success(
        `Overtime assigned for ${selectedMember.fullName} and routed to HR for final approval.`,
      );
      setIsAssigningOt(false);
      setOtReason("");
      router.refresh();
    });
  };

  const closeMemberModal = () => {
    setSelectedMemberId(null);
    setOverrideReason("");
    setIsEditingSchedule(false);
  };

  useEffect(() => {
    if (!selectedMemberId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedMemberId(null);
        setOverrideReason("");
        setIsEditingSchedule(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedMemberId]);

  const editWorkDays = useMemo(
    () =>
      ALL_WEEK_DAYS_SHORT.filter(
        (day) => editDailyModes[day] === "onsite" || editDailyModes[day] === "wfh",
      ),
    [editDailyModes],
  );

  const setDayMode = (day: string, mode: "onsite" | "wfh" | "rest") => {
    setEditDailyModes((prev) => ({
      ...prev,
      [day]: mode,
    }));
  };

  const setAllActiveDaysMode = (mode: "onsite" | "wfh") => {
    setEditDailyModes((prev) => {
      const next: Record<string, "onsite" | "wfh" | "rest"> = { ...prev };
      for (const day of ALL_WEEK_DAYS_SHORT) {
        if (next[day] !== "rest") {
          next[day] = mode;
        }
      }
      return next;
    });
  };

  const handleSaveSchedule = () => {
    if (!selectedMember) return;
    if (editWorkDays.length < 1) {
      toast.error("Select at least 1 working day.");
      return;
    }
    if (editWorkDays.length > 6) {
      toast.error(
        "DOLE compliance requires at least 1 rest day per week (max 6 working days).",
      );
      return;
    }

    const hasOnsite = editWorkDays.some((d) => editDailyModes[d] === "onsite");
    const hasWfh = editWorkDays.some((d) => editDailyModes[d] === "wfh");
    const derivedWorkMode: "onsite" | "wfh" | "hybrid" =
      hasOnsite && hasWfh ? "hybrid" : hasWfh ? "wfh" : "onsite";

    startTransition(async () => {
      const res = await updateDirectReportScheduleAction({
        employeeId: selectedMember.id,
        shiftStart: editShiftStart,
        shiftEnd: editShiftEnd,
        workDays: editWorkDays,
        workMode: derivedWorkMode,
        dailyWorkModes: editDailyModes,
      });
      if (!res.ok) {
        toast.error(res.error ?? "Failed to update weekly schedule.");
        return;
      }
      toast.success(`Updated ${selectedMember.fullName}'s per-day shift & work mode roster.`);
      setIsEditingSchedule(false);
      router.refresh();
    });
  };

  const handleSaveOverride = () => {
    if (!selectedMember) return;
    if (overrideReason.trim().length < 3) {
      toast.error("Please enter a brief reason (at least 3 characters).");
      return;
    }

    const formData = new FormData();
    formData.set("employee_id", selectedMember.id);
    formData.set("override_mode", overrideMode);
    formData.set("reason", overrideReason.trim());

    startTransition(async () => {
      const res = await saveWorkModeOverrideAction(formData);
      if (!res.ok) {
        toast.error(res.error ?? "Failed to save work mode override.");
        return;
      }
      toast.success(
        `Updated ${selectedMember.fullName}'s work mode for today to ${
          overrideMode === "wfh" ? "WFH (Emergency)" : "Onsite (Emergency)"
        }.`,
      );
      router.refresh();
    });
  };

  const handleClearOverride = () => {
    if (!selectedMember) return;

    const formData = new FormData();
    formData.set("employee_id", selectedMember.id);
    formData.set("override_mode", "clear");

    startTransition(async () => {
      const res = await saveWorkModeOverrideAction(formData);
      if (!res.ok) {
        toast.error(res.error ?? "Failed to clear work mode override.");
        return;
      }
      setOverrideReason("");
      toast.success(
        `Cleared emergency override for ${selectedMember.fullName}.`,
      );
      router.refresh();
    });
  };

  const todayShortDay = useMemo(() => {
    if (todayDateLabel && /^\d{4}-\d{2}-\d{2}$/.test(todayDateLabel)) {
      return getTodayPhtDayShort(new Date(`${todayDateLabel}T12:00:00+08:00`));
    }
    return getTodayPhtDayShort();
  }, [todayDateLabel]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return directReports.filter((member) => {
      if (modeFilter !== "All") {
        if (member.workMode !== modeFilter.toLowerCase()) return false;
      }
      if (statusFilter !== "all") {
        const live = member.liveShiftStatus ?? "not_clocked_in";
        if (statusFilter === "not_clocked_in") {
          if (live !== "not_clocked_in" && live !== "clocked_out") return false;
        } else if (live !== statusFilter) {
          return false;
        }
      }
      if (!q) return true;
      const levelLabel = JOB_LEVEL_LABELS[member.jobLevel].toLowerCase();
      return (
        member.fullName.toLowerCase().includes(q) ||
        member.jobTitle.toLowerCase().includes(q) ||
        member.employeeNumber.toLowerCase().includes(q) ||
        levelLabel.includes(q) ||
        (member.departmentName?.toLowerCase().includes(q) ?? false) ||
        (member.email?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [directReports, searchQuery, modeFilter, statusFilter]);

  const activeIncidentCount = useMemo(
    () => filedIncidents.filter((i) => !["resolved", "dismissed"].includes(i.status)).length,
    [filedIncidents],
  );
  const totalPendingApprovals =
    pendingApprovals.length +
    pendingUndertimes.length +
    pendingGeofenceExceptions.length;

  return (
    <div className="space-y-5">
      {queryError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
          Unable to load direct reports: {queryError}
        </div>
      ) : null}

      {/* Action-Required Strip (1-Line Desktop / 2x2 Mobile Grid) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setActiveTab("approvals")}
          className="text-left cursor-pointer group"
        >
          <WorkspaceCard variant="glass" className="p-3.5 transition-all group-hover:border-[#1E1B4B]/25">
            <div className="flex items-center gap-3">
              <WorkspaceIconBadge tone={totalPendingApprovals > 0 ? "amber" : "indigo"}>
                <ClipboardCheck className="h-4 w-4" />
              </WorkspaceIconBadge>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-[#5B5896] truncate">
                  Pending Approvals
                </p>
                <p className="text-lg font-extrabold text-[#1E1B4B] leading-tight">
                  {totalPendingApprovals}
                </p>
              </div>
            </div>
          </WorkspaceCard>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("interviews")}
          className="text-left cursor-pointer group"
        >
          <WorkspaceCard variant="glass" className="p-3.5 transition-all group-hover:border-[#1E1B4B]/25">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3 min-w-0">
                <WorkspaceIconBadge tone="indigo">
                  <Video className="h-4 w-4" />
                </WorkspaceIconBadge>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-[#5B5896] truncate">
                    Technical Interviews
                  </p>
                  <p className="text-lg font-extrabold text-[#1E1B4B] leading-tight">
                    {activeTechnicalInterviews.length}
                  </p>
                </div>
              </div>
              {activeTechnicalInterviews.length > 0 && (
                <span className="shrink-0 text-[11px] font-semibold text-[#1E1B4B] opacity-75 group-hover:opacity-100 transition-opacity">
                  Open →
                </span>
              )}
            </div>
          </WorkspaceCard>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("offboarding")}
          className="text-left cursor-pointer group"
        >
          <WorkspaceCard variant="glass" className="p-3.5 transition-all group-hover:border-[#1E1B4B]/25">
            <div className="flex items-center gap-3">
              <WorkspaceIconBadge tone={teamOffboardingCases.length > 0 ? "amber" : "indigo"}>
                <LogOut className="h-4 w-4" />
              </WorkspaceIconBadge>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-[#5B5896] truncate">
                  Offboarding Cases
                </p>
                <p className="text-lg font-extrabold text-[#1E1B4B] leading-tight">
                  {teamOffboardingCases.length}
                </p>
              </div>
            </div>
          </WorkspaceCard>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab("roster");
            setIncidentsOpen(true);
          }}
          className="text-left cursor-pointer group"
        >
          <WorkspaceCard variant="glass" className="p-3.5 transition-all group-hover:border-[#1E1B4B]/25">
            <div className="flex items-center gap-3">
              <WorkspaceIconBadge tone={activeIncidentCount > 0 ? "rose" : "indigo"}>
                <FileWarning className="h-4 w-4" />
              </WorkspaceIconBadge>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-[#5B5896] truncate">
                  Active Incident Reports
                </p>
                <p className="text-lg font-extrabold text-[#1E1B4B] leading-tight">
                  {activeIncidentCount}
                </p>
              </div>
            </div>
          </WorkspaceCard>
        </button>
      </div>

      {/* Full-Width Segmented Tab Bar */}
      <div className="w-full grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-[20px] border border-slate-200 bg-white p-1.5 shadow-[0_6px_24px_rgb(30,27,75,0.04)]">
        <button
          type="button"
          onClick={() => setActiveTab("roster")}
          className={`w-full inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[14px] py-2.5 px-3 text-sm font-semibold transition-all cursor-pointer ${
            activeTab === "roster"
              ? "bg-[#1E1B4B] text-white shadow-sm"
              : "text-slate-600 hover:bg-[#1E1B4B]/[0.04] hover:text-[#1E1B4B]"
          }`}
        >
          <span>Roster</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-bold leading-none ${
              activeTab === "roster"
                ? "bg-[#343072] text-white"
                : "bg-indigo-100 text-[#1E1B4B]"
            }`}
          >
            {directReports.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("approvals")}
          className={`w-full inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[14px] py-2.5 px-3 text-sm font-semibold transition-all cursor-pointer ${
            activeTab === "approvals"
              ? "bg-[#1E1B4B] text-white shadow-sm"
              : "text-slate-600 hover:bg-[#1E1B4B]/[0.04] hover:text-[#1E1B4B]"
          }`}
        >
          <span>Approvals</span>
          {totalPendingApprovals > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold leading-none ${
                activeTab === "approvals"
                  ? "bg-[#343072] text-white"
                  : "bg-amber-100 text-amber-800"
              }`}
            >
              {totalPendingApprovals}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("interviews")}
          className={`w-full inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[14px] py-2.5 px-3 text-sm font-semibold transition-all cursor-pointer ${
            activeTab === "interviews"
              ? "bg-[#1E1B4B] text-white shadow-sm"
              : "text-slate-600 hover:bg-[#1E1B4B]/[0.04] hover:text-[#1E1B4B]"
          }`}
        >
          <span>Interviews</span>
          {activeTechnicalInterviews.length > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold leading-none ${
                activeTab === "interviews"
                  ? "bg-[#343072] text-white"
                  : "bg-indigo-100 text-[#1E1B4B]"
              }`}
            >
              {activeTechnicalInterviews.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("offboarding")}
          className={`w-full inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[14px] py-2.5 px-3 text-sm font-semibold transition-all cursor-pointer ${
            activeTab === "offboarding"
              ? "bg-[#1E1B4B] text-white shadow-sm"
              : "text-slate-600 hover:bg-[#1E1B4B]/[0.04] hover:text-[#1E1B4B]"
          }`}
        >
          <span>Offboarding</span>
          {teamOffboardingCases.length > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold leading-none ${
                activeTab === "offboarding"
                  ? "bg-[#343072] text-white"
                  : "bg-amber-100 text-amber-800"
              }`}
            >
              {teamOffboardingCases.length}
            </span>
          )}
        </button>
      </div>

      {activeTab === "roster" ? (
        <div className="space-y-4">
          {/* Search + Work Mode + Live Status Filter Toolbar */}
          <WorkspaceCard variant="glass" className="p-3.5 space-y-2.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by name, role, ID, email, or department..."
                  className="w-full rounded-xl border border-indigo-100 bg-white py-2 pl-9 pr-3 text-sm text-[#171542] placeholder:text-slate-400 focus:border-[#1E1B4B] focus:outline-none focus:ring-2 focus:ring-[#1E1B4B]/15"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {FILTER_OPTIONS.map((option) => {
                  const isSelected = modeFilter === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      onClick={() => setModeFilter(option)}
                      className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-[#1E1B4B] text-white shadow-xs"
                          : "border border-slate-200/80 bg-white text-slate-600 hover:text-[#1E1B4B]"
                      }`}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 border-t border-[#1E1B4B]/[0.06] pt-2.5">
              {(
                [
                  { key: "all", label: "All Status" },
                  { key: "working", label: "Working" },
                  { key: "on_break", label: "On Break" },
                  { key: "on_lunch", label: "On Lunch" },
                  { key: "overbreak", label: "Overbreak" },
                  { key: "not_clocked_in", label: "Not Clocked In" },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setStatusFilter(pill.key)}
                  className={`rounded-xl px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    statusFilter === pill.key
                      ? pill.key === "overbreak"
                        ? "bg-rose-600 text-white"
                        : "bg-[#1E1B4B] text-white"
                      : "border border-slate-200/80 bg-white text-[#5B5896] hover:text-[#1E1B4B]"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </WorkspaceCard>

          {directReports.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center shadow-xs">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EDE9F9] text-[#1E1B4B]">
                <Users className="h-6 w-6" />
              </div>
              <p className="mt-3 text-sm font-semibold text-[#1E1B4B]">
                No Active Direct Reports
              </p>
              <p className="mt-1 text-xs text-[#5d5a75]">
                Employees assigned to report to you by HR will appear here.
              </p>
            </div>
          ) : filteredReports.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center shadow-xs">
              <p className="text-sm font-semibold text-[#1E1B4B]">
                No matching team members
              </p>
              <p className="mt-1 text-xs text-[#5d5a75]">
                Try clearing your search or switching work setup filters.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredReports.map((member) => {
                const shiftText = `${formatTime12h(
                  member.shiftStart,
                )} – ${formatTime12h(member.shiftEnd)}`;
                const daysSummary = summarizeWorkDays(member.workDays);

                return (
                  <div
                    key={member.id}
                    className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-5 shadow-xs transition-colors hover:border-[#1E1B4B]/30"
                  >
                    <div className="space-y-4">
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#ECEAF9] text-sm font-bold text-[#1E1B4B] border border-indigo-200">
                            {member.initials}
                          </div>
                          <div className="min-w-0">
                            <h2 className="truncate text-sm font-semibold text-[#171542]">
                              {member.fullName}
                            </h2>
                            <p className="truncate text-xs text-[#5d5a75]">
                              {member.jobTitle}
                            </p>
                          </div>
                        </div>

                        <span
                          className={`whitespace-nowrap shrink-0 inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${getJobLevelBadgeClasses(
                            member.jobLevel,
                          )}`}
                        >
                          {JOB_LEVEL_LABELS[member.jobLevel]}
                        </span>
                      </div>

                      {/* Today's Effective Work Mode Strip */}
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-[#F8FAFC] px-3 py-2">
                        <span className="text-[11px] font-semibold text-[#5d5a75]">
                          Today&apos;s Work Mode
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getTodayModeBadgeClasses(
                              member.todayWorkMode,
                            )}`}
                          >
                            {member.todayWorkMode === "wfh" ? (
                              <Home className="h-3 w-3" />
                            ) : member.todayWorkMode === "onsite" ? (
                              <Building2 className="h-3 w-3" />
                            ) : (
                              <Calendar className="h-3 w-3" />
                            )}
                            {formatTodayModeLabel(member.todayWorkMode)}
                          </span>
                          {member.isEmergencyOverride ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              <ShieldAlert className="h-3 w-3" />
                              Emergency Override
                            </span>
                          ) : null}
                          {pendingGeofenceEmployeeIds.has(member.id) ? (
                            <button
                              type="button"
                              onClick={() => setActiveTab("approvals")}
                              className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer"
                            >
                              Outside Zone (Needs Review)
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {/* 2x2 Structured Metadata Grid */}
                      <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-100 bg-[#FAF9F6]/90 p-3 text-xs">
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Department
                          </p>
                          <p className="truncate font-medium text-[#171542]">
                            {member.departmentName ?? "Unassigned"}
                          </p>
                        </div>

                        <div className="min-w-0 space-y-0.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Contract Setup
                          </p>
                          <div>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getWorkModeBadgeClasses(
                                member.workMode,
                              )}`}
                            >
                              {member.workMode === "wfh" ? (
                                <Home className="h-3 w-3" />
                              ) : member.workMode === "hybrid" ? (
                                <Laptop className="h-3 w-3" />
                              ) : (
                                <Building2 className="h-3 w-3" />
                              )}
                              {formatWorkModeLabel(member.workMode)}
                            </span>
                          </div>
                        </div>

                        <div className="min-w-0 space-y-0.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Shift Schedule
                          </p>
                          <p className="truncate font-medium text-[#171542]">
                            {shiftText}
                          </p>
                          <p className="truncate text-[11px] text-[#5d5a75]">
                            {daysSummary}
                          </p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1">
                            {ALL_WEEK_DAYS_SHORT.map((dayShort) => {
                              const isTodayPill =
                                dayShort.toLowerCase() === todayShortDay.toLowerCase();
                              const dayAssigned = member.dailyWorkModes
                                ? member.dailyWorkModes[dayShort] !== "rest"
                                : normalizeShortWorkDays(member.workDays).includes(dayShort);
                              return (
                                <span
                                  key={dayShort}
                                  className={`rounded-md border px-1.5 py-0.5 text-[9px] font-bold ${
                                    isTodayPill
                                      ? "border-[#0F172A] bg-[#0F172A] text-white shadow-xs"
                                      : dayAssigned
                                        ? "border-slate-200/80 bg-slate-50 text-slate-700"
                                        : "border-slate-200/60 bg-white text-slate-400"
                                  }`}
                                >
                                  {dayShort}
                                </span>
                              );
                            })}
                          </div>
                        </div>

                        <div className="min-w-0 space-y-0.5">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            ID &amp; Email
                          </p>
                          <p className="truncate font-medium text-[#171542]">
                            {member.employeeNumber}
                          </p>
                          <p className="truncate text-[11px] text-[#5d5a75]">
                            {member.email ?? "No email"}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Card Footer */}
                    {(() => {
                      const liveMeta = getLiveShiftStatusMeta(member.liveShiftStatus);
                      return (
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${liveMeta.badgeClass}`}
                          >
                            <span className={`h-2 w-2 rounded-full ${liveMeta.dotClass}`} />
                            {liveMeta.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => openMemberModal(member, "roster")}
                            className="inline-flex items-center justify-center rounded-xl bg-[#1E1B4B] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#2a2666] cursor-pointer"
                          >
                            Manage
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : activeTab === "approvals" ? (
        <div className="space-y-6">
          {pendingGeofenceExceptions.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-[#171542]">
                Geofence Exceptions ({pendingGeofenceExceptions.length})
              </h2>
              <div className="space-y-3">
                {pendingGeofenceExceptions.map((exc) => {
                  const busy = isPending && processingGeofenceId === exc.id;
                  return (
                    <div
                      key={exc.id}
                      className="rounded-2xl border border-amber-200/90 bg-white p-4 sm:p-5 shadow-[0_4px_20px_rgb(30,27,75,0.04)] space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-bold text-[#1E1B4B]">
                              {exc.employeeName}
                            </p>
                            <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-800">
                              Outside Zone ({exc.distanceMeters.toLocaleString()}m / max {exc.allowedRadiusMeters}m)
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-[#5B5896]">
                            {formatGeofenceCategoryLabel(exc.justificationCategory)} &bull;{" "}
                            {new Date(exc.createdAt).toLocaleString("en-PH", {
                              timeZone: "Asia/Manila",
                              month: "short",
                              day: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </p>
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                        {exc.justificationNote}
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleEscalateGeofenceToIncident(exc)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          Escalate to Incident Report
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleValidateGeofenceException(exc)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-bold text-white hover:bg-[#2a2666] disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          {busy ? "Validating..." : "Validate Attendance"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {pendingUndertimes.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-[#171542]">
                Undertime Requests ({pendingUndertimes.length})
              </h2>
              <SupervisorUndertimeQueue items={pendingUndertimes} />
            </div>
          )}
          {pendingApprovals.length === 0 &&
          pendingUndertimes.length === 0 &&
          pendingGeofenceExceptions.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white px-6 py-12 text-center shadow-xs">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EDE9F9] text-[#1E1B4B]">
                <CalendarCheck2 className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-lg font-bold text-[#171542]">
                All Caught Up!
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-sm text-[#5d5a75]">
                No pending leave, overtime, or undertime requests from your direct reports
                require supervisor review right now.
              </p>
            </div>
          ) : pendingApprovals.length > 0 ? (
          <div className="space-y-3">
            {pendingApprovals.map((item) => {
              const busy = isPending && processingApprovalId === item.id;
              return (
                <div
                  key={`${item.kind}-${item.id}`}
                  className="rounded-2xl border border-indigo-100/90 bg-white p-4 sm:p-5 shadow-[0_4px_20px_rgb(30,27,75,0.04)] space-y-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EDE9F9] text-xs font-bold text-[#1E1B4B]">
                        {item.employeeInitials}
                      </div>
                      <div>
                        <p className="text-sm font-bold text-[#171542]">
                          {item.employeeName}
                        </p>
                        <p className="text-xs text-[#5d5a75]">
                          {item.employeeJobTitle}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                          item.kind === "leave"
                            ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                            : item.kind === "work_mode"
                              ? "border-purple-200 bg-purple-50 text-purple-700"
                              : "border-amber-200 bg-amber-50 text-amber-800"
                        }`}
                      >
                        {item.badgeLabel}
                      </span>
                      {item.requiresDocVerification && (
                        <span className="rounded-full border border-purple-200 bg-purple-50 px-2.5 py-0.5 text-[11px] font-semibold text-purple-700">
                          HR Doc Verification
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#171542]">
                      <Calendar className="h-3.5 w-3.5 text-indigo-600" />
                      {item.dateRangeLabel}
                    </span>
                    {item.reason && (
                      <span className="text-slate-600 italic">
                        &ldquo;{item.reason}&rdquo;
                      </span>
                    )}
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center pt-1">
                    <input
                      type="text"
                      value={approvalRemarks[item.id] ?? ""}
                      onChange={(e) =>
                        setApprovalRemarks((prev) => ({
                          ...prev,
                          [item.id]: e.target.value,
                        }))
                      }
                      disabled={busy}
                      placeholder="Remarks (optional for approval, required for rejection)"
                      className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:bg-white"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          handleSupervisorApprovalDecision(item, "approve")
                        }
                        className="flex-1 sm:flex-none rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {busy
                          ? "Processing..."
                          : item.kind === "work_mode"
                            ? "Approve Override"
                            : "Approve & Forward to HR"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          handleSupervisorApprovalDecision(item, "reject")
                        }
                        className="flex-1 sm:flex-none rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
        </div>
      ) : activeTab === "interviews" ? (
        <SupervisorTechnicalInterviewsCard items={technicalInterviews} />
      ) : (
        <TeamOffboardingPanel cases={teamOffboardingCases} />
      )}

      {/* Right-Side Inspector Drawer (Desktop lg:) / Slide-Up Sheet (Mobile < lg) */}
      {selectedMember ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[70] flex items-end justify-end bg-slate-950/50 backdrop-blur-xs lg:items-stretch"
          onClick={closeMemberModal}
        >
          <div
            className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-slate-200/80 bg-white shadow-2xl lg:h-full lg:max-h-none lg:max-w-lg lg:rounded-t-none lg:rounded-l-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sticky Modal Header */}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#EDE9F9] to-indigo-100 text-sm font-bold text-[#1E1B4B]">
                  {selectedMember.initials}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-base font-bold text-[#171542]">
                      {selectedMember.fullName}
                    </h3>
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${getJobLevelBadgeClasses(
                        selectedMember.jobLevel,
                      )}`}
                    >
                      {JOB_LEVEL_LABELS[selectedMember.jobLevel]}
                    </span>
                  </div>
                  <p className="truncate text-xs text-[#5d5a75]">
                    {selectedMember.jobTitle} ·{" "}
                    {selectedMember.departmentName ?? "Unassigned"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeMemberModal}
                className="rounded-xl p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close details"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Drawer Tab Navigation */}
            <div className="grid grid-cols-4 gap-1 border-b border-slate-100 bg-[#F8F9FC] px-4 py-2 shrink-0">
              {(
                [
                  { key: "roster", label: "Weekly Roster" },
                  { key: "override", label: "Override" },
                  { key: "ot", label: "Assign OT" },
                  { key: "incident", label: "Incident" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setDrawerTab(tab.key)}
                  className={`rounded-xl px-2 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                    drawerTab === tab.key
                      ? "bg-[#1E1B4B] text-white"
                      : "text-[#5B5896] hover:bg-white hover:text-[#1E1B4B]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Scrollable Drawer Body */}
            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
              <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-100 bg-[#FAF9F6] p-4 text-xs">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Contract Work Setup
                  </p>
                  <p className="mt-1">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getWorkModeBadgeClasses(
                        selectedMember.workMode,
                      )}`}
                    >
                      {formatWorkModeLabel(selectedMember.workMode)}
                    </span>
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Today&apos;s Work Mode
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${getTodayModeBadgeClasses(
                        selectedMember.todayWorkMode,
                      )}`}
                    >
                      {formatTodayModeLabel(selectedMember.todayWorkMode)}
                    </span>
                    {selectedMember.isEmergencyOverride ? (
                      <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Override
                      </span>
                    ) : null}
                  </div>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Employee ID
                  </p>
                  <p className="mt-0.5 font-semibold text-[#171542]">
                    {selectedMember.employeeNumber}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Email
                  </p>
                  <p className="mt-0.5 flex items-center gap-1 font-medium text-[#171542]">
                    <Mail className="h-3 w-3 shrink-0 text-[#5d5a75]" />
                    <span className="truncate">
                      {selectedMember.email ?? "No email"}
                    </span>
                  </p>
                </div>
              </div>

              {/* Shift & Weekly Schedule */}
              {drawerTab === "roster" && (
              <div className="space-y-3 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#1E1B4B]">
                    <Clock className="h-4 w-4" />
                    <span>Shift &amp; Weekly Schedule</span>
                  </div>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => setIsEditingSchedule((prev) => !prev)}
                    className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1E1B4B] transition-colors hover:bg-indigo-100/70 disabled:opacity-50"
                  >
                    {isEditingSchedule ? "Cancel Edit" : "Edit Shift & Rest Days"}
                  </button>
                </div>

                {isEditingSchedule ? (
                  <div className="space-y-3 rounded-xl border border-indigo-100 bg-white p-3.5">
                    <div className="space-y-1.5">
                      <span className="block text-[11px] font-semibold text-[#171542]">
                        Quick Shift Presets
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { label: "Morning 8AM–5PM", start: "08:00", end: "17:00" },
                          { label: "Mid 2PM–11PM", start: "14:00", end: "23:00" },
                          { label: "Graveyard 10PM–7AM", start: "22:00", end: "07:00" },
                        ].map((preset) => {
                          const isActive =
                            editShiftStart === preset.start &&
                            editShiftEnd === preset.end;
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              disabled={isPending}
                              onClick={() => {
                                setEditShiftStart(preset.start);
                                setEditShiftEnd(preset.end);
                              }}
                              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                isActive
                                  ? "border-[#1E1B4B] bg-[#1E1B4B] text-white"
                                  : "border-slate-200 bg-slate-50 text-[#171542] hover:bg-slate-100"
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-semibold text-[#5d5a75]">
                          Shift Start
                        </span>
                        <input
                          type="time"
                          disabled={isPending}
                          value={editShiftStart}
                          onChange={(e) => setEditShiftStart(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#171542] focus:border-[#1E1B4B] focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-semibold text-[#5d5a75]">
                          Shift End
                        </span>
                        <input
                          type="time"
                          disabled={isPending}
                          value={editShiftEnd}
                          onChange={(e) => setEditShiftEnd(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#171542] focus:border-[#1E1B4B] focus:outline-none"
                        />
                      </label>
                    </div>

                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#171542]">
                          Per-Day Work Mode &amp; Rest Days
                        </span>
                        <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-[#1E1B4B]">
                          {editWorkDays.length} Work Days • {7 - editWorkDays.length} Rest Days
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => setAllActiveDaysMode("onsite")}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold text-[#171542] transition-colors hover:bg-slate-100 disabled:opacity-50"
                        >
                          <Building2 className="h-3 w-3" />
                          Set All Active Days Onsite
                        </button>
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => setAllActiveDaysMode("wfh")}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-[10px] font-semibold text-[#1E1B4B] transition-colors hover:bg-indigo-100 disabled:opacity-50"
                        >
                          <Home className="h-3 w-3" />
                          Set All Active Days WFH
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        {ALL_WEEK_DAYS_SHORT.map((day) => {
                          const mode = editDailyModes[day] ?? "rest";
                          const isTodayRow = day.toLowerCase() === todayShortDay.toLowerCase();
                          return (
                            <div
                              key={day}
                              className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
                                isTodayRow
                                  ? "border-[#0F172A] bg-[#0F172A] text-white"
                                  : "border-slate-200/80 bg-slate-50/60"
                              }`}
                            >
                              <span
                                className={`w-10 text-xs font-bold ${
                                  isTodayRow ? "text-white" : "text-[#171542]"
                                }`}
                              >
                                {day}
                              </span>
                              <div className="grid grid-cols-3 gap-1 flex-1 max-w-[240px]">
                                {(
                                  [
                                    { value: "onsite", label: "Onsite" },
                                    { value: "wfh", label: "WFH" },
                                    { value: "rest", label: "Rest" },
                                  ] as const
                                ).map((opt) => {
                                  const active = mode === opt.value;
                                  const activeStyle =
                                    opt.value === "onsite"
                                      ? "border-[#1E1B4B] bg-[#1E1B4B] text-white"
                                      : opt.value === "wfh"
                                        ? "border-indigo-600 bg-indigo-600 text-white"
                                        : "border-slate-500 bg-slate-600 text-white";
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      disabled={isPending}
                                      onClick={() => setDayMode(day, opt.value)}
                                      className={`rounded-lg border px-2 py-1 text-[10px] font-semibold transition-colors ${
                                        active
                                          ? activeStyle
                                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <p className="text-[10px] text-[#5d5a75]">
                        Assign Onsite, WFH, or Rest per day (DOLE requires at least 1 rest day/week). Employee &amp; HR are notified with the daily split.
                      </p>
                    </div>

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => setIsEditingSchedule(false)}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={handleSaveSchedule}
                        className="rounded-xl bg-[#1E1B4B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1E1B4B]/90 disabled:opacity-50"
                      >
                        {isPending ? "Saving..." : "Save Schedule"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#5d5a75]">Shift Hours</span>
                      <span className="font-semibold text-[#171542]">
                        {formatTime12h(selectedMember.shiftStart)} –{" "}
                        {formatTime12h(selectedMember.shiftEnd)}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <span className="flex items-center gap-1.5 text-xs text-[#5d5a75]">
                        <Calendar className="h-3.5 w-3.5" />
                        Weekly Work Days
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {(selectedMember.workDays.length > 0
                          ? selectedMember.workDays
                          : DEFAULT_WEEK_DAYS
                        ).map((day) => (
                          <span
                            key={day}
                            className="rounded-lg border border-indigo-200/80 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1E1B4B]"
                          >
                            {SHORT_DAY_MAP[day.trim().toLowerCase()] ?? day}
                          </span>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {selectedMember.workMode === "hybrid" ? (
                  <div className="space-y-1.5 border-t border-indigo-100 pt-2.5">
                    <span className="text-xs text-[#5d5a75]">
                      Hybrid Onsite Days
                    </span>
                    {selectedMember.hybridOnsiteDays.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedMember.hybridOnsiteDays.map((day) => (
                          <span
                            key={day}
                            className="rounded-lg border border-purple-200 bg-purple-50 px-2.5 py-1 text-[11px] font-semibold text-purple-800"
                          >
                            {SHORT_DAY_MAP[day.trim().toLowerCase()] ?? day}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs font-medium text-[#5d5a75]">
                        No fixed onsite days configured
                      </p>
                    )}
                  </div>
                ) : null}
              </div>
              )}

              {/* Assign / File Overtime */}
              {drawerTab === "ot" && (
              <div className="space-y-3 rounded-2xl border border-indigo-100 bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#1E1B4B]">
                    <CalendarCheck2 className="h-4 w-4 text-indigo-600" />
                    <span>Assign / File Overtime</span>
                  </div>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => setIsAssigningOt((prev) => !prev)}
                    className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-[11px] font-semibold text-[#1E1B4B] transition-colors hover:bg-indigo-100 disabled:opacity-50"
                  >
                    {isAssigningOt ? "Cancel" : "File OT for Staff"}
                  </button>
                </div>

                {isAssigningOt ? (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-3 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[10px] font-semibold text-[#5d5a75]">
                          Work Date
                        </span>
                        <input
                          type="date"
                          disabled={isPending}
                          value={otWorkDate}
                          onChange={(e) => {
                            const nextDate = e.target.value;
                            setOtWorkDate(nextDate);
                            if (selectedMember && nextDate) {
                              const check = validateAndClassifyOvertimeRequest({
                                workDate: nextDate,
                                startTime: otStartTime,
                                endTime: otEndTime,
                                workDays: selectedMember.workDays,
                                dailyWorkModes: selectedMember.dailyWorkModes ?? null,
                                shiftStart: selectedMember.shiftStart,
                                shiftEnd: selectedMember.shiftEnd,
                              });
                              if (check.isRestDay) {
                                setOtStartTime((selectedMember.shiftStart || "08:00").slice(0, 5));
                                setOtEndTime((selectedMember.shiftEnd || "17:00").slice(0, 5));
                              } else {
                                const endHm = (selectedMember.shiftEnd || "17:00").slice(0, 5);
                                const [h, m] = endHm.split(":").map(Number);
                                const nextH = String(((Number.isFinite(h) ? h : 17) + 2) % 24).padStart(2, "0");
                                setOtStartTime(endHm);
                                setOtEndTime(`${nextH}:${String(Number.isFinite(m) ? m : 0).padStart(2, "0")}`);
                              }
                            }
                          }}
                          className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#171542] focus:border-[#1E1B4B] focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-semibold text-[#5d5a75]">
                          Start
                        </span>
                        <input
                          type="time"
                          disabled={isPending}
                          value={otStartTime}
                          onChange={(e) => setOtStartTime(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#171542] focus:border-[#1E1B4B] focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-semibold text-[#5d5a75]">
                          End {otEndTime && otStartTime && otEndTime < otStartTime ? "(+1d)" : ""}
                        </span>
                        <input
                          type="time"
                          disabled={isPending}
                          value={otEndTime}
                          onChange={(e) => setOtEndTime(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#171542] focus:border-[#1E1B4B] focus:outline-none"
                        />
                      </label>
                    </div>
                    {memberOtGuardrail && (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3 py-2 text-[11px]">
                          <span className="font-semibold text-[#1E1B4B]">
                            {memberOtGuardrail.isRestDay
                              ? "Scheduled Rest Day → RDOT (1.30x)"
                              : "Scheduled Workday → Regular OT (1.25x, After Shift)"}
                          </span>
                          {memberOtGuardrail.durationHours > 0 && (
                            <span className="font-bold text-indigo-700">
                              {memberOtGuardrail.durationHours}h
                              {memberOtGuardrail.crossesMidnight ? " (+1d)" : ""}
                            </span>
                          )}
                        </div>
                        {!memberOtGuardrail.valid && memberOtGuardrail.error && (
                          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700">
                            {memberOtGuardrail.error}
                          </p>
                        )}
                      </div>
                    )}
                    <input
                      type="text"
                      disabled={isPending}
                      value={otReason}
                      onChange={(e) => setOtReason(e.target.value)}
                      placeholder="Reason / deliverable for overtime (routes to HR)"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-[#171542] focus:border-[#1E1B4B] focus:bg-white focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={
                          isPending ||
                          otReason.trim().length < 5 ||
                          !memberOtGuardrail?.valid
                        }
                        onClick={handleAssignTeamOvertime}
                        className="rounded-xl bg-[#1E1B4B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1E1B4B]/90 disabled:opacity-50"
                      >
                        {isPending ? "Submitting..." : "Submit OT to HR"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-[#5d5a75]">
                    Directly assign overtime for {selectedMember.fullName}; routes straight to HR for final approval.
                  </p>
                )}
              </div>
              )}

              {/* Emergency Work Mode Override */}
              {drawerTab === "override" && (
              <div className="space-y-3 rounded-2xl border border-amber-200/80 bg-amber-50/50 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                    <div>
                      <h4 className="text-xs font-bold text-[#171542]">
                        Emergency Work Mode Override
                      </h4>
                      <p className="text-[11px] text-[#5d5a75]">
                        Temporary override for today
                        {todayDateLabel ? ` (${todayDateLabel})` : ""} only.
                        Contract setup stays unchanged.
                      </p>
                    </div>
                  </div>
                  {selectedMember.isEmergencyOverride ? (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={handleClearOverride}
                      className="shrink-0 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => setOverrideMode("wfh")}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      overrideMode === "wfh"
                        ? "border-[#1E1B4B] bg-[#1E1B4B] text-white"
                        : "border-slate-200 bg-white text-[#171542] hover:bg-slate-50"
                    }`}
                  >
                    <Home className="h-3.5 w-3.5" />
                    WFH (Emergency)
                  </button>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => setOverrideMode("onsite")}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      overrideMode === "onsite"
                        ? "border-[#1E1B4B] bg-[#1E1B4B] text-white"
                        : "border-slate-200 bg-white text-[#171542] hover:bg-slate-50"
                    }`}
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    Onsite (Emergency)
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="override-reason-input"
                    className="block text-[11px] font-semibold text-[#171542]"
                  >
                    Reason (required)
                  </label>
                  <input
                    id="override-reason-input"
                    type="text"
                    disabled={isPending}
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="e.g., Typhoon / transport disruption"
                    className="w-full rounded-xl border border-amber-200 bg-white px-3 py-2 text-xs text-[#171542] placeholder:text-slate-400 focus:border-[#1E1B4B] focus:outline-none focus:ring-2 focus:ring-[#1E1B4B]/15"
                  />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {QUICK_REASONS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={isPending}
                        onClick={() => setOverrideReason(preset)}
                        className="rounded-lg border border-amber-200/80 bg-white px-2 py-0.5 text-[10px] font-medium text-amber-900 hover:bg-amber-100/70"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              )}

              {/* Report Incident inside Drawer */}
              {drawerTab === "incident" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData();
                  fd.set("employeeId", selectedMember.id);
                  fd.set("incidentDate", irIncidentDate);
                  fd.set("offenseCategory", irOffenseCategory);
                  if (irPolicyViolated.trim()) {
                    fd.set("policyViolated", irPolicyViolated.trim());
                  }
                  fd.set("description", irDescription.trim());
                  for (const file of irEvidenceFiles) {
                    fd.append("evidence", file);
                  }
                  startTransition(async () => {
                    const res = await createIncidentReportAction(fd);
                    if (!res.success) {
                      toast.error(res.error || "Failed to submit incident report.");
                      return;
                    }
                    toast.success(
                      res.message ||
                        `Draft incident report filed for ${selectedMember.fullName} and routed to HR.`,
                    );
                    closeMemberModal();
                    router.refresh();
                  });
                }}
                className="space-y-4 rounded-2xl border border-amber-200/80 bg-amber-50/30 p-4"
              >
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                    Confidential Draft to HR
                  </p>
                  <p className="mt-0.5 text-xs text-[#5B5896]">
                    Submit an incident report for {selectedMember.fullName} directly to HR.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#1E1B4B]">
                      Incident Date *
                    </label>
                    <input
                      type="date"
                      required
                      max={new Date().toISOString().slice(0, 10)}
                      value={irIncidentDate}
                      onChange={(e) => setIrIncidentDate(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-[#1E1B4B] focus:border-[#1E1B4B] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1E1B4B]">
                      Offense Category *
                    </label>
                    <div className="mt-1">
                      <WorkspaceSelect
                        value={irOffenseCategory}
                        onChange={(value) => setIrOffenseCategory(value)}
                        options={OFFENSE_CATEGORIES.map((cat) => ({
                          value: cat,
                          label: cat,
                        }))}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1E1B4B]">
                      Policy Violated (Optional)
                    </label>
                    <input
                      type="text"
                      value={irPolicyViolated}
                      onChange={(e) => setIrPolicyViolated(e.target.value)}
                      placeholder="e.g., Code of Conduct Sec. 4.2"
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-[#1E1B4B] focus:border-[#1E1B4B] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1E1B4B]">
                      Detailed Description *
                    </label>
                    <textarea
                      required
                      rows={4}
                      minLength={15}
                      value={irDescription}
                      onChange={(e) => setIrDescription(e.target.value)}
                      placeholder="Describe what happened objectively with dates, times, and witnesses..."
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-[#1E1B4B] focus:border-[#1E1B4B] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1E1B4B]">
                      Evidence Attachments (Optional)
                    </label>
                    <input
                      type="file"
                      multiple
                      accept="image/*,application/pdf"
                      onChange={(e) => setIrEvidenceFiles(Array.from(e.target.files ?? []))}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-[#1E1B4B]"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isPending || irDescription.trim().length < 15}
                    className="rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] disabled:opacity-50 cursor-pointer"
                  >
                    {isPending ? "Submitting..." : "Submit Draft to HR"}
                  </button>
                </div>
              </form>
              )}
            </div>

            {/* Sticky Drawer Footer */}
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-100 bg-white px-5 py-3.5">
              <button
                type="button"
                disabled={isPending}
                onClick={closeMemberModal}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>
              {drawerTab === "override" && (
                <button
                  type="button"
                  disabled={isPending || overrideReason.trim().length < 3}
                  onClick={handleSaveOverride}
                  className="rounded-xl bg-[#1E1B4B] px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2a2666] disabled:opacity-50 cursor-pointer"
                >
                  {isPending ? "Saving..." : "Save Override"}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Supervisor Report Incident Modal */}
      {irTargetMember ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 pb-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-700">
                  Confidential Draft to HR
                </p>
                <h2 className="mt-0.5 text-lg font-bold text-[#171542]">
                  Report Incident — {irTargetMember.fullName}
                </h2>
                <p className="mt-1 text-xs text-[#5d5a75]">
                  This report routes to HR Admin for review. The employee will
                  not see it unless HR formally issues a Notice to Explain.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIrTargetMember(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitSupervisorIr} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-[#171542]">
                    Incident Date
                  </label>
                  <input
                    type="date"
                    required
                    value={irIncidentDate}
                    onChange={(e) => setIrIncidentDate(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-[#171542] focus:border-[#1E1B4B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#171542]">
                    Offense Category
                  </label>
                  <div className="mt-1">
                    <WorkspaceSelect
                      value={irOffenseCategory}
                      onChange={setIrOffenseCategory}
                      options={OFFENSE_CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
                      ariaLabel="Offense Category"
                      triggerClassName="!py-2 !px-3 !text-sm"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171542]">
                  Policy / Rule Violated (Optional)
                </label>
                <input
                  type="text"
                  value={irPolicyViolated}
                  onChange={(e) => setIrPolicyViolated(e.target.value)}
                  placeholder="e.g., Attendance Policy Sec. 3.1"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-[#171542] focus:border-[#1E1B4B] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171542]">
                  Factual Description
                </label>
                <textarea
                  rows={4}
                  required
                  minLength={10}
                  value={irDescription}
                  onChange={(e) => setIrDescription(e.target.value)}
                  placeholder="Provide objective facts, dates, times, and context..."
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-[#171542] focus:border-[#1E1B4B] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#171542]">
                  Supporting Evidence (Optional, max 10 MB each)
                </label>
                <input
                  type="file"
                  multiple
                  onChange={(e) =>
                    setIrEvidenceFiles(Array.from(e.target.files ?? []))
                  }
                  className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setIrTargetMember(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2d2b68] disabled:opacity-50"
                >
                  {isPending ? "Submitting..." : "Submit Draft to HR"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* My Filed Incident Reports (Collapsible Operational Status Log) */}
      {activeTab === "roster" && filedIncidents.length > 0 ? (
        <WorkspaceCard variant="glass" className="p-5">
          <button
            type="button"
            onClick={() => setIncidentsOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <WorkspaceIconBadge tone={activeIncidentCount > 0 ? "rose" : "indigo"}>
                <FileWarning className="h-4 w-4" />
              </WorkspaceIconBadge>
              <div>
                <h2 className="text-sm font-bold text-[#1E1B4B]">
                  My Filed Incident Reports ({filedIncidents.length})
                </h2>
                <p className="text-xs text-[#5B5896]">
                  Operational status of incident reports you submitted to HR.
                </p>
              </div>
            </div>
            {incidentsOpen ? (
              <ChevronUp className="h-4 w-4 text-[#5B5896]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[#5B5896]" />
            )}
          </button>

          {incidentsOpen && (
          <div className="mt-4 divide-y divide-slate-100 border-t border-[#1E1B4B]/[0.06] pt-3">
            {filedIncidents.map((inc) => {
              const statusMeta = getSupervisorIncidentStatusMeta(inc.status);
              const isExpanded = Boolean(expandedIncidentIds[inc.id]);
              return (
                <div key={inc.id} className="py-3 first:pt-1 last:pb-0">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#1E1B4B]">
                          {inc.caseNumber}
                        </span>
                        <span className="text-sm font-semibold text-[#171542]">
                          {inc.employeeName}
                        </span>
                        <span className="text-xs text-[#5d5a75]">
                          · {inc.employeePosition}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#5d5a75]">
                        Incident: {formatManilaDate(inc.incidentDate)} · {inc.offenseCategory}
                        {inc.policyViolated ? ` — ${inc.policyViolated}` : ""}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleIncidentExpanded(inc.id)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        {isExpanded ? "Hide Details" : "View Details"}
                      </button>
                    </div>
                  </div>

                  {isExpanded ? (
                    <div className="mt-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-xs text-slate-700">
                      <p className="font-semibold text-slate-500">
                        Your Submitted Description
                      </p>
                      <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                        {inc.description}
                      </p>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          )}
        </WorkspaceCard>
      ) : null}
    </div>
  );
}
