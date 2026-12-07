export type GeofenceStatus =
  | "in_zone"
  | "outside_zone_justified"
  | "outside_zone_flagged";

export type GeofenceJustificationCategory =
  | "browser_ip_drift"
  | "power_or_isp_outage"
  | "client_or_field_work"
  | "emergency_relocation"
  | "other";

export type GeofenceReviewStatus =
  | "pending_tl_review"
  | "validated"
  | "escalated_ir";

export const GEOFENCE_JUSTIFICATION_OPTIONS: Array<{
  value: GeofenceJustificationCategory;
  label: string;
}> = [
  { value: "browser_ip_drift", label: "Desktop Browser / Wi-Fi IP Drift" },
  { value: "power_or_isp_outage", label: "Power / Internet Outage at Residence" },
  { value: "client_or_field_work", label: "Client / Field Assignment" },
  { value: "emergency_relocation", label: "Emergency Relocation" },
  { value: "other", label: "Other" },
];

export function formatGeofenceCategoryLabel(
  category: string | null | undefined
): string {
  return (
    GEOFENCE_JUSTIFICATION_OPTIONS.find((opt) => opt.value === category)?.label ??
    "Other"
  );
}

/**
 * Tier 3 Payroll Protection:
 * Out-of-zone punches that are pending Team Lead review or validated by a Team Lead
 * must NOT be automatically treated as unexcused absences during payroll computation.
 */
export function isGeofenceExceptionPayable(
  reviewStatus: GeofenceReviewStatus | string | null | undefined
): boolean {
  const normalized = String(reviewStatus ?? "").trim().toLowerCase();
  return normalized === "pending_tl_review" || normalized === "validated";
}
