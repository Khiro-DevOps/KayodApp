import { describe, expect, it } from "vitest";
import {
  isActiveOfferBlueprintJob,
  isJobOwnedByUser,
} from "./hr-offers-scope";

describe("HR Offers Hub Scope & Blueprint Filtering", () => {
  it("matches My Jobs ownership across created_by, posted_by, recruiter_id, and hiring_manager_id", () => {
    const userId = "hr-user-1";

    expect(isJobOwnedByUser({ created_by: userId }, userId)).toBe(true);
    expect(isJobOwnedByUser({ posted_by: userId }, userId)).toBe(true);
    expect(isJobOwnedByUser({ recruiter_id: userId }, userId)).toBe(true);
    expect(isJobOwnedByUser({ hiring_manager_id: userId }, userId)).toBe(true);
    expect(
      isJobOwnedByUser(
        {
          created_by: "other-user",
          posted_by: "other-user",
          recruiter_id: "other-user",
          hiring_manager_id: "other-user",
        },
        userId
      )
    ).toBe(false);
    expect(isJobOwnedByUser(null, userId)).toBe(false);
    expect(isJobOwnedByUser({ created_by: userId }, null)).toBe(false);
  });

  it("includes open, active, published, and is_active=true job postings case-insensitively while excluding closed/archived", () => {
    expect(isActiveOfferBlueprintJob({ status: "open" })).toBe(true);
    expect(isActiveOfferBlueprintJob({ status: "Open" })).toBe(true);
    expect(isActiveOfferBlueprintJob({ status: "ACTIVE" })).toBe(true);
    expect(isActiveOfferBlueprintJob({ status: "published" })).toBe(true);
    expect(isActiveOfferBlueprintJob({ status: null, is_published: true })).toBe(true);
    expect(
      isActiveOfferBlueprintJob({ status: "draft", is_active: true })
    ).toBe(true);

    expect(isActiveOfferBlueprintJob({ status: "closed", is_active: false })).toBe(false);
    expect(isActiveOfferBlueprintJob({ status: "closed", is_published: true })).toBe(false);
    expect(isActiveOfferBlueprintJob({ status: "archived" })).toBe(false);
  });
});
