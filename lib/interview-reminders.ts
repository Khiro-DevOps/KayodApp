import { formatPhtTime } from "@/lib/interview-date";

export const INTERVIEW_REMINDER_WINDOW_MS = 10 * 60 * 1000;

const ELIGIBLE_REMINDER_STATUSES = new Set(["confirmed", "scheduled", "rescheduled"]);

export interface InterviewReminderScheduleLike {
  id: string;
  interview_type?: string | null;
  status?: string | null;
  scheduled_at?: string | null;
  reminder_sent?: boolean | null;
  interviewer_id?: string | null;
  assigned_by?: string | null;
  panelist_user_id?: string | null;
  applicant_id?: string | null;
  applicant_user_id?: string | null;
  candidate_name?: string | null;
  job_title?: string | null;
}

export interface InterviewReminderRecipient {
  userId: string;
  role: "hr" | "supervisor" | "applicant";
  actionUrl: string;
  title: string;
  body: string;
}

/**
 * Returns true if the interview schedule is confirmed/scheduled, has not yet sent a reminder,
 * and starts within the next 10 minutes (0 < scheduled_at - now <= 10 minutes).
 */
export function isInterviewDueForReminder(
  schedule: InterviewReminderScheduleLike | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!schedule) return false;
  if (schedule.reminder_sent === true) return false;

  const statusKey = String(schedule.status ?? "").trim().toLowerCase();
  if (!ELIGIBLE_REMINDER_STATUSES.has(statusKey)) return false;

  if (!schedule.scheduled_at) return false;
  const scheduledMs = new Date(schedule.scheduled_at).getTime();
  if (Number.isNaN(scheduledMs)) return false;

  const diffMs = scheduledMs - nowMs;
  return diffMs > 0 && diffMs <= INTERVIEW_REMINDER_WINDOW_MS;
}

/**
 * Resolves the strictly scoped participants for a 10-minute pre-interview reminder:
 * - hr_interview: ONLY assigned HR/Recruiter (interviewer_id / assigned_by) + Applicant
 * - technical_interview: ONLY assigned Supervisor/TL (panelist_user_id) + Applicant
 *   (Recruiters / HR Admins are intentionally excluded from technical_interview reminders)
 */
export function resolveInterviewReminderRecipients(
  schedule: InterviewReminderScheduleLike
): InterviewReminderRecipient[] {
  const interviewType =
    schedule.interview_type === "technical_interview" ? "technical_interview" : "hr_interview";
  const typeLabel = interviewType === "technical_interview" ? "Technical Interview" : "HR Interview";
  const timeLabel = schedule.scheduled_at ? `${formatPhtTime(schedule.scheduled_at)} PHT` : "soon";
  const jobSuffix = schedule.job_title ? ` for ${schedule.job_title}` : "";
  const candidatePrefix = schedule.candidate_name ? `${schedule.candidate_name}'s ` : "";

  const applicantId = schedule.applicant_user_id ?? schedule.applicant_id ?? null;
  const recipients: InterviewReminderRecipient[] = [];
  const seenUserIds = new Set<string>();

  if (interviewType === "hr_interview") {
    const hrUserId = schedule.interviewer_id ?? schedule.assigned_by ?? null;
    if (hrUserId && !seenUserIds.has(hrUserId)) {
      seenUserIds.add(hrUserId);
      recipients.push({
        userId: hrUserId,
        role: "hr",
        actionUrl: `/hr/interviews/${schedule.id}/room`,
        title: `${typeLabel} in 10 minutes`,
        body: `${candidatePrefix}${typeLabel}${jobSuffix} starts at ${timeLabel}. Click to join the interview room.`,
      });
    }
  } else {
    const supervisorId = schedule.panelist_user_id ?? null;
    if (supervisorId && !seenUserIds.has(supervisorId)) {
      seenUserIds.add(supervisorId);
      recipients.push({
        userId: supervisorId,
        role: "supervisor",
        actionUrl: `/employee/team/interviews/${schedule.id}`,
        title: `${typeLabel} in 10 minutes`,
        body: `${candidatePrefix}${typeLabel}${jobSuffix} starts at ${timeLabel}. Click to join the interview room.`,
      });
    }
  }

  if (applicantId && !seenUserIds.has(applicantId)) {
    seenUserIds.add(applicantId);
    recipients.push({
      userId: applicantId,
      role: "applicant",
      actionUrl: `/applicant/interviews/${schedule.id}/room`,
      title: `${typeLabel} in 10 minutes`,
      body: `Your ${typeLabel}${jobSuffix} starts at ${timeLabel}. Click to join the interview room.`,
    });
  }

  return recipients;
}
