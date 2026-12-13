import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { ScheduleBlockResponse } from './dto/schedule-block-response.dto.js';
import type { RecurringScheduleBlockResponse } from './dto/recurring-schedule-block-response.dto.js';
import type { ScheduleAvailabilitySlot } from './dto/schedule-availability-response.dto.js';
import type { ScheduleCalendarResponse } from './dto/schedule-calendar-response.dto.js';

/**
 * Fecha (YYYY-MM-DD) y hora (HH:MM:SS) de un instante en hora de Colombia.
 * Los bloques de disponibilidad se guardan en hora local, así que toda
 * comparación debe hacerse con este reloj y no con UTC (toISOString).
 */
export function toBogotaParts(date: Date): { dateStr: string; timeStr: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    timeStr: `${parts.hour}:${parts.minute}:${parts.second}`,
  };
}

/**
 * Límites locales en hora de Colombia (America/Bogota) para una franja
 * iniciada en `startDate` con duración `durationMinutes`.
 * Permite detectar de forma segura si la franja cruza medianoche.
 */
export interface BogotaSlotRange {
  dateStr: string;
  startTimeStr: string;
  endDateStr: string;
  endTimeStr: string;
  crossesMidnight: boolean;
}

/**
 * Calcula los límites locales en America/Bogota de un intervalo [startDate, startDate + durationMinutes).
 * Si el fin cae en otro día calendario o no es estrictamente posterior al inicio,
 * `crossesMidnight` será `true` y la franja no puede existir dentro de un bloque diario.
 */
export function toBogotaSlotRange(
  startDate: Date,
  durationMinutes: number,
): BogotaSlotRange {
  if (
    Number.isNaN(startDate.getTime()) ||
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0
  ) {
    return {
      dateStr: '',
      startTimeStr: '',
      endDateStr: '',
      endTimeStr: '',
      crossesMidnight: true,
    };
  }
  const start = toBogotaParts(startDate);
  const end = toBogotaParts(
    new Date(startDate.getTime() + durationMinutes * 60_000),
  );
  return {
    dateStr: start.dateStr,
    startTimeStr: start.timeStr,
    endDateStr: end.dateStr,
    endTimeStr: end.timeStr,
    crossesMidnight:
      end.dateStr !== start.dateStr || end.timeStr <= start.timeStr,
  };
}

/**
 * Repository for handling schedule-related database operations, including schedule blocks and recurring schedule blocks for psychologists.
 */
@Injectable()
export class ScheduleRepository {
  constructor(private readonly dataSource: DataSource) { }

  /**
   * Finds all schedule blocks for the specified psychologist.
   * @param psychologistId The ID of the psychologist.
   * @returns A promise that resolves to the list of schedule blocks.
   */
  async findBlocks(psychologistId: number): Promise<ScheduleBlockResponse[]> {
    return this.dataSource.query<ScheduleBlockResponse[]>(
      `SELECT
         sch_id AS "id",
         sch_date AS "date",
         sch_start_time AS "startTime",
         sch_end_time AS "endTime",
         (
           SELECT a.app_id
           FROM appointments a
           WHERE a.psy_id = schedule.psy_id
             AND a.app_state IN ('asignada', 'confirmada')
             AND a.app_date IS NOT NULL
             AND a.app_duration IS NOT NULL
             AND (a.app_date AT TIME ZONE 'America/Bogota')::date = schedule.sch_date
             AND (a.app_date AT TIME ZONE 'America/Bogota') < (schedule.sch_date + schedule.sch_end_time)
             AND ((a.app_date + (a.app_duration || ' minutes')::interval)
                  AT TIME ZONE 'America/Bogota') > (schedule.sch_date + schedule.sch_start_time)
           ORDER BY a.app_date
           LIMIT 1
         ) AS "appointmentId"
       FROM schedule
       WHERE psy_id = $1
       ORDER BY sch_date, sch_start_time`,
      [psychologistId],
    );
  }

