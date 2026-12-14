import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.interface.js';
import { ScheduleRepository } from './schedule.repository.js';
import { PolicyService } from '../policy/policy.service.js';
import type { CreateScheduleBlockDto } from './dto/create-schedule-block.dto.js';
import type { ScheduleBlockResponse } from './dto/schedule-block-response.dto.js';
import type { CreateRecurringScheduleBlockDto, CreateWeeklyScheduleDto } from './dto/create-recurring-schedule-block.dto.js';
import type { RecurringScheduleBlockResponse } from './dto/recurring-schedule-block-response.dto.js';
import type { ScheduleAvailabilityQueryDto } from './dto/schedule-availability-query.dto.js';
import type { ScheduleAvailabilitySlot } from './dto/schedule-availability-response.dto.js';
import type { ScheduleCalendarResponse } from './dto/schedule-calendar-response.dto.js';
import type { PublicScheduleAvailabilityQueryDto } from './dto/public-schedule-availability-query.dto.js';
import type { PublicScheduleSlotDto } from './dto/public-schedule-availability-response.dto.js';
import { APPOINTMENT_DURATION_MINUTES } from '../appointments/appointments.constants.js';

/**
 * Service for managing schedule blocks and recurring schedule blocks for psychologists.
 */
@Injectable()
export class ScheduleService {
  constructor(
    private readonly repository: ScheduleRepository,
    private readonly policyService: PolicyService,
  ) { }

  /**
   * Finds all schedule blocks for the specified psychologist.
   * @param user The authenticated user.
   * @returns A promise that resolves to the list of schedule blocks.
   */
  async findMyBlocks(user: AuthenticatedUser): Promise<ScheduleBlockResponse[]> {
    this.ensurePsychologist(user);
    return this.repository.findBlocks(user.personId);
  }

  /**
   * Finds all schedule blocks for a psychologist selected by a secretary.
   * @param psychologistId The ID of the psychologist.
   * @returns A promise that resolves to the list of schedule blocks.
   */
  async findPsychologistBlocks(
    psychologistId: number,
  ): Promise<ScheduleBlockResponse[]> {
    this.validatePsychologistId(psychologistId);
    return this.repository.findBlocks(psychologistId);
  }

  /**
   * Finds availability and occupied intervals for a psychologist's calendar.
   * @param psychologistId The ID of the psychologist.
   * @returns The calendar split into availability and occupancy.
   */
  async findPsychologistCalendar(
    psychologistId: number,
  ): Promise<ScheduleCalendarResponse> {
    this.validatePsychologistId(psychologistId);
    return this.repository.findCalendar(psychologistId);
  }

  /**
   * Creates a new schedule block for the specified psychologist.
   * @param user The authenticated user.
   * @param dto The data for creating the schedule block.
   * @returns A promise that resolves to the created schedule block.
   */
  async createMyBlock(
    user: AuthenticatedUser,
    dto: CreateScheduleBlockDto,
  ): Promise<ScheduleBlockResponse> {
    this.ensurePsychologist(user);

    this.validateTimeRange(dto.startTime, dto.endTime);

    // Verifica si el psicólogo ha aceptado los términos de uso de agenda
    const hasAccepted = await this.policyService.hasPsychologistAcceptedScheduleTerms(user.personId);
    if (!hasAccepted) {
      throw new BadRequestException({
        error: 'SCHEDULE_TERMS_NOT_ACCEPTED',
        message: 'Debe aceptar los términos de uso de agenda antes de crear bloques de horario',
      });
    }

    if (await this.repository.hasOverlap(user.personId, dto.date, dto.startTime, dto.endTime)) {
      throw new ConflictException({
        error: 'SCHEDULE_BLOCK_OVERLAP',
        message: 'La franja se cruza con otro bloqueo o una cita existente',
      });
    }

    return this.repository.createBlock({
      psychologistId: user.personId,
      date: dto.date,
      startTime: dto.startTime,
      endTime: dto.endTime,
    });
  }

  /**
   * Deletes a schedule block for the specified psychologist.
   * @param user The authenticated user.
   * @param blockId The ID of the schedule block to delete.
   */
  async deleteMyBlock(user: AuthenticatedUser, blockId: number): Promise<void> {
    this.ensurePsychologist(user);
    const result = await this.repository.deleteBlock(user.personId, blockId);
    if (result === 'occupied') {
      throw new ConflictException({
        error: 'SCHEDULE_BLOCK_HAS_APPOINTMENT',
        message: 'No se puede borrar el bloque porque contiene una cita asignada o confirmada',
      });
    }
    if (result === 'not_found') {
      throw new NotFoundException('El bloqueo no existe, no pertenece al psicólogo o ya está ocupado por una cita');
    }
  }

