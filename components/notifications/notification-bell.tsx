"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { Notification } from "@/lib/types";
import JoinInterviewButton from "@/components/interviews/JoinInterviewButton";
import { getInterviewJoinState } from "@/lib/interview-join";
import { sanitizeNotificationCopy } from "@/lib/interview-labels";
import { useLiveNotifications } from "@/components/shared/NotificationsProvider";

function getNotificationIcon(type: string) {
  switch (type) {
    case "application_submitted":
    case "application_status_changed":
      return "person_search";
    case "interview_scheduled":
    case "interview_rescheduled":
    case "interview_reminder":
    case "interview_cancelled":
      return "calendar_today";
    case "offer_letter":
    case "offer_sent":
    case "offer_accepted":
    case "offer_declined":
    case "offer_negotiation_submitted":
    case "offer_negotiation_responded":
      return "description";
    case "hire_confirmed":
      return "celebration";
    case "leave_status_changed":
      return "beach_access";
    case "payroll_processed":
      return "payments";
    case "schedule_published":
      return "schedule";
    default:
      return "notifications";
  }
}

function getRelativeTime(dateString: string): string {
  const date = new Date(dateString);
  const now = new Date();
  const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (diffInSeconds < 60) return "Just now";
  const diffInMinutes = Math.floor(diffInSeconds / 60);
  if (diffInMinutes < 60) return `${diffInMinutes}m ago`;
  const diffInHours = Math.floor(diffInMinutes / 60);
  if (diffInHours < 24) return `${diffInHours}h ago`;
  const diffInDays = Math.floor(diffInHours / 24);
  if (diffInDays < 7) return `${diffInDays}d ago`;
  return date.toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
  });
}

function normalizeNotificationActionUrl(url: string): string {
  const legacyJobApplicantsMatch = url.match(/^\/hr\/jobs\/([^/]+)\/applicants/);
  if (legacyJobApplicantsMatch) {
    return `/hr/applicants?job=${legacyJobApplicantsMatch[1]}&scope=all`;
  }
  return url;
}

type InterviewSchedulePreview = {
  id: string;
  status: string;
  scheduled_at: string;
  duration_minutes?: number | null;
  meeting_type?: string | null;
  meeting_link?: string | null;
};

