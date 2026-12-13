import { beforeEach, describe, expect, it, vi } from "vitest";
import { ENDPOINTS } from "@/services/api/endpoints";
import { httpClient } from "@/services/api/http-client";
import { fetchConsultantAvailability } from "@/features/consultation-requests/services/consultation-requests-service";

vi.mock("@/services/api/http-client", () => ({
  httpClient: {
    get: vi.fn(),
  },
}));

describe("consultation request service", () => {
  beforeEach(() => vi.clearAllMocks());

  it("requests first-appointment availability for 40-minute slots", async () => {
    vi.mocked(httpClient.get).mockResolvedValueOnce([]);

    await expect(fetchConsultantAvailability()).resolves.toEqual([]);

    const requestUrl = vi.mocked(httpClient.get).mock.calls[0][0];
    expect(requestUrl).toContain(ENDPOINTS.consultantAvailability);
    expect(requestUrl).toContain("duration=40");
    expect(requestUrl).toContain("delayHours=720");
    expect(requestUrl).not.toContain("appointmentStart=");
  });
});
