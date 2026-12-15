"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Bell,
  Briefcase,
  CalendarClock,
  CheckCheck,
  Clock,
  FileSignature,
  FileText,
  MapPin,
  UserCheck,
} from "lucide-react";
import type { Notification } from "@/lib/types";
import { useLiveNotifications } from "@/components/shared/NotificationsProvider";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { PageHeroHeader } from "@/components/ui/option-b-surfaces";
import { Pagination, paginateItems, DEFAULT_PAGE_SIZE } from "@/components/ui/Pagination";
import { createClient } from "@/lib/supabase/client";
import { resolveNotificationTargetUrl } from "@/lib/notification-navigation";

function timeAgo(dateString: string): string {
  const now = new Date();
  const date = new Date(dateString);
  const seconds = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function resolveNotificationVisual(notif: Notification): {
  icon: React.ReactNode;
  tone: "indigo" | "emerald" | "amber" | "rose";
} {
  const title = notif.title.toLowerCase();
  const type = notif.type.toLowerCase();

  if (title.includes("work mode") || title.includes("geofence") || title.includes("wfh")) {
    return { icon: <MapPin className="h-4 w-4" />, tone: "indigo" };
  }
  if (title.includes("overtime") || title.includes("undertime") || title.includes("correction")) {
    return { icon: <Clock className="h-4 w-4" />, tone: "amber" };
  }
  if (title.includes("leave")) {
    return { icon: <CalendarClock className="h-4 w-4" />, tone: "amber" };
  }
  if (type === "offer_candidate_signed" || title.includes("signed") || title.includes("contract")) {
    return { icon: <FileSignature className="h-4 w-4" />, tone: "emerald" };
  }
  if (type === "application_submitted" || title.includes("application")) {
    return { icon: <Briefcase className="h-4 w-4" />, tone: "indigo" };
  }
  if (type.includes("interview")) {
    return { icon: <CalendarClock className="h-4 w-4" />, tone: "indigo" };
  }
  if (type === "hire_confirmed") {
    return { icon: <UserCheck className="h-4 w-4" />, tone: "emerald" };
  }
  if (type === "offer_letter") {
    return { icon: <FileText className="h-4 w-4" />, tone: "emerald" };
  }
  return { icon: <Bell className="h-4 w-4" />, tone: "indigo" };
}

export default function HRNotificationsClient({
  notifications: initialNotifications,
}: {
  notifications: Notification[];
}) {
  const router = useRouter();
  const {
    notifications: liveNotifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    seedNotifications,
  } = useLiveNotifications();

  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    if (initialNotifications.length > 0) {
      seedNotifications(initialNotifications);
    }
  }, [initialNotifications, seedNotifications]);

  const notifications =
    liveNotifications.length > 0 ? liveNotifications : initialNotifications;

  const filtered = useMemo(() => {
    if (filter === "unread") {
      return notifications.filter((n) => !n.is_read);
    }
    return notifications;
  }, [notifications, filter]);

  const paged = paginateItems(filtered, currentPage, DEFAULT_PAGE_SIZE);

  return (
    <div className="space-y-6">
      <PageHeroHeader
        eyebrow="Workspace Inbox"
        title="HR Notifications"
        subtitle="Alerts for employee requests, attendance approvals, job applications, interviews, and contracts"
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            {unreadCount > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-[#1E1B4B]">
                <span className="h-2 w-2 rounded-full bg-[#1E1B4B]" />
                {unreadCount} unread
              </span>
            )}
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllAsRead()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1E1B4B] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#2d2b68] transition-colors cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all as read
              </button>
            )}
          </div>
        }
      />

      <WorkspaceCard variant="glass" className="p-5 sm:p-6 space-y-4">
        {/* Filter Pills */}
        <div className="flex items-center justify-between gap-3 border-b border-[#1E1B4B]/[0.06] pb-3">
          <div className="inline-flex items-center gap-1 rounded-2xl bg-[#F5F6FB] p-1 border border-[#1E1B4B]/[0.06]">
            <button
              type="button"
              onClick={() => {
                setFilter("all");
                setCurrentPage(1);
              }}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                filter === "all"
                  ? "bg-[#1E1B4B] text-white shadow-xs"
                  : "text-slate-600 hover:text-[#1E1B4B]"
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
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                filter === "unread"
                  ? "bg-[#1E1B4B] text-white shadow-xs"
                  : "text-slate-600 hover:text-[#1E1B4B]"
              }`}
            >
              Unread ({unreadCount})
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <WorkspaceIconBadge tone="indigo">
              <Bell className="h-5 w-5" />
            </WorkspaceIconBadge>
            <p className="mt-3 text-sm font-semibold text-slate-900">
              {filter === "unread" ? "You're all caught up" : "No notifications yet"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {filter === "unread"
                ? "All HR notifications have been marked as read."
                : "New employee requests and hiring updates will appear here."}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {paged.map((notif) => {
              const isUnread = !notif.is_read;
              const visual = resolveNotificationVisual(notif);
              const handleClick = async () => {
                if (isUnread) {
                  await markAsRead(notif.id);
                }
                const targetUrl = await resolveNotificationTargetUrl(notif, createClient());
                if (targetUrl) {
                  router.push(targetUrl);
                }
              };

              return (
                <div
                  key={notif.id}
                  onClick={() => void handleClick()}
                  className={`group flex items-start gap-3.5 rounded-2xl border p-4 transition-all ${
                    notif.action_url ? "cursor-pointer" : ""
                  } ${
                    isUnread
                      ? "border-indigo-200/80 bg-indigo-50/40 hover:border-[#1E1B4B]/30 hover:bg-indigo-50/70"
                      : "border-slate-200/80 bg-white hover:border-slate-300 hover:bg-slate-50/60"
                  }`}
                >
                  <WorkspaceIconBadge tone={visual.tone}>
                    {visual.icon}
                  </WorkspaceIconBadge>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className={`text-sm leading-snug ${
                          isUnread
                            ? "font-bold text-[#1E1B4B]"
                            : "font-semibold text-slate-900"
                        }`}
                      >
                        {notif.title}
                      </p>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-medium text-slate-400">
                          {timeAgo(notif.created_at)}
                        </span>
                        {isUnread && (
                          <span
                            className="h-2 w-2 rounded-full bg-[#1E1B4B]"
                            title="Unread"
                          />
                        )}
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed text-slate-600">
                      {notif.body}
                    </p>

                    {notif.action_url && (
                      <div className="pt-1 flex items-center justify-end">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E1B4B] group-hover:translate-x-0.5 transition-transform">
                          Review
                          <ArrowRight className="h-3.5 w-3.5" />
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            <Pagination
              currentPage={currentPage}
              totalItems={filtered.length}
              pageSize={DEFAULT_PAGE_SIZE}
              onPageChange={setCurrentPage}
            />
          </div>
        )}
      </WorkspaceCard>
    </div>
  );
}
