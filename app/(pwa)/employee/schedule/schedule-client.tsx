"use client";

import { DatePicker } from "@/components/ui/DatePicker";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  cancelOvertimeRequestAction,
  cancelWorkModeRequestAction,
  clockInAction,
  clockOutAction,
  reopenShiftAction,
  submitAttendanceCorrectionAction,
  submitOvertimeRequestAction,
  submitWorkModeRequestAction,
  toggleLunchAction,
  toggleShortBreakAction,
  updateLiveAttendanceLocationAction,
} from "./actions";
import { cancelUndertimeRequestAction } from "@/app/actions/undertime";
import WorkspaceMap from "@/components/schedule/workspace-map";
import ApplyUndertimeModal from "@/components/undertime/ApplyUndertimeModal";
import { PortalHeroBanner, PortalHeroStatTile } from "@/components/pwa/PortalHeroBanner";
import { WorkspaceSelect } from "@/components/ui/WorkspaceSelect";
import { Pagination, paginateItems, DEFAULT_PAGE_SIZE } from "@/components/ui/Pagination";
import { calculateHaversineDistance } from "@/lib/haversine";
import {
  GEOFENCE_JUSTIFICATION_OPTIONS,
  type GeofenceJustificationCategory,
} from "@/lib/geofence-exceptions";
import type { PreStartGateState } from "@/lib/attendance/clock-in-engine";
import type { TenantHolidayType } from "@/lib/attendance/holiday-resolver";
import { validateAndClassifyOvertimeRequest } from "@/lib/shift-calculations";
import {
  computeLeaveOffsetDays,
  formatTime12h as formatUndertime12h,
  formatUndertimeTypeLabel,
  isTodayPht,
  type UndertimeRequestSummary,
} from "@/lib/undertime";

const CORRECTION_TYPES = [
  "Accidental Clock-Out",
  "Missed Clock-Out",
  "Wrong Clock-In/Out Time",
  "Missing Shift",
] as const;

const UNDO_WINDOW_MS = 5 * 60 * 1000;

export interface EffectiveHoliday {
  date: string;
  name: string;
  holidayType: TenantHolidayType;
  source: "statutory" | "custom" | "stacked";
  proclamationRef: string | null;
  doleMultiplier: string;
}

function getHolidayBadgeMeta(holiday: EffectiveHoliday): {
  typeLabel: string;
  classificationLabel: string;
  shortLabel: string;
  pillClass: string;
  tileClass: string;
} {
  const typeLabel =
    holiday.holidayType === "DOUBLE_HOLIDAY"
      ? "Double Holiday"
      : holiday.holidayType === "REGULAR_HOLIDAY"
        ? "Regular Holiday"
        : holiday.holidayType === "SPECIAL_NON_WORKING"
          ? "Special Non-Working"
          : "Special Working";

  const classificationLabel =
    holiday.source === "custom"
      ? "Company Holiday"
      : holiday.source === "stacked"
        ? "Statutory + Company"
        : "Statutory";

  if (holiday.holidayType === "DOUBLE_HOLIDAY") {
    return {
      typeLabel,
      classificationLabel,
      shortLabel: "2× Hol",
      pillClass: "border-rose-200 bg-rose-50 text-rose-800",
      tileClass: "bg-rose-100 text-rose-800",
    };
  }
  if (holiday.source === "custom") {
    return {
      typeLabel,
      classificationLabel,
      shortLabel: "Co. Hol",
      pillClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
      tileClass: "bg-emerald-100 text-emerald-800",
    };
  }
  if (holiday.holidayType === "REGULAR_HOLIDAY") {
    return {
      typeLabel,
      classificationLabel,
      shortLabel: "Reg Hol",
      pillClass: "border-indigo-200 bg-indigo-50 text-[#1E1B4B]",
      tileClass: "bg-indigo-100 text-[#1E1B4B]",
    };
  }
  return {
    typeLabel,
    classificationLabel,
    shortLabel: holiday.holidayType === "SPECIAL_WORKING" ? "Sp. Work" : "Sp. Hol",
    pillClass: "border-amber-200 bg-amber-50 text-amber-800",
    tileClass: "bg-amber-100 text-amber-800",
  };
}

export interface WeeklyShiftRow {
  dateStr: string;
  dayShort: string;
  dayFull: string;
  dayNumber: number;
  isToday: boolean;
  isPast: boolean;
  isOff: boolean;
  isOnsite: boolean;
  dayMode: "onsite" | "wfh" | "off";
  leaveType: string | null;
  shiftTitle: string;
  statusLabel: string;
  statusStyle: string;
  formattedShiftRange: string;
  scheduledOut: string;
}

export interface RecentAttendanceLog {
  id: string;
  date: string;
  clock_in: string | null;
  clock_out: string | null;
  status: string | null;
  total_hours: number | null;
  zone_status: string | null;
}

export interface CorrectionRequestSummary {
  id: string;
  attendance_log_id: string | null;
  target_date: string;
  correction_type: string;
  status: string;
  requested_clock_in: string;
  requested_clock_out: string | null;
  review_notes: string | null;
  created_at: string;
}

export interface OvertimeRequestSummary {
  id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  overtime_type?: string | null;
  reason: string;
  status: string;
  review_note: string | null;
  used_at: string | null;
  created_at: string;
}

export interface WorkModeRequestSummary {
  id: string;
  request_date: string;
  requested_mode: "onsite" | "wfh";
  reason: string;
  status: string;
  reviewer_remarks: string | null;
  created_at: string;
}

interface AttendanceLog {
  id: string;
  clock_in: string;
  clock_out: string | null;
  status: string;
  verification_type: string | null;
  distance_meters?: number | null;
  zone_status?: string | null;
  break_status?: string | null;
  active_break_type?: string | null;
  lunch_start?: string | null;
  lunch_end?: string | null;
  total_lunch_minutes?: number | null;
  break_start?: string | null;
  total_break_minutes?: number | null;
  short_breaks_used?: number | null;
  overbreak_minutes?: number | null;
  overtime_request_id?: string | null;
  outside_approved_window?: boolean | null;
  break_log?: Array<{ type: string; started_at?: string; ended_at?: string | null }> | null;
}

function formatMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

interface ScheduleClientProps {
  employeeId: string;
  hasSupervisor: boolean;
  availableVlCredits: number;
  workModel: "onsite" | "wfh" | "hybrid";
  workSetupLabel: string;
  todayDailyModelLabel: string;
  todayWorkModel?: "onsite" | "wfh" | "off";
  todayApprovedLeave?: { leave_type: string } | null;
  overtimeRequests?: OvertimeRequestSummary[];
  workModeRequests?: WorkModeRequestSummary[];
  undertimeRequests?: UndertimeRequestSummary[];
  weekDays: WeeklyShiftRow[];
  weekRangeLabel: string;
  holidaysByDate?: Record<string, EffectiveHoliday>;
  isSchedulePublished: boolean;
  workDays?: string[];
  dailyWorkModes?: Record<string, string> | null;
  isTodayOnsite: boolean;
  hasOfficeCoordinates: boolean;
  shiftStart: string;
  shiftEnd: string;
  lunchStart?: string;
  lunchEnd?: string;
  initialActiveLog: AttendanceLog | null;
  initialTodayCompletedLog?: RecentAttendanceLog | null;
  recentLogs?: RecentAttendanceLog[];
  correctionRequests?: CorrectionRequestSummary[];
  todayDateStr?: string;
  allowedRadiusMeters?: number;
  locationName: string;
  locationAddress: string;
  targetOfficeCoords: { lat: number; lng: number; name: string } | null;
  geofenceError?: string | null;
  remoteAddress: string;
  initialPreStart?: PreStartGateState;
}

function formatTime12h(timeStr: string) {
  return formatUndertime12h(timeStr);
}

function calculateDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return Math.round(calculateHaversineDistance(lat1, lon1, lat2, lon2));
}