  /**
   * Finds the calendar and availability view for the specified psychologist.
   * inculdes schedule blocks, occupancy, and recurring blocks.
   * @param psychologistId The ID of the psychologist.
   * @returns A promise that resolves to the calendar view.
   */
  async findCalendar(
    psychologistId: number,
  ): Promise<ScheduleCalendarResponse> {
    const rows = await this.dataSource.query<ScheduleCalendarResponse[]>(
      `SELECT
         COALESCE(
           (
             SELECT jsonb_agg(
               jsonb_build_object(
                 'id', sch_id,
                 'date', sch_date::text,
                 'startTime', sch_start_time::text,
                 'endTime', sch_end_time::text,
                 'appointmentId', NULL::integer
               )
               ORDER BY sch_date, sch_start_time
             )
             FROM schedule
             WHERE psy_id = $1
           ),
           '[]'::jsonb
         ) AS availability,
         COALESCE(
           (
             SELECT jsonb_agg(
               jsonb_build_object(
                 'id', occ_id,
                 'date', occ_date::text,
                 'startTime', occ_start_time::text,
                 'endTime', occ_end_time::text,
                 'sourceType', source_type,
                 'appointmentId', app_id
               )
               ORDER BY occ_date, occ_start_time
             )
             FROM schedule_occupancy
             WHERE psy_id = $1
           ),
           '[]'::jsonb
         ) AS occupancy,
         COALESCE(
           (
             SELECT jsonb_agg(
               jsonb_build_object(
                 'id', srb_id,
                 'dayOfWeek', srb_day_of_week,
                 'startTime', srb_start_time::text,
                 'endTime', srb_end_time::text,
                 'validFrom', srb_valid_from::text,
                 'validUntil', srb_valid_until::text,
                 'active', srb_active
               )
               ORDER BY srb_day_of_week, srb_start_time
             )
             FROM schedule_recurring_blocks
             WHERE psy_id = $1
           ),
           '[]'::jsonb
         ) AS recurring`,
      [psychologistId],
    );
    return rows[0];
  }

  /**
   * Checks if there is an overlap in schedule blocks for the specified psychologist.
   * @param psychologistId The ID of the psychologist.
   * @param date The date of the schedule block.
   * @param startTime The start time of the schedule block.
   * @param endTime The end time of the schedule block.
   * @returns A promise that resolves to a boolean indicating if there is an overlap.
   */
  async hasOverlap(
    psychologistId: number,
    date: string,
    startTime: string,
    endTime: string,
  ): Promise<boolean> {
    const rows = await this.dataSource.query<{ exists: boolean }[]>(
      `SELECT EXISTS (
         SELECT 1
         FROM schedule
         WHERE psy_id = $1
           AND sch_date = $2::date
           AND sch_start_time < $4::time
           AND sch_end_time > $3::time
       ) AS exists`,
      [psychologistId, date, startTime, endTime],
    );
    return rows[0]?.exists ?? false;
  }

  /**
   * Creates a new schedule block for the specified psychologist.
   * @param params The parameters for creating the schedule block.
   * @returns A promise that resolves to the created schedule block.
   */
  async createBlock(params: {
    psychologistId: number;
    date: string;
    startTime: string;
    endTime: string;
  }): Promise<ScheduleBlockResponse> {
    const rows = await this.dataSource.query<ScheduleBlockResponse[]>(
      `INSERT INTO schedule (
         psy_id, sch_date, sch_start_time, sch_end_time
       )
       VALUES ($1, $2::date, $3::time, $4::time)
       RETURNING
         sch_id AS "id",
         sch_date AS "date",
         sch_start_time AS "startTime",
         sch_end_time AS "endTime",
         NULL::integer AS "appointmentId"`,
      [
        params.psychologistId,
        params.date,
        params.startTime,
        params.endTime,
      ],
    );
    return rows[0];
  }

  /**
   * Deletes a schedule block for the specified psychologist.
   * @param psychologistId The ID of the psychologist.
   * @param blockId The ID of the schedule block to delete.
   * @returns A promise that resolves to a boolean indicating if the block was deleted.
   */
  async deleteBlock(
    psychologistId: number,
    blockId: number,
  ): Promise<'deleted' | 'occupied' | 'not_found'> {
    const [, affected] = await this.dataSource.query<[{ sch_id: number }[], number]>(
      `DELETE FROM schedule s
       WHERE s.sch_id = $1
         AND s.psy_id = $2
         AND NOT EXISTS (
           SELECT 1
           FROM appointments a
           WHERE a.psy_id = s.psy_id
             AND a.app_state IN ('asignada', 'confirmada')
             AND a.app_date IS NOT NULL
             AND a.app_duration IS NOT NULL
             AND (a.app_date AT TIME ZONE 'America/Bogota')::date = s.sch_date
             AND (a.app_date AT TIME ZONE 'America/Bogota') < (s.sch_date + s.sch_end_time)
             AND ((a.app_date + (a.app_duration || ' minutes')::interval)
                  AT TIME ZONE 'America/Bogota') > (s.sch_date + s.sch_start_time)
         )
       RETURNING s.sch_id`,
      [blockId, psychologistId],
    );
    if (affected > 0) return 'deleted';

    const rows = await this.dataSource.query<{
      exists: boolean;
      occupied: boolean;
    }[]>(
      `SELECT
         EXISTS (
           SELECT 1 FROM schedule
           WHERE sch_id = $1 AND psy_id = $2
         ) AS exists,
         EXISTS (
           SELECT 1
           FROM schedule s
           JOIN appointments a ON a.psy_id = s.psy_id
           WHERE s.sch_id = $1
             AND s.psy_id = $2
             AND a.app_state IN ('asignada', 'confirmada')
             AND a.app_date IS NOT NULL
             AND a.app_duration IS NOT NULL
             AND (a.app_date AT TIME ZONE 'America/Bogota')::date = s.sch_date
             AND (a.app_date AT TIME ZONE 'America/Bogota') < (s.sch_date + s.sch_end_time)
             AND ((a.app_date + (a.app_duration || ' minutes')::interval)
                  AT TIME ZONE 'America/Bogota') > (s.sch_date + s.sch_start_time)
         ) AS occupied`,
      [blockId, psychologistId],
    );
    if (!rows[0]?.exists) return 'not_found';
    return rows[0].occupied ? 'occupied' : 'not_found';
  }

