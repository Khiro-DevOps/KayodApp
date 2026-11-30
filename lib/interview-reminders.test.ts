import { describe, expect, it } from "vitest";
import {
  INTERVIEW_REMINDER_WINDOW_MS,
  isInterviewDueForReminder,
  resolveInterviewReminderRecipients,
} from "./interview-reminders";

describe("Phase 4A.2 — Scoped 10-Minute Pre-Interview Reminders", () => {
  const baseNow = new Date("2026-12-01T02:00:00.000Z").getTime(); // 10:00 AM PHT
  const eightMinutesLater = new Date(baseNow + 8 * 60 * 1000).toISOString();
  const twelveMinutesLater = new Date(baseNow + 12 * 60 * 1000).toISOString();
  const twoMinutesAgo = new Date(baseNow - 2 * 60 * 1000).toISOString();

  it("identifies confirmed/scheduled interviews within the 10-minute window when reminder_sent is false", () => {
    expect(
      isInterviewDueForReminder(
        {
          id: "sched-1",
          status: "confirmed",
          scheduled_at: eightMinutesLater,
          reminder_sent: false,
        },
        baseNow
      )
    ).toBe(true);

    expect(
      isInterviewDueForReminder(
        {
          id: "sched-2",
          status: "scheduled",
          scheduled_at: new Date(baseNow + INTERVIEW_REMINDER_WINDOW_MS).toISOString(),
          reminder_sent: false,
        },
        baseNow
      )
    ).toBe(true);

    // Too early (> 10 mins away)
    expect(
      isInterviewDueForReminder(
        {
          id: "sched-3",
          status: "confirmed",
          scheduled_at: twelveMinutesLater,
          reminder_sent: false,
        },
        baseNow
      )
    ).toBe(false);

    // Already started / past
    expect(
      isInterviewDueForReminder(
        {
          id: "sched-4",
          status: "confirmed",
          scheduled_at: twoMinutesAgo,
          reminder_sent: false,
        },
        baseNow
      )
    ).toBe(false);

    // Non-confirmed status
    expect(
      isInterviewDueForReminder(
        {
          id: "sched-5",
          status: "awaiting_panelist_schedule",
          scheduled_at: eightMinutesLater,
          reminder_sent: false,
        },
        baseNow
      )
    ).toBe(false);
  });

  it("prevents double-firing when reminder_sent is already true", () => {
    expect(
      isInterviewDueForReminder(
        {
          id: "sched-dedupe",
          status: "confirmed",
          scheduled_at: eightMinutesLater,
          reminder_sent: true,
        },
        baseNow
      )
    ).toBe(false);
  });

  it("routes hr_interview reminders ONLY to assigned HR interviewer + applicant", () => {
    const recipients = resolveInterviewReminderRecipients({
      id: "hr-sched-123",
      interview_type: "hr_interview",
      status: "confirmed",
      scheduled_at: eightMinutesLater,
      interviewer_id: "hr-user-1",
      assigned_by: "hr-admin-9",
      panelist_user_id: "supervisor-should-not-receive",
      applicant_user_id: "applicant-1",
      candidate_name: "Maria Santos",
      job_title: "Product Designer",
    });

    expect(recipients).toHaveLength(2);
    expect(recipients.map((r) => r.userId)).toEqual(["hr-user-1", "applicant-1"]);

    const hrRecipient = recipients.find((r) => r.role === "hr");
    const applicantRecipient = recipients.find((r) => r.role === "applicant");

    expect(hrRecipient?.actionUrl).toBe("/hr/interviews/hr-sched-123/room");
    expect(hrRecipient?.title).toContain("HR Interview");
    expect(hrRecipient?.body).toContain("PHT");

    expect(applicantRecipient?.actionUrl).toBe("/applicant/interviews/hr-sched-123/room");
    expect(applicantRecipient?.title).toContain("HR Interview");
  });

  it("routes technical_interview reminders ONLY to assigned supervisor + applicant (excluding HR/Recruiters)", () => {
    const recipients = resolveInterviewReminderRecipients({
      id: "tech-sched-456",
      interview_type: "technical_interview",
      status: "confirmed",
      scheduled_at: eightMinutesLater,
      interviewer_id: "hr-recruiter-1",
      assigned_by: "hr-admin-2",
      panelist_user_id: "supervisor-tl-1",
      applicant_id: "applicant-2",
      candidate_name: "Juan Dela Cruz",
      job_title: "Senior Backend Engineer",
    });

    expect(recipients).toHaveLength(2);
    expect(recipients.map((r) => r.userId)).toEqual(["supervisor-tl-1", "applicant-2"]);
    expect(recipients.some((r) => r.userId === "hr-recruiter-1")).toBe(false);
    expect(recipients.some((r) => r.userId === "hr-admin-2")).toBe(false);

    const supRecipient = recipients.find((r) => r.role === "supervisor");
    const applicantRecipient = recipients.find((r) => r.role === "applicant");

    expect(supRecipient?.actionUrl).toBe("/employee/team/interviews/tech-sched-456");
    expect(supRecipient?.title).toContain("Technical Interview");
    expect(supRecipient?.body).toContain("PHT");

    expect(applicantRecipient?.actionUrl).toBe("/applicant/interviews/tech-sched-456/room");
    expect(applicantRecipient?.title).toContain("Technical Interview");
  });
});
