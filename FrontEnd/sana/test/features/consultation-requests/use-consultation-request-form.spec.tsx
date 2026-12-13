// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useConsultationRequestForm } from "@/features/consultation-requests/hooks/use-consultation-request-form";

const mocks = vi.hoisted(() => ({
  fetchConsultantAvailability: vi.fn(),
  listGuardianRelationships: vi.fn(),
  push: vi.fn(),
  submitConsultationRequest: vi.fn(),
  validateSelfRequest: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("@/features/consultation-requests/services/consultation-requests-service", () => ({
  fetchConsultantAvailability: mocks.fetchConsultantAvailability,
  listGuardianRelationships: mocks.listGuardianRelationships,
  submitConsultationRequest: mocks.submitConsultationRequest,
}));

vi.mock("@/features/consultation-requests/validation/consultation-request-validation", () => ({
  validateGuardianRequest: vi.fn(() => ({})),
  validateSelfRequest: mocks.validateSelfRequest,
}));

describe("public consultation request availability", () => {
  beforeEach(() => {
    mocks.fetchConsultantAvailability.mockResolvedValue([]);
    mocks.listGuardianRelationships.mockResolvedValue([]);
    mocks.submitConsultationRequest.mockResolvedValue({
      appId: 72,
      message: "Created",
    });
    mocks.validateSelfRequest.mockImplementation((values: { appDate: string }) =>
      values.appDate ? {} : { appDate: "Selecciona un horario." },
    );
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("omits appDate when no public slots are available", async () => {
    const { result } = renderHook(() => useConsultationRequestForm("self"));
    await waitFor(() =>
      expect(result.current.isAvailabilityLoading).toBe(false),
    );

    act(() => {
      result.current.setValue("fullName", "Ana Ejemplo");
      result.current.setValue("documentType", "CC");
      result.current.setValue("identityDocument", "12345678");
      result.current.setValue("confirmIdentityDocument", "12345678");
      result.current.setValue("birthDate", "1990-01-01");
      result.current.setValue("gender", "F");
      result.current.setValue("email", "ana@example.com");
      result.current.setValue("confirmEmail", "ana@example.com");
      result.current.setValue("phone", "3001234567");
      result.current.setValue("appType", "virtual");
      result.current.setValue("consultationReason", "Solicito valoración");
      result.current.setValue("hasAcceptedDataPolicy", true);
    });

    await act(async () => {
      await result.current.send();
    });

    const payload = mocks.submitConsultationRequest.mock.calls[0][0];
    expect(payload).not.toHaveProperty("appDate");
    expect(payload.patientType).toBe("self");
    expect(mocks.push).toHaveBeenCalledWith(
      "/solicitar-cita/confirmacion?radicado=72",
    );
  });

  it("does not treat an availability error as an empty schedule", async () => {
    mocks.fetchConsultantAvailability.mockRejectedValueOnce(new Error("network"));
    const { result } = renderHook(() => useConsultationRequestForm("self"));
    await waitFor(() => expect(result.current.isAvailabilityLoading).toBe(false));
    expect(result.current.canRequestWithoutSlot).toBe(false);
    await act(async () => { await result.current.send(); });
    expect(mocks.submitConsultationRequest).not.toHaveBeenCalled();
  });

  it("still requires a slot when availability exists", async () => {
    mocks.fetchConsultantAvailability.mockResolvedValueOnce([
      {
        date: "2099-01-05",
        startTime: "14:00:00",
        endTime: "14:40:00",
      },
    ]);

    const { result } = renderHook(() => useConsultationRequestForm("self"));
    await waitFor(() =>
      expect(result.current.isAvailabilityLoading).toBe(false),
    );

    act(() => {
      result.current.setValue("fullName", "Ana Ejemplo");
    });
    await act(async () => {
      await result.current.send();
    });

    expect(mocks.submitConsultationRequest).not.toHaveBeenCalled();
    expect(result.current.errors.appDate).toBe(
      "Selecciona un horario disponible.",
    );
  });
});
