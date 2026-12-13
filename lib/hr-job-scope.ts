import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "@/lib/supabase/admin";

export type HrJobScope = {
  userId: string;
  tenantId: string | null;
  filter: string;
};

export type TenantTeamNameEntry = {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
};

export async function getHrJobScope(
  supabase: SupabaseClient,
  userId: string,
): Promise<HrJobScope> {
  const { data: profile } = await supabase
    .from("profiles")
    .select("tenant_id")
    .eq("id", userId)
    .maybeSingle<{ tenant_id?: string | null }>();

  const tenantId = profile?.tenant_id?.trim() || null;
  const filter = tenantId
    ? `tenant_id.eq.${tenantId}`
    : `created_by.eq.${userId}`;

  return { userId, tenantId, filter };
}

export async function getTenantTeamNamesMap(
  supabase: SupabaseClient,
  tenantId: string | null,
): Promise<Record<string, TenantTeamNameEntry>> {
  const map: Record<string, TenantTeamNameEntry> = {};
  if (!tenantId) {
    return map;
  }

  const { data: viewRows } = await supabase
    .from("tenant_team_names")
    .select("id, first_name, last_name");

  const admin = getAdminClient();
  const { data: adminRows } = await admin
    .from("profiles")
    .select("id, first_name, last_name, email")
    .eq("tenant_id", tenantId);

  const combinedRows: Array<{
    id: string;
    first_name?: string | null;
    last_name?: string | null;
    email?: string | null;
  }> = [...(viewRows ?? []), ...(adminRows ?? [])];

  for (const row of combinedRows) {
    if (!row?.id) continue;
    const first = (row.first_name ?? "").trim();
    const last = (row.last_name ?? "").trim();
    const emailFallback = (row.email ?? "").split("@")[0]?.trim() || "";
    const full = [first, last].filter(Boolean).join(" ").trim() || emailFallback;
    if (!full) continue;
    const existing = map[row.id];
    if (!existing || (existing.fullName === "HR Team" && full !== "HR Team")) {
      map[row.id] = {
        id: row.id,
        firstName: first || full,
        lastName: last,
        fullName: full,
      };
    }
  }

  return map;
}

export function resolveOwnerName(
  teamMap: Record<string, TenantTeamNameEntry>,
  createdBy: string | null | undefined,
  mode: "full" | "first" = "full",
): string {
  if (!createdBy) return "HR Team";
  const entry = teamMap[createdBy];
  if (!entry) return "HR Team";
  return mode === "first" ? entry.firstName : entry.fullName;
}
