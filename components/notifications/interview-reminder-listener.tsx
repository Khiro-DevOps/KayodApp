"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, Video, X } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { checkAndDispatchDueInterviewRemindersAction } from "@/app/actions/interview-reminders";
import { sanitizeNotificationCopy } from "@/lib/interview-labels";
import type { Notification } from "@/lib/types";

const CHECK_INTERVAL_MS = 60_000;

export default function InterviewReminderListener({ userId }: { userId?: string | null }) {
  const router = useRouter();
  const shownNotificationIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let isMounted = true;
    const supabase = createClient();

    const showReminderToast = (notification: Notification) => {
      if (!notification?.id || shownNotificationIdsRef.current.has(notification.id)) return;
      shownNotificationIdsRef.current.add(notification.id);

      const title = sanitizeNotificationCopy(notification.title || "Interview starting soon");
      const body = sanitizeNotificationCopy(
        notification.body || "Your interview starts in 10 minutes."
      );
      const actionUrl = notification.action_url;

      toast.custom(
        (toastId) => (
          <div className="w-[calc(100vw-2rem)] max-w-sm rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDE9F9] text-[#1C1A4E]">
                <CalendarClock className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-bold text-[#1C1A4E]">{title}</p>
                  <button
                    type="button"
                    onClick={() => toast.dismiss(toastId)}
                    aria-label="Dismiss interview reminder"
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">{body}</p>
                {actionUrl ? (
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        toast.dismiss(toastId);
                        router.push(actionUrl);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#15133D]"
                    >
                      <Video className="h-3.5 w-3.5" />
                      <span>Join Interview Room</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ),
        {
          id: `interview-reminder-${notification.id}`,
          position: "bottom-right",
          duration: 30_000,
        }
      );
    };

    let intervalId: number | undefined;
    let cleanupChannel: (() => void) | undefined;

    const init = async () => {
      let activeUserId = userId;
      if (!activeUserId) {
        try {
          const {
            data: { user },
          } = await supabase.auth.getUser();
          activeUserId = user?.id ?? null;
        } catch {
          return;
        }
      }
      if (!activeUserId || !isMounted) return;

      const runCheck = () => {
        void checkAndDispatchDueInterviewRemindersAction()
          .then((res) => {
            if (!isMounted || !res?.success || !Array.isArray(res.userReminders)) return;
            for (const item of res.userReminders) {
              showReminderToast({
                id: item.id,
                recipient_id: activeUserId,
                sender_id: null,
                type: "interview_reminder",
                title: item.title,
                body: item.body,
                action_url: item.action_url,
                is_read: false,
                read_at: null,
                created_at: new Date().toISOString(),
              });
            }
          })
          .catch(() => {
            // Non-blocking periodic reminder check
          });
      };

      const channel = supabase
        .channel(`interview-reminder-toast-${activeUserId}-${Math.random().toString(36).slice(2)}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "notifications",
            filter: `recipient_id=eq.${activeUserId}`,
          },
          (payload: { new: unknown }) => {
            const incoming = payload.new as Notification;
            if (!isMounted || !incoming) return;
            if (incoming.type === "interview_reminder") {
              showReminderToast(incoming);
            }
          }
        )
        .subscribe((status: string) => {
          if (status === "SUBSCRIBED" && isMounted) {
            runCheck();
          }
        });

      runCheck();
      intervalId = window.setInterval(runCheck, CHECK_INTERVAL_MS);

      cleanupChannel = () => {
        void supabase.removeChannel(channel);
      };
    };

    void init();

    return () => {
      isMounted = false;
      if (intervalId) window.clearInterval(intervalId);
      cleanupChannel?.();
    };
  }, [userId, router]);

  return null;
}
