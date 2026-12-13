import { describe, expect, it } from "vitest";
import { getNoShowAvailableAt } from "@/features/my-appointments/lib/appointment-actions";

describe("psychologist appointment actions", () => {
  it("allows a no-show action exactly 15 minutes after the scheduled start", () => {
    expect(getNoShowAvailableAt("2026-11-17T10:00:00-05:00")).toBe(
      Date.parse("2026-11-17T10:15:00-05:00"),
    );
  });

  it("does not produce an eligibility time for a missing or invalid appointment date", () => {
    expect(getNoShowAvailableAt(null)).toBeNull();
    expect(getNoShowAvailableAt("invalid-date")).toBeNull();
  });
});