  /**
   * Finds all recurring schedule blocks for the specified psychologist.
   * @param user The authenticated user.
   * @returns A promise that resolves to the list of recurring schedule blocks.
   */
  async findMyRecurringBlocks(
    user: AuthenticatedUser,
  ): Promise<RecurringScheduleBlockResponse[]> {
    this.ensurePsychologist(user);
    return this.repository.findRecurringBlocks(user.personId);
  }

  /**
   * Creates a new recurring schedule block for the specified psychologist.
   * @param user The authenticated user.
   * @param dto The data for creating the recurring schedule block.
   * @returns A promise that resolves to the created recurring schedule block.
   */
  async createMyRecurringBlock(
    user: AuthenticatedUser,
    dto: CreateRecurringScheduleBlockDto,
  ): Promise<RecurringScheduleBlockResponse> {
    const { dayOfWeek, ...period } = dto;
    const [block] = await this.createWeeklySchedule(user, { ...period, daysOfWeek: [dayOfWeek] });
    return block;
  }

  /** Validates the common period before writing any of the selected weekdays. */
  async createWeeklySchedule(
    user: AuthenticatedUser,
    dto: CreateWeeklyScheduleDto,
  ): Promise<RecurringScheduleBlockResponse[]> {
    this.ensurePsychologist(user);

    this.validateTimeRange(dto.startTime, dto.endTime);
    if (dto.validUntil && dto.validUntil < dto.validFrom) {
      throw new BadRequestException({
        error: 'INVALID_VALIDITY_RANGE',
        message: 'La fecha final debe ser igual o posterior a la fecha inicial',
      });
    }

    if (dto.validUntil) {
      // Calendar dates are ISO dates without time. Use UTC for weekday arithmetic only.
      const start = new Date(dto.validFrom);
      const span = (Date.parse(dto.validUntil) - start.getTime()) / 86_400_000;
      if (dto.daysOfWeek.some((day) => (day - start.getUTCDay() + 7) % 7 > span)) {
        throw new BadRequestException({
          error: 'INVALID_VALIDITY_RANGE',
          message: 'Amplía la fecha final para incluir todos los días seleccionados.',
        });
      }
    }

    // Verifica si el psicólogo ha aceptado los términos de uso de agenda
    const hasAccepted = await this.policyService.hasPsychologistAcceptedScheduleTerms(user.personId);
    if (!hasAccepted) {
      throw new BadRequestException({
        error: 'SCHEDULE_TERMS_NOT_ACCEPTED',
        message: 'Debe aceptar los términos de uso de agenda antes de crear bloques de horario recurrentes',
      });
    }

    const blocks = await this.repository.createRecurringBlocks({
      ...dto,
      psychologistId: user.personId,
    });
    if (!blocks) {
      throw new ConflictException({
        error: 'RECURRING_SCHEDULE_BLOCK_OVERLAP',
        message: 'Hay un cruce con otra regla semanal. No se guardó ningún día.',
      });
    }
    return blocks;
  }

  /**
   * Deletes a recurring schedule block for the specified psychologist.
   * @param user The authenticated user.
   * @param blockId The ID of the schedule block to delete.
   */
  async deleteMyRecurringBlock(
    user: AuthenticatedUser,
    blockId: number,
  ): Promise<void> {
    this.ensurePsychologist(user);
    const result = await this.repository.deleteRecurringBlock(user.personId, blockId);
    if (result === 'occupied') {
      throw new ConflictException({
        error: 'RECURRING_SCHEDULE_BLOCK_HAS_APPOINTMENT',
        message: 'No se puede borrar la regla porque tiene una cita asignada o confirmada',
      });
    }
    if (result === 'not_found') {
      throw new NotFoundException('La regla recurrente no existe o no pertenece al psicólogo');
    }
  }