  /**
   * Finds all recurring schedule blocks for the specified psychologist.
   * @param psychologistId The ID of the psychologist.
   * @returns A promise that resolves to the list of recurring schedule blocks.
   */
  async findRecurringBlocks(
    psychologistId: number,
  ): Promise<RecurringScheduleBlockResponse[]> {
    return this.dataSource.query<RecurringScheduleBlockResponse[]>(
      `SELECT
         srb_id AS "id",
         srb_day_of_week AS "dayOfWeek",
         srb_start_time AS "startTime",
         srb_end_time AS "endTime",
         srb_valid_from AS "validFrom",
         srb_valid_until AS "validUntil",
         srb_active AS "active",
         EXISTS (
           SELECT 1
           FROM appointments a
           WHERE a.psy_id = schedule_recurring_blocks.psy_id
             AND a.app_state IN ('asignada', 'confirmada')
             AND a.app_date IS NOT NULL
             AND a.app_duration IS NOT NULL
             AND (a.app_date AT TIME ZONE 'America/Bogota')::date
                 BETWEEN schedule_recurring_blocks.srb_valid_from
                     AND COALESCE(schedule_recurring_blocks.srb_valid_until, 'infinity'::date)
             AND EXTRACT(ISODOW FROM (a.app_date AT TIME ZONE 'America/Bogota')::date)
                 = schedule_recurring_blocks.srb_day_of_week
             AND (a.app_date AT TIME ZONE 'America/Bogota')
                 < ((a.app_date AT TIME ZONE 'America/Bogota')::date + schedule_recurring_blocks.srb_end_time)
             AND ((a.app_date + (a.app_duration || ' minutes')::interval)
                  AT TIME ZONE 'America/Bogota')
                 > ((a.app_date AT TIME ZONE 'America/Bogota')::date + schedule_recurring_blocks.srb_start_time)
         ) AS "hasAppointments"
       FROM schedule_recurring_blocks
       WHERE psy_id = $1
       ORDER BY srb_day_of_week, srb_start_time`,
      [psychologistId],
    );
  }

  /**
   * Checks if there is an overlap with existing recurring schedule blocks.
   * @param params The parameters for checking the overlap.
   * @returns A promise that resolves to a boolean indicating if there is an overlap.
   */
  async hasRecurringOverlap(params: {
    psychologistId: number;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    validFrom: string;
    validUntil?: string;
  }): Promise<boolean> {
    const rows = await this.dataSource.query<{ exists: boolean }[]>(
      `SELECT EXISTS (
         SELECT 1
         FROM schedule_recurring_blocks
         WHERE psy_id = $1
           AND srb_active = true
           AND srb_day_of_week = $2
           AND srb_start_time < $4::time
           AND srb_end_time > $3::time
           AND srb_valid_from <= COALESCE($6::date, '9999-12-31'::date)
           AND COALESCE(srb_valid_until, '9999-12-31'::date) >= $5::date
       ) AS exists`,
      [
        params.psychologistId,
        params.dayOfWeek,
        params.startTime,
        params.endTime,
        params.validFrom,
        params.validUntil ?? null,
      ],
    );
    return rows[0]?.exists ?? false;
  }

