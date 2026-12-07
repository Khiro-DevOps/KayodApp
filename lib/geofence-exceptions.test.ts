import { describe, expect, it } from "vitest";
import {
  formatGeofenceCategoryLabel,
  isGeofenceExceptionPayable,
} from "./geofence-exceptions";

describe("geofence-exceptions", () => {
  it("protects pending_tl_review and validated punches from automatic payroll absence penalty", () => {
    expect(isGeofenceExceptionPayable("pending_tl_review")).toBe(true);
    expect(isGeofenceExceptionPayable("validated")).toBe(true);
    expect(isGeofenceExceptionPayable("escalated_ir")).toBe(false);
    expect(isGeofenceExceptionPayable(null)).toBe(false);
  });

  it("formats justification categories into readable labels", () => {
    expect(formatGeofenceCategoryLabel("browser_ip_drift")).toBe(
      "Desktop Browser / Wi-Fi IP Drift"
    );
    expect(formatGeofenceCategoryLabel("power_or_isp_outage")).toBe(
      "Power / Internet Outage at Residence"
    );
    expect(formatGeofenceCategoryLabel("unknown")).toBe("Other");
  });
});
