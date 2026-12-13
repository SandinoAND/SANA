"use client";

import { format } from "date-fns";
import { es } from "date-fns/locale";
import { CalendarClock, CheckCircle2 } from "lucide-react";
import ConsultantSlotPicker from "./consultant-slot-picker";
import type { ConsultantAvailabilitySlot } from "../types/consultation-request-types";

/**
 * Parses a YYYY-MM-DD value as a local calendar date.
 * @param dateStr Date string.
 * @returns The corresponding local date.
 */
function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/**
 * Removes seconds from an API time value.
 * @param time Time in HH:mm or HH:mm:ss format.
 * @returns Time in HH:mm format.
 */
function fmtTime(time: string): string {
  return time.slice(0, 5);
}

/**
 * Props for the evaluation appointment slot section.
 */
type Props = {
  /** Currently selected evaluation slot. */
  readonly selectedSlot: ConsultantAvailabilitySlot | null;
  /** Updates or clears the selected slot. */
  readonly onSelect: (slot: ConsultantAvailabilitySlot | null) => void;
  /** Form validation error for the required slot. */
  readonly error?: string;
  /** Availability state shared with the form submission logic. */
  readonly availableDays: Set<string>;
  readonly slotsForDay: (day: string) => ConsultantAvailabilitySlot[];
  readonly isLoading: boolean;
  readonly loadError: string | null;
  readonly reload: () => void;
  /** Whether the request may be submitted without a slot. */
  readonly canRequestWithoutSlot: boolean;
  /** Disables slot selection. */
  readonly disabled?: boolean;
};

/**
 * Renders availability and selection controls for an evaluation appointment.
 * @param props Selected slot, handlers, validation error, and disabled state.
 * @returns The evaluation appointment section.
 */
export default function EvaluationAppointmentSection({
  selectedSlot,
  onSelect,
  error,
  availableDays,
  slotsForDay,
  isLoading,
  loadError,
  reload,
  canRequestWithoutSlot,
  disabled = false,
}: Props) {
  return (
    <fieldset className="space-y-4">
      <legend className="sr-only">Cita de evaluación</legend>

      {/* Section heading. */}
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
          <CalendarClock size={18} aria-hidden />
        </span>
        <div>
          <span className="block text-xs font-bold uppercase tracking-wider text-primary">
            Primera cita
          </span>
          <h3 className="mt-0.5 text-sm font-semibold text-text">
            Cita de evaluación
          </h3>
          {canRequestWithoutSlot ? (
            <p role="status" className="mt-2 text-sm font-medium text-primary-dark">
              No hay horarios disponibles en los próximos 30 días. Puedes enviar
              la solicitud sin elegir una fecha. Asistencia administrativa te
              contactará para coordinar el horario.
            </p>
          ) : (
            <p className="mt-1 text-xs leading-relaxed text-text-muted">
              Elige un horario para tu valoración de <strong>40 minutos</strong>.
              El profesional se asigna según el horario que elijas.
            </p>
          )}
        </div>
      </div>

      {!canRequestWithoutSlot && (
        <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <ConsultantSlotPicker
            availableDays={availableDays}
            slotsForDay={slotsForDay}
            isLoading={isLoading}
            error={loadError}
            onReload={reload}
            selectedSlot={selectedSlot}
            onSelect={onSelect}
            disabled={disabled}
          />
        </div>
      )}

      {/* Summary of the selected slot. */}
      {!canRequestWithoutSlot && selectedSlot && (
        <div className="flex items-start gap-2 rounded-xl border border-primary/30 bg-primary-soft/30 px-4 py-3">
          <CheckCircle2
            size={16}
            className="mt-0.5 shrink-0 text-primary"
            aria-hidden
          />
          <p className="text-sm text-text">
            <span className="font-semibold">Has seleccionado: </span>
            <span className="capitalize">
              {format(parseLocalDate(selectedSlot.date), "EEEE d 'de' MMMM", {
                locale: es,
              })}
            </span>
            {" · "}
            {fmtTime(selectedSlot.startTime)}–{fmtTime(selectedSlot.endTime)}
          </p>
        </div>
      )}

      {/* Required slot validation error. */}
      {!canRequestWithoutSlot && error && !selectedSlot && (
        <span role="alert" className="block text-xs text-danger">
          {error}
        </span>
      )}
    </fieldset>
  );
}