  /**
   * Creates a new recurring schedule block.
   * @param params The parameters for creating the recurring schedule block.
   * @returns A promise that resolves to the created recurring schedule block.
   */
  async createRecurringBlock(params: {
    psychologistId: number;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    validFrom: string;
    validUntil?: string;
  }): Promise<RecurringScheduleBlockResponse> {
    const rows = await this.dataSource.query<RecurringScheduleBlockResponse[]>(
      `INSERT INTO schedule_recurring_blocks (
         psy_id, srb_day_of_week, srb_start_time, srb_end_time,
        srb_valid_from, srb_valid_until
       )
      VALUES ($1, $2, $3::time, $4::time, $5::date, $6::date)
       RETURNING
         srb_id AS "id",
         srb_day_of_week AS "dayOfWeek",
         srb_start_time AS "startTime",
         srb_end_time AS "endTime",
         srb_valid_from AS "validFrom",
         srb_valid_until AS "validUntil",
         srb_active AS "active",
         false AS "hasAppointments"`,
      [
        params.psychologistId,
        params.dayOfWeek,
        params.startTime,
        params.endTime,
        params.validFrom,
        params.validUntil ?? null,
      ],
    );
    return rows[0];
  }

  /**
   * Deletes a recurring schedule block for the specified psychologist.
   * @param psychologistId The ID of the psychologist.
   * @param blockId The ID of the schedule block to delete.
   * @returns A promise that resolves to a boolean indicating if the block was deleted.
   */
  async deleteRecurringBlock(
    psychologistId: number,
    blockId: number,
  ): Promise<'deleted' | 'occupied' | 'not_found'> {
    const [, affected] = await this.dataSource.query<[{ srb_id: number }[], number]>(
      `DELETE FROM schedule_recurring_blocks r
       WHERE r.srb_id = $1
         AND r.psy_id = $2
         AND NOT EXISTS (
           SELECT 1
           FROM appointments a
           WHERE a.psy_id = r.psy_id
             AND a.app_state IN ('asignada', 'confirmada')
             AND a.app_date IS NOT NULL
             AND a.app_duration IS NOT NULL
             AND (a.app_date AT TIME ZONE 'America/Bogota')::date
                 BETWEEN r.srb_valid_from AND COALESCE(r.srb_valid_until, 'infinity'::date)
             AND EXTRACT(ISODOW FROM (a.app_date AT TIME ZONE 'America/Bogota')::date)
                 = r.srb_day_of_week
             AND (a.app_date AT TIME ZONE 'America/Bogota') < ((a.app_date AT TIME ZONE 'America/Bogota')::date + r.srb_end_time)
             AND ((a.app_date + (a.app_duration || ' minutes')::interval)
                  AT TIME ZONE 'America/Bogota') > ((a.app_date AT TIME ZONE 'America/Bogota')::date + r.srb_start_time)
         )
       RETURNING r.srb_id`,
      [blockId, psychologistId],
    );
    if (affected > 0) return 'deleted';

    const rows = await this.dataSource.query<{
      exists: boolean;
      occupied: boolean;
    }[]>(
      `SELECT
         EXISTS (
           SELECT 1 FROM schedule_recurring_blocks
           WHERE srb_id = $1 AND psy_id = $2
         ) AS exists,
         EXISTS (
           SELECT 1
           FROM schedule_recurring_blocks r
           JOIN appointments a ON a.psy_id = r.psy_id
           WHERE r.srb_id = $1
             AND r.psy_id = $2
             AND a.app_state IN ('asignada', 'confirmada')
             AND a.app_date IS NOT NULL
             AND a.app_duration IS NOT NULL
             AND (a.app_date AT TIME ZONE 'America/Bogota')::date
                 BETWEEN r.srb_valid_from AND COALESCE(r.srb_valid_until, 'infinity'::date)
             AND EXTRACT(ISODOW FROM (a.app_date AT TIME ZONE 'America/Bogota')::date)
                 = r.srb_day_of_week
             AND (a.app_date AT TIME ZONE 'America/Bogota') < ((a.app_date AT TIME ZONE 'America/Bogota')::date + r.srb_end_time)
             AND ((a.app_date + (a.app_duration || ' minutes')::interval)
                  AT TIME ZONE 'America/Bogota') > ((a.app_date AT TIME ZONE 'America/Bogota')::date + r.srb_start_time)
         ) AS occupied`,
      [blockId, psychologistId],
    );
    if (!rows[0]?.exists) return 'not_found';
    return rows[0].occupied ? 'occupied' : 'not_found';
  }

