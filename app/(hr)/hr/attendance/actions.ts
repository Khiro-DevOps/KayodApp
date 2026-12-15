"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";
import { effectiveRole, isHRRole } from "@/lib/roles";
import { sendNotification } from "@/lib/notifications";
import { manilaMidnightMs, parseHmToMinutes } from "@/lib/attendance/clock-in-engine";
import { recomputeAttendanceSegmentsForLog } from "@/lib/attendance/recompute-segments";

export type ReviewAttendanceCorrectionPayload = {
  requestId: string;
  decision: "approved" | "rejected";
  reviewNotes?: string;
};

export type ReviewAttendanceCorrectionResult =
  | { success: true; message: string }
  | { success: false; error: string };

function computeLatenessForShift(clockInIso: string, shiftStartRaw: string | null) {
  const clockInDate = new Date(clockInIso);
  const [hStr, mStr] = (shiftStartRaw ?? "08:00").split(":");
  const targetH = parseInt(hStr, 10);
  const targetM = parseInt(mStr, 10);

  // Convert clock-in to Asia/Manila wall-clock hours/minutes for accurate shift comparison
  const phtParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(clockInDate);

  const actualH = parseInt(phtParts.find((p) => p.type === "hour")?.value ?? "0", 10);
  const actualM = parseInt(phtParts.find((p) => p.type === "minute")?.value ?? "0", 10);
  const schedH = Number.isNaN(targetH) ? 8 : targetH;
  const schedM = Number.isNaN(targetM) ? 0 : targetM;

  const diffMins = actualH * 60 + actualM - (schedH * 60 + schedM);
  if (diffMins > 5) {
    return { isLate: true, lateMinutes: diffMins };
  }
  return { isLate: false, lateMinutes: 0 };
}

