import "server-only";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  INTERVIEW_REMINDER_WINDOW_MS,
  isInterviewDueForReminder,
  resolveInterviewReminderRecipients,
  type InterviewReminderScheduleLike,
} from "@/lib/interview-reminders";

interface DueReminderRow extends InterviewReminderScheduleLike {
  application?:
    | {
        applicant_id?: string | null;
        applicant?:
          | { first_name?: string | null; last_name?: string | null; email?: string | null }
          | Array<{ first_name?: string | null; last_name?: string | null; email?: string | null }>
          | null;
        job?: { title?: string | null } | Array<{ title?: string | null }> | null;
      }
    | Array<{
        applicant_id?: string | null;
        applicant?:
          | { first_name?: string | null; last_name?: string | null; email?: string | null }
          | Array<{ first_name?: string | null; last_name?: string | null; email?: string | null }>
          | null;
        job?: { title?: string | null } | Array<{ title?: string | null }> | null;
      }>
    | null;
}

function extractContext(row: DueReminderRow): {
  applicantId: string | null;
  candidateName: string | null;
  jobTitle: string | null;
} {
  const app = Array.isArray(row.application) ? row.application[0] : row.application;
  const applicantObj = Array.isArray(app?.applicant) ? app?.applicant[0] : app?.applicant;
  const jobObj = Array.isArray(app?.job) ? app?.job[0] : app?.job;

  const candidateName = applicantObj
    ? `${applicantObj.first_name ?? ""} ${applicantObj.last_name ?? ""}`.trim() ||
      applicantObj.email ||
      null
    : null;

  return {
    applicantId: row.applicant_id ?? app?.applicant_id ?? null,
    candidateName,
    jobTitle: jobObj?.title ?? null,
  };
}

export interface DispatchedUserReminder {
  id: string;
  title: string;
  body: string;
  action_url: string;
}

export interface DispatchRemindersResult {
  checked: number;
  dispatched: number;
  notificationsInserted: number;
  userReminders: DispatchedUserReminder[];
}

/**
 * Scans confirmed/scheduled interviews starting within the next 10 minutes,
 * atomically claims each row (`reminder_sent = false -> true`), and inserts
 * `interview_reminder` notifications for the strictly scoped 2 participants.
 */
export async function dispatchDueInterviewReminders(options?: {
  userId?: string;
  now?: Date;
}): Promise<DispatchRemindersResult> {
  const admin = getAdminClient();
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const windowEndIso = new Date(now.getTime() + INTERVIEW_REMINDER_WINDOW_MS).toISOString();

  let query = admin
    .from("interview_schedules")
    .select(
      `
      id,
      interview_type,
      status,
      scheduled_at,
      reminder_sent,
      interviewer_id,
      assigned_by,
      panelist_user_id,
      applicant_id,
      application:job_applications!interview_schedules_application_id_fkey (
        applicant_id,
        applicant:profiles!job_applications_applicant_id_fkey (
          first_name,
          last_name,
          email
        ),
        job:job_postings!job_applications_job_id_fkey (
          title
        )
      )
    `
    )
    .in("status", ["confirmed", "scheduled", "rescheduled"])
    .eq("reminder_sent", false)
    .gt("scheduled_at", nowIso)
    .lte("scheduled_at", windowEndIso);

  if (options?.userId) {
    const uid = options.userId;
    query = query.or(
      `applicant_id.eq.${uid},interviewer_id.eq.${uid},assigned_by.eq.${uid},panelist_user_id.eq.${uid}`
    );
  }

  const { data: candidates, error } = await query;
  if (error || !candidates || candidates.length === 0) {
    if (error) {
      console.error("dispatchDueInterviewReminders: query failed:", error.message);
    }
    return { checked: 0, dispatched: 0, notificationsInserted: 0, userReminders: [] };
  }

  let dispatched = 0;
  let notificationsInserted = 0;
  const userReminders: DispatchedUserReminder[] = [];
  const nowMs = now.getTime();

  for (const rawRow of candidates as DueReminderRow[]) {
    if (!isInterviewDueForReminder(rawRow, nowMs)) continue;

    // Atomic claim so concurrent checks never double-dispatch
    const { data: claimed, error: claimError } = await admin
      .from("interview_schedules")
      .update({
        reminder_sent: true,
        reminder_sent_at: new Date().toISOString(),
      })
      .eq("id", rawRow.id)
      .eq("reminder_sent", false)
      .select("id")
      .maybeSingle();

    if (claimError || !claimed) {
      continue;
    }

    dispatched++;
    const ctx = extractContext(rawRow);
    const recipients = resolveInterviewReminderRecipients({
      ...rawRow,
      applicant_id: ctx.applicantId,
      candidate_name: ctx.candidateName,
      job_title: ctx.jobTitle,
    });

    if (recipients.length === 0) continue;

    const rows = recipients.map((r) => ({
      recipient_id: r.userId,
      sender_id: null,
      type: "interview_reminder" as const,
      title: r.title,
      body: r.body,
      action_url: r.actionUrl,
      is_read: false,
    }));

    const { data: insertedRows, error: insertError } = await admin
      .from("notifications")
      .insert(rows)
      .select("id, recipient_id, title, body, action_url");
    if (insertError) {
      console.error(
        `dispatchDueInterviewReminders: failed to insert notifications for schedule ${rawRow.id}:`,
        insertError.message
      );
    } else {
      notificationsInserted += rows.length;
      if (options?.userId && Array.isArray(insertedRows)) {
        for (const nr of insertedRows as Array<{
          id: string;
          recipient_id: string;
          title: string;
          body: string;
          action_url: string | null;
        }>) {
          if (nr.recipient_id === options.userId) {
            userReminders.push({
              id: nr.id,
              title: nr.title,
              body: nr.body,
              action_url: nr.action_url ?? "",
            });
          }
        }
      }
    }
  }

  return {
    checked: candidates.length,
    dispatched,
    notificationsInserted,
    userReminders,
  };
}
