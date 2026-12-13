import { ENDPOINTS } from "@/services/api/endpoints";
import { httpClient } from "@/services/api/http-client";
import type {
  ConsultantAvailabilitySlot,
  ConsultationRequestPayload,
  ConsultationRequestReceipt,
  GuardianRelationship,
} from "../types/consultation-request-types";

/**
 * Submits a consultation request to the backend.
 * @param payload Request data.
 * @returns The created request receipt.
 */
export async function submitConsultationRequest(
  payload: ConsultationRequestPayload,
): Promise<ConsultationRequestReceipt> {
  return httpClient.post<ConsultationRequestReceipt>(
    ENDPOINTS.consultationRequests,
    payload,
  );
}

/**
 * Retrieves the relationship catalog used by dependent request forms.
 * @param signal Optional request cancellation signal.
 * @returns The available relationship options.
 */
export async function listGuardianRelationships(
  signal?: AbortSignal,
): Promise<GuardianRelationship[]> {
  return httpClient.get<GuardianRelationship[]>(
    ENDPOINTS.appointmentRelationships,
    signal,
  );
}

/**
 * Retrieves consultant availability.
 * @param signal Optional. Request cancellation signal.
 * @returns A promise resolving to the operation result.
 */

export async function fetchConsultantAvailability(
  signal?: AbortSignal,
): Promise<ConsultantAvailabilitySlot[]> {
  // Use the same rolling window as the server's submission check.
  const params = new URLSearchParams({
    delayHours: "720",
    duration: "40",
  });

  return httpClient.get<ConsultantAvailabilitySlot[]>(
    `${ENDPOINTS.consultantAvailability}?${params.toString()}`,
    signal,
  );
}