export async function reviewAttendanceCorrectionAction(
  payload: ReviewAttendanceCorrectionPayload
): Promise<ReviewAttendanceCorrectionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const rawMeta = (
    (user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}
  ) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMeta.role) as string | undefined;

  const { data: actorProfile } = await admin
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .maybeSingle<{ role: string | null; tenant_id: string | null }>();

  if (!isHRRole(actorProfile?.role) || !actorProfile?.tenant_id) {
    return { success: false, error: "HR authorization required." };
  }

  const { data: reqRow, error: reqErr } = await admin
    .from("attendance_correction_requests")
    .select("*")
    .eq("id", payload.requestId)
    .maybeSingle();

  if (reqErr || !reqRow) {
    return { success: false, error: "Correction request not found." };
  }

  if (reqRow.status !== "pending") {
    return { success: false, error: `Request has already been ${reqRow.status}.` };
  }

  const { data: emp } = await admin
    .from("employees")
    .select("id, profile_id, tenant_id, shift_start, work_mode")
    .eq("id", reqRow.employee_id)
    .maybeSingle<{
      id: string;
      profile_id: string | null;
      tenant_id: string | null;
      shift_start: string | null;
      work_mode: string | null;
    }>();

  if (!emp?.tenant_id || emp.tenant_id !== actorProfile.tenant_id) {
    return { success: false, error: "Forbidden: cross-tenant access denied." };
  }

  if (emp.profile_id && emp.profile_id === user.id) {
    return {
      success: false,
      error: "Self-service guardrail: you cannot approve or reject your own attendance correction request.",
    };
  }

  const nowIso = new Date().toISOString();
  const cleanNotes = payload.reviewNotes?.trim() || null;

  if (payload.decision === "approved") {
    // Resolve employee's published schedule shift_start if available
    const { data: latestSchedule } = await admin
      .from("schedules")
      .select("shift_start")
      .eq("employee_id", emp.id)
      .eq("is_published", true)
      .order("week_start", { ascending: false })
      .limit(1)
      .maybeSingle<{ shift_start: string | null }>();

    const effectiveShiftStart = latestSchedule?.shift_start || emp.shift_start || "08:00";
    const { isLate, lateMinutes } = computeLatenessForShift(
      reqRow.requested_clock_in,
      effectiveShiftStart
    );

    const totalHours = reqRow.requested_clock_out
      ? Number(
          Math.max(
            0,
            (new Date(reqRow.requested_clock_out).getTime() -
              new Date(reqRow.requested_clock_in).getTime()) /
              3_600_000
          ).toFixed(2)
        )
      : null;

    const isRemote = emp.work_mode === "remote" || emp.work_mode === "wfh";
    const zoneStatus = isRemote ? "remote_verified" : "onsite_verified";
    const logStatus = reqRow.requested_clock_out ? "completed" : zoneStatus;

    let targetRecomputeLogId: string | null = reqRow.attendance_log_id;

    if (reqRow.attendance_log_id) {
      const { data: existingLog } = await admin
        .from("attendance_logs")
        .select("attendance_flags")
        .eq("id", reqRow.attendance_log_id)
        .maybeSingle<{ attendance_flags?: string[] | null }>();
      const cleanedFlags = Array.isArray(existingLog?.attendance_flags)
        ? existingLog.attendance_flags.filter((f) => f !== "MISSED_CLOCK_OUT")
        : [];

      const { error: updateLogErr } = await admin
        .from("attendance_logs")
        .update({
          clock_in: reqRow.requested_clock_in,
          clock_out: reqRow.requested_clock_out,
          total_hours: totalHours,
          status: logStatus,
          is_late: isLate,
          late_minutes: lateMinutes,
          break_status: reqRow.requested_clock_out ? "clocked_out" : "active",
          attendance_flags: cleanedFlags,
          updated_at: nowIso,
        })
        .eq("id", reqRow.attendance_log_id)
        .eq("employee_id", emp.id);

      if (updateLogErr) {
        return { success: false, error: updateLogErr.message };
      }
    } else {
      const { data: insertedLog, error: insertLogErr } = await admin
        .from("attendance_logs")
        .insert({
          employee_id: emp.id,
          tenant_id: reqRow.tenant_id ?? emp.tenant_id,
          date: reqRow.target_date,
          target_shift_date: reqRow.target_date,
          clock_in: reqRow.requested_clock_in,
          clock_out: reqRow.requested_clock_out,
          total_hours: totalHours,
          status: logStatus,
          is_late: isLate,
          late_minutes: lateMinutes,
          zone_status: zoneStatus,
          location_used: isRemote ? "remote_residence" : "office_branch",
          verification_type: isRemote ? "remote_residence" : "office_branch",
          break_status: reqRow.requested_clock_out ? "clocked_out" : "active",
        })
        .select("id")
        .single<{ id: string }>();

      if (insertLogErr) {
        return { success: false, error: insertLogErr.message };
      }
      targetRecomputeLogId = insertedLog?.id ?? null;
    }

    if (targetRecomputeLogId && reqRow.requested_clock_out) {
      await recomputeAttendanceSegmentsForLog(targetRecomputeLogId, admin);
    }

    const { error: updateReqErr } = await admin
      .from("attendance_correction_requests")
      .update({
        status: "approved",
        reviewed_by: user.id,
        reviewed_at: nowIso,
        review_notes: cleanNotes,
      })
      .eq("id", reqRow.id);

    if (updateReqErr) {
      return { success: false, error: updateReqErr.message };
    }

    if (emp.profile_id) {
      await sendNotification({
        recipientId: emp.profile_id,
        senderId: user.id,
        type: "general",
        portalScope: "employee",
        title: "Attendance Correction Approved",
        body: `Your ${reqRow.correction_type} request for ${reqRow.target_date} was approved and applied.${cleanNotes ? ` Note: ${cleanNotes}` : ""}`,
        actionUrl: "/employee/schedule",
        actionName: "reviewAttendanceCorrectionAction",
      });
    }

    revalidatePath("/hr/attendance");
    revalidatePath("/employee/schedule");
    revalidatePath("/hr/payroll");
    return {
      success: true,
      message: "Correction approved and attendance log updated.",
    };
  }

  // Reject
  const { error: rejectErr } = await admin
    .from("attendance_correction_requests")
    .update({
      status: "rejected",
      reviewed_by: user.id,
      reviewed_at: nowIso,
      review_notes: cleanNotes,
    })
    .eq("id", reqRow.id);

  if (rejectErr) {
    return { success: false, error: rejectErr.message };
  }

  if (emp.profile_id) {
    await sendNotification({
      recipientId: emp.profile_id,
      senderId: user.id,
      type: "general",
      portalScope: "employee",
      title: "Attendance Correction Rejected",
      body: `Your ${reqRow.correction_type} request for ${reqRow.target_date} was rejected.${cleanNotes ? ` Reason: ${cleanNotes}` : ""}`,
      actionUrl: "/employee/schedule",
      actionName: "reviewAttendanceCorrectionAction",
    });
  }

  revalidatePath("/hr/attendance");
  revalidatePath("/employee/schedule");
  return {
    success: true,
    message: "Correction request rejected.",
  };
}

