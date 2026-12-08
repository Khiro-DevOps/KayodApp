"use server";

import { revalidatePath } from "next/cache";
import { getAdminClient } from "@/lib/supabase/admin";
import { canManageTenantHolidays } from "@/lib/rbac/permissions";
import { getHrSessionContext } from "@/lib/rbac/server";
import type {
  TenantHolidayRecord,
  TenantHolidayType,
} from "@/lib/attendance/holiday-resolver";
import {
  recomputeAttendanceSegmentsForDate,
  type RecomputeSegmentsResult,
} from "@/lib/attendance/recompute-segments";

const VALID_HOLIDAY_TYPES: readonly TenantHolidayType[] = [
  "REGULAR_HOLIDAY",
  "SPECIAL_NON_WORKING",
  "SPECIAL_WORKING",
  "DOUBLE_HOLIDAY",
];

export interface UpsertTenantHolidayInput {
  id?: string;
  holidayDate: string;
  name: string;
  holidayType: TenantHolidayType;
  isRecurringAnnual: boolean;
  proclamationRef?: string | null;
}

export async function upsertTenantHolidayAction(
  input: UpsertTenantHolidayInput
): Promise<
  | {
      success: true;
      holiday: TenantHolidayRecord;
      recomputeResult: RecomputeSegmentsResult;
    }
  | { success: false; error: string }
> {
  const ctx = await getHrSessionContext();
  if (!canManageTenantHolidays(ctx)) {
    return {
      success: false,
      error: "Only HR Admin and HR Generalist can add, edit, or delete company holidays.",
    };
  }

  if (!ctx?.tenant_id) {
    return { success: false, error: "Tenant context not found." };
  }

  const holidayDate = String(input.holidayDate ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(holidayDate)) {
    return { success: false, error: "Valid holiday date (YYYY-MM-DD) is required." };
  }

  const name = String(input.name ?? "").trim();
  if (!name) {
    return { success: false, error: "Holiday name is required." };
  }

  if (!VALID_HOLIDAY_TYPES.includes(input.holidayType)) {
    return { success: false, error: "Invalid holiday type." };
  }

  const proclamationRef = input.proclamationRef
    ? String(input.proclamationRef).trim() || null
    : null;

  const admin = getAdminClient();
  let previousDate: string | null = null;
  let savedHoliday: TenantHolidayRecord | null = null;

  if (input.id) {
    const { data: existing } = await admin
      .from("tenant_holidays")
      .select("id, holiday_date")
      .eq("id", input.id)
      .eq("tenant_id", ctx.tenant_id)
      .maybeSingle<{ id: string; holiday_date: string }>();

    if (!existing) {
      return { success: false, error: "Custom holiday not found." };
    }
    previousDate = existing.holiday_date.slice(0, 10);

    const { data: updated, error: updateErr } = await admin
      .from("tenant_holidays")
      .update({
        holiday_date: holidayDate,
        name,
        holiday_type: input.holidayType,
        is_recurring_annual: Boolean(input.isRecurringAnnual),
        proclamation_ref: proclamationRef,
      })
      .eq("id", input.id)
      .eq("tenant_id", ctx.tenant_id)
      .select(
        "id, tenant_id, holiday_date, name, holiday_type, is_recurring_annual, proclamation_ref"
      )
      .single<TenantHolidayRecord>();

    if (updateErr || !updated) {
      return {
        success: false,
        error: updateErr?.message ?? "Failed to update custom holiday.",
      };
    }
    savedHoliday = updated;
  } else {
    const { data: inserted, error: insertErr } = await admin
      .from("tenant_holidays")
      .insert({
        tenant_id: ctx.tenant_id,
        holiday_date: holidayDate,
        name,
        holiday_type: input.holidayType,
        is_recurring_annual: Boolean(input.isRecurringAnnual),
        proclamation_ref: proclamationRef,
        created_by: ctx.id,
      })
      .select(
        "id, tenant_id, holiday_date, name, holiday_type, is_recurring_annual, proclamation_ref"
      )
      .single<TenantHolidayRecord>();

    if (insertErr || !inserted) {
      return {
        success: false,
        error: insertErr?.message ?? "Failed to save custom holiday.",
      };
    }
    savedHoliday = inserted;
  }

  // Retroactively recompute completed segments for the affected date(s)
  const recomputeResult = await recomputeAttendanceSegmentsForDate(
    ctx.tenant_id,
    holidayDate,
    admin
  );

  if (previousDate && previousDate !== holidayDate) {
    const prevRes = await recomputeAttendanceSegmentsForDate(
      ctx.tenant_id,
      previousDate,
      admin
    );
    recomputeResult.recomputedCount += prevRes.recomputedCount;
    if (prevRes.skippedFinalized && !recomputeResult.skippedFinalized) {
      recomputeResult.skippedFinalized = true;
      recomputeResult.warning = prevRes.warning;
    }
  }

  revalidatePath("/hr/schedules");
  revalidatePath("/employee/leaves");
  revalidatePath("/employee/schedule");
  revalidatePath("/hr/payroll");

  return {
    success: true,
    holiday: savedHoliday,
    recomputeResult,
  };
}

export async function deleteTenantHolidayAction(
  id: string
): Promise<
  | { success: true; recomputeResult: RecomputeSegmentsResult }
  | { success: false; error: string }
> {
  const ctx = await getHrSessionContext();
  if (!canManageTenantHolidays(ctx)) {
    return {
      success: false,
      error: "Only HR Admin and HR Generalist can add, edit, or delete company holidays.",
    };
  }

  if (!ctx?.tenant_id) {
    return { success: false, error: "Tenant context not found." };
  }

  const admin = getAdminClient();
  const { data: existing } = await admin
    .from("tenant_holidays")
    .select("id, holiday_date")
    .eq("id", id)
    .eq("tenant_id", ctx.tenant_id)
    .maybeSingle<{ id: string; holiday_date: string }>();

  if (!existing) {
    return { success: false, error: "Custom holiday not found." };
  }

  const { error: deleteErr } = await admin
    .from("tenant_holidays")
    .delete()
    .eq("id", id)
    .eq("tenant_id", ctx.tenant_id);

  if (deleteErr) {
    return { success: false, error: deleteErr.message };
  }

  const recomputeResult = await recomputeAttendanceSegmentsForDate(
    ctx.tenant_id,
    existing.holiday_date,
    admin
  );

  revalidatePath("/hr/schedules");
  revalidatePath("/employee/leaves");
  revalidatePath("/employee/schedule");
  revalidatePath("/hr/payroll");

  return {
    success: true,
    recomputeResult,
  };
}
