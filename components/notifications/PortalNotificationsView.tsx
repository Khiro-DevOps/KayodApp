"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellOff, CheckCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { Notification } from "@/lib/types";
import JoinInterviewButton from "@/components/interviews/JoinInterviewButton";
import { getInterviewJoinState } from "@/lib/interview-join";
import { sanitizeNotificationCopy } from "@/lib/interview-labels";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { useLiveNotifications } from "@/components/shared/NotificationsProvider";
import { Pagination, paginateItems, DEFAULT_PAGE_SIZE } from "@/components/ui/Pagination";

function getNotificationIcon(type: string): string {
  switch (type) {
    case "application_submitted":
    case "application_status_changed":
    case "apply":
    case "shortlist":
    case "under_review":
      return "person_search";
    case "interview":
    case "interview_scheduled":
    case "interview_rescheduled":
    case "interview_reminder":
    case "interview_cancelled":
    case "interview_completed":
      return "calendar_today";
    case "offer_letter":
    case "offer_sent":
    case "offer_accepted":
    case "offer_declined":
    case "offer_expiring":
    case "offer_expired":
    case "offer_negotiation_submitted":
    case "offer_negotiation_responded":
      return "description";
    case "hire":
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

function formatRelativeTime(dateString: string): string {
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

function normalizeNotificationActionUrl(url: string, portal: "applicant" | "employee"): string {
  if (portal === "applicant" && /^\/interviews\/.+/.test(url)) {
    return "/applicant/interviews";
  }
  return url;
}

interface PortalNotificationsViewProps {
  portal: "applicant" | "employee";
  initialNotifications: Notification[];
  userId: string;
}

export default function PortalNotificationsView({
  portal,
  initialNotifications,
  userId: _userId,
}: PortalNotificationsViewProps) {
  void _userId;
  const router = useRouter();
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    seedNotifications,
  } = useLiveNotifications();
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [markingAll, setMarkingAll] = useState(false);
  const [schedulesMap, setSchedulesMap] = useState<Record<string, any>>({});

  useEffect(() => {
    if (initialNotifications.length > 0) {
      seedNotifications(initialNotifications);
    }
  }, [initialNotifications, seedNotifications]);

  useEffect(() => {
    const supabase = createClient();
    const fetchSchedules = async () => {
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

      const { data } = await supabase
        .from("interview_schedules")
        .select("id, status, scheduled_at, duration_minutes, meeting_type, meeting_link")
        .in("id", interviewIds);

      if (data) {
        const map: Record<string, any> = {};
        for (const item of data) {
          map[item.id] = item;
        }
        setSchedulesMap(map);
      }
    };
    void fetchSchedules();
  }, [notifications]);

  const visibleNotifications = useMemo(
    () => (filter === "unread" ? notifications.filter((n) => !n.is_read) : notifications),
    [notifications, filter]
  );

  const handleMarkAllRead = async () => {
    if (unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      await markAllAsRead();
    } finally {
      setMarkingAll(false);
    }
  };

  const handleNotificationClick = async (notif: Notification) => {
    if (!notif.is_read) {
      void markAsRead(notif.id);
    }

    if (notif.action_url) {
      const targetUrl = normalizeNotificationActionUrl(notif.action_url, portal);
      if (targetUrl.startsWith("/api/")) {
        window.location.assign(targetUrl);
      } else {
        router.push(targetUrl);
      }
    }
  };

  return (
    <div className="w-full min-w-0 space-y-4">
      {/* Compact Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#1E1B4B] truncate">
            Notifications
          </h1>
          {unreadCount > 0 && (
            <span className="inline-flex shrink-0 items-center rounded-full bg-[#ECEAF9] px-2.5 py-0.5 text-xs font-semibold text-[#1E1B4B]">
              {unreadCount} unread
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-[#1E1B4B]/[0.08] bg-white p-1">
            <button
              type="button"
              onClick={() => {
                setFilter("all");
                setCurrentPage(1);
              }}
              className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                filter === "all"
                  ? "bg-[#1E1B4B] text-white"
                  : "text-[#5B5896] hover:text-[#1E1B4B]"
              }`}
            >
              All ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setFilter("unread");
                setCurrentPage(1);
              }}
              className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                filter === "unread"
                  ? "bg-[#1E1B4B] text-white"
                  : "text-[#5B5896] hover:text-[#1E1B4B]"
              }`}
            >
              Unread ({unreadCount})
            </button>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={markingAll}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#2a2666] transition-colors disabled:opacity-60 cursor-pointer"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{markingAll ? "Marking..." : "Mark all as read"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Notification List */}
      {visibleNotifications.length === 0 ? (
        <WorkspaceCard variant="glass" className="p-8 sm:p-12 text-center space-y-3">
          <WorkspaceIconBadge tone="indigo" className="mx-auto h-12 w-12 rounded-full">
            {filter === "unread" ? <Bell className="h-5 w-5" /> : <BellOff className="h-5 w-5" />}
          </WorkspaceIconBadge>
          <p className="text-base font-semibold text-[#1E1B4B]">
            {filter === "unread" ? "No unread notifications" : "No notifications yet"}
          </p>
          <p className="text-sm text-[#5B5896]">
            {filter === "unread"
              ? "You're all caught up on your latest updates."
              : "You'll be notified here when there are new updates."}
          </p>
          <Pagination
            currentPage={currentPage}
            totalItems={visibleNotifications.length}
            pageSize={DEFAULT_PAGE_SIZE}
            onPageChange={setCurrentPage}
            itemLabel="notifications"
          />
        </WorkspaceCard>
      ) : (
        <WorkspaceCard variant="glass" className="p-3 sm:p-4 space-y-2.5">
          {paginateItems(visibleNotifications, currentPage, DEFAULT_PAGE_SIZE).map((notif) => {
            const isUnread = !notif.is_read;
            const iconName = getNotificationIcon(notif.type);
            const match = notif.action_url?.match(/(?:interview=|\/interviews\/)([a-f0-9-]+)/i);
            const interviewId = match ? match[1] : null;
            const schedule = interviewId ? schedulesMap[interviewId] : null;
            const isInterviewNotif =
              notif.type === "interview_scheduled" ||
              notif.type === "interview_rescheduled" ||
              notif.type === "interview_reminder";
            const joinState = schedule
              ? getInterviewJoinState(schedule.scheduled_at, schedule.duration_minutes)
              : null;
            const showJoinButton =
              isInterviewNotif &&
              schedule &&
              schedule.status !== "cancelled" &&
              joinState !== "ended" &&
              schedule.meeting_type === "online" &&
              ["scheduled", "confirmed", "rescheduled"].includes(schedule.status);

            return (
              <div
                key={notif.id}
                role="button"
                tabIndex={0}
                onClick={() => void handleNotificationClick(notif)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void handleNotificationClick(notif);
                  }
                }}
                className={`w-full rounded-[16px] border p-4 text-left transition-colors cursor-pointer ${
                  isUnread
                    ? "bg-[#ECEAF9]/70 border-[#4F46E5]/25 hover:bg-[#ECEAF9]"
                    : "bg-[#F8F9FC] border-[#1E1B4B]/[0.06] hover:bg-white"
                }`}
              >
                <div className="flex items-start gap-3">
                  <WorkspaceIconBadge tone={isUnread ? "violet" : "indigo"}>
                    <span className="material-symbols-outlined text-[20px]">{iconName}</span>
                  </WorkspaceIconBadge>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className={`text-sm leading-snug ${
                          isUnread ? "font-bold text-[#1E1B4B]" : "font-semibold text-[#1E1B4B]"
                        }`}
                      >
                        {sanitizeNotificationCopy(notif.title)}
                      </p>
                      <span className="shrink-0 text-[11px] font-medium text-[#5B5896]">
                        {formatRelativeTime(notif.created_at)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#5B5896] leading-relaxed">
                      {sanitizeNotificationCopy(notif.body)}
                    </p>
                    {showJoinButton && (
                      <div className="mt-2.5" onClick={(e) => e.stopPropagation()}>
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

                  {isUnread && (
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-[#4F46E5]" />
                  )}
                </div>
              </div>
            );
          })}
          <Pagination
            currentPage={currentPage}
            totalItems={visibleNotifications.length}
            pageSize={DEFAULT_PAGE_SIZE}
            onPageChange={setCurrentPage}
            itemLabel="notifications"
          />
        </WorkspaceCard>
      )}
    </div>
  );
}