export type ReviewOvertimeRequestPayload = {
  requestId: string;
  decision: "approved" | "rejected";
  reviewNote?: string;
};

export type CreatePreApprovedOvertimePayload = {
  employeeId: string;
  workDate: string;
  startTime: string;
  endTime: string;
  reason: string;
};

export async function reviewOvertimeRequestAction(
  payload: ReviewOvertimeRequestPayload
): Promise<ReviewAttendanceCorrectionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const rawMeta = (
    (user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}
  ) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMeta.role) as string | undefined;

  const { data: actorProfile } = await admin
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .maybeSingle<{ role: string | null; tenant_id: string | null }>();

  if (!isHRRole(actorProfile?.role) || !actorProfile?.tenant_id) {
    return { success: false, error: "HR authorization required." };
  }

  const { data: otRow } = await admin
    .from("overtime_requests")
    .select("id, employee_id, supervisor_id, work_date, start_time, end_time, status")
    .eq("id", payload.requestId)
    .maybeSingle<{
      id: string;
      employee_id: string;
      supervisor_id?: string | null;
      work_date: string;
      start_time: string;
      end_time: string;
      status: string;
    }>();

  if (!otRow) {
    return { success: false, error: "Overtime request not found." };
  }

  const { data: otEmp } = await admin
    .from("employees")
    .select("tenant_id, profile_id")
    .eq("id", otRow.employee_id)
    .maybeSingle<{ tenant_id: string | null; profile_id: string | null }>();

  if (!otEmp?.tenant_id || otEmp.tenant_id !== actorProfile.tenant_id) {
    return { success: false, error: "Forbidden: cross-tenant access denied." };
  }
  if (otEmp.profile_id && otEmp.profile_id === user.id) {
    return {
      success: false,
      error: "Self-service guardrail: you cannot approve or reject your own overtime request.",
    };
  }
  if (!["pending", "pending_hr", "pending_supervisor"].includes(otRow.status)) {
    return { success: false, error: `Overtime request is already ${otRow.status}.` };
  }

  const cleanNote = payload.reviewNote?.trim() || null;
  const nowIso = new Date().toISOString();

  const { error: updateErr } = await admin
    .from("overtime_requests")
    .update({
      status: payload.decision,
      hr_reviewer_id: user.id,
      hr_action_at: nowIso,
      hr_remarks: cleanNote,
      reviewed_by: user.id,
      reviewed_at: nowIso,
      review_note: cleanNote,
    })
    .eq("id", otRow.id);

  if (updateErr) {
    return { success: false, error: updateErr.message };
  }

  if (payload.decision === "approved") {
    const startMins = parseHmToMinutes(otRow.start_time);
    const endMins = parseHmToMinutes(otRow.end_time);
    if (startMins !== null && endMins !== null) {
      const midnight = manilaMidnightMs(otRow.work_date);
      const otStartMs = midnight + startMins * 60_000;
      let otEndMs = midnight + endMins * 60_000;
      if (otEndMs <= otStartMs) otEndMs += 24 * 60 * 60_000;
      const otStartIso = new Date(otStartMs).toISOString();
      const otEndIso = new Date(otEndMs).toISOString();

      const { data: matchingLogs } = await admin
        .from("attendance_logs")
        .select(
          "id, shift_kind, expected_start, expected_end, approved_preshift_ot_start, approved_postshift_ot_end, attendance_flags"
        )
        .eq("employee_id", otRow.employee_id)
        .or(`target_shift_date.eq.${otRow.work_date},date.eq.${otRow.work_date}`)
        .not("clock_out", "is", null);

      for (const mLog of (matchingLogs ?? []) as Array<{
        id: string;
        shift_kind?: string | null;
        expected_start?: string | null;
        expected_end?: string | null;
        approved_preshift_ot_start?: string | null;
        approved_postshift_ot_end?: string | null;
        attendance_flags?: string[] | null;
      }>) {
        const flags = Array.isArray(mLog.attendance_flags)
          ? mLog.attendance_flags.filter(
              (f) => f !== "UNAPPROVED_OT" && f !== "UNSCHEDULED_WORK_DAY"
            )
          : [];
        const patch: Record<string, unknown> = {
          is_preapproved_ot: true,
          overtime_request_id: otRow.id,
          attendance_flags: flags,
          review_status: "approved",
          updated_at: nowIso,
        };

        if (mLog.shift_kind === "unscheduled") {
          patch.shift_kind = "scheduled";
          patch.scheduled_start = otStartIso;
          patch.scheduled_end = otEndIso;
          patch.expected_start = otStartIso;
          patch.expected_end = otEndIso;
        } else {
          const expStartMs = mLog.expected_start ? Date.parse(mLog.expected_start) : NaN;
          const expEndMs = mLog.expected_end ? Date.parse(mLog.expected_end) : NaN;
          if (Number.isFinite(expEndMs) && otEndMs > expEndMs) {
            const existingPostMs = mLog.approved_postshift_ot_end
              ? Date.parse(mLog.approved_postshift_ot_end)
              : NaN;
            patch.approved_postshift_ot_end =
              Number.isFinite(existingPostMs) && existingPostMs > otEndMs
                ? mLog.approved_postshift_ot_end
                : otEndIso;
          }
          if (Number.isFinite(expStartMs) && otStartMs < expStartMs) {
            const existingPreMs = mLog.approved_preshift_ot_start
              ? Date.parse(mLog.approved_preshift_ot_start)
              : NaN;
            const nextPreIso =
              Number.isFinite(existingPreMs) && existingPreMs < otStartMs
                ? mLog.approved_preshift_ot_start
                : otStartIso;
            patch.approved_preshift_ot_start = nextPreIso;
            patch.preshift_ot_start = nextPreIso;
          }
        }

        await admin.from("attendance_logs").update(patch).eq("id", mLog.id);
        await recomputeAttendanceSegmentsForLog(mLog.id, admin);
      }
    }
  }

  const { data: emp } = await admin
    .from("employees")
    .select("profile_id, reports_to, profile:profiles!profile_id(first_name, last_name)")
    .eq("id", otRow.employee_id)
    .maybeSingle<{
      profile_id: string | null;
      reports_to: string | null;
      profile?:
        | { first_name?: string | null; last_name?: string | null }
        | Array<{ first_name?: string | null; last_name?: string | null }>
        | null;
    }>();

  if (emp?.profile_id) {
    await sendNotification({
      recipientId: emp.profile_id,
      senderId: user.id,
      type: "general",
      title:
        payload.decision === "approved"
          ? "Overtime Request Approved"
          : "Overtime Request Rejected",
      body:
        payload.decision === "approved"
          ? `Your overtime request for ${otRow.work_date} (${otRow.start_time.slice(0, 5)}–${otRow.end_time.slice(0, 5)}) was approved by HR.`
          : `Your overtime request for ${otRow.work_date} was declined by HR.${cleanNote ? ` Note: ${cleanNote}` : ""}`,
      actionUrl: "/employee/schedule",
      actionName: "reviewOvertimeRequestAction",
    });
  }

  const supervisorEmpId = otRow.supervisor_id ?? emp?.reports_to ?? null;
  if (supervisorEmpId) {
    const { data: supEmp } = await admin
      .from("employees")
      .select("profile_id")
      .eq("id", supervisorEmpId)
      .maybeSingle<{ profile_id: string | null }>();

    if (supEmp?.profile_id && supEmp.profile_id !== emp?.profile_id) {
      const empProf = Array.isArray(emp?.profile) ? emp?.profile[0] : emp?.profile;
      const empName =
        [empProf?.first_name, empProf?.last_name].filter(Boolean).join(" ").trim() ||
        "Your direct report";
      await sendNotification({
        recipientId: supEmp.profile_id,
        senderId: user.id,
        type: "general",
        title:
          payload.decision === "approved"
            ? "Team Overtime Approved by HR"
            : "Team Overtime Rejected by HR",
        body:
          payload.decision === "approved"
            ? `${empName}'s overtime for ${otRow.work_date} (${otRow.start_time.slice(0, 5)}–${otRow.end_time.slice(0, 5)}) was approved by HR.`
            : `${empName}'s overtime for ${otRow.work_date} was declined by HR.${cleanNote ? ` Note: ${cleanNote}` : ""}`,
        actionUrl: "/employee/team",
        actionName: "reviewOvertimeRequestAction",
      });
    }
  }

  revalidatePath("/hr/attendance");
  revalidatePath("/employee/schedule");
  return {
    success: true,
    message:
      payload.decision === "approved"
        ? "Overtime request approved."
        : "Overtime request rejected.",
  };
}

