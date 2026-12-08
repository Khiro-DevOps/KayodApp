import { getAdminClient } from "@/lib/supabase/admin";
import {
  mergeHolidaysForYears,
  type MergedHolidayEntry,
  type TenantHolidayRecord,
} from "@/lib/attendance/holiday-resolver";

/**
 * Fetches all custom holidays for `tenantId` from `public.tenant_holidays`.
 * Uses the admin client (callers must enforce RBAC / tenant checks first).
 */
export async function fetchTenantHolidays(
  tenantId: string | null | undefined,
  adminClient = getAdminClient()
): Promise<TenantHolidayRecord[]> {
  if (!tenantId) return [];

  const { data, error } = await adminClient
    .from("tenant_holidays")
    .select(
      "id, tenant_id, holiday_date, name, holiday_type, is_recurring_annual, proclamation_ref"
    )
    .eq("tenant_id", tenantId)
    .order("holiday_date", { ascending: true });

  if (error || !data) {
    return [];
  }

  return data as TenantHolidayRecord[];
}

export async function fetchMergedHolidaysForTenantYears(
  tenantId: string | null | undefined,
  years: readonly number[],
  adminClient = getAdminClient()
): Promise<MergedHolidayEntry[]> {
  const customHolidays = await fetchTenantHolidays(tenantId, adminClient);
  return mergeHolidaysForYears(years, customHolidays);
}