  /**
   * Finds available schedule slots anchored to each psychologist's availability block start.
   * Each one-time or recurring block is sliced into consecutive intervals of `params.duration`
   * minutes starting from the block's own local start time (America/Bogota), then filtered to
   * the requested time window and checked against existing occupancy and active appointments.
   * @param params The parameters for finding availability.
   * @returns A promise that resolves to an array of available schedule slots.
   */
  async findAvailability(params: {
    appointmentStart: string;
    duration: number;
    delayHours: number;
    psychologistIds?: number[];
  }): Promise<Array<ScheduleAvailabilitySlot & { psychologistId: number; psychologistName: string; speciality: string }>> {
    if (
      !Number.isFinite(params.duration) ||
      params.duration <= 0 ||
      !Number.isFinite(params.delayHours) ||
      params.delayHours <= 0
    ) {
      return [];
    }

    const psychologistFilter = params.psychologistIds?.length
      ? 'AND p.psy_id = ANY($4::int[])'
      : '';
    return this.dataSource.query(
      `WITH availability_window AS (
         SELECT $1::timestamptz AS start_at,
                ($1::timestamptz + ($2 || ' hours')::interval) AS end_at,
                ($1::timestamptz AT TIME ZONE 'America/Bogota') AS local_start,
                (($1::timestamptz + ($2 || ' hours')::interval) AT TIME ZONE 'America/Bogota') AS local_end
       ), active_psychologists AS (
         SELECT
           p.psy_id,
           per.per_name AS psychologist_name,
           p.psy_speciality AS speciality
         FROM psychologist p
         JOIN person per ON per.per_id = p.psy_id
         WHERE per.per_state = 'activo'
           ${psychologistFilter}
       ), window_dates AS (
         SELECT generate_series(
           w.local_start::date,
           w.local_end::date,
           interval '1 day'
         )::date AS slot_date
         FROM availability_window w
       ), availability_blocks AS (
         SELECT
           ap.psy_id,
           ap.psychologist_name,
           ap.speciality,
           b.sch_date AS slot_date,
           (b.sch_date + b.sch_start_time) AS block_start,
           (b.sch_date + b.sch_end_time) AS block_end
         FROM schedule b
         JOIN active_psychologists ap ON ap.psy_id = b.psy_id
         JOIN availability_window w
           ON b.sch_date BETWEEN w.local_start::date AND w.local_end::date
         WHERE b.sch_end_time > b.sch_start_time
         UNION ALL
         SELECT
           ap.psy_id,
           ap.psychologist_name,
           ap.speciality,
           d.slot_date,
           (d.slot_date + r.srb_start_time) AS block_start,
           (d.slot_date + r.srb_end_time) AS block_end
         FROM window_dates d
         JOIN schedule_recurring_blocks r
           ON r.srb_active = true
          AND r.srb_day_of_week = EXTRACT(ISODOW FROM d.slot_date)
          AND r.srb_valid_from <= d.slot_date
          AND (r.srb_valid_until IS NULL OR r.srb_valid_until >= d.slot_date)
          AND r.srb_end_time > r.srb_start_time
         JOIN active_psychologists ap ON ap.psy_id = r.psy_id
       ), candidate_slots AS (
         SELECT
           ab.psy_id,
           ab.psychologist_name,
           ab.speciality,
           ab.slot_date,
           gs.local_start,
           gs.local_start + ($3 || ' minutes')::interval AS local_end,
           (gs.local_start AT TIME ZONE 'America/Bogota') AS start_at,
           ((gs.local_start + ($3 || ' minutes')::interval) AT TIME ZONE 'America/Bogota') AS end_at
         FROM availability_blocks ab
         CROSS JOIN LATERAL generate_series(
           ab.block_start,
           ab.block_end - ($3 || ' minutes')::interval,
           ($3 || ' minutes')::interval
         ) AS gs(local_start)
       ), slots AS (
         SELECT DISTINCT
           cs.psy_id,
           cs.psychologist_name,
           cs.speciality,
           cs.slot_date,
           cs.local_start,
           cs.local_end,
           cs.start_at,
           cs.end_at,
           cs.local_start::time AS start_time,
           cs.local_end::time AS end_time
         FROM candidate_slots cs
         CROSS JOIN availability_window w
         WHERE cs.local_end::date = cs.slot_date
           AND cs.local_end > cs.local_start
           AND cs.start_at >= w.start_at
           AND cs.end_at <= w.end_at
       )
       SELECT s.slot_date AS "date", s.start_time AS "startTime",
         s.end_time AS "endTime",
         s.psy_id AS "psychologistId", s.psychologist_name AS "psychologistName",
         s.speciality AS speciality
       FROM slots s
       WHERE NOT EXISTS (
           SELECT 1 FROM schedule_occupancy o
           WHERE o.psy_id = s.psy_id
             AND o.occ_date = s.slot_date
             AND (o.occ_date + o.occ_start_time) < s.local_end
             AND (o.occ_date + o.occ_end_time) > s.local_start
         )
         AND NOT EXISTS (
           SELECT 1 FROM appointments a
           WHERE a.psy_id = s.psy_id
             AND a.app_state IN ('asignada', 'confirmada')
             AND a.app_date IS NOT NULL
             AND a.app_duration IS NOT NULL
             AND a.app_date < s.end_at
             AND a.app_date + (a.app_duration || ' minutes')::interval > s.start_at
         )
       ORDER BY s.start_at, s.psychologist_name`,
      params.psychologistIds?.length
        ? [params.appointmentStart, params.delayHours, params.duration, params.psychologistIds]
        : [params.appointmentStart, params.delayHours, params.duration],
    );
  }

