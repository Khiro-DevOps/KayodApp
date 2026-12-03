"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { Notification } from "@/lib/types";
import {
  filterNotificationsForPortal,
  inferNotificationPortalScope,
  resolveActivePortalScopeFromPathname,
  type NotificationPortalScope,
} from "@/lib/notification-scope";

export interface LiveNotificationsContextValue {
  userId: string | null;
  portalScope: NotificationPortalScope;
  notifications: Notification[];
  unreadCount: number;
  isLoading: boolean;
  refreshNotifications: () => Promise<void>;
  markAsRead: (notificationId: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  seedNotifications: (initialItems: Notification[]) => void;
}

const LiveNotificationsContext = createContext<LiveNotificationsContextValue | null>(
  null
);

interface NotificationsProviderProps {
  children: ReactNode;
  userId?: string | null;
  portalScope?: NotificationPortalScope;
}

function sortNotificationsDesc(items: Notification[]): Notification[] {
  return [...items].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export function NotificationsProvider({
  children,
  userId: propUserId = null,
  portalScope: propPortalScope,
}: NotificationsProviderProps) {
  const pathname = usePathname() ?? "";
  const supabase = useMemo(() => createClient(), []);

  const [currentUserId, setCurrentUserId] = useState<string | null>(propUserId);
  const [profileRole, setProfileRole] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [reconnectTick, setReconnectTick] = useState<number>(0);

  const channelStatusRef = useRef<string>("IDLE");
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const isMountedRef = useRef<boolean>(true);

  const portalScope = useMemo<NotificationPortalScope>(() => {
    if (propPortalScope) return propPortalScope;
    return resolveActivePortalScopeFromPathname(pathname, profileRole);
  }, [propPortalScope, pathname, profileRole]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (propUserId) {
      setCurrentUserId(propUserId);
      return;
    }

    let active = true;
    supabase.auth
      .getUser()
      .then(({ data }: { data: { user: { id: string } | null } }) => {
        if (!active || !isMountedRef.current) return;
        setCurrentUserId(data.user?.id ?? null);
      })
      .catch(() => {
        // Ignore transient auth errors during mount
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(
      (_event: string, session: { user?: { id: string } | null } | null) => {
        if (!isMountedRef.current) return;
        const nextUserId = session?.user?.id ?? null;
        setCurrentUserId(nextUserId);
        if (!nextUserId) {
          setNotifications([]);
          setIsLoading(false);
        }
      }
    );

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [propUserId, supabase]);

  const fetchNotifications = useCallback(
    async (targetUserId: string, scope: NotificationPortalScope) => {
      try {
        if (!propPortalScope) {
          const { data: profile } = await supabase
            .from("profiles")
            .select("role")
            .eq("id", targetUserId)
            .maybeSingle();
          const profileRoleVal = (profile as { role?: string | null } | null)?.role;
          if (profileRoleVal && isMountedRef.current) {
            setProfileRole(profileRoleVal);
          }
        }

        let { data, error } = await supabase
          .from("notifications")
          .select("*")
          .eq("recipient_id", targetUserId)
          .or(`portal_scope.eq.${scope},portal_scope.is.null`)
          .order("created_at", { ascending: false })
          .limit(100);

        if (
          error &&
          (error.message?.includes("portal_scope") ||
            error.message?.includes("schema cache"))
        ) {
          const fallback = await supabase
            .from("notifications")
            .select("*")
            .eq("recipient_id", targetUserId)
            .order("created_at", { ascending: false })
            .limit(100);
          data = fallback.data;
          error = fallback.error;
        }

        if (!error && data && isMountedRef.current) {
          const filtered = filterNotificationsForPortal(
            data as Notification[],
            scope
          );
          setNotifications(sortNotificationsDesc(filtered));
        }
      } catch {
        // Fail silently if table is temporarily unavailable
      } finally {
        if (isMountedRef.current) {
          setIsLoading(false);
        }
      }
    },
    [propPortalScope, supabase]
  );

  const refreshNotifications = useCallback(async () => {
    if (!currentUserId) return;
    await fetchNotifications(currentUserId, portalScope);
  }, [currentUserId, fetchNotifications, portalScope]);

  // Initial fetch + Realtime subscription + error/timeout reconnect
  useEffect(() => {
    if (!currentUserId) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    void fetchNotifications(currentUserId, portalScope);

    const channel = supabase
      .channel(`live-notifications-${currentUserId}-${portalScope}-${reconnectTick}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `recipient_id=eq.${currentUserId}`,
        },
        (payload: {
          eventType: "INSERT" | "UPDATE" | "DELETE";
          new: Record<string, unknown> | null;
          old: Record<string, unknown> | null;
        }) => {
          if (cancelled || !isMountedRef.current) return;

          if (payload.eventType === "INSERT" && payload.new) {
            const incoming = payload.new as unknown as Notification;
            if (!incoming?.id) return;
            const itemScope = inferNotificationPortalScope({
              portalScope: incoming.portal_scope,
              actionUrl: incoming.action_url,
              type: incoming.type,
            });
            if (itemScope !== portalScope) return;

            setNotifications((prev) => {
              if (prev.some((n) => n.id === incoming.id)) {
                return prev.map((n) =>
                  n.id === incoming.id ? { ...n, ...incoming } : n
                );
              }
              return sortNotificationsDesc([incoming, ...prev]);
            });
            return;
          }

          if (payload.eventType === "UPDATE" && payload.new) {
            const updated = payload.new as unknown as Notification;
            if (!updated?.id) return;
            const itemScope = inferNotificationPortalScope({
              portalScope: updated.portal_scope,
              actionUrl: updated.action_url,
              type: updated.type,
            });

            setNotifications((prev) => {
              if (itemScope !== portalScope) {
                return prev.filter((n) => n.id !== updated.id);
              }
              const exists = prev.some((n) => n.id === updated.id);
              if (!exists) {
                return sortNotificationsDesc([updated, ...prev]);
              }
              return prev.map((n) =>
                n.id === updated.id ? { ...n, ...updated } : n
              );
            });
            return;
          }

          if (payload.eventType === "DELETE" && payload.old) {
            const deletedId = (payload.old as { id?: string }).id;
            if (!deletedId) return;
            setNotifications((prev) => prev.filter((n) => n.id !== deletedId));
          }
        }
      )
      .subscribe((status: string) => {
        channelStatusRef.current = status;
        if (cancelled || !isMountedRef.current) return;

        if (status === "SUBSCRIBED") {
          reconnectAttemptRef.current = 0;
          return;
        }

        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          void fetchNotifications(currentUserId, portalScope);
          if (!reconnectTimerRef.current) {
            const delay = Math.min(
              30_000,
              1500 * Math.pow(2, reconnectAttemptRef.current)
            );
            reconnectAttemptRef.current += 1;
            reconnectTimerRef.current = setTimeout(() => {
              reconnectTimerRef.current = null;
              if (!cancelled && isMountedRef.current) {
                setReconnectTick((t) => t + 1);
              }
            }, delay);
          }
        }
      });

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, portalScope, reconnectTick, fetchNotifications, supabase]);

  // Focus & visibility recovery for mobile PWA / backgrounded tabs
  useEffect(() => {
    if (!currentUserId) return;

    const handleRecover = () => {
      if (document.visibilityState && document.visibilityState !== "visible") {
        return;
      }
      void fetchNotifications(currentUserId, portalScope);
      if (
        channelStatusRef.current === "CHANNEL_ERROR" ||
        channelStatusRef.current === "TIMED_OUT" ||
        channelStatusRef.current === "CLOSED"
      ) {
        setReconnectTick((t) => t + 1);
      }
    };

    window.addEventListener("focus", handleRecover);
    document.addEventListener("visibilitychange", handleRecover);
    return () => {
      window.removeEventListener("focus", handleRecover);
      document.removeEventListener("visibilitychange", handleRecover);
    };
  }, [currentUserId, portalScope, fetchNotifications]);

  const markAsRead = useCallback(
    async (notificationId: string) => {
      if (!currentUserId || !notificationId) return;
      const nowIso = new Date().toISOString();

      setNotifications((prev) =>
        prev.map((n) =>
          n.id === notificationId && !n.is_read
            ? { ...n, is_read: true, read_at: n.read_at || nowIso }
            : n
        )
      );

      const { error } = await supabase
        .from("notifications")
        .update({ is_read: true, read_at: nowIso })
        .eq("id", notificationId)
        .eq("recipient_id", currentUserId);

      if (error) {
        console.error("markAsRead failed:", error.message);
        void fetchNotifications(currentUserId, portalScope);
      }
    },
    [currentUserId, fetchNotifications, portalScope, supabase]
  );

  const markAllAsRead = useCallback(async () => {
    if (!currentUserId) return;
    const unreadIds = notifications.filter((n) => !n.is_read).map((n) => n.id);
    if (unreadIds.length === 0) return;

    const nowIso = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((n) =>
        n.is_read ? n : { ...n, is_read: true, read_at: n.read_at || nowIso }
      )
    );

    const { error } = await supabase
      .from("notifications")
      .update({ is_read: true, read_at: nowIso })
      .eq("recipient_id", currentUserId)
      .in("id", unreadIds);

    if (error) {
      console.error("markAllAsRead failed:", error.message);
      void fetchNotifications(currentUserId, portalScope);
    }
  }, [currentUserId, fetchNotifications, notifications, portalScope, supabase]);

  const seedNotifications = useCallback(
    (initialItems: Notification[]) => {
      const scoped = filterNotificationsForPortal(initialItems, portalScope);
      setNotifications((prev) => {
        if (prev.length === 0) {
          return sortNotificationsDesc(scoped);
        }
        const byId = new Map<string, Notification>();
        for (const item of scoped) byId.set(item.id, item);
        for (const item of prev) byId.set(item.id, item);
        return sortNotificationsDesc(Array.from(byId.values()));
      });
    },
    [portalScope]
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.is_read).length,
    [notifications]
  );

  const value = useMemo<LiveNotificationsContextValue>(
    () => ({
      userId: currentUserId,
      portalScope,
      notifications,
      unreadCount,
      isLoading,
      refreshNotifications,
      markAsRead,
      markAllAsRead,
      seedNotifications,
    }),
    [
      currentUserId,
      portalScope,
      notifications,
      unreadCount,
      isLoading,
      refreshNotifications,
      markAsRead,
      markAllAsRead,
      seedNotifications,
    ]
  );

  return (
    <LiveNotificationsContext.Provider value={value}>
      {children}
    </LiveNotificationsContext.Provider>
  );
}

export function useLiveNotifications(): LiveNotificationsContextValue {
  const ctx = useContext(LiveNotificationsContext);
  if (!ctx) {
    throw new Error(
      "useLiveNotifications must be used within a NotificationsProvider"
    );
  }
  return ctx;
}
