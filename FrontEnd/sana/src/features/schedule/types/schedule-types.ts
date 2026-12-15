/**
 * Data contracts for psychologist schedule blocks.
 *
 * Psychologists publish one-time or weekly availability.
 */

/** One-time blocked interval; a non-null appointmentId identifies a non-removable appointment. */
export type ScheduleBlock = {
  id: number;
  date: string;
  startTime: string;
  endTime: string;
  appointmentId: number | null;
};

/** Weekly recurring block with an optional validity end date. */
export type RecurringScheduleRule = {
  id: number;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  validFrom: string;
  validUntil: string | null;
  active: boolean;
};

/** Recurring rule with its appointment usage state. */
export type RecurringScheduleBlock = RecurringScheduleRule & {
  hasAppointments: boolean;
};

/**
 * Defines the create schedule block payload type.
 */

export type CreateScheduleBlockPayload = {
  date: string;
  startTime: string;
  endTime: string;
};

/**
 * Defines the create recurring schedule block payload type.
 */

export type CreateRecurringScheduleBlockPayload = {
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  validFrom: string;
  validUntil?: string;
};