export async function createPreApprovedOvertimeAction(
  payload: CreatePreApprovedOvertimePayload
): Promise<ReviewAttendanceCorrectionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const rawMeta = (
    (user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}
  ) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMeta.role) as string | undefined;

  const { data: actorProfile } = await admin
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .maybeSingle<{ role: string | null; tenant_id: string | null }>();

  if (!isHRRole(actorProfile?.role) || !actorProfile?.tenant_id) {
    return { success: false, error: "HR authorization required." };
  }

  const workDate = payload.workDate?.trim();
  const startTime = payload.startTime?.trim();
  const endTime = payload.endTime?.trim();
  const reason = payload.reason?.trim();

  if (!payload.employeeId) {
    return { success: false, error: "Please select an employee." };
  }
  if (!workDate || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) {
    return { success: false, error: "Please select a valid work date." };
  }
  if (
    !startTime ||
    !endTime ||
    !/^\d{2}:\d{2}(:\d{2})?$/.test(startTime) ||
    !/^\d{2}:\d{2}(:\d{2})?$/.test(endTime) ||
    endTime <= startTime
  ) {
    return { success: false, error: "End time must be after start time (HH:MM)." };
  }
  if (!reason || reason.length < 5 || reason.length > 1000) {
    return { success: false, error: "Please provide a reason (5 to 1000 characters)." };
  }

  const { data: emp } = await admin
    .from("employees")
    .select("id, tenant_id, profile_id")
    .eq("id", payload.employeeId)
    .eq("tenant_id", actorProfile.tenant_id)
    .maybeSingle<{ id: string; tenant_id: string | null; profile_id: string | null }>();

  if (!emp) {
    return { success: false, error: "Employee not found." };
  }
  if (emp.profile_id && emp.profile_id === user.id) {
    return {
      success: false,
      error: "Self-service guardrail: you cannot pre-approve overtime for yourself.",
    };
  }

  const nowIso = new Date().toISOString();
  const { error: insertErr } = await admin.from("overtime_requests").insert({
    tenant_id: emp.tenant_id,
    employee_id: emp.id,
    work_date: workDate,
    start_time: startTime,
    end_time: endTime,
    reason,
    status: "approved",
    requested_by: user.id,
    reviewed_by: user.id,
    reviewed_at: nowIso,
    review_note: "Pre-approved by HR for urgent coverage",
  });

  if (insertErr) {
    return { success: false, error: insertErr.message };
  }

  if (emp.profile_id) {
    await sendNotification({
      recipientId: emp.profile_id,
      senderId: user.id,
      type: "general",
      portalScope: "employee",
      title: "Urgent Overtime Approved",
      body: `HR pre-approved overtime for ${workDate} (${startTime}–${endTime}). You can clock in from your schedule.`,
      actionUrl: "/employee/schedule",
      actionName: "createPreApprovedOvertimeAction",
    });
  }

  revalidatePath("/hr/attendance");
  revalidatePath("/employee/schedule");
  return {
    success: true,
    message: "Pre-approved overtime pass issued.",
  };
}

