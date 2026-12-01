import { describe, expect, it } from "vitest";
import {
  getCanonicalOfferMeta,
  resolveCanonicalOfferStage,
} from "./offer-status";

describe("resolveCanonicalOfferStage (Single Source of Truth)", () => {
  it("resolves FULLY_SIGNED, HIRED, HIRE_CONFIRMED, or hr_countersigned_at != null to FULLY_SIGNED", () => {
    expect(resolveCanonicalOfferStage({ status: "FULLY_SIGNED" })).toBe(
      "FULLY_SIGNED"
    );
    expect(resolveCanonicalOfferStage({ status: "HIRED" })).toBe("FULLY_SIGNED");
    expect(resolveCanonicalOfferStage({ status: "HIRE_CONFIRMED" })).toBe(
      "FULLY_SIGNED"
    );
    expect(
      resolveCanonicalOfferStage({
        status: "CANDIDATE_SIGNED",
        candidate_signed_at: "2026-12-01T06:00:00Z",
        hr_countersigned_at: "2026-12-01T07:00:00Z",
      })
    ).toBe("FULLY_SIGNED");
    expect(getCanonicalOfferMeta({ status: "FULLY_SIGNED" }).label).toBe(
      "Dual-Signed & Hired"
    );
  });

  it("resolves CANDIDATE_SIGNED (or candidate_signed_at without hr_countersigned_at) to CANDIDATE_SIGNED, never FULLY_SIGNED", () => {
    expect(resolveCanonicalOfferStage({ status: "CANDIDATE_SIGNED" })).toBe(
      "CANDIDATE_SIGNED"
    );
    expect(
      resolveCanonicalOfferStage({
        status: "SENT",
        candidate_signed_at: "2026-12-01T06:00:00Z",
        hr_countersigned_at: null,
      })
    ).toBe("CANDIDATE_SIGNED");

    const meta = getCanonicalOfferMeta({ status: "CANDIDATE_SIGNED" });
    expect(meta.stage).toBe("CANDIDATE_SIGNED");
    expect(meta.label).toBe("Candidate Signed — Awaiting HR Admin");
    expect(meta.label).not.toMatch(/Dual-Signed|Hired/i);
  });

  it("resolves EXPIRED or lapsed expires_at in SENT/NEGOTIATION to EXPIRED, while CANDIDATE_SIGNED never expires", () => {
    const now = new Date("2026-12-05T00:00:00Z");
    expect(resolveCanonicalOfferStage({ status: "EXPIRED" }, now)).toBe(
      "EXPIRED"
    );
    expect(
      resolveCanonicalOfferStage(
        {
          status: "SENT",
          expires_at: "2026-12-04T23:59:59Z",
        },
        now
      )
    ).toBe("EXPIRED");
    expect(
      resolveCanonicalOfferStage(
        {
          status: "CANDIDATE_SIGNED",
          candidate_signed_at: "2026-12-03T10:00:00Z",
          expires_at: "2026-12-04T23:59:59Z",
        },
        now
      )
    ).toBe("CANDIDATE_SIGNED");
  });

  it("resolves SENT, NEGOTIATION, PENDING_APPROVAL, WITHDRAWN, DECLINED, and DRAFT accurately", () => {
    const future = new Date("2026-12-01T00:00:00Z");
    expect(
      resolveCanonicalOfferStage(
        { status: "SENT", expires_at: "2026-12-10T00:00:00Z" },
        future
      )
    ).toBe("SENT");
    expect(resolveCanonicalOfferStage({ status: "NEGOTIATION" })).toBe(
      "NEGOTIATION"
    );
    expect(resolveCanonicalOfferStage({ status: "PENDING_APPROVAL" })).toBe(
      "PENDING_APPROVAL"
    );
    expect(resolveCanonicalOfferStage({ status: "WITHDRAWN" })).toBe(
      "WITHDRAWN"
    );
    expect(resolveCanonicalOfferStage({ status: "DECLINED" })).toBe("DECLINED");
    expect(resolveCanonicalOfferStage({ status: "DRAFT" })).toBe("DRAFT");
  });
});