  /**
   * Finds available time slots for scheduling appointments.
   * @param query The query parameters for finding availability.
   * @returns A promise resolving to the available time slots.
   */
  async findAvailability(
    query: ScheduleAvailabilityQueryDto,
  ): Promise<ScheduleAvailabilitySlot[]> {
    const psychologistIds = query.psychologistIds
      ?.split(',')
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isInteger(value) && value > 0);
    const rows = await this.repository.findAvailability({
      appointmentStart: query.appointmentStart,
      delayHours: query.delayHours,
      duration: query.duration ?? APPOINTMENT_DURATION_MINUTES,
      psychologistIds,
    });
    const slots = new Map<string, ScheduleAvailabilitySlot>();
    for (const row of rows) {
      if (!this.isValidAvailabilityRange(row.startTime, row.endTime)) {
        continue;
      }
      const key = `${row.date}|${row.startTime}|${row.endTime}`;
      const slot = slots.get(key) ?? {
        date: row.date,
        startTime: row.startTime,
        endTime: row.endTime,
        psychologists: [],
      };
      slot.psychologists.push({
        id: row.psychologistId,
        name: row.psychologistName,
        speciality: row.speciality,
      });
      slots.set(key, slot);
    }
    return [...slots.values()];
  }

  /**
   * Finds summarized available time slots for consultants, without any psychologist information.
   * @param query The query parameters for finding availability.
   * @returns A promise resolving to the list of available summarized slots.
   */
  async findPublicAvailability(
    query: PublicScheduleAvailabilityQueryDto,
  ): Promise<PublicScheduleSlotDto[]> {
    const appointmentStart = query.appointmentStart ?? new Date().toISOString();
    const duration = query.duration ?? APPOINTMENT_DURATION_MINUTES;
    const delayHours = query.delayHours ?? 24;

    const rows = await this.repository.findAvailability({
      appointmentStart,
      delayHours,
      duration,
    });

    const uniqueSlots = new Map<string, PublicScheduleSlotDto>();
    for (const row of rows) {
      if (!this.isValidAvailabilityRange(row.startTime, row.endTime)) {
        continue;
      }
      const key = `${row.date}|${row.startTime}|${row.endTime}`;
      if (!uniqueSlots.has(key)) {
        uniqueSlots.set(key, {
          date: row.date,
          startTime: row.startTime,
          endTime: row.endTime,
        });
      }
    }
    return [...uniqueSlots.values()];
  }

  /**
   * Confirms an appointment slot for the specified parameters.
   * @param params The parameters for confirming the appointment slot.
   * @returns A promise resolving to a boolean indicating whether the appointment was confirmed.
   */
  async confirmAppointmentSlot(params: {
    appId: number;
    secretaryUserId: number;
    psyId: number;
    appDate: Date;
    appDuration: number;
    allowExtraordinarySlot?: boolean;
  }): Promise<boolean> {
    return (await this.repository.confirmWithSchedule(params)) === 'confirmed';
  }

  /**
   * Checks if a schedule slot is available for the specified psychologist.
   * @param params The parameters for checking availability.
   * @returns A promise that resolves to a boolean indicating if the slot is available.
   */
  async assignAppointmentSlot(params: {
    appId: number;
    secretaryUserId: number;
    psychologistId: number;
    appDate: Date;
    duration: number;
    appType?: 'presencial' | 'virtual';
    allowExtraordinarySlot?: boolean;
  }): Promise<'assigned' | 'slot_taken' | 'not_assignable'> {
    const result = await this.repository.assignAppointmentSlot({
      appId: params.appId,
      secretaryUserId: params.secretaryUserId,
      psyId: params.psychologistId,
      appDate: params.appDate,
      appDuration: params.duration,
      appType: params.appType,
      ...(params.allowExtraordinarySlot ? { allowExtraordinarySlot: true } : {}),
    });

    return result;
  }

  /**
   * Checks if a psychologist has general availability registered in the system.
   * @param psychologistId The ID of the psychologist to check.
   * @returns A promise resolving to true if the psychologist has availability, false otherwise.
   */
  async checkPsychologistAvailability(psychologistId: number): Promise<boolean> {
    return this.repository.checkPsychologistAvailability(psychologistId);
  }

  /**
   * Ensures that the authenticated user is a psychologist.
   * @param user The authenticated user.
   */
  private ensurePsychologist(user: AuthenticatedUser): void {
    if (!user.roles.includes('psicologo')) {
      throw new BadRequestException({
        error: 'PSYCHOLOGIST_REQUIRED',
        message: 'Solo un psicólogo puede gestionar su propio schedule',
      });
    }
  }

  private validatePsychologistId(psychologistId: number): void {
    if (!Number.isInteger(psychologistId) || psychologistId <= 0) {
      throw new BadRequestException({
        error: 'INVALID_PSYCHOLOGIST_ID',
        message: 'El ID del psicólogo debe ser un entero positivo',
      });
    }
  }

  private normalizeTime(value: string): string {
    return value.length === 5 ? `${value}:00` : value.slice(0, 8);
  }

  private isValidAvailabilityRange(startTime: string, endTime: string): boolean {
    const start = this.normalizeTime(startTime);
    const end = this.normalizeTime(endTime);
    return start >= '06:00:00' && end <= '22:00:00' && start < end;
  }

  private validateTimeRange(startTime: string, endTime: string): void {
    if (!this.isValidAvailabilityRange(startTime, endTime)) {
      throw new BadRequestException({
        error: 'INVALID_TIME_RANGE',
        message: 'Elige un horario entre las 06:00 y las 22:00, con inicio anterior al fin.',
      });
    }
  }
}