  /**
   * Checks if a schedule slot is available for the specified psychologist.
   * @param params The parameters for checking availability.
   * @returns A promise that resolves to a boolean indicating if the slot is available.
   */
  async assignAppointmentSlot(params: {
    appId: number;
    secretaryUserId: number;
    psyId: number;
    appDate: Date;
    appDuration: number;
    appType?: 'presencial' | 'virtual';
    allowExtraordinarySlot?: boolean;
  }): Promise<'assigned' | 'slot_taken' | 'not_assignable'> {
    return this.dataSource.transaction(async (manager) => {
      const appointments = await manager.query<
        { app_state: string; psy_id: number | null }[]
      >(
        `SELECT app_state, psy_id
         FROM appointments
         WHERE app_id = $1
         FOR UPDATE`,
        [params.appId],
      );
      const appointment = appointments[0];
        if (!appointment || !['pendiente', 'remitida', 'asignada'].includes(appointment.app_state)) {
          return 'not_assignable';
        }

        const slotRange = toBogotaSlotRange(params.appDate, params.appDuration);
        if (slotRange.crossesMidnight) {
          return 'slot_taken';
        }
        const { dateStr: appDateStr, startTimeStr: appTimeStr } = slotRange;

        await manager.query(
          `SELECT pg_advisory_xact_lock($1, hashtext($2::text))`,
          [params.psyId, appDateStr],
        );

        if (!params.allowExtraordinarySlot) {
          const hasAvailability = await manager.query<{ exists: boolean }[]>(
            `SELECT EXISTS (
             SELECT 1
             FROM schedule
             WHERE psy_id = $1
               AND sch_date = $2::date
               AND ($2::date + $3::time + ($4 || ' minutes')::interval)::date = $2::date
               AND (sch_date + sch_start_time) <= ($2::date + $3::time)
               AND (sch_date + sch_end_time) >= ($2::date + $3::time + ($4 || ' minutes')::interval)
           ) OR EXISTS (
             SELECT 1
             FROM schedule_recurring_blocks
             WHERE psy_id = $1
               AND srb_active = true
               AND srb_day_of_week = EXTRACT(ISODOW FROM $2::date)
               AND srb_valid_from <= $2::date
               AND (srb_valid_until IS NULL OR srb_valid_until >= $2::date)
               AND ($2::date + $3::time + ($4 || ' minutes')::interval)::date = $2::date
               AND ($2::date + srb_start_time) <= ($2::date + $3::time)
               AND ($2::date + srb_end_time) >= ($2::date + $3::time + ($4 || ' minutes')::interval)
           ) AS exists`,
            [params.psyId, appDateStr, appTimeStr, params.appDuration],
          );
          if (!hasAvailability[0]?.exists) return 'slot_taken';
        }

        const occupiedConflict = await manager.query<{ exists: boolean }[]>(
          `SELECT EXISTS (
           SELECT 1 FROM schedule_occupancy
           WHERE psy_id = $1
             AND occ_date = $2::date
             AND app_id IS DISTINCT FROM $5
             AND (occ_date + occ_start_time) < ($2::date + $3::time + ($4 || ' minutes')::interval)
             AND (occ_date + occ_end_time) > ($2::date + $3::time)
         ) AS exists`,
          [params.psyId, appDateStr, appTimeStr, params.appDuration, params.appId],
        );
        if (occupiedConflict[0]?.exists) return 'slot_taken';

        const assignedConflict = await manager.query<{ exists: boolean }[]>(
          `SELECT EXISTS (
           SELECT 1 FROM appointments
           WHERE app_id <> $1
             AND psy_id = $2
             AND app_state IN ('asignada', 'confirmada')
             AND app_date IS NOT NULL
             AND app_duration IS NOT NULL
             AND (app_date AT TIME ZONE 'America/Bogota') < ($3::date + $4::time + ($5 || ' minutes')::interval)
             AND ((app_date + (app_duration || ' minutes')::interval) AT TIME ZONE 'America/Bogota') > ($3::date + $4::time)
         ) AS exists`,
          [params.appId, params.psyId, appDateStr, appTimeStr, params.appDuration],
        );
        if (assignedConflict[0]?.exists) return 'slot_taken';

        await manager.query(
          `UPDATE appointments
         SET app_state = 'asignada', psy_id = $1, sec_id = $2,
             app_date = $3, app_duration = $4,
             app_type = COALESCE($6, app_type)
         WHERE app_id = $5`,
          [
            params.psyId,
            params.secretaryUserId,
            params.appDate,
            params.appDuration,
            params.appId,
            params.appType ?? null,
          ],
        );
        await manager.query(
          `INSERT INTO schedule_occupancy (
           psy_id, app_id, occ_date, occ_start_time, occ_end_time, source_type
         )
         VALUES ($1, $2, $3::date, $4::time,
                 ($3::date + $4::time + ($5 || ' minutes')::interval)::time, 'appointment')
         ON CONFLICT (app_id) DO UPDATE SET
           psy_id = EXCLUDED.psy_id,
           occ_date = EXCLUDED.occ_date,
           occ_start_time = EXCLUDED.occ_start_time,
           occ_end_time = EXCLUDED.occ_end_time,
           source_type = EXCLUDED.source_type`,
          [params.psyId, params.appId, appDateStr, appTimeStr, params.appDuration],
        );
        return 'assigned';
      });
  }