export default function NotificationBell({ userId: _userId }: { userId?: string | null }) {
  void _userId;
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [schedulesMap, setSchedulesMap] = useState<Record<string, InterviewSchedulePreview>>({});
  const dropdownRef = useRef<HTMLDivElement>(null);
  const lastNonNotifPathRef = useRef<string | null>(null);
  const router = useRouter();
  const pathname = usePathname();

  const {
    notifications: allNotifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
  } = useLiveNotifications();

  const notifications = useMemo(
    () => allNotifications.slice(0, 30),
    [allNotifications]
  );

  const portalNotificationsHref = pathname?.startsWith("/employee")
    ? "/employee/notifications"
    : pathname?.startsWith("/applicant")
      ? "/applicant/notifications"
      : pathname?.startsWith("/hr")
        ? "/hr/notifications"
        : null;
  const portalFallbackHref = pathname?.startsWith("/employee")
    ? "/employee/dashboard"
    : pathname?.startsWith("/applicant")
      ? "/applicant/dashboard"
      : pathname?.startsWith("/hr")
        ? "/hr/dashboard"
        : "/";
  const isOnNotificationsPage = Boolean(
    portalNotificationsHref && pathname === portalNotificationsHref
  );

  useEffect(() => {
    if (!pathname || pathname === portalNotificationsHref) return;
    lastNonNotifPathRef.current = pathname;
    try {
      sessionStorage.setItem("kayod:lastNonNotifPath", pathname);
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }, [pathname, portalNotificationsHref]);

  const handleMobileBellClick = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (!isOnNotificationsPage) return;
    event.preventDefault();
    if (lastNonNotifPathRef.current) {
      router.back();
      return;
    }
    try {
      const savedPath = sessionStorage.getItem("kayod:lastNonNotifPath");
      if (savedPath && savedPath !== portalNotificationsHref) {
        router.push(savedPath);
        return;
      }
    } catch {
      // Ignore storage errors
    }
    router.push(portalFallbackHref);
  };

  useEffect(() => {
    let isMounted = true;
    const supabase = createClient();
    const interviewIds = notifications
      .filter(
        (n) =>
          n.type === "interview_scheduled" ||
          n.type === "interview_rescheduled" ||
          n.type === "interview_reminder"
      )
      .map((n) => {
        const match = n.action_url?.match(/(?:interview=|\/interviews\/)([a-f0-9-]+)/i);
        return match ? match[1] : null;
      })
      .filter(Boolean) as string[];

    if (interviewIds.length === 0) return;

    supabase
      .from("interview_schedules")
      .select("id, status, scheduled_at, duration_minutes, meeting_type, meeting_link")
      .in("id", interviewIds)
      .then(({ data }: { data: InterviewSchedulePreview[] | null }) => {
        if (!data || !isMounted) return;
        const map: Record<string, InterviewSchedulePreview> = {};
        for (const s of data) map[s.id] = s;
        setSchedulesMap(map);
      });

    return () => {
      isMounted = false;
    };
  }, [notifications]);

  // Handle outside click to close popover
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const handleMarkAsRead = async (notification: Notification) => {
    if (!notification.is_read) {
      void markAsRead(notification.id);
    }

    setIsOpen(false);
    if (notification.action_url) {
      const targetUrl = normalizeNotificationActionUrl(notification.action_url);
      if (targetUrl.startsWith("/api/")) {
        window.location.assign(targetUrl);
      } else {
        router.push(targetUrl);
      }
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    await markAllAsRead();
  };

  return (
    <div className="relative inline-block" ref={dropdownRef}>
      {/* Mobile (< lg): Direct navigation to dedicated /notifications screen (toggles back if already there) */}
      {portalNotificationsHref ? (
        <Link
          href={portalNotificationsHref}
          onClick={handleMobileBellClick}
          className={`lg:hidden p-2 rounded-full relative transition-colors flex items-center justify-center ${isOnNotificationsPage
            ? "bg-white/20 text-white ring-1 ring-white/25"
            : "text-white/80 hover:bg-white/10"
            }`}
          title={isOnNotificationsPage ? "Back to previous page" : "Notifications"}
          aria-label={isOnNotificationsPage ? "Back to previous page" : "Notifications"}
          aria-current={isOnNotificationsPage ? "page" : undefined}
        >
          <span
            className="material-symbols-outlined text-[20px]"
            style={{ fontVariationSettings: isOnNotificationsPage ? "'FILL' 1" : "'FILL' 0" }}
          >
            notifications
          </span>
          {unreadCount > 0 && (
            <span className="absolute top-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-error text-[9px] font-bold text-white shadow-xs">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </Link>
      ) : null}

      {/* Desktop (lg:) or HR Portal: Quick-preview notification popover */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`${portalNotificationsHref ? "hidden lg:flex" : "flex"
          } p-2 text-white/80 hover:bg-white/10 rounded-full relative transition-colors items-center justify-center cursor-pointer`}
        title="Notifications"
        aria-expanded={isOpen}
      >
        <span className="material-symbols-outlined text-[20px]">notifications</span>
        {unreadCount > 0 && (
          <span className="absolute top-1.5 right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-error text-[9px] font-bold text-white shadow-xs">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="fixed right-4 top-[74px] w-[min(320px,calc(100vw-2rem))] sm:absolute sm:right-0 sm:top-full sm:mt-3 sm:w-80 bg-white shadow-xl rounded-2xl border border-[#1E1B4B]/10 z-50 overflow-hidden text-gray-900">
          {/* Header Bar */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 bg-gray-50/50">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-sm text-gray-900">Notifications</h3>
              {unreadCount > 0 && (
                <span className="bg-blue-100 text-blue-700 text-xs font-semibold px-2 py-0.5 rounded-full">
                  {unreadCount} unread
                </span>
              )}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="text-xs font-medium text-blue-600 hover:text-blue-800 transition-colors"
              >
                Mark all as read
              </button>
            )}
          </div>

          {/* Notification List */}
          <div className="max-h-80 overflow-y-auto divide-y divide-gray-100">
            {notifications.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                  <span className="material-symbols-outlined text-[20px]">notifications_off</span>
                </div>
                <p className="text-xs font-medium text-gray-700">You&apos;re all caught up!</p>
                <p className="text-[11px] text-gray-500">No unread notifications.</p>
              </div>
            ) : (
              notifications.map((item) => {
                const iconName = getNotificationIcon(item.type);
                const relativeTime = getRelativeTime(item.created_at);

                const match = item.action_url?.match(/(?:interview=|\/interviews\/)([a-f0-9-]+)/i);
                const interviewId = match ? match[1] : null;
                const schedule = interviewId ? schedulesMap[interviewId] : null;
                const isInterviewNotif =
                  item.type === "interview_scheduled" ||
                  item.type === "interview_rescheduled" ||
                  item.type === "interview_reminder";
                const joinState = schedule ? getInterviewJoinState(schedule.scheduled_at, schedule.duration_minutes) : null;
                const showJoinButton =
                  isInterviewNotif &&
                  schedule &&
                  schedule.status !== "cancelled" &&
                  joinState !== "ended" &&
                  schedule.meeting_type === "online" &&
                  ["scheduled", "confirmed", "rescheduled"].includes(schedule.status);

                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleMarkAsRead(item)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        handleMarkAsRead(item);
                      }
                    }}
                    className={`w-full text-left px-3.5 py-3 flex items-start gap-2.5 transition-colors hover:bg-slate-50 cursor-pointer ${!item.is_read ? "bg-indigo-50/40" : ""
                      }`}
                  >
                    <div className="p-1.5 rounded-xl bg-slate-100 text-[#1C1A4E] shrink-0 flex items-center justify-center">
                      <span className="material-symbols-outlined text-[18px]">{iconName}</span>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1.5 mb-0.5">
                        <p className={`text-xs truncate ${!item.is_read ? "font-bold text-[#1C1A4E]" : "font-medium text-slate-700"}`}>
                          {sanitizeNotificationCopy(item.title)}
                        </p>
                        <span className="text-[10px] font-medium text-slate-400 shrink-0">{relativeTime}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 line-clamp-2 leading-snug">
                        {sanitizeNotificationCopy(item.body)}
                      </p>
                      {showJoinButton && (
                        <div className="mt-2" onClick={(e) => e.stopPropagation()}>
                          <JoinInterviewButton
                            interviewId={schedule.id}
                            meetingLink={schedule.meeting_link}
                            scheduledAt={schedule.scheduled_at}
                            durationMinutes={schedule.duration_minutes}
                            status={schedule.status}
                            meetingType={schedule.meeting_type}
                          />
                        </div>
                      )}
                    </div>

                    {!item.is_read && (
                      <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0 mt-1.5" />
                    )}
                  </div>
                );
              })
            )}
          </div>

          {portalNotificationsHref && (
            <div className="border-t border-gray-100 bg-gray-50/70 px-4 py-2.5">
              <Link
                href={portalNotificationsHref}
                onClick={() => setIsOpen(false)}
                className="flex items-center justify-center gap-1 text-xs font-semibold text-[#1E1B4B] hover:text-[#4F46E5] transition-colors"
              >
                <span>View all notifications</span>
                <span aria-hidden="true">→</span>
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