function toPhtTimeInput(iso: string | null | undefined, fallback: string): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const hh = parts.find((p) => p.type === "hour")?.value ?? "08";
  const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${hh}:${mm}`;
}

function getUndertimeBadge(req: UndertimeRequestSummary) {
  if (req.status === "pending_supervisor") {
    return {
      label: `Pending Supervisor (${req.undertime_minutes}m)`,
      cls: "border-amber-200 bg-amber-50 text-amber-800",
    };
  }
  if (req.status === "pending_hr") {
    return {
      label: `Pending HR (${req.undertime_minutes}m)`,
      cls: "border-indigo-200 bg-indigo-50 text-indigo-700",
    };
  }
  if (req.status === "approved") {
    if (req.undertime_type === "late_in" && req.requested_in) {
      return {
        label: `Approved In: ${formatUndertime12h(req.requested_in)}`,
        cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
      };
    }
    if (
      req.undertime_type === "half_day_first" ||
      req.undertime_type === "half_day_second"
    ) {
      return {
        label: `Approved ${formatUndertimeTypeLabel(req.undertime_type)}`,
        cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
      };
    }
    return {
      label: `Approved Out: ${formatUndertime12h(req.requested_out)}`,
      cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  }
  if (req.status === "rejected") {
    return {
      label: "Undertime Rejected",
      cls: "border-rose-200 bg-rose-50 text-rose-700",
    };
  }
  return {
    label: "Cancelled",
    cls: "border-slate-200 bg-slate-100 text-slate-600",
  };
}

export default function ScheduleClient({
  hasSupervisor,
  availableVlCredits,
  workModel,
  workSetupLabel,
  todayDailyModelLabel,
  todayWorkModel = "onsite",
  todayApprovedLeave = null,
  overtimeRequests = [],
  workModeRequests = [],
  undertimeRequests = [],
  weekDays,
  weekRangeLabel,
  holidaysByDate = {},
  isSchedulePublished,
  workDays = [],
  dailyWorkModes = null,
  isTodayOnsite,
  hasOfficeCoordinates,
  shiftStart,
  shiftEnd,
  lunchStart = "12:00",
  lunchEnd = "13:00",
  initialActiveLog,
  initialTodayCompletedLog = null,
  recentLogs = [],
  correctionRequests = [],
  todayDateStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }),
  allowedRadiusMeters = 100,
  locationName,
  locationAddress,
  targetOfficeCoords,
  geofenceError,
  remoteAddress,
  initialPreStart,
}: ScheduleClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const todayHoliday = todayDateStr ? holidaysByDate[todayDateStr] : undefined;
  const todayHolidayMeta = todayHoliday ? getHolidayBadgeMeta(todayHoliday) : null;
  const attendanceCardRef = useRef<HTMLDivElement>(null);
  const [activeLog, setActiveLog] = useState<AttendanceLog | null>(initialActiveLog);
  const [todayCompletedLog, setTodayCompletedLog] = useState<RecentAttendanceLog | null>(
    initialTodayCompletedLog
  );
  const [localRequests, setLocalRequests] =
    useState<CorrectionRequestSummary[]>(correctionRequests);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [elapsedText, setElapsedText] = useState<string>("");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [optimisticBreakStartIso, setOptimisticBreakStartIso] = useState<string | null>(null);
  const [calledBackByTl, setCalledBackByTl] = useState(false);

  // Mobile map collapse state (collapsed by default on <768px, expanded on desktop)
  const [isMapExpanded, setIsMapExpanded] = useState(true);
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setIsMapExpanded(false);
    }
  }, []);

  // Recent Attendance Logs pagination
  const [logsPage, setLogsPage] = useState(1);

  // Personal Weekly Shift Calendar single-day selector & full-week toggle
  const [selectedShiftDate, setSelectedShiftDate] = useState<string>(
    () =>
      weekDays.find((d) => isTodayPht(d.dateStr) || d.isToday)?.dateStr ??
      weekDays[0]?.dateStr ??
      todayDateStr
  );
  const [showFullWeek, setShowFullWeek] = useState(false);

  // Undertime Request state & modal
  const [localUndertimeRequests, setLocalUndertimeRequests] =
    useState<UndertimeRequestSummary[]>(undertimeRequests);
  const [showUndertimeModal, setShowUndertimeModal] = useState(false);
  const [utModalDate, setUtModalDate] = useState(todayDateStr);
  const [utModalScheduledOut, setUtModalScheduledOut] = useState(shiftEnd);
  const [utLockDate, setUtLockDate] = useState(false);
  const [cancellingUtId, setCancellingUtId] = useState<string | null>(null);

  // Clock-Out confirmation modal state
  const [showClockOutModal, setShowClockOutModal] = useState(false);

  // Attendance Correction Request modal state
  const [showCorrectionModal, setShowCorrectionModal] = useState(false);
  const [correctionLogId, setCorrectionLogId] = useState<string | null>(null);
  const [correctionDate, setCorrectionDate] = useState(todayDateStr);
  const [correctionType, setCorrectionType] = useState<string>("Wrong Clock-In/Out Time");
  const [correctionClockInTime, setCorrectionClockInTime] = useState(
    shiftStart.slice(0, 5) || "08:00"
  );
  const [correctionClockOutTime, setCorrectionClockOutTime] = useState(
    shiftEnd.slice(0, 5) || "17:00"
  );
  const [correctionReason, setCorrectionReason] = useState("");
  const [submittingCorrection, setSubmittingCorrection] = useState(false);

  // Overtime Request state & modal
  const [localOtRequests, setLocalOtRequests] =
    useState<OvertimeRequestSummary[]>(overtimeRequests);
  const [showOtModal, setShowOtModal] = useState(false);
  const [otWorkDate, setOtWorkDate] = useState(todayDateStr);
  const [otStartTime, setOtStartTime] = useState(shiftStart.slice(0, 5) || "08:00");
  const [otEndTime, setOtEndTime] = useState(shiftEnd.slice(0, 5) || "17:00");
  const [otReason, setOtReason] = useState("");
  const [submittingOt, setSubmittingOt] = useState(false);
  const [cancellingOtId, setCancellingOtId] = useState<string | null>(null);

  // Work Mode Change Request state & modal
  const [localWorkModeRequests, setLocalWorkModeRequests] =
    useState<WorkModeRequestSummary[]>(workModeRequests);
  const [showPastWorkModeRequests, setShowPastWorkModeRequests] = useState(false);
  const [cancellingWmId, setCancellingWmId] = useState<string | null>(null);

  const handleCancelWorkMode = async (requestId: string) => {
    setCancellingWmId(requestId);
    const res = await cancelWorkModeRequestAction(requestId);
    if (!res.success) {
      toast.error(res.error || "Failed to cancel request.");
    } else {
      toast.success(res.message || "Work mode request cancelled.");
      setLocalWorkModeRequests((prev) =>
        prev.map((r) => (r.id === requestId ? { ...r, status: "cancelled" } : r))
      );
      router.refresh();
    }
    setCancellingWmId(null);
  };
  const [showWorkModeModal, setShowWorkModeModal] = useState(false);
  const [wmDate, setWmDate] = useState(todayDateStr);
  const [wmMode, setWmMode] = useState<"wfh" | "onsite">(
    todayWorkModel === "onsite" ? "wfh" : "onsite"
  );
  const [wmReason, setWmReason] = useState("");
  const [submittingWm, setSubmittingWm] = useState(false);

  // Geolocation & network state
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
    accuracy: number;
  } | null>(null);
  const [distanceMeters, setDistanceMeters] = useState<number | null>(
    initialActiveLog?.distance_meters ?? null
  );
  const [isInZone, setIsInZone] = useState<boolean>(
    initialActiveLog ? initialActiveLog.zone_status !== "outside_zone" : true
  );
  const lastSentDistanceRef = useRef<number | null>(
    initialActiveLog?.distance_meters ?? null
  );
  const lastSentInZoneRef = useRef<boolean>(
    initialActiveLog ? initialActiveLog.zone_status !== "outside_zone" : true
  );
  const lastSentAtRef = useRef<number>(0);
  const bestFixRef = useRef<{
    lat: number;
    lng: number;
    accuracy: number;
    inZone: boolean;
  } | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(true);

  // Soft-blocking / Out-of-zone / GPS-unavailable / Unscheduled justification modal state
  const [showOutsideModal, setShowOutsideModal] = useState(false);
  const [softFlagMode, setSoftFlagMode] = useState<
    "outside_zone" | "gps_unavailable" | "unscheduled_day"
  >("outside_zone");
  const [justificationCategory, setJustificationCategory] =
    useState<GeofenceJustificationCategory>("browser_ip_drift");
  const [flagReason, setFlagReason] = useState("");
  const [retryingGps, setRetryingGps] = useState(false);
  const [pendingCoords, setPendingCoords] = useState<{
    lat: number | null;
    lng: number | null;
    accuracy: number | null;
    distanceMeters: number | null;
    radiusMeters: number;
    targetName?: string;
  } | null>(null);
  const [gateCountdown, setGateCountdown] = useState<{
    expiresAtMs: number;
    code?: string;
    label: string;
  } | null>(() =>
    initialPreStart?.isPreStart && initialPreStart.countdownSeconds > 0
      ? {
        expiresAtMs: Date.now() + initialPreStart.countdownSeconds * 1000,
        code: "PRE_START_DATE",
        label:
          initialPreStart.message ??
          `Clock-in opens on your start date (${initialPreStart.startDate}).`,
      }
      : null
  );
  const [postShiftOtHint, setPostShiftOtHint] = useState<{
    targetDate: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (searchParams.get("view") === "attendance" && attendanceCardRef.current) {
      attendanceCardRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
      attendanceCardRef.current.focus({ preventScroll: true });
    }
  }, [searchParams]);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const applyGpsFix = (lat: number, lng: number, accuracy: number) => {
    const meters = targetOfficeCoords
      ? calculateDistanceMeters(lat, lng, targetOfficeCoords.lat, targetOfficeCoords.lng)
      : null;
    const inZone = meters !== null ? meters <= allowedRadiusMeters : true;

    const prevBest = bestFixRef.current;
    if (
      prevBest &&
      prevBest.accuracy <= 80 &&
      prevBest.inZone &&
      accuracy > 80
    ) {
      return { accepted: false as const, meters: null, inZone: prevBest.inZone };
    }

    if (!prevBest || accuracy <= prevBest.accuracy || accuracy <= 80 || inZone) {
      bestFixRef.current = { lat, lng, accuracy, inZone };
    }

    setUserLocation({ lat, lng, accuracy });
    if (meters !== null) {
      setDistanceMeters(meters);
      setIsInZone(inZone);
    }
    return { accepted: true as const, meters, inZone };
  };

  useEffect(() => {
    if (typeof window !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          applyGpsFix(
            pos.coords.latitude,
            pos.coords.longitude,
            pos.coords.accuracy || 10
          );
        },
        (err) => {
          console.log("Geolocation error/denied:", err);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
      );
    }
  }, [allowedRadiusMeters, targetOfficeCoords]);

  useEffect(() => {
    if (!activeLog || activeLog.clock_out) return;
    if (typeof window === "undefined" || !navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = pos.coords.accuracy || 10;
        const result = applyGpsFix(lat, lng, accuracy);
        if (!result.accepted) {
          return;
        }

        const localMeters = result.meters;
        const nextInZone = result.inZone;

        const now = Date.now();
        const distDelta =
          localMeters !== null && lastSentDistanceRef.current !== null
            ? Math.abs(localMeters - lastSentDistanceRef.current)
            : 0;
        const zoneFlipped = nextInZone !== lastSentInZoneRef.current;
        const elapsedMs = now - lastSentAtRef.current;

        if (
          lastSentAtRef.current === 0 ||
          distDelta >= 15 ||
          zoneFlipped ||
          elapsedMs >= 45_000
        ) {
          lastSentAtRef.current = now;
          void updateLiveAttendanceLocationAction({
            attendanceLogId: activeLog.id,
            latitude: lat,
            longitude: lng,
            accuracyMeters: accuracy,
          }).then((res) => {
            if (res.success) {
              lastSentDistanceRef.current = res.distanceMeters;
              lastSentInZoneRef.current = !res.isOutside;
              setDistanceMeters(res.distanceMeters);
              setIsInZone(!res.isOutside);
            }
          });
        }
      },
      (err) => {
        console.log("Live geofence watchPosition error:", err);
      },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [activeLog, allowedRadiusMeters, targetOfficeCoords]);

  useEffect(() => {
    if (!activeLog || activeLog.clock_out) {
      setElapsedText("");
      return;
    }

    const clockInTime = new Date(activeLog.clock_in);

    const updateTimer = () => {
      const now = new Date();
      const diffMs = Math.max(0, now.getTime() - clockInTime.getTime());
      const totalMins = Math.floor(diffMs / (1000 * 60));
      const hours = Math.floor(totalMins / 60);
      const mins = totalMins % 60;

      const formattedClockIn = clockInTime.toLocaleTimeString("en-PH", {
        hour: "2-digit",
        minute: "2-digit",
      });

      setElapsedText(`Clocked in at ${formattedClockIn} • ${hours}h ${mins}m elapsed`);
    };

    updateTimer();
    const interval = setInterval(updateTimer, 30000);
    return () => clearInterval(interval);
  }, [activeLog]);

  const activeBreakType: "lunch" | "short_break" | null =
    activeLog?.active_break_type === "lunch" ||
      activeLog?.active_break_type === "short_break"
      ? activeLog.active_break_type
      : null;

  const undoDeadlineMs =
    !activeLog && todayCompletedLog?.clock_out
      ? Date.parse(todayCompletedLog.clock_out) + UNDO_WINDOW_MS
      : NaN;
  const isWithinUndoWindow =
    Number.isFinite(undoDeadlineMs) && nowMs < undoDeadlineMs;
  const undoRemainingSeconds = isWithinUndoWindow
    ? Math.max(0, Math.ceil((undoDeadlineMs - nowMs) / 1000))
    : 0;
  const isShiftCompletedToday = Boolean(
    !activeLog && todayCompletedLog && !isWithinUndoWindow
  );

  const gateCountdownSeconds =
    gateCountdown && nowMs < gateCountdown.expiresAtMs
      ? Math.max(0, Math.ceil((gateCountdown.expiresAtMs - nowMs) / 1000))
      : 0;
  const isPreStartLocked =
    gateCountdown?.code === "PRE_START_DATE" && gateCountdownSeconds > 0;

  const formatCountdownHms = (totalSec: number) => {
    const days = Math.floor(totalSec / 86400);
    const hrs = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const hms = `${String(hrs).padStart(2, "0")}:${String(mins).padStart(
      2,
      "0"
    )}:${String(secs).padStart(2, "0")}`;
    return days > 0 ? `${days}d ${hms}` : hms;
  };

  useEffect(() => {
    if (!activeBreakType && !isWithinUndoWindow && gateCountdownSeconds <= 0) return;
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [activeBreakType, isWithinUndoWindow, gateCountdownSeconds]);

  const getPunctualityBadge = () => {
    if (!activeLog) return null;
    if (activeLog.overtime_request_id || todayWorkModel === "off") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-1 text-[11px] font-bold text-[#1E1B4B] border border-indigo-200 whitespace-nowrap">
          Overtime Shift
        </span>
      );
    }
    const clockInTime = new Date(activeLog.clock_in);
    const [targetH, targetM] = shiftStart.split(":").map((n) => parseInt(n, 10));

    const scheduledDate = new Date(clockInTime);
    scheduledDate.setHours(
      Number.isNaN(targetH) ? 8 : targetH,
      Number.isNaN(targetM) ? 0 : targetM,
      0,
      0
    );

    const diffMins = Math.floor(
      (clockInTime.getTime() - scheduledDate.getTime()) / (1000 * 60)
    );

    if (diffMins <= 5) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800 border border-emerald-200 whitespace-nowrap">
          On Time
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800 border border-amber-200 whitespace-nowrap">
        Late {diffMins}m
      </span>
    );
  };

  const submitClockInPayload = async (
    lat: number | null,
    lng: number | null,
    accuracy: number | null,
    reason?: string,
    category?: GeofenceJustificationCategory,
    justificationNote?: string
  ) => {
    setLoading(true);
    setErrorMessage(null);

    const res = await clockInAction({
      latitude: lat,
      longitude: lng,
      accuracy_meters: accuracy,
      flag_reason: reason,
      justification_category: category,
      justification_note: justificationNote,
      attendance_note: justificationNote,
    });

    if (!res.success) {
      if (res.outsideGeofence || res.gpsUnavailable || res.requiresNote) {
        const computedMeters =
          res.distanceMeters ??
          (lat != null && lng != null && targetOfficeCoords
            ? calculateDistanceMeters(lat, lng, targetOfficeCoords.lat, targetOfficeCoords.lng)
            : null);
        if (computedMeters !== null) {
          setDistanceMeters(computedMeters);
        }
        if (res.outsideGeofence) {
          setIsInZone(false);
        }
        setSoftFlagMode(
          res.outsideGeofence
            ? "outside_zone"
            : res.gpsUnavailable
              ? "gps_unavailable"
              : "unscheduled_day"
        );
        setPendingCoords({
          lat,
          lng,
          accuracy:
            res.accuracyMeters ?? (accuracy != null ? Math.round(accuracy) : null),
          distanceMeters: computedMeters,
          radiusMeters: res.radiusMeters ?? allowedRadiusMeters,
          targetName: res.targetName,
        });
        setShowOutsideModal(true);
      } else {
        if (typeof res.countdownSeconds === "number" && res.countdownSeconds > 0) {
          const nowTick = Date.now();
          setNowMs(nowTick);
          setGateCountdown({
            expiresAtMs: nowTick + res.countdownSeconds * 1000,
            code: res.code,
            label: res.error,
          });
        } else {
          setGateCountdown(null);
        }
        if (res.promptCorrectionRequest) {
          openCorrectionModal({
            defaultDate: res.targetShiftDate ?? todayDateStr,
            defaultType: "Missing Shift",
          });
        }
        setErrorMessage(res.error);
        toast.error(res.error);
      }
    } else {
      setGateCountdown(null);
      if (res.missingRegularShiftHint) {
        setPostShiftOtHint({
          targetDate: res.targetShiftDate ?? todayDateStr,
          message: res.missingRegularShiftHint,
        });
      } else {
        setPostShiftOtHint(null);
      }
      setActiveLog({
        id: res.logId,
        clock_in: res.clockIn ?? new Date().toISOString(),
        clock_out: null,
        status: res.status,
        verification_type: res.location_used,
        distance_meters: res.distanceMeters,
        zone_status: res.zone_status,
        break_status: "active",
      });
      setTodayCompletedLog(null);
      setDistanceMeters(res.distanceMeters);
      setIsInZone(res.zone_status !== "outside_zone");
      lastSentDistanceRef.current = res.distanceMeters;
      lastSentInZoneRef.current = res.zone_status !== "outside_zone";
      lastSentAtRef.current = Date.now();
      setShowOutsideModal(false);
      setFlagReason("");
      setPendingCoords(null);
      toast.success(res.message);
      router.refresh();
    }
    setLoading(false);
  };

  const handleClockIn = async () => {
    setLoading(true);
    setErrorMessage(null);

    if (
      userLocation &&
      targetOfficeCoords &&
      calculateDistanceMeters(
        userLocation.lat,
        userLocation.lng,
        targetOfficeCoords.lat,
        targetOfficeCoords.lng
      ) <= allowedRadiusMeters
    ) {
      await submitClockInPayload(
        userLocation.lat,
        userLocation.lng,
        userLocation.accuracy
      );
      return;
    }

    if (typeof window === "undefined" || !navigator.geolocation) {
      await submitClockInPayload(null, null, null);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = pos.coords.accuracy || 10;
        const result = applyGpsFix(lat, lng, accuracy);
        if (!result.accepted && bestFixRef.current) {
          submitClockInPayload(
            bestFixRef.current.lat,
            bestFixRef.current.lng,
            bestFixRef.current.accuracy
          );
          return;
        }
        submitClockInPayload(lat, lng, accuracy);
      },
      () => {
        // GPS denied or timeout -> let server evaluate gates 1-5 and soft-flag GPS_UNAVAILABLE if onsite
        if (bestFixRef.current) {
          submitClockInPayload(
            bestFixRef.current.lat,
            bestFixRef.current.lng,
            bestFixRef.current.accuracy
          );
          return;
        }
        submitClockInPayload(null, null, null);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  };

  const handleRetryGps = () => {
    if (typeof window === "undefined" || !navigator.geolocation) {
      toast.error("Geolocation is not supported by your browser.");
      return;
    }
    setRetryingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = Math.round(pos.coords.accuracy || 10);
        setUserLocation({ lat, lng, accuracy });
        if (targetOfficeCoords) {
          const meters = calculateDistanceMeters(
            lat,
            lng,
            targetOfficeCoords.lat,
            targetOfficeCoords.lng
          );
          setDistanceMeters(meters);
          const nowInZone = meters <= allowedRadiusMeters;
          setIsInZone(nowInZone);
          setPendingCoords({
            lat,
            lng,
            accuracy,
            distanceMeters: meters,
            radiusMeters: allowedRadiusMeters,
          });
          if (nowInZone) {
            setShowOutsideModal(false);
            toast.success(`GPS updated: ${meters}m (In Zone). You can now clock in.`);
          } else {
            toast.info(`GPS updated: ${meters.toLocaleString()}m away (still outside ${allowedRadiusMeters}m zone).`);
          }
        }
        setRetryingGps(false);
      },
      (err) => {
        toast.error("Unable to refresh GPS location: " + err.message);
        setRetryingGps(false);
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
    );
  };

  const handleModalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!flagReason.trim()) return;
    submitClockInPayload(
      pendingCoords?.lat ?? null,
      pendingCoords?.lng ?? null,
      pendingCoords?.accuracy ?? null,
      flagReason.trim(),
      softFlagMode === "unscheduled_day" ? undefined : justificationCategory,
      flagReason.trim()
    );
  };

  const handleClockOut = async () => {
    if (!activeLog) return;
    setLoading(true);
    setErrorMessage(null);

    const closedLogSnapshot: RecentAttendanceLog = {
      id: activeLog.id,
      date: todayDateStr,
      clock_in: activeLog.clock_in,
      clock_out: new Date().toISOString(),
      status: "completed",
      total_hours: null,
      zone_status: activeLog.zone_status ?? null,
    };

    const res = await clockOutAction(activeLog.id);
    if (!res.success) {
      setErrorMessage(res.error);
      toast.error(res.error);
    } else {
      setActiveLog(null);
      setTodayCompletedLog(closedLogSnapshot);
      setNowMs(Date.now());
      setElapsedText("");
      setOptimisticBreakStartIso(null);
      setShowClockOutModal(false);
      toast.success("Clocked out. You have 5 minutes to undo if this was accidental.");
      router.refresh();
    }
    setLoading(false);
  };

  const handleReopenShift = async () => {
    if (!todayCompletedLog) return;
    setLoading(true);
    setErrorMessage(null);

    const res = await reopenShiftAction(todayCompletedLog.id);
    if (!res.success) {
      setErrorMessage(res.error);
      toast.error(res.error);
    } else {
      setActiveLog(res.log);
      setTodayCompletedLog(null);
      toast.success(res.message);
      router.refresh();
    }
    setLoading(false);
  };

  const openUndertimeModal = (
    dateStr = todayDateStr,
    scheduledOutHm = shiftEnd,
    lockDate = false
  ) => {
    setUtModalDate(dateStr);
    setUtModalScheduledOut(scheduledOutHm);
    setUtLockDate(lockDate);
    setShowUndertimeModal(true);
  };

  const handleCancelUndertime = async (requestId: string) => {
    setCancellingUtId(requestId);
    try {
      const res = await cancelUndertimeRequestAction(requestId);
      if (!res.success) {
        toast.error(res.error ?? "Failed to cancel undertime request.");
        return;
      }
      setLocalUndertimeRequests((prev) =>
        prev.map((r) => (r.id === requestId ? { ...r, status: "cancelled" } : r))
      );
      toast.success(res.message ?? "Undertime request cancelled.");
      router.refresh();
    } finally {
      setCancellingUtId(null);
    }
  };

  const openCorrectionModal = (opts?: {
    log?: RecentAttendanceLog | null;
    defaultDate?: string;
    defaultType?: string;
  }) => {
    const targetLog = opts?.log ?? null;
    const dateVal = targetLog?.date ?? opts?.defaultDate ?? todayDateStr;
    setCorrectionLogId(targetLog?.id ?? null);
    setCorrectionDate(dateVal);
    setCorrectionType(
      opts?.defaultType ??
      (targetLog?.clock_out
        ? "Wrong Clock-In/Out Time"
        : targetLog
          ? "Missed Clock-Out"
          : "Missing Shift")
    );
    setCorrectionClockInTime(
      toPhtTimeInput(targetLog?.clock_in, shiftStart.slice(0, 5) || "08:00")
    );
    setCorrectionClockOutTime(
      toPhtTimeInput(targetLog?.clock_out, shiftEnd.slice(0, 5) || "17:00")
    );
    setCorrectionReason("");
    setShowCorrectionModal(true);
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingCorrection(true);

    const requestedClockIn = `${correctionDate}T${correctionClockInTime}:00+08:00`;
    const requestedClockOut = correctionClockOutTime
      ? `${correctionDate}T${correctionClockOutTime}:00+08:00`
      : null;

    const res = await submitAttendanceCorrectionAction({
      attendanceLogId: correctionLogId,
      targetDate: correctionDate,
      correctionType,
      requestedClockIn,
      requestedClockOut,
      reason: correctionReason,
    });

    if (!res.success) {
      toast.error(res.error);
    } else {
      toast.success(res.message);
      setLocalRequests((prev) => [
        {
          id: res.requestId,
          attendance_log_id: correctionLogId,
          target_date: correctionDate,
          correction_type: correctionType,
          status: "pending",
          requested_clock_in: new Date(requestedClockIn).toISOString(),
          requested_clock_out: requestedClockOut
            ? new Date(requestedClockOut).toISOString()
            : null,
          review_notes: null,
          created_at: new Date().toISOString(),
        },
        ...prev,
      ]);
      setShowCorrectionModal(false);
      router.refresh();
    }
    setSubmittingCorrection(false);
  };

  const getCorrectionForDateOrLog = (dateStr: string, logId?: string | null) =>
    localRequests.find(
      (r) => (logId && r.attendance_log_id === logId) || r.target_date === dateStr
    ) ?? null;

  const todayCorrection = getCorrectionForDateOrLog(todayDateStr, todayCompletedLog?.id);

  const todayOtRequests = localOtRequests.filter((r) => r.work_date === todayDateStr);
  const todayApprovedOt =
    todayOtRequests.find((r) => r.status === "approved" && !r.used_at) ?? null;
  const todayPendingOt =
    todayOtRequests.find((r) =>
      ["pending", "pending_supervisor", "pending_hr"].includes(r.status)
    ) ?? null;
  const todayRejectedOt = todayOtRequests.find((r) => r.status === "rejected") ?? null;

  const handleSubmitWorkMode = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingWm(true);
    const res = await submitWorkModeRequestAction({
      requestDate: wmDate,
      requestedMode: wmMode,
      reason: wmReason,
    });
    if (!res.success) {
      toast.error(res.error);
    } else {
      toast.success(res.message);
      setLocalWorkModeRequests((prev) => [
        {
          id: res.requestId ?? `temp-${Date.now()}`,
          request_date: wmDate,
          requested_mode: wmMode,
          reason: wmReason.trim(),
          status: res.status ?? "pending_hr",
          reviewer_remarks: null,
          created_at: new Date().toISOString(),
        },
        ...prev,
      ]);
      setShowWorkModeModal(false);
      setWmReason("");
      router.refresh();
    }
    setSubmittingWm(false);
  };

  const openOtModal = (defaultDate = todayDateStr) => {
    setOtWorkDate(defaultDate);
    const check = validateAndClassifyOvertimeRequest({
      workDate: defaultDate,
      startTime: shiftEnd.slice(0, 5) || "17:00",
      endTime: shiftEnd.slice(0, 5) || "17:00",
      workDays,
      dailyWorkModes,
      shiftStart,
      shiftEnd,
    });
    if (check.isRestDay) {
      setOtStartTime(shiftStart.slice(0, 5) || "08:00");
      setOtEndTime(shiftEnd.slice(0, 5) || "17:00");
    } else {
      const endHm = shiftEnd.slice(0, 5) || "17:00";
      const [h, m] = endHm.split(":").map(Number);
      const nextH = String(((Number.isFinite(h) ? h : 17) + 2) % 24).padStart(2, "0");
      setOtStartTime(endHm);
      setOtEndTime(`${nextH}:${String(Number.isFinite(m) ? m : 0).padStart(2, "0")}`);
    }
    setOtReason("");
    setShowOtModal(true);
  };

  const otWindowPreview = validateAndClassifyOvertimeRequest({
    workDate: otWorkDate,
    startTime: otStartTime,
    endTime: otEndTime,
    workDays,
    dailyWorkModes,
    shiftStart,
    shiftEnd,
  });

  const handleSubmitOt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otWindowPreview.valid) {
      toast.error(otWindowPreview.error || "Invalid overtime time window.");
      return;
    }
    setSubmittingOt(true);
    const res = await submitOvertimeRequestAction({
      workDate: otWorkDate,
      startTime: otStartTime,
      endTime: otEndTime,
      overtimeType: otWindowPreview.resolvedType,
      reason: otReason,
    } as Parameters<typeof submitOvertimeRequestAction>[0]);
    if (!res.success) {
      toast.error(res.error);
    } else {
      toast.success(res.message);
      setLocalOtRequests((prev) => [
        {
          id: res.requestId ?? `temp-${Date.now()}`,
          work_date: otWorkDate,
          start_time: otStartTime,
          end_time: otEndTime,
          overtime_type: otWindowPreview.resolvedType,
          reason: otReason.trim(),
          status: res.status ?? "pending_hr",
          review_note: null,
          used_at: null,
          created_at: new Date().toISOString(),
        },
        ...prev,
      ]);
      setShowOtModal(false);
      router.refresh();
    }
    setSubmittingOt(false);
  };

  const handleCancelOt = async (requestId: string) => {
    setCancellingOtId(requestId);
    const res = await cancelOvertimeRequestAction(requestId);
    if (!res.success) {
      toast.error(res.error);
    } else {
      toast.success(res.message);
      setLocalOtRequests((prev) =>
        prev.map((r) => (r.id === requestId ? { ...r, status: "cancelled" } : r))
      );
      router.refresh();
    }
    setCancellingOtId(null);
  };

  const isOnLunch = activeBreakType === "lunch";
  const isOnShortBreak = activeBreakType === "short_break";
  const shortBreaksUsed = activeLog?.short_breaks_used ?? 0;
  const recordedOverbreak = activeLog?.overbreak_minutes ?? 0;

  const openBreakLogEntry = Array.isArray(activeLog?.break_log)
    ? [...activeLog.break_log]
      .reverse()
      .find((entry) => entry.type === "short_break" && !entry.ended_at && entry.started_at)
    : undefined;

  const activeBreakStartIso = isOnLunch
    ? activeLog?.lunch_start ?? optimisticBreakStartIso
    : isOnShortBreak
      ? openBreakLogEntry?.started_at ?? activeLog?.break_start ?? optimisticBreakStartIso
      : null;

  const activeBreakStartMs = activeBreakStartIso ? Date.parse(activeBreakStartIso) : NaN;
  const elapsedBreakSeconds =
    activeBreakType && Number.isFinite(activeBreakStartMs)
      ? Math.max(0, Math.floor((nowMs - activeBreakStartMs) / 1000))
      : 0;
  const quotaSeconds = isOnLunch ? 3600 : 900;
  const isOverbreakActive = Boolean(activeBreakType) && elapsedBreakSeconds > quotaSeconds;
  const remainingBreakSeconds = Math.max(0, quotaSeconds - elapsedBreakSeconds);
  const activeOverbreakSeconds = Math.max(0, elapsedBreakSeconds - quotaSeconds);
  const breakProgressPct = Math.min(100, Math.round((elapsedBreakSeconds / quotaSeconds) * 100));

  const handleToggleLunch = async () => {
    if (!activeLog) return;
    setLoading(true);
    setErrorMessage(null);
    const clickIso = new Date().toISOString();
    if (!isOnLunch) {
      setOptimisticBreakStartIso(clickIso);
      setNowMs(Date.now());
    }
    const res = await toggleLunchAction(
      activeLog.id,
      !isOnLunch,
      isOnLunch ? { calledBackByTl } : undefined
    );
    if (!res.success) {
      setErrorMessage(res.error);
    } else {
      if (!res.active_break_type) {
        setOptimisticBreakStartIso(null);
        setCalledBackByTl(false);
      }
      setActiveLog((prev) =>
        prev
          ? {
            ...prev,
            active_break_type: res.active_break_type,
            break_status: res.break_status,
            lunch_start: res.lunch_start,
            lunch_end: res.lunch_end,
            break_start: res.break_start,
            total_lunch_minutes: res.total_lunch_minutes,
            total_break_minutes: res.total_break_minutes,
            short_breaks_used: res.short_breaks_used,
            overbreak_minutes: res.overbreak_minutes,
          }
          : prev
      );
    }
    setLoading(false);
  };

  const handleToggleShortBreak = async () => {
    if (!activeLog) return;
    setLoading(true);
    setErrorMessage(null);
    const clickIso = new Date().toISOString();
    if (!isOnShortBreak) {
      setOptimisticBreakStartIso(clickIso);
      setNowMs(Date.now());
    }
    const res = await toggleShortBreakAction(activeLog.id, !isOnShortBreak);
    if (!res.success) {
      setErrorMessage(res.error);
    } else {
      if (!res.active_break_type) {
        setOptimisticBreakStartIso(null);
      }
      setActiveLog((prev) =>
        prev
          ? {
            ...prev,
            active_break_type: res.active_break_type,
            break_status: res.break_status,
            lunch_start: res.lunch_start,
            lunch_end: res.lunch_end,
            break_start: res.break_start,
            total_lunch_minutes: res.total_lunch_minutes,
            total_break_minutes: res.total_break_minutes,
            short_breaks_used: res.short_breaks_used,
            overbreak_minutes: res.overbreak_minutes,
          }
          : prev
      );
    }
    setLoading(false);
  };

  // Single source of truth for live GPS distance & zone status
  const liveDistanceMeters =
    userLocation && targetOfficeCoords
      ? calculateDistanceMeters(
        userLocation.lat,
        userLocation.lng,
        targetOfficeCoords.lat,
        targetOfficeCoords.lng
      )
      : null;
  const effectiveDistanceMeters =
    liveDistanceMeters ?? distanceMeters ?? activeLog?.distance_meters ?? null;
  const effectiveIsInZone =
    effectiveDistanceMeters !== null
      ? effectiveDistanceMeters <= allowedRadiusMeters
      : activeLog?.zone_status
        ? activeLog.zone_status !== "outside_zone"
        : isInZone;

  let distancePillText = "Locating GPS...";
  if (!targetOfficeCoords) {
    distancePillText =
      !isTodayOnsite || workModel === "wfh"
        ? "Remote geofence unconfigured"
        : "Office geofence unconfigured";
  } else if (effectiveDistanceMeters !== null) {
    const zoneLabel = effectiveIsInZone ? "In Zone" : "Outside Zone";
    distancePillText = `${effectiveDistanceMeters.toLocaleString()}m (${zoneLabel})`;
  }

  const getActiveOrLatestUndertimeForDate = (dateStr: string) => {
    const matches = localUndertimeRequests.filter((r) => r.work_date === dateStr);
    return (
      matches.find((r) =>
        ["pending_supervisor", "pending_hr", "approved"].includes(r.status)
      ) ??
      matches[0] ??
      null
    );
  };

  let modeBadgeText = "";
  let modeBadgeStyle = "";
  if (todayApprovedLeave) {
    modeBadgeText = `On Approved Leave (${todayApprovedLeave.leave_type})`;
    modeBadgeStyle = "bg-amber-100 text-amber-900 border-amber-300";
  } else if (todayWorkModel === "off") {
    modeBadgeText = "Scheduled Rest Day (Off)";
    modeBadgeStyle = "bg-slate-100 text-slate-700 border-slate-200";
  } else if (!isTodayOnsite || workModel === "wfh") {
    modeBadgeText = "Remote / WFH Active";
    modeBadgeStyle = "bg-emerald-100 text-emerald-800 border-emerald-200";
  } else if (hasOfficeCoordinates) {
    modeBadgeText = "On-Site Active (Geofence Enforced)";
    modeBadgeStyle = "bg-blue-100 text-blue-800 border-blue-200";
  } else {
    modeBadgeText = "On-Site Active (Standard Mode)";
    modeBadgeStyle = "bg-amber-100 text-amber-800 border-amber-200";
  }

  const zoneSummaryName = targetOfficeCoords?.name || locationName || remoteAddress;

  return (
    <div className="space-y-6 min-w-0">
      {/* =====================================================================
          HERO BANNER (Flush Mobile Canopy + Rounded Desktop Card)
         ===================================================================== */}
      <PortalHeroBanner
        title="My Schedule & Attendance"
        subtitle="Clock in from your assigned zone and track your weekly shifts"
        actions={
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={() => openUndertimeModal(todayDateStr, shiftEnd, false)}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-[#1E1B4B] shadow-sm hover:bg-indigo-50 transition-colors"
            >
              <span className="material-symbols-outlined text-[16px]">
                schedule_send
              </span>
              Apply for Undertime
            </button>

            <button
              type="button"
              onClick={() => openOtModal(todayDateStr)}
              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl border border-[#3B377C] bg-[#27245E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#343072] transition-colors"
            >
              <span className="material-symbols-outlined text-[15px]">more_time</span>
              Request OT
            </button>

            <button
              type="button"
              onClick={() =>
                openCorrectionModal({
                  defaultDate: todayDateStr,
                  defaultType: "Missing Shift",
                })
              }
              className="col-span-2 sm:col-span-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl border border-[#3B377C] bg-[#27245E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#343072] transition-colors"
            >
              <span className="material-symbols-outlined text-[15px]">add_circle</span>
              Missing Shift
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
          <PortalHeroStatTile
            label="Today's Status"
            value={todayDailyModelLabel}
            sublabel={`Setup: ${workSetupLabel}`}
          />
          <PortalHeroStatTile
            label="Shift Hours (PHT)"
            value={`${formatTime12h(shiftStart)} – ${formatTime12h(shiftEnd)}`}
            sublabel="8h paid"
          />
          <PortalHeroStatTile
            label="Assigned Zone"
            value={locationName}
            sublabel={`${allowedRadiusMeters}m radius`}
          />
        </div>
      </PortalHeroBanner>

      {/* Main Content Container */}
      <div className="space-y-5 min-w-0">
        {/* Clock-In / Clock-Out Command Bar */}
        <section
          ref={attendanceCardRef}
          tabIndex={-1}
          className="rounded-2xl border border-[#e6e4f0] bg-white p-5 shadow-[0_4px_16px_rgba(39,36,84,0.08)] space-y-4 outline-none focus:ring-2 focus:ring-[#2d2b68]/20"
        >
          {activeLog ? (
            <div>
              {/* Full-Width Card Header Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] sm:text-xs font-bold border whitespace-nowrap leading-normal ${modeBadgeStyle}`}
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full bg-current animate-pulse" />
                    <span>{modeBadgeText}</span>
                  </span>
                  {todayHoliday && todayHolidayMeta && (
                    <span
                      className={`flex w-full sm:w-auto max-w-full flex-wrap items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold leading-snug ${todayHolidayMeta.pillClass}`}
                      title={todayHoliday.proclamationRef ?? undefined}
                    >
                      <span className="material-symbols-outlined text-[14px] shrink-0">celebration</span>
                      <span className="min-w-0 break-words">
                        {todayHoliday.name} · {todayHolidayMeta.typeLabel} ({todayHoliday.doleMultiplier})
                      </span>
                    </span>
                  )}
                  {getPunctualityBadge()}
                </div>
                <p className="text-xs font-medium text-slate-500 tabular-nums whitespace-nowrap">
                  {elapsedText}
                </p>
              </div>

              {/* Balanced 2-Column Main Body */}
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-4 lg:items-center pt-3.5">
                {/* Left Column: Focused Timer Panel or Active Shift Metadata */}
                <div className="min-w-0">
                  {activeBreakType ? (
                    isOverbreakActive ? (
                      <div className="bg-rose-50/80 border border-rose-200 rounded-xl p-4">
                        <div className="flex items-center justify-between gap-3">
                          <span className="inline-flex items-center gap-2 text-xs font-bold text-rose-800 whitespace-nowrap">
                            <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500 animate-pulse" />
                            {isOnLunch ? "Lunch Overbreak" : "Break Overbreak"}
                          </span>
                          <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                            <span className="text-2xl font-bold tracking-tight text-rose-700 tabular-nums">
                              +{formatMmSs(activeOverbreakSeconds)}
                            </span>
                            <span className="text-xs text-rose-600">over limit</span>
                          </div>
                        </div>
                        <div className="mt-2.5 h-2 w-full rounded-full bg-rose-100 overflow-hidden">
                          <div className="h-full w-full rounded-full bg-rose-500" />
                        </div>
                        {isOnLunch && (
                          <div className="mt-3 pt-2.5 border-t border-rose-200/60 flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={calledBackByTl}
                                onChange={(e) => setCalledBackByTl(e.target.checked)}
                                disabled={loading}
                                className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 accent-[#1E1B4B]"
                              />
                              <span className="text-xs font-semibold text-[#1E1B4B] whitespace-nowrap">
                                Called back by TL / Supervisor
                              </span>
                            </label>
                            <span
                              className="text-[11px] font-medium text-slate-500 whitespace-nowrap"
                              title="Flags lunch as work-interrupted for supervisor approval"
                            >
                              Marks lunch for pay review
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="bg-indigo-50/60 border border-indigo-200/80 rounded-xl p-4">
                        <div className="flex items-center justify-between gap-3">
                          <span className="inline-flex items-center gap-2 text-xs font-bold text-[#1E1B4B] whitespace-nowrap">
                            <span className="h-2 w-2 shrink-0 rounded-full bg-indigo-600 animate-pulse" />
                            {isOnLunch
                              ? "On Lunch"
                              : `On 15-Min Break (${Math.min(2, Math.max(1, shortBreaksUsed))}/2)`}
                          </span>
                          <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                            <span className="text-2xl font-bold tracking-tight text-[#1E1B4B] tabular-nums">
                              {formatMmSs(remainingBreakSeconds)}
                            </span>
                            <span className="text-xs text-slate-500">remaining</span>
                          </div>
                        </div>
                        <div className="mt-2.5 h-2 w-full rounded-full bg-indigo-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#1E1B4B] transition-all duration-500"
                            style={{ width: `${breakProgressPct}%` }}
                          />
                        </div>
                        {isOnLunch && (
                          <div className="mt-3 pt-2.5 border-t border-indigo-200/60 flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={calledBackByTl}
                                onChange={(e) => setCalledBackByTl(e.target.checked)}
                                disabled={loading}
                                className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 accent-[#1E1B4B]"
                              />
                              <span className="text-xs font-semibold text-[#1E1B4B] whitespace-nowrap">
                                Called back by TL / Supervisor
                              </span>
                            </label>
                            <span
                              className="text-[11px] font-medium text-slate-500 whitespace-nowrap"
                              title="Flags lunch as work-interrupted for supervisor approval"
                            >
                              Marks lunch for pay review
                            </span>
                          </div>
                        )}
                      </div>
                    )
                  ) : (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#1E1B4B]">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
                        <span>Shift Active</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200 whitespace-nowrap">
                          2 × 15m breaks · {Math.max(0, 2 - shortBreaksUsed)} left
                        </span>
                        {recordedOverbreak > 0 && (
                          <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 border border-amber-300 whitespace-nowrap">
                            Overbreak +{recordedOverbreak}m
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Right Column: Action Dock */}
                <div className="flex flex-col gap-2">
                  {isOnLunch ? (
                    <>
                      <button
                        type="button"
                        onClick={handleToggleLunch}
                        disabled={loading}
                        className="w-full h-10 rounded-xl bg-[#1E1B4B] hover:bg-indigo-950 text-white border border-[#1E1B4B] px-3.5 text-xs font-semibold shadow-sm transition-all whitespace-nowrap disabled:opacity-50"
                      >
                        End Lunch
                      </button>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={handleToggleShortBreak}
                          disabled
                          className="h-10 rounded-xl px-3 text-xs font-semibold border bg-slate-50 text-slate-400 border-slate-200 cursor-not-allowed whitespace-nowrap"
                        >
                          {shortBreaksUsed >= 2
                            ? "Breaks Used (2/2)"
                            : `15-Min Break (${shortBreaksUsed}/2)`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowClockOutModal(true)}
                          disabled={loading}
                          className="h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 px-3 text-xs font-semibold transition-all active:scale-[0.98] disabled:opacity-50 whitespace-nowrap"
                        >
                          <span className="material-symbols-outlined text-[16px]">logout</span>
                          {loading ? "Clocking Out..." : "Clock Out"}
                        </button>
                      </div>
                    </>
                  ) : isOnShortBreak ? (
                    <>
                      <button
                        type="button"
                        onClick={handleToggleShortBreak}
                        disabled={loading}
                        className="w-full h-10 rounded-xl bg-[#1E1B4B] hover:bg-indigo-950 text-white border border-[#1E1B4B] px-3.5 text-xs font-semibold shadow-sm transition-all whitespace-nowrap disabled:opacity-50"
                      >
                        {`End Break (${shortBreaksUsed}/2)`}
                      </button>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={handleToggleLunch}
                          disabled
                          className="h-10 rounded-xl px-3 text-xs font-semibold border bg-slate-50 text-slate-400 border-slate-200 cursor-not-allowed whitespace-nowrap"
                        >
                          1-Hr Lunch
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowClockOutModal(true)}
                          disabled={loading}
                          className="h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 px-3 text-xs font-semibold transition-all active:scale-[0.98] disabled:opacity-50 whitespace-nowrap"
                        >
                          <span className="material-symbols-outlined text-[16px]">logout</span>
                          {loading ? "Clocking Out..." : "Clock Out"}
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={handleToggleShortBreak}
                          disabled={loading || shortBreaksUsed >= 2}
                          className={`h-10 rounded-xl px-3 text-xs font-semibold border transition-all whitespace-nowrap ${
                            shortBreaksUsed >= 2 || loading
                              ? "bg-slate-50 text-slate-400 border-slate-200 cursor-not-allowed"
                              : "bg-white hover:bg-slate-50 text-slate-700 border-slate-200"
                          }`}
                        >
                          {shortBreaksUsed >= 2
                            ? "Breaks Used (2/2)"
                            : `15-Min Break (${shortBreaksUsed}/2)`}
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleLunch}
                          disabled={loading}
                          className={`h-10 rounded-xl px-3 text-xs font-semibold border transition-all whitespace-nowrap ${
                            loading
                              ? "bg-slate-50 text-slate-400 border-slate-200 cursor-not-allowed"
                              : "bg-white hover:bg-slate-50 text-slate-700 border-slate-200"
                          }`}
                        >
                          1-Hr Lunch
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowClockOutModal(true)}
                        disabled={loading}
                        className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 px-5 text-xs font-semibold transition-all active:scale-[0.98] disabled:opacity-50 whitespace-nowrap"
                      >
                        <span className="material-symbols-outlined text-[16px]">logout</span>
                        {loading ? "Clocking Out..." : "Clock Out"}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] sm:text-xs font-bold border whitespace-nowrap leading-normal ${modeBadgeStyle}`}
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-current animate-pulse" />
                <span>{modeBadgeText}</span>
              </span>
              {todayHoliday && todayHolidayMeta && (
                <span
                  className={`flex w-full sm:w-auto max-w-full flex-wrap items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold leading-snug ${todayHolidayMeta.pillClass}`}
                  title={todayHoliday.proclamationRef ?? undefined}
                >
                  <span className="material-symbols-outlined text-[14px] shrink-0">celebration</span>
                  <span className="min-w-0 break-words">
                    {todayHoliday.name} · {todayHolidayMeta.typeLabel} ({todayHoliday.doleMultiplier})
                  </span>
                </span>
              )}
            </div>

            <div className="w-full lg:w-auto shrink-0 flex flex-wrap justify-start lg:justify-end items-center gap-2">
              {isWithinUndoWindow ? (
                  <div className="flex flex-col items-start sm:items-end gap-1.5 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={handleReopenShift}
                      disabled={loading}
                      className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-bold text-white shadow-md transition-all hover:bg-amber-700 disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-[18px]">undo</span>
                      {loading
                        ? "Reopening Shift..."
                        : `Reopen Shift (Undo · ${formatMmSs(undoRemainingSeconds)})`}
                    </button>
                    <p className="text-[11px] font-medium text-amber-800">
                      Clocked out by mistake? Undo within 5 minutes to preserve your clock-in.
                    </p>
                  </div>
                ) : isShiftCompletedToday ? (
                  <button
                    type="button"
                    disabled
                    className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-slate-200 px-6 py-2.5 text-sm font-semibold text-slate-600 cursor-not-allowed"
                  >
                    <span className="material-symbols-outlined text-[18px]">task_alt</span>
                    Shift Completed Today
                  </button>
                ) : todayApprovedLeave ? (
                  <div className="flex flex-col items-start sm:items-end gap-1 w-full sm:w-auto">
                    <div className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-amber-100 border border-amber-300 px-5 py-2.5 text-xs sm:text-sm font-bold text-amber-900">
                      <span className="material-symbols-outlined text-[18px]">beach_access</span>
                      Clock-in locked while on approved leave ({todayApprovedLeave.leave_type})
                    </div>
                  </div>
                ) : todayWorkModel === "off" ? (
                  todayApprovedOt ? (
                    <div className="flex flex-col items-start sm:items-end gap-2 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={handleClockIn}
                        disabled={loading || isPreStartLocked}
                        className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#1e1b4b] px-6 py-2.5 text-sm font-bold text-white shadow-md hover:bg-[#2d2b68] disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <span className="material-symbols-outlined text-[18px]">alarm_on</span>
                        {loading ? "Clocking In..." : "Clock In (Approved Overtime)"}
                      </button>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                        <span className="font-semibold text-emerald-700">
                          Approved window: {formatTime12h(todayApprovedOt.start_time.slice(0, 5))} –{" "}
                          {formatTime12h(todayApprovedOt.end_time.slice(0, 5))}
                        </span>
                        <button
                          type="button"
                          disabled={cancellingOtId === todayApprovedOt.id}
                          onClick={() => handleCancelOt(todayApprovedOt.id)}
                          className="font-semibold text-rose-600 hover:underline disabled:opacity-50"
                        >
                          {cancellingOtId === todayApprovedOt.id ? "Cancelling..." : "Cancel Request"}
                        </button>
                      </div>
                    </div>
                  ) : todayPendingOt ? (
                    <div className="flex flex-col items-start sm:items-end gap-2 w-full sm:w-auto">
                      <div className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-900">
                        <span className="material-symbols-outlined text-[18px]">hourglass_top</span>
                        {todayPendingOt.status === "pending_supervisor"
                          ? "Overtime Request Pending Supervisor Approval"
                          : "Overtime Request Pending HR Approval"}
                      </div>
                      <button
                        type="button"
                        disabled={cancellingOtId === todayPendingOt.id}
                        onClick={() => handleCancelOt(todayPendingOt.id)}
                        className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      >
                        {cancellingOtId === todayPendingOt.id ? "Cancelling..." : "Cancel Request"}
                      </button>
                    </div>
                  ) : todayRejectedOt ? (
                    <div className="flex flex-col items-start sm:items-end gap-2 w-full sm:w-auto">
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-800">
                        <p className="font-bold">Overtime Request Declined</p>
                        {todayRejectedOt.review_note && (
                          <p className="text-[11px]">HR note: {todayRejectedOt.review_note}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => openOtModal(todayDateStr)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#2d2b68]"
                      >
                        <span className="material-symbols-outlined text-[16px]">more_time</span>
                        Request Overtime
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() => openOtModal(todayDateStr)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#2d2b68]"
                      >
                        <span className="material-symbols-outlined text-[16px]">more_time</span>
                        Request Overtime
                      </button>
                      <button
                        type="button"
                        onClick={handleClockIn}
                        disabled={loading || isPreStartLocked}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <span className="material-symbols-outlined text-[16px]">alarm_on</span>
                        {loading ? "Checking..." : "Clock In (Unscheduled)"}
                      </button>
                    </div>
                  )
                ) : (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => {
                        setWmDate(todayDateStr);
                        setWmMode(todayWorkModel === "onsite" ? "wfh" : "onsite");
                        setWmReason("");
                        setShowWorkModeModal(true);
                      }}
                      className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-semibold text-[#1E1B4B] hover:bg-indigo-100 transition-colors"
                    >
                      <span className="material-symbols-outlined text-[15px]">swap_horiz</span>
                      Work Mode Change
                    </button>
                    <button
                      type="button"
                      onClick={handleClockIn}
                      disabled={loading || isPreStartLocked}
                      className="min-h-[44px] min-w-[190px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#1e1b4b] px-6 py-2.5 text-sm font-bold text-white shadow-md transition-all hover:bg-[#2d2b68] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <span className="material-symbols-outlined text-[18px]">alarm_on</span>
                      {loading ? "Clocking In..." : "Clock In Now"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {localWorkModeRequests.length > 0 && (() => {
            const activeWms = localWorkModeRequests.filter(
              (wm) =>
                wm.status === "pending_supervisor" ||
                wm.status === "pending_hr" ||
                wm.status === "pending" ||
                (wm.status === "approved" && wm.request_date >= todayDateStr)
            );
            const pastWms = localWorkModeRequests.filter(
              (wm) =>
                !(
                  wm.status === "pending_supervisor" ||
                  wm.status === "pending_hr" ||
                  wm.status === "pending" ||
                  (wm.status === "approved" && wm.request_date >= todayDateStr)
                )
            );
            const visibleWms = showPastWorkModeRequests
              ? [...activeWms, ...pastWms]
              : activeWms;

            if (activeWms.length === 0 && !showPastWorkModeRequests) {
              return (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] font-semibold text-slate-500">
                    Work Mode Change Requests
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowPastWorkModeRequests(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Show past ({pastWms.length})
                  </button>
                </div>
              );
            }

            return (
              <div className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#1E1B4B]">
                    Work Mode Change Requests
                  </p>
                  {pastWms.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowPastWorkModeRequests((prev) => !prev)}
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-[#1E1B4B] hover:bg-indigo-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {showPastWorkModeRequests ? "Hide past" : `Show past (${pastWms.length})`}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {visibleWms.map((wm) => (
                    <div
                      key={wm.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900">
                          {wm.request_date} · {wm.requested_mode === "wfh" ? "WFH" : "Onsite"}
                        </span>
                        <p className="truncate text-[11px] text-slate-500">{wm.reason}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase whitespace-nowrap ${wm.status === "approved"
                              ? "bg-emerald-100 text-emerald-800"
                              : wm.status === "rejected" || wm.status === "cancelled"
                                ? "bg-rose-100 text-rose-800"
                                : wm.status === "pending_hr"
                                  ? "bg-indigo-100 text-indigo-800"
                                  : "bg-amber-100 text-amber-800"
                            }`}
                        >
                          {wm.status.replace(/_/g, " ")}
                        </span>
                        {(wm.status === "pending_supervisor" || wm.status === "pending_hr") && (
                          <button
                            type="button"
                            disabled={cancellingWmId === wm.id}
                            onClick={() => void handleCancelWorkMode(wm.id)}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            {cancellingWmId === wm.id ? "..." : "Cancel"}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {isShiftCompletedToday && todayCompletedLog && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3.5 text-xs">
              <div className="space-y-0.5">
                <p className="font-bold text-[#1E1B4B]">Shift Completed Today</p>
                <p className="text-slate-600">
                  Clocked in at {toPhtTimeInput(todayCompletedLog.clock_in, "--:--")} · Clocked out at{" "}
                  {toPhtTimeInput(todayCompletedLog.clock_out, "--:--")}. Need to fix a mistake?
                </p>
              </div>
              {todayCorrection?.status === "pending" ? (
                <span className="inline-flex items-center gap-1.5 self-start sm:self-center rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-[11px] font-bold text-amber-800">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-600" />
                  Correction Pending
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    openCorrectionModal({
                      log: todayCompletedLog,
                      defaultType: "Accidental Clock-Out",
                    })
                  }
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 self-start sm:self-center rounded-xl bg-[#1E1B4B] px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#2d2b68] transition-colors shrink-0"
                >
                  <span className="material-symbols-outlined text-[15px]">edit_calendar</span>
                  Request Attendance Correction
                </button>
              )}
            </div>
          )}

          {gateCountdown && gateCountdownSeconds > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/80 p-3 text-xs text-[#1E1B4B]">
              <div className="flex items-center gap-2 font-semibold">
                <span className="material-symbols-outlined text-[18px]">timer</span>
                <span>{gateCountdown.label}</span>
              </div>
              <span className="rounded-lg bg-[#1E1B4B] px-2.5 py-1 font-mono text-xs font-bold text-white">
                Opens in {formatCountdownHms(gateCountdownSeconds)}
              </span>
            </div>
          )}

          {postShiftOtHint && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <div className="flex items-start gap-2 font-medium">
                <span className="material-symbols-outlined text-[18px] shrink-0 text-amber-700">
                  info
                </span>
                <span>{postShiftOtHint.message}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  openCorrectionModal({
                    defaultDate: postShiftOtHint.targetDate,
                    defaultType: "Missing Shift",
                  })
                }
                className="min-h-[36px] shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1E1B4B] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2d2b68] transition-colors"
              >
                <span className="material-symbols-outlined text-[15px]">edit_calendar</span>
                File Time Correction
              </button>
            </div>
          )}

          {errorMessage && !(gateCountdown && gateCountdownSeconds > 0) && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800">
              {errorMessage}
            </div>
          )}
        </section>

        {/* =====================================================================
          2-COLUMN GRID: CARD 2 (Location & Geofence) + CARD 3 (Weekly & Requests)
         ===================================================================== */}
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          {/* LEFT COLUMN: Workspace Location & Geofence + Separate Recent Attendance Logs Card */}
          <div className="lg:col-span-5 space-y-5 min-w-0">
            {/* CARD 2: Workspace Location & Geofence */}
            <section className="rounded-2xl border border-[#e6e4f0] bg-white p-5 shadow-[0_4px_16px_rgba(39,36,84,0.08)] space-y-4 min-w-0">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-semibold tracking-wider text-gray-500 uppercase">
                    Workspace Location &amp; Geofence
                  </p>
                  <p className="mt-1 text-xs font-semibold text-slate-800 leading-snug break-words">
                    {zoneSummaryName} • {distancePillText} •{" "}
                    {isOnline ? "Online" : "Offline"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMapExpanded((p) => !p)}
                  className="min-h-[36px] self-start sm:self-auto shrink-0 inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-indigo-50 hover:text-[#1E1B4B] transition-colors"
                >
                  <span className="material-symbols-outlined text-[15px]">
                    {isMapExpanded ? "expand_less" : "map"}
                  </span>
                  {isMapExpanded ? "Hide Map" : "Expand Map"}
                </button>
              </div>

              {isMapExpanded && (
                <div className="h-52 md:h-60 rounded-2xl overflow-hidden border border-gray-100 relative bg-gray-50">
                  {targetOfficeCoords ? (
                    <WorkspaceMap
                      targetLocation={{
                        lat: targetOfficeCoords.lat,
                        lng: targetOfficeCoords.lng,
                        label: targetOfficeCoords.name,
                      }}
                      userLocation={userLocation}
                      allowedRadiusMeters={allowedRadiusMeters}
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center">
                      <span className="material-symbols-outlined text-[28px] text-amber-600">
                        location_off
                      </span>
                      <p className="text-xs font-semibold text-gray-800">
                        {geofenceError || "Geofence coordinates not configured for your account."}
                      </p>
                      {!isTodayOnsite || workModel === "wfh" || workModel === "hybrid" ? (
                        <Link
                          href="/employee/profile"
                          className="mt-1 inline-flex items-center gap-1 rounded-xl bg-[#1E1B4B] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1E1B4B]/90"
                        >
                          Set up WFH Location in Profile →
                        </Link>
                      ) : null}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <span className="material-symbols-outlined text-[18px] text-[#1e1b4b]">
                    wifi
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-medium text-gray-500 uppercase tracking-wider">
                      Network
                    </p>
                    <p className="font-bold text-gray-800 truncate">
                      {isOnline ? "Connected / Online" : "Offline"}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <span className="material-symbols-outlined text-[18px] text-[#1e1b4b]">
                    location_on
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-medium text-gray-500 uppercase tracking-wider">
                      Proximity
                    </p>
                    <p className="font-bold text-gray-800 truncate">{distancePillText}</p>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                <p className="font-semibold text-slate-900">
                  {locationName} ({allowedRadiusMeters}m radius)
                </p>
                <p className="text-[11px] text-slate-600 break-words">
                  {locationAddress || remoteAddress}
                </p>
                <div className="flex items-center gap-1.5 pt-0.5 text-[11px] text-slate-500 font-medium">
                  <span className="material-symbols-outlined text-[14px]">lock</span>
                  <span>
                    Managed by HR. Contact HR to update your designated work location.
                  </span>
                </div>
              </div>
            </section>

            {/* SEPARATE CARD: Recent Attendance Logs (Read-only, no redundant request button) */}
            <section className="rounded-2xl border border-[#e6e4f0] bg-white p-5 shadow-[0_4px_16px_rgba(39,36,84,0.08)] space-y-3 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold tracking-wider text-gray-500 uppercase">
                    Recent Attendance Logs
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Your latest clock-in and clock-out entries
                  </p>
                </div>
                <span className="whitespace-nowrap shrink-0 inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-700">
                  {recentLogs.length}
                </span>
              </div>

              {recentLogs.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  No recent attendance logs yet.
                </p>
              ) : (
                <>
                  <div className="divide-y divide-slate-100">
                    {paginateItems(recentLogs, logsPage, DEFAULT_PAGE_SIZE).map((log) => {
                      const req = getCorrectionForDateOrLog(log.date, log.id);
                      return (
                        <div
                          key={log.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-slate-900">{log.date}</span>
                              {req?.status === "pending" && (
                                <span className="whitespace-nowrap shrink-0 inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                                  Correction Pending
                                </span>
                              )}
                              {req?.status === "approved" && (
                                <span className="whitespace-nowrap shrink-0 inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                                  Corrected
                                </span>
                              )}
                              {req?.status === "rejected" && (
                                <span className="whitespace-nowrap shrink-0 inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                                  Correction Rejected
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600">
                              In: {log.clock_in ? toPhtTimeInput(log.clock_in, "--:--") : "—"} ·
                              Out:{" "}
                              {log.clock_out
                                ? toPhtTimeInput(log.clock_out, "--:--")
                                : "In progress"}
                              {log.total_hours != null ? ` · ${log.total_hours}h` : ""}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <Pagination
                    currentPage={logsPage}
                    totalItems={recentLogs.length}
                    pageSize={DEFAULT_PAGE_SIZE}
                    onPageChange={setLogsPage}
                    itemLabel="logs"
                  />
                </>
              )}
            </section>
          </div>

          {/* CARD 3: Weekly Schedule & Undertime Requests (lg:col-span-7) */}
          <section className="lg:col-span-7 rounded-2xl border border-[#e6e4f0] bg-white p-5 shadow-[0_4px_16px_rgba(39,36,84,0.08)] space-y-5 min-w-0">
            {/* Top Half: Personal Weekly Shift Calendar */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-secondary">
                    Personal Weekly Shift Calendar
                  </p>
                  {isSchedulePublished && (
                    <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                      Published
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <p className="text-xs text-text-secondary font-medium">{weekRangeLabel}</p>
                  <button
                    type="button"
                    onClick={() => setShowFullWeek((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#1E1B4B]/15 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1E1B4B] hover:bg-[#ECEAF9]/60 transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[14px]">
                      {showFullWeek ? "unfold_less" : "unfold_more"}
                    </span>
                    {showFullWeek ? "Single Day View" : "Show Full Week"}
                  </button>
                </div>
              </div>

              {/* 7-Day Horizontal Date Selector */}
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {weekDays.map((day) => {
                  const isToday = isTodayPht(day.dateStr) || day.isToday;
                  const isSelected = !showFullWeek && day.dateStr === selectedShiftDate;
                  const dayHoliday = holidaysByDate[day.dateStr];
                  const dayHolidayMeta = dayHoliday ? getHolidayBadgeMeta(dayHoliday) : null;
                  return (
                    <button
                      key={day.dateStr}
                      type="button"
                      onClick={() => {
                        setSelectedShiftDate(day.dateStr);
                        if (showFullWeek) setShowFullWeek(false);
                      }}
                      title={
                        dayHoliday && dayHolidayMeta
                          ? `${dayHoliday.name} · ${dayHolidayMeta.typeLabel} (${dayHoliday.doleMultiplier})`
                          : undefined
                      }
                      className={`min-w-0 flex flex-col items-center rounded-xl border py-2 px-0.5 text-center text-[11px] sm:text-xs transition-all cursor-pointer ${isSelected
                          ? "bg-[#1E1B4B] text-white border-[#1E1B4B] ring-2 ring-[#1E1B4B]/20 shadow-sm"
                          : isToday
                            ? "bg-[#ECEAF9] border-[#1E1B4B]/25 text-[#1E1B4B] hover:bg-[#E0DCF7]"
                            : "bg-slate-50 border-slate-200/80 text-slate-700 hover:bg-slate-100/80"
                        }`}
                    >
                      <span className={`font-bold ${isSelected ? "text-white" : isToday ? "text-[#1E1B4B]" : "text-slate-700"}`}>
                        {day.dayShort}
                      </span>
                      <span
                        className={`mt-0.5 text-[10px] sm:text-[11px] font-bold ${isSelected ? "text-white/90" : isToday ? "text-[#1E1B4B]" : "text-slate-600"
                          }`}
                      >
                        {day.dayNumber}
                      </span>
                      <span
                        className={`mt-1 rounded-full px-1.5 py-0.5 text-[9px] sm:text-[10px] font-bold whitespace-nowrap truncate max-w-full ${isSelected
                            ? "bg-white/15 text-white"
                            : day.leaveType
                              ? "bg-amber-100 text-amber-800"
                              : day.isOff
                                ? "bg-slate-200/80 text-slate-600"
                                : day.isOnsite
                                  ? "bg-indigo-100 text-indigo-800"
                                  : "bg-emerald-100 text-emerald-800"
                          }`}
                      >
                        {day.leaveType
                          ? "Leave"
                          : day.isOff
                            ? "Off"
                            : day.isOnsite
                              ? "Onsite"
                              : "WFH"}
                      </span>
                      {dayHoliday && dayHolidayMeta && (
                        <span
                          className={`mt-1 rounded-full px-1.5 py-0.5 text-[8px] sm:text-[9px] font-bold whitespace-nowrap truncate max-w-full ${
                            isSelected ? "bg-white/20 text-white" : dayHolidayMeta.tileClass
                          }`}
                        >
                          {dayHolidayMeta.shortLabel}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Selected Day (or Full Week) Shift Detail Card(s) */}
              <div className="space-y-3">
                {(showFullWeek
                  ? weekDays
                  : weekDays.filter((d) => d.dateStr === selectedShiftDate).length > 0
                    ? weekDays.filter((d) => d.dateStr === selectedShiftDate)
                    : weekDays.slice(0, 1)
                ).map((day) => {
                  const isToday = isTodayPht(day.dateStr) || day.isToday;
                  const utReq = getActiveOrLatestUndertimeForDate(day.dateStr);
                  const hasActiveUt =
                    utReq !== null &&
                    ["pending_supervisor", "pending_hr", "approved"].includes(utReq.status);
                  const utBadge = utReq ? getUndertimeBadge(utReq) : null;
                  const canRequestUndertime =
                    !day.isOff &&
                    !day.leaveType &&
                    !day.isPast &&
                    !(isToday && isShiftCompletedToday) &&
                    !hasActiveUt;
                  const canRequestOt = !day.leaveType && !day.isPast;

                  const shortMonthDay = new Intl.DateTimeFormat("en-US", {
                    month: "short",
                    day: "numeric",
                    timeZone: "UTC",
                  }).format(new Date(`${day.dateStr}T00:00:00Z`));

                  const toMins = (hhmm: string) => {
                    const [h, m] = hhmm.slice(0, 5).split(":").map(Number);
                    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
                  };
                  const startM = toMins(shiftStart);
                  const endM = toMins(shiftEnd);
                  const lunchStartM = lunchStart ? toMins(lunchStart) : null;
                  const lunchEndM = lunchEnd ? toMins(lunchEnd) : null;
                  const lunchM =
                    lunchStartM !== null && lunchEndM !== null && lunchEndM > lunchStartM
                      ? lunchEndM - lunchStartM
                      : 60;
                  let paidHoursText = "8h paid";
                  if (startM !== null && endM !== null) {
                    const rawSpan = endM > startM ? endM - startM : endM + 24 * 60 - startM;
                    const netMins = Math.max(0, rawSpan - (rawSpan > 360 ? lunchM : 0));
                    const hrs = Math.round((netMins / 60) * 10) / 10;
                    paidHoursText = `${hrs}h paid`;
                  }

                  const locationContext = day.isOnsite
                    ? locationName || "Registered Onsite Branch"
                    : "Registered Remote Residence";
                  const dayHoliday = holidaysByDate[day.dateStr];
                  const dayHolidayMeta = dayHoliday ? getHolidayBadgeMeta(dayHoliday) : null;

                  return (
                    <div
                      key={day.dateStr}
                      className="rounded-2xl border border-[#1E1B4B]/12 bg-slate-50/90 p-5 transition-all"
                    >
                      {/* Header Row */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl bg-[#1E1B4B] text-white shadow-xs">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-200">
                              {day.dayShort}
                            </span>
                            <span className="text-sm font-extrabold leading-tight">
                              {day.dayNumber}
                            </span>
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <p className="text-sm font-bold text-[#1E1B4B] leading-snug">
                              {day.dayFull}, {shortMonthDay} &bull; {day.shiftTitle}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isToday && (
                                <span className="rounded-full bg-[#1E1B4B] px-2 py-0.5 text-[10px] font-bold text-white">
                                  Today
                                </span>
                              )}
                              {!day.leaveType && (
                                <span
                                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${day.isOff
                                      ? "bg-slate-100 text-slate-600 border-slate-200"
                                      : day.isOnsite
                                        ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                        : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    }`}
                                >
                                  {day.isOff ? "Off" : day.isOnsite ? "Onsite" : "WFH"}
                                </span>
                              )}
                              {dayHoliday && dayHolidayMeta && (
                                <span
                                  className={`flex w-full sm:w-auto max-w-full flex-wrap items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold leading-snug ${dayHolidayMeta.pillClass}`}
                                  title={dayHoliday.proclamationRef ?? undefined}
                                >
                                  <span className="material-symbols-outlined text-[13px] shrink-0">celebration</span>
                                  <span className="min-w-0 break-words">
                                    {dayHoliday.name} · {dayHolidayMeta.classificationLabel} · {dayHoliday.doleMultiplier}
                                  </span>
                                </span>
                              )}
                              {utBadge && utReq?.status !== "cancelled" && (
                                <span
                                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${utBadge.cls}`}
                                >
                                  {utBadge.label}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${day.statusStyle}`}
                        >
                          {day.statusLabel}
                        </span>
                      </div>

                      {/* Shift Details Row */}
                      <div className="mt-3.5 space-y-1">
                        <p className="text-lg font-bold text-[#1E1B4B] tracking-tight">
                          {day.leaveType
                            ? "Approved Leave"
                            : day.isOff
                              ? "Scheduled Rest Day"
                              : day.formattedShiftRange}
                        </p>
                        <p className="text-xs font-medium text-text-secondary">
                          {day.leaveType
                            ? `${day.leaveType} • No shift attendance required`
                            : day.isOff
                              ? "Rest Day • Eligible for Rest Day OT request"
                              : `${paidHoursText} • ${locationContext}`}
                        </p>
                      </div>

                      {/* Bottom Action Row */}
                      {(canRequestUndertime || canRequestOt) && (
                        <div className="mt-4 pt-3.5 border-t border-slate-200/80 grid grid-cols-2 gap-2.5">
                          {canRequestUndertime && (
                            <button
                              type="button"
                              onClick={() =>
                                openUndertimeModal(day.dateStr, day.scheduledOut, true)
                              }
                              className={`h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-[#1E1B4B] hover:bg-indigo-100 transition-colors cursor-pointer ${!canRequestOt ? "col-span-2" : ""
                                }`}
                            >
                              <span className="material-symbols-outlined text-[15px]">
                                schedule_send
                              </span>
                              Request Undertime
                            </button>
                          )}
                          {canRequestOt && (
                            <button
                              type="button"
                              onClick={() => openOtModal(day.dateStr)}
                              className={`h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-[#1E1B4B] hover:bg-slate-100/70 transition-colors cursor-pointer ${!canRequestUndertime ? "col-span-2" : ""
                                }`}
                            >
                              <span className="material-symbols-outlined text-[15px]">
                                more_time
                              </span>
                              Request OT
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* =====================================================================
          MODALS (Preserved 100%)
         ===================================================================== */}
      <ApplyUndertimeModal
        isOpen={showUndertimeModal}
        onClose={() => setShowUndertimeModal(false)}
        initialWorkDate={utModalDate}
        scheduledOut={utModalScheduledOut}
        shiftStart={shiftStart}
        hasSupervisor={hasSupervisor}
        availableVlCredits={availableVlCredits}
        lockWorkDate={utLockDate}
        onSubmitted={(created) => {
          setLocalUndertimeRequests((prev) => [created, ...prev]);
          router.refresh();
        }}
      />

      {showClockOutModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-[92vw] max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4 text-slate-900">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                <span className="material-symbols-outlined text-[22px]">logout</span>
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">Confirm Clock Out?</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Clocking out ends your shift for the day. If you are only stepping away,
                  please use{" "}
                  <span className="font-semibold text-slate-800">Start Break</span> or{" "}
                  <span className="font-semibold text-slate-800">Start Lunch</span> instead.
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowClockOutModal(false)}
                disabled={loading}
                className="w-full sm:w-auto rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
              >
                Keep Working
              </button>
              <button
                type="button"
                onClick={handleClockOut}
                disabled={loading}
                className="w-full sm:w-auto rounded-xl bg-rose-600 px-5 py-2.5 text-xs font-bold text-white shadow-md hover:bg-rose-700 disabled:opacity-50 transition-colors"
              >
                {loading ? "Clocking Out..." : "Yes, Clock Out"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCorrectionModal && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1E1B4B]/45 p-4 sm:p-8 backdrop-blur-xs"
          onClick={() => setShowCorrectionModal(false)}
        >
          <div
            className="w-full max-w-md rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-6 shadow-2xl space-y-4 text-slate-900 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#1E1B4B]">
                  Request Attendance Correction
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  HR will review and apply approved timestamp updates to your attendance log.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCorrectionModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <form onSubmit={handleSubmitCorrection} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Target Date
                  </label>
                  <DatePicker
                    required
                    value={correctionDate}
                    onChange={setCorrectionDate}
                    placeholder="Select target date"
                    triggerClassName="!py-2 !px-3 !text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Correction Type
                  </label>
                  <WorkspaceSelect
                    value={correctionType}
                    onChange={(val) => setCorrectionType(val)}
                    options={CORRECTION_TYPES.map((t) => ({ value: t, label: t }))}
                    ariaLabel="Correction Type"
                    triggerClassName="!py-2 !px-3 !text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Requested Clock In
                  </label>
                  <input
                    type="time"
                    required
                    value={correctionClockInTime}
                    onChange={(e) => setCorrectionClockInTime(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#1E1B4B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Requested Clock Out
                  </label>
                  <input
                    type="time"
                    value={correctionClockOutTime}
                    onChange={(e) => setCorrectionClockOutTime(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#1E1B4B] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  placeholder="Explain what happened (e.g., accidentally tapped Clock Out instead of Start Lunch)..."
                  className="w-full rounded-xl border border-slate-300 p-3 text-xs focus:border-[#1E1B4B] focus:outline-none"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCorrectionModal(false)}
                  disabled={submittingCorrection}
                  className="w-full sm:w-auto rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingCorrection || correctionReason.trim().length < 5}
                  className="w-full sm:w-auto rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-bold text-white shadow-md hover:bg-[#2d2b68] disabled:opacity-50 transition-colors"
                >
                  {submittingCorrection ? "Submitting..." : "Submit Correction Request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showWorkModeModal && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1E1B4B]/45 p-4 sm:p-8 backdrop-blur-xs"
          onClick={() => setShowWorkModeModal(false)}
        >
          <div
            className="w-full max-w-md rounded-[24px] border border-[#1E1B4B]/[0.08] bg-white p-6 shadow-2xl space-y-4 text-slate-900 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#1E1B4B]">
                  Request Work Mode Change
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Send a last-minute WFH or Onsite request to your Direct Supervisor for
                  approval.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowWorkModeModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <form onSubmit={handleSubmitWorkMode} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Date
                  </label>
                  <DatePicker
                    required
                    min={todayDateStr}
                    value={wmDate}
                    onChange={setWmDate}
                    placeholder="Select date"
                    triggerClassName="!py-2 !px-3 !text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Requested Mode
                  </label>
                  <WorkspaceSelect
                    value={wmMode}
                    onChange={(val) => setWmMode(val as "wfh" | "onsite")}
                    options={[
                      { value: "wfh", label: "WFH (Work From Home)" },
                      { value: "onsite", label: "Onsite (Office Branch)" },
                    ]}
                    ariaLabel="Requested Mode"
                    triggerClassName="!py-2 !px-3 !text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={wmReason}
                  onChange={(e) => setWmReason(e.target.value)}
                  placeholder="e.g., Heavy flooding / transport disruption preventing onsite commute..."
                  className="w-full rounded-xl border border-slate-300 p-3 text-xs focus:border-[#1E1B4B] focus:outline-none"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowWorkModeModal(false)}
                  disabled={submittingWm}
                  className="w-full sm:w-auto rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingWm || wmReason.trim().length < 5}
                  className="w-full sm:w-auto rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-bold text-white shadow-md hover:bg-[#2d2b68] disabled:opacity-50 transition-colors"
                >
                  {submittingWm ? "Submitting..." : "Send Request to Supervisor"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showOtModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <div className="w-[92vw] max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4 text-slate-900 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#1E1B4B]">Request Overtime</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Supports Regular OT (1.25x), Rest Day OT (1.30x), and overnight shifts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOtModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <form onSubmit={handleSubmitOt} className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 rounded-xl border border-indigo-200/80 bg-indigo-50/80 px-3.5 py-2.5 text-xs">
                <span className="font-bold text-[#1E1B4B]">
                  {otWindowPreview.isRestDay
                    ? "Scheduled Rest Day → RDOT (1.30x)"
                    : "Scheduled Workday → Regular OT (1.25x, After Shift)"}
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-100">
                  Schedule-Locked
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Work Date
                </label>
                <DatePicker
                  required
                  min={todayDateStr}
                  value={otWorkDate}
                  onChange={(nextDate) => {
                    setOtWorkDate(nextDate);
                    if (nextDate) {
                      const check = validateAndClassifyOvertimeRequest({
                        workDate: nextDate,
                        startTime: otStartTime,
                        endTime: otEndTime,
                        workDays,
                        dailyWorkModes,
                        shiftStart,
                        shiftEnd,
                      });
                      if (check.isRestDay) {
                        setOtStartTime(shiftStart.slice(0, 5) || "08:00");
                        setOtEndTime(shiftEnd.slice(0, 5) || "17:00");
                      } else {
                        const endHm = shiftEnd.slice(0, 5) || "17:00";
                        const [h, m] = endHm.split(":").map(Number);
                        const nextH = String(((Number.isFinite(h) ? h : 17) + 2) % 24).padStart(
                          2,
                          "0"
                        );
                        setOtStartTime(endHm);
                        setOtEndTime(
                          `${nextH}:${String(Number.isFinite(m) ? m : 0).padStart(2, "0")}`
                        );
                      }
                    }
                  }}
                  placeholder="Select work date"
                  triggerClassName="!py-2 !px-3 !text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Start Time
                  </label>
                  <input
                    type="time"
                    required
                    value={otStartTime}
                    onChange={(e) => setOtStartTime(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#1E1B4B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    End Time {otWindowPreview.crossesMidnight ? "(+1 day)" : ""}
                  </label>
                  <input
                    type="time"
                    required
                    value={otEndTime}
                    onChange={(e) => setOtEndTime(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#1E1B4B] focus:outline-none"
                  />
                </div>
              </div>

              <div
                className={`rounded-xl border px-3 py-2 text-[11px] font-medium ${otWindowPreview.valid
                    ? "border-indigo-100 bg-indigo-50/60 text-[#1E1B4B]"
                    : "border-rose-200 bg-rose-50 text-rose-700"
                  }`}
              >
                {otWindowPreview.valid
                  ? `Duration: ${otWindowPreview.durationHours} hour${otWindowPreview.durationHours === 1 ? "" : "s"
                  }${otWindowPreview.crossesMidnight
                    ? " (Cross-midnight +1 calendar day)"
                    : ""
                  }`
                  : otWindowPreview.error}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={otReason}
                  onChange={(e) => setOtReason(e.target.value)}
                  placeholder="Describe the coverage or urgent deliverable requiring overtime..."
                  className="w-full rounded-xl border border-slate-300 p-3 text-xs focus:border-[#1E1B4B] focus:outline-none"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowOtModal(false)}
                  disabled={submittingOt}
                  className="w-full sm:w-auto rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    submittingOt ||
                    otReason.trim().length < 5 ||
                    !otWindowPreview.valid
                  }
                  className="w-full sm:w-auto rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-bold text-white shadow-md hover:bg-[#2d2b68] disabled:opacity-50 transition-colors"
                >
                  {submittingOt ? "Submitting..." : "Submit Overtime Request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showOutsideModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1E1B4B]/45 p-4 backdrop-blur-xs">
          <div className="w-[94vw] max-w-lg rounded-[24px] border border-[#1E1B4B]/10 bg-white p-6 shadow-2xl space-y-4 text-slate-900 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                  <span className="material-symbols-outlined text-[22px]">
                    {softFlagMode === "unscheduled_day"
                      ? "event_busy"
                      : softFlagMode === "gps_unavailable"
                        ? "location_disabled"
                        : "wrong_location"}
                  </span>
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#1E1B4B]">
                    {softFlagMode === "unscheduled_day"
                      ? "Unscheduled Work Day — Note Required"
                      : softFlagMode === "gps_unavailable"
                        ? "GPS Unavailable — Note Required"
                        : "Out-of-Zone Verification & Justification"}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    {softFlagMode === "unscheduled_day"
                      ? "You do not have a scheduled shift or approved overtime for this date. Provide a note to clock in — your raw hours will be routed to your manager for review."
                      : softFlagMode === "gps_unavailable"
                        ? "Your GPS signal is unavailable or outside accuracy limits. You can retry GPS, switch work mode, or add a mandatory note to clock in for supervisor review."
                        : "Your live GPS is outside your assigned geofence. You can refresh GPS, switch your work mode, or submit a justified clock-in for Team Lead review."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowOutsideModal(false);
                  setFlagReason("");
                  setPendingCoords(null);
                }}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {softFlagMode !== "unscheduled_day" && (
              <>
                {/* Transparent Telemetry */}
                <div className="grid grid-cols-3 gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Distance
                    </p>
                    <p className="mt-0.5 font-bold text-rose-700">
                      {pendingCoords?.distanceMeters != null
                        ? `${pendingCoords.distanceMeters.toLocaleString()}m away`
                        : "GPS Unavailable"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Allowed Zone
                    </p>
                    <p
                      className="mt-0.5 font-bold text-[#1E1B4B] truncate"
                      title={pendingCoords?.targetName ?? locationName}
                    >
                      {pendingCoords?.radiusMeters ?? allowedRadiusMeters}m (
                      {pendingCoords?.targetName ?? locationName})
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      GPS Accuracy
                    </p>
                    <p className="mt-0.5 font-bold text-slate-700">
                      {pendingCoords?.accuracy != null
                        ? `±${Math.round(pendingCoords.accuracy)}m`
                        : "—"}
                    </p>
                  </div>
                </div>

                {/* Quick Self-Correction Actions */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleRetryGps}
                    disabled={retryingGps || loading}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1E1B4B]/15 bg-white px-3 py-2 text-xs font-semibold text-[#1E1B4B] hover:bg-indigo-50/70 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">my_location</span>
                    {retryingGps ? "Refreshing GPS..." : "Retry GPS Location"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowOutsideModal(false);
                      setWmDate(todayDateStr);
                      setWmMode(isTodayOnsite ? "wfh" : "onsite");
                      setShowWorkModeModal(true);
                    }}
                    disabled={loading}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-[#1E1B4B] hover:bg-indigo-100 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">swap_horiz</span>
                    Switch to Work Mode Change Request
                  </button>
                </div>
              </>
            )}

            <form onSubmit={handleModalSubmit} className="space-y-3.5 border-t border-slate-100 pt-3.5">
              {softFlagMode !== "unscheduled_day" && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Reason Category <span className="text-rose-500">*</span>
                  </label>
                  <WorkspaceSelect
                    value={justificationCategory}
                    onChange={(val) =>
                      setJustificationCategory(val as GeofenceJustificationCategory)
                    }
                    options={GEOFENCE_JUSTIFICATION_OPTIONS}
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Explanation Note for Supervisor / Manager <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  value={flagReason}
                  onChange={(e) => setFlagReason(e.target.value)}
                  placeholder={
                    softFlagMode === "unscheduled_day"
                      ? "Explain why you are clocking in on an unscheduled day (e.g., urgent production incident requested by manager)..."
                      : "Describe why your GPS is outside the zone or unavailable (e.g., desktop ISP IP routing, temporary power/Wi-Fi backup, client visit)..."
                  }
                  className="w-full block rounded-xl border border-slate-200 p-3 text-xs focus:border-[#1E1B4B] focus:outline-none focus:ring-2 focus:ring-[#1E1B4B]/15"
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowOutsideModal(false);
                    setFlagReason("");
                    setPendingCoords(null);
                  }}
                  className="w-full sm:w-auto rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading || !flagReason.trim()}
                  className="w-full sm:w-auto rounded-xl bg-[#1E1B4B] px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#2a2666] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {loading ? "Submitting..." : "Submit Flagged Clock-In with Explanation"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