  /**
   * Checks if a psychologist has general availability registered in the system.
   * @param psychologistId The ID of the psychologist to check.
   * @returns A promise resolving to true if the psychologist has availability, false otherwise.
   */
  async checkPsychologistAvailability(psychologistId: number): Promise<boolean> {
    const result = await this.dataSource.query<{ has_availability: boolean }[]>(
      `SELECT EXISTS (
         SELECT 1 FROM schedule
         WHERE psy_id = $1
         LIMIT 1
       ) OR EXISTS (
         SELECT 1 FROM schedule_recurring_blocks
         WHERE psy_id = $1
           AND srb_active = true
           AND (srb_valid_until IS NULL OR srb_valid_until >= (now() AT TIME ZONE 'America/Bogota')::date)
         LIMIT 1
       ) AS has_availability`,
      [psychologistId],
    );
    return result[0]?.has_availability ?? false;
  }

  /**
   * Confirms an appointment with a schedule slot.
   * @param params The parameters for confirming the appointment.
   * @returns A promise that resolves to the confirmation result.
   */
  async confirmWithSchedule(params: {
    appId: number;
    secretaryUserId: number;
    psyId: number;
    appDate: Date;
    appDuration: number;
    allowExtraordinarySlot?: boolean;
  }): Promise<'confirmed' | 'slot_taken'> {
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.query<{ psy_id: number | null; app_state: string }[]>(
        `SELECT psy_id, app_state FROM appointments WHERE app_id = $1 FOR UPDATE`,
        [params.appId],
      );
      const appointment = rows[0];
      if (!appointment || !['pendiente', 'asignada'].includes(appointment.app_state)) {
        return 'slot_taken';
      }
      if (appointment.app_state === 'asignada' && appointment.psy_id !== params.psyId) {
        return 'slot_taken';
      }

      const slotRange = toBogotaSlotRange(params.appDate, params.appDuration);
      if (slotRange.crossesMidnight) {
        return 'slot_taken';
      }
      const { dateStr: appDateStr, startTimeStr: appTimeStr } = slotRange;

      await manager.query(
        `SELECT pg_advisory_xact_lock($1, hashtext($2::text))`,
        [params.psyId, appDateStr],
      );

      const assignedSlot = await manager.query<{
        app_date: Date | null;
        app_duration: number | null;
      }[]>(
        `SELECT app_date, app_duration FROM appointments WHERE app_id = $1`,
        [params.appId],
      );
      const slot = assignedSlot[0];
      if (appointment.app_state === 'asignada' && (
        !slot?.app_date ||
        new Date(slot.app_date).getTime() !== params.appDate.getTime() ||
        slot.app_duration !== params.appDuration
      )) {
        return 'slot_taken';
      }

      if (!params.allowExtraordinarySlot) {
        const hasAvailability = await manager.query<{ exists: boolean }[]>(
          `SELECT EXISTS (
             SELECT 1 FROM schedule
             WHERE psy_id = $1
               AND sch_date = $2::date
               AND ($2::date + $3::time + ($4 || ' minutes')::interval)::date = $2::date
               AND (sch_date + sch_start_time) <= ($2::date + $3::time)
               AND (sch_date + sch_end_time) >= ($2::date + $3::time + ($4 || ' minutes')::interval)
           ) OR EXISTS (
             SELECT 1 FROM schedule_recurring_blocks
             WHERE psy_id = $1
               AND srb_active = true
               AND srb_day_of_week = EXTRACT(ISODOW FROM $2::date)
               AND srb_valid_from <= $2::date
               AND (srb_valid_until IS NULL OR srb_valid_until >= $2::date)
               AND ($2::date + $3::time + ($4 || ' minutes')::interval)::date = $2::date
               AND ($2::date + srb_start_time) <= ($2::date + $3::time)
               AND ($2::date + srb_end_time) >= ($2::date + $3::time + ($4 || ' minutes')::interval)
           ) AS exists`,
          [params.psyId, appDateStr, appTimeStr, params.appDuration],
        );
        if (!hasAvailability[0]?.exists) {
          if (appointment.app_state !== 'asignada') return 'slot_taken';
          const alreadyReserved = await manager.query<{ exists: boolean }[]>(
            `SELECT EXISTS (
               SELECT 1 FROM schedule_occupancy
               WHERE app_id = $1
                 AND psy_id = $2
                 AND occ_date = $3::date
                 AND occ_start_time = $4::time
                 AND occ_end_time = ($3::date + $4::time + ($5 || ' minutes')::interval)::time
             ) AS exists`,
            [params.appId, params.psyId, appDateStr, appTimeStr, params.appDuration],
          );
          if (!alreadyReserved[0]?.exists) return 'slot_taken';
        }
      }

      const occupiedConflict = await manager.query<{ exists: boolean }[]>(
        `SELECT EXISTS (
           SELECT 1 FROM schedule_occupancy
           WHERE psy_id = $1
             AND occ_date = $2::date
             AND app_id IS DISTINCT FROM $5
             AND (occ_date + occ_start_time) < ($2::date + $3::time + ($4 || ' minutes')::interval)
             AND (occ_date + occ_end_time) > ($2::date + $3::time)
         ) AS exists`,
        [params.psyId, appDateStr, appTimeStr, params.appDuration, params.appId],
      );
      if (occupiedConflict[0]?.exists) return 'slot_taken';

      const assignedConflict = await manager.query<{ exists: boolean }[]>(
        `SELECT EXISTS (
           SELECT 1 FROM appointments
           WHERE app_id <> $1
             AND psy_id = $2
             AND app_state IN ('asignada', 'confirmada')
             AND app_date IS NOT NULL
             AND app_duration IS NOT NULL
             AND (app_date AT TIME ZONE 'America/Bogota') < ($3::date + $4::time + ($5 || ' minutes')::interval)
             AND ((app_date + (app_duration || ' minutes')::interval) AT TIME ZONE 'America/Bogota') > ($3::date + $4::time)
         ) AS exists`,
        [params.appId, params.psyId, appDateStr, appTimeStr, params.appDuration],
      );
      if (assignedConflict[0]?.exists) return 'slot_taken';

      await manager.query(
        `UPDATE appointments
         SET app_state = 'confirmada', sec_id = $1, psy_id = $2,
             app_date = $3, app_duration = $4
         WHERE app_id = $5`,
        [params.secretaryUserId, params.psyId, params.appDate, params.appDuration, params.appId],
      );

      await manager.query(
        `INSERT INTO schedule_occupancy (
           psy_id, app_id, occ_date, occ_start_time, occ_end_time, source_type
         )
         VALUES ($1, $2, $3::date, $4::time,
                 ($3::date + $4::time + ($5 || ' minutes')::interval)::time, 'appointment')
         ON CONFLICT (app_id) DO UPDATE SET
           psy_id = EXCLUDED.psy_id,
           occ_date = EXCLUDED.occ_date,
           occ_start_time = EXCLUDED.occ_start_time,
           occ_end_time = EXCLUDED.occ_end_time,
           source_type = EXCLUDED.source_type`,
        [params.psyId, params.appId, appDateStr, appTimeStr, params.appDuration],
      );
      return 'confirmed';
    });
  }
}