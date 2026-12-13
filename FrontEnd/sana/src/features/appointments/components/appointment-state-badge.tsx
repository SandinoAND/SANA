import { APPOINTMENT_STATE_LABELS } from "../lib/appointment-format";
import type { AppointmentState } from "../types/appointment-types";

/** Status colors communicate appointment state rather than brand identity. */
const STATE_STYLES: Record<AppointmentState, string> = {
  pendiente: "bg-highlight text-[#8A6A18]",
  asignada: "bg-primary-soft text-primary-dark",
  confirmada: "bg-[#E6F4EA] text-[#1E7A44]",
  descartada: "bg-accent-soft text-accent-strong",
  cancelada: "bg-surface-muted text-text-subtle",
  no_asistio: "bg-[#FFF1E8] text-[#A1441F]",
  realizada: "bg-primary-soft text-primary-dark",
  remitida: "bg-[#EAF0FF] text-[#2B52B2]",
};

/**
 * Renders the appointment state badge component.
 * @param props Component properties.
 * @returns Rendered component.
 */
export default function AppointmentStateBadge({
  state,
  awaitingSchedule = false,
}: {
  state: AppointmentState;
  awaitingSchedule?: boolean;
}) {
  return (
    <span
      className={`inline-block shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${STATE_STYLES[state] ?? "bg-surface-muted text-text-subtle"}`}
    >
      {awaitingSchedule ? "Pendiente de horario" : APPOINTMENT_STATE_LABELS[state] ?? state}
    </span>
  );
}
