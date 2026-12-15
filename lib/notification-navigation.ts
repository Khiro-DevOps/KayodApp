import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notification } from "@/lib/types";

function isWfhGeofenceNotification(notification: Pick<Notification, "title" | "body" | "action_url">): boolean {
  const title = (notification.title ?? "").toLowerCase();
  const body = (notification.body ?? "").toLowerCase();
  return (
    title.includes("wfh geofence") ||
    body.includes("submitted wfh residence") ||
    Boolean(notification.action_url?.includes("#geofence"))
  );
}

/**
 * Normalizes a notification's `action_url` and deep-links both new and legacy
 * WFH Geofence Approval Request notifications directly to `/hr/employees/[id]#geofence`.
 */
export async function resolveNotificationTargetUrl(
  notification: Pick<Notification, "title" | "body" | "action_url" | "metadata" | "sender_id">,
  supabase?: SupabaseClient
): Promise<string | null> {
  const rawUrl = notification.action_url?.trim() || null;

  if (isWfhGeofenceNotification(notification)) {
    const metaEmpId =
      notification.metadata &&
      typeof notification.metadata === "object" &&
      typeof notification.metadata.employee_id === "string"
        ? notification.metadata.employee_id.trim()
        : "";

    if (metaEmpId) {
      return `/hr/employees/${metaEmpId}#geofence`;
    }

    if (rawUrl) {
      const empPathMatch = rawUrl.match(/^\/hr\/employees\/([^/#?]+)/);
      if (empPathMatch?.[1]) {
        return `/hr/employees/${empPathMatch[1]}#geofence`;
      }
    }

    // Legacy DB rows had action_url = "/hr/employees" and no metadata.employee_id;
    // resolve the employee record from sender_id (the employee's profile_id).
    if (supabase && notification.sender_id) {
      try {
        const { data: empRow } = await supabase
          .from("employees")
          .select("id")
          .eq("profile_id", notification.sender_id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle<{ id: string }>();

        if (empRow?.id) {
          return `/hr/employees/${empRow.id}#geofence`;
        }
      } catch {
        // Fall through to rawUrl if lookup fails
      }
    }
  }

  if (!rawUrl) return null;

  const legacyJobApplicantsMatch = rawUrl.match(/^\/hr\/jobs\/([^/]+)\/applicants/);
  if (legacyJobApplicantsMatch) {
    return `/hr/applicants?job=${legacyJobApplicantsMatch[1]}&scope=all`;
  }

  return rawUrl;
}
