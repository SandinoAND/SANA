/**
 * Standard duration in minutes for all newly scheduled appointments
 * (initial valuations, referred valuations, follow-up valuations, and care-package sessions).
 */
export const APPOINTMENT_DURATION_MINUTES = 40;

/**
 * Waiting window in minutes after the scheduled appointment start time
 * before an appointment can be marked as no-show (`no_asistio`).
 */
export const NO_SHOW_GRACE_MINUTES = 15;

/**
 * Lookahead window in hours (30 days) used to verify whether any schedule slots
 * are currently available before allowing a pending-confirmation request.
 */
export const AVAILABILITY_LOOKAHEAD_HOURS = 720;

const MS_PER_MINUTE = 60_000;

export const AVAILABILITY_EXISTS_ERROR = {
  error: 'AVAILABILITY_EXISTS',
  message:
    'Existen horarios disponibles actualmente. Seleccione una franja disponible para agendar su cita.',
} as const;

export const PACKAGE_PSYCHOLOGIST_MISMATCH_ERROR = {
  error: 'PACKAGE_PSYCHOLOGIST_MISMATCH',
  message:
    'La cita de paquete debe asignarse y confirmarse con el psicólogo tratante del paquete.',
} as const;

export const PENDING_PACKAGE_APPOINTMENT_EXISTS_ERROR = {
  error: 'PENDING_APPOINTMENT_ALREADY_EXISTS',
  message:
    'Ya existe una solicitud pendiente de confirmación para este paquete.',
} as const;

export const APPOINTMENT_NOT_STARTED_ERROR = {
  error: 'APPOINTMENT_NOT_STARTED_YET',
  message:
    'Solo se puede marcar la cita como realizada a partir de la hora programada de inicio',
} as const;

export const NO_SHOW_TOO_EARLY_ERROR = {
  error: 'NO_SHOW_TOO_EARLY',
  message: `Solo se puede registrar la inasistencia después de transcurridos ${NO_SHOW_GRACE_MINUTES} minutos desde la hora programada de inicio`,
} as const;

/**
 * Parses an appointment start timestamp into UTC epoch milliseconds.
 * @param appDate Appointment date as a Date instance or ISO string.
 * @returns Epoch milliseconds, or null when missing or invalid.
 */
export function parseAppointmentStartMs(
  appDate: Date | string | null | undefined,
): number | null {
  if (!appDate) return null;
  const ms = appDate instanceof Date ? appDate.getTime() : new Date(appDate).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Checks whether the scheduled start time of an appointment has been reached.
 * @param appDate Scheduled appointment start timestamp.
 * @param nowMs Current time in epoch milliseconds (defaults to Date.now()).
 * @returns True if nowMs is at or after the scheduled start time.
 */
export function hasAppointmentStarted(
  appDate: Date | string | null | undefined,
  nowMs = Date.now(),
): boolean {
  const startMs = parseAppointmentStartMs(appDate);
  return startMs !== null && nowMs >= startMs;
}

/**
 * Checks whether at least NO_SHOW_GRACE_MINUTES (15 min) have elapsed
 * since the scheduled start time of an appointment.
 * @param appDate Scheduled appointment start timestamp.
 * @param nowMs Current time in epoch milliseconds (defaults to Date.now()).
 * @returns True if nowMs is at or after start + 15 minutes.
 */
export function hasNoShowGracePeriodElapsed(
  appDate: Date | string | null | undefined,
  nowMs = Date.now(),
): boolean {
  const startMs = parseAppointmentStartMs(appDate);
  return startMs !== null && nowMs >= startMs + NO_SHOW_GRACE_MINUTES * MS_PER_MINUTE;
}
