/**
 * Returns the label for a consultation request submit button.
 * @param isSaving Whether the request is being submitted.
 * @param canRequestWithoutSlot Whether the request can be sent without a slot.
 * @param defaultLabel Label used when an available slot is selected.
 * @returns The appropriate submit button label.
 */
export function getRequestSubmitLabel(
  isSaving: boolean,
  canRequestWithoutSlot: boolean,
  defaultLabel: string,
): string {
  if (isSaving) return "Enviando…";
  if (canRequestWithoutSlot) {
    return "Enviar solicitud sin horario";
  }
  return defaultLabel;
}