export async function reviewWorkModeRequestAction(payload: {
  requestId: string;
  decision: "approved" | "rejected";
  reviewerRemarks?: string;
}): Promise<{ success: true; message: string } | { success: false; error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const rawMeta = (
    (user as { raw_user_meta_data?: Record<string, unknown> }).raw_user_meta_data ?? {}
  ) as Record<string, unknown>;
  const authRole = (user.user_metadata?.role ?? rawMeta.role) as string | undefined;

  const { data: actorProfile } = await admin
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .maybeSingle<{ role: string | null; tenant_id: string | null }>();

  if (!isHRRole(actorProfile?.role) || !actorProfile?.tenant_id) {
    return { success: false, error: "HR authorization required." };
  }

  const { data: reqRow } = await admin
    .from("work_mode_requests")
    .select("id, tenant_id, employee_id, request_date, requested_mode, reason, status")
    .eq("id", payload.requestId)
    .maybeSingle<{
      id: string;
      tenant_id: string;
      employee_id: string;
      request_date: string;
      requested_mode: "onsite" | "wfh";
      reason: string;
      status: string;
    }>();

  if (!reqRow) {
    return { success: false, error: "Work mode request not found." };
  }
  if (!reqRow.tenant_id || reqRow.tenant_id !== actorProfile.tenant_id) {
    return { success: false, error: "Forbidden: cross-tenant access denied." };
  }
  if (!["pending_hr", "pending_supervisor"].includes(reqRow.status)) {
    return { success: false, error: `Work mode request has already been ${reqRow.status}.` };
  }

  const { data: emp } = await admin
    .from("employees")
    .select("profile_id")
    .eq("id", reqRow.employee_id)
    .maybeSingle<{ profile_id: string | null }>();

  if (emp?.profile_id && emp.profile_id === user.id) {
    return {
      success: false,
      error: "Self-service guardrail: you cannot approve or reject your own work mode request.",
    };
  }

  const nowIso = new Date().toISOString();
  const cleanNotes = payload.reviewerRemarks?.trim().slice(0, 1000) || null;

  const { error: updateErr } = await admin
    .from("work_mode_requests")
    .update({
      status: payload.decision,
      reviewed_at: nowIso,
      reviewer_remarks: cleanNotes,
      updated_at: nowIso,
    })
    .eq("id", reqRow.id);

  if (updateErr) {
    return { success: false, error: updateErr.message };
  }

  if (payload.decision === "approved") {
    await admin.from("employee_work_mode_overrides").upsert(
      {
        tenant_id: reqRow.tenant_id,
        employee_id: reqRow.employee_id,
        effective_date: reqRow.request_date,
        override_mode: reqRow.requested_mode,
        reason: reqRow.reason,
        approved_by_profile_id: user.id,
      },
      { onConflict: "employee_id,effective_date" }
    );
  }

  const modeLabel = reqRow.requested_mode === "wfh" ? "WFH" : "Onsite";
  if (emp?.profile_id) {
    await sendNotification({
      recipientId: emp.profile_id,
      senderId: user.id,
      type: "schedule_published",
      portalScope: "employee",
      title: `Work Mode Request ${payload.decision === "approved" ? "Approved" : "Rejected"}`,
      body:
        payload.decision === "approved"
          ? `HR approved your ${modeLabel} request for ${reqRow.request_date}.${cleanNotes ? ` Note: ${cleanNotes}` : ""}`
          : `HR rejected your ${modeLabel} request for ${reqRow.request_date}.${cleanNotes ? ` Note: ${cleanNotes}` : ""}`,
      actionUrl: "/employee/schedule",
      actionName: "reviewWorkModeRequestAction",
    });
  }

  revalidatePath("/hr/attendance");
  revalidatePath("/employee/schedule");
  revalidatePath("/employee/dashboard");
  revalidatePath("/employee/team");

  return {
    success: true,
    message:
      payload.decision === "approved"
        ? `Work mode change to ${modeLabel} approved.`
        : "Work mode change request rejected.",
  };
}

export type ResolveShortLunchPayload = {
  attendanceLogId: string;
  resolution: "compensable_work_required" | "unpaid_voluntary";
  reviewNotes?: string;
};

export async function resolveShortLunchAction(
  payload: ResolveShortLunchPayload
): Promise<ReviewAttendanceCorrectionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Authentication required." };
  }

  const admin = getAdminClient();
  const { data: actorProfile } = await admin
    .from("profiles")
    .select("role, tenant_id")
    .eq("id", user.id)
    .maybeSingle<{ role?: string | null; tenant_id?: string | null }>();

  if (!isHRRole(actorProfile?.role) || !actorProfile?.tenant_id) {
    return { success: false, error: "HR authorization required." };
  }

  const { data: logRow } = await admin
    .from("attendance_logs")
    .select("id, tenant_id, employee_id, attendance_flags")
    .eq("id", payload.attendanceLogId)
    .maybeSingle<{
      id: string;
      tenant_id?: string | null;
      employee_id?: string | null;
      attendance_flags?: string[] | null;
    }>();

  if (!logRow) {
    return { success: false, error: "Attendance log not found." };
  }
  if (!logRow.tenant_id || actorProfile.tenant_id !== logRow.tenant_id) {
    return { success: false, error: "Cross-tenant access denied." };
  }
  if (logRow.employee_id) {
    const { data: logEmp } = await admin
      .from("employees")
      .select("profile_id")
      .eq("id", logRow.employee_id)
      .maybeSingle<{ profile_id: string | null }>();
    if (logEmp?.profile_id && logEmp.profile_id === user.id) {
      return {
        success: false,
        error: "Self-service guardrail: you cannot resolve your own attendance flag.",
      };
    }
  }

  const nowIso = new Date().toISOString();
  const { error: breakErr } = await admin
    .from("attendance_breaks")
    .update({
      short_lunch_resolution: payload.resolution,
      updated_at: nowIso,
    })
    .eq("attendance_log_id", payload.attendanceLogId)
    .eq("break_type", "lunch");

  if (breakErr) {
    return { success: false, error: breakErr.message };
  }

  const recomputeResult = await recomputeAttendanceSegmentsForLog(
    payload.attendanceLogId,
    admin
  );

  if (recomputeResult.skippedFinalized) {
    return {
      success: false,
      error:
        recomputeResult.warning ??
        "This shift belongs to a finalized payroll period and cannot be modified.",
    };
  }

  const nextFlags = Array.isArray(logRow.attendance_flags)
    ? logRow.attendance_flags.filter((f) => f !== "SHORT_LUNCH")
    : [];
  await admin
    .from("attendance_logs")
    .update({
      attendance_flags: nextFlags,
      review_status: "approved",
      updated_at: nowIso,
    })
    .eq("id", payload.attendanceLogId);

  revalidatePath("/hr/attendance");
  revalidatePath("/employee/schedule");
  revalidatePath("/hr/payroll");

  return {
    success: true,
    message:
      payload.resolution === "compensable_work_required"
        ? "Short lunch approved as compensable work (Art. 85) and payroll segments recomputed."
        : "Short lunch marked as voluntary unpaid break and payroll segments recomputed.",
  };
}
