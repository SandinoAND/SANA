import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ScheduleService } from '../../src/schedule/schedule.service.js';

function user(overrides: Record<string, unknown> = {}) {
  return {
    userId: 10,
    personId: 10,
    email: 'psy@example.com',
    roles: ['psicologo'],
    auth0Subject: 'auth0|psy-10',
    state: 'activo',
    ...overrides,
  };
}

function setup() {
  const repository = {
    findBlocks: vi.fn().mockResolvedValue([]),
    findCalendar: vi.fn().mockResolvedValue({ availability: [], occupancy: [] }),
    hasOverlap: vi.fn().mockResolvedValue(false),
    createBlock: vi.fn().mockResolvedValue({ id: 1 }),
    deleteBlock: vi.fn().mockResolvedValue('deleted'),
    findRecurringBlocks: vi.fn().mockResolvedValue([]),
    createRecurringBlocks: vi.fn().mockResolvedValue([{ id: 2 }]),
    deleteRecurringBlock: vi.fn().mockResolvedValue('deleted'),
    findAvailability: vi.fn().mockResolvedValue([]),
    assignAppointmentSlot: vi.fn().mockResolvedValue('assigned'),
  };
  const policyService = {
    hasPsychologistAcceptedScheduleTerms: vi.fn().mockResolvedValue(true),
  };
  return { service: new ScheduleService(repository as never, policyService as never), repository, policyService };
}

describe('ScheduleService', () => {
  it('lists and creates blocks for the authenticated psychologist', async () => {
    const { service, repository, policyService } = setup();
    const psychologist = user();

    await service.findMyBlocks(psychologist as never);
    await service.createMyBlock(psychologist as never, {
      date: '2026-10-15',
      startTime: '09:00',
      endTime: '12:00',
    });

    expect(repository.findBlocks).toHaveBeenCalledWith(10);
    expect(policyService.hasPsychologistAcceptedScheduleTerms).toHaveBeenCalledWith(10);
    expect(repository.createBlock).toHaveBeenCalledWith({
      psychologistId: 10,
      date: '2026-10-15',
      startTime: '09:00',
      endTime: '12:00',
    });
  });

  it('lists schedule blocks for the requested psychologist', async () => {
    const { service, repository } = setup();
    const blocks = [{ id: 5, date: '2026-10-15' }];
    repository.findBlocks.mockResolvedValue(blocks);

    await expect(service.findPsychologistBlocks(5)).resolves.toBe(blocks);
    expect(repository.findBlocks).toHaveBeenCalledWith(5);
  });

  it('rejects a non-positive psychologist ID when listing their blocks', async () => {
    const { service, repository } = setup();

    await expect(service.findPsychologistBlocks(0)).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'INVALID_PSYCHOLOGIST_ID' }),
    });
    expect(repository.findBlocks).not.toHaveBeenCalled();
  });

  it('returns availability and occupancy together for the requested psychologist calendar', async () => {
    const { service, repository } = setup();
    const recurring = [{
      id: 12,
      dayOfWeek: 2,
      startTime: '09:00:00',
      endTime: '12:00:00',
      validFrom: '2026-10-01',
      validUntil: null,
      active: true,
    }];
    const calendar = {
      availability: [{ id: 3, date: '2026-10-15', startTime: '09:00:00', endTime: '12:00:00' }],
      occupancy: [{
        id: 8,
        date: '2026-10-15',
        startTime: '10:00:00',
        endTime: '11:00:00',
        sourceType: 'appointment',
        appointmentId: 42,
      }],
      recurring,
    };
    repository.findCalendar.mockResolvedValue(calendar);

    await expect(service.findPsychologistCalendar(5)).resolves.toBe(calendar);
    expect(repository.findCalendar).toHaveBeenCalledWith(5);
    expect(calendar.recurring).toEqual(recurring);
  });

  it('rejects an invalid psychologist ID when requesting their calendar', async () => {
    const { service, repository } = setup();

    await expect(service.findPsychologistCalendar(-1)).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'INVALID_PSYCHOLOGIST_ID' }),
    });
    expect(repository.findCalendar).not.toHaveBeenCalled();
  });

  it('rejects non-psychologists', async () => {
    const { service, repository } = setup();

    await expect(
      service.findMyBlocks(user({ roles: ['secretario'] }) as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.findBlocks).not.toHaveBeenCalled();
  });

  it('rejects an invalid time range', async () => {
    const { service, repository, policyService } = setup();

    await expect(
      service.createMyBlock(user() as never, {
        date: '2026-10-15',
        startTime: '12:00',
        endTime: '09:00',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(policyService.hasPsychologistAcceptedScheduleTerms).not.toHaveBeenCalled();
    expect(repository.hasOverlap).not.toHaveBeenCalled();
  });

  it('rejects an overlapping block', async () => {
    const { service, repository } = setup();
    repository.hasOverlap.mockResolvedValue(true);

    await expect(
      service.createMyBlock(user() as never, {
        date: '2026-10-15',
        startTime: '09:00',
        endTime: '12:00',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.createBlock).not.toHaveBeenCalled();
  });

  it('reports a missing or appointment-owned block on delete', async () => {
    const { service, repository } = setup();
    repository.deleteBlock.mockResolvedValue('not_found');

    await expect(
      service.deleteMyBlock(user() as never, 20),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.deleteBlock).toHaveBeenCalledWith(10, 20);
  });

  it('rejects deleting a block that overlaps an assigned appointment', async () => {
    const { service, repository } = setup();
    repository.deleteBlock.mockResolvedValue('occupied');

    await expect(
      service.deleteMyBlock(user() as never, 20),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error: 'SCHEDULE_BLOCK_HAS_APPOINTMENT',
      }),
    });
  });

  it('rejects deleting a recurring rule that overlaps an assigned appointment', async () => {
    const { service, repository } = setup();
    repository.deleteRecurringBlock.mockResolvedValue('occupied');

    await expect(
      service.deleteMyRecurringBlock(user() as never, 21),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        error: 'RECURRING_SCHEDULE_BLOCK_HAS_APPOINTMENT',
      }),
    });
  });

  it.each([['01:00', '02:00'], ['05:59:59', '08:00'], ['21:00', '22:00:01'], ['23:00','00:00']])(
    'rejects out-of-hours availability %s to %s for both editors',
    async (startTime, endTime) => {
      const { service, repository } = setup();
      const period = { startTime, endTime };
      await expect(service.createMyBlock(user() as never, {
        ...period, date: '2030-01-01',
      })).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.createWeeklySchedule(user() as never, {
        ...period, validFrom: '2030-01-01', daysOfWeek: [1, 5],
      })).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.createBlock).not.toHaveBeenCalled();
      expect(repository.createRecurringBlocks).not.toHaveBeenCalled();
    },
  );

  it('accepts both endpoints and submits the weekdays as one batch', async () => {
    const { service, repository } = setup();
    const period = { startTime: '06:00', endTime: '22:00:00' };
    await service.createMyBlock(user() as never, { ...period, date: '2030-01-01' });
    const dto = { ...period, daysOfWeek: [1,2,3,4,5], validFrom: '2030-01-01', validUntil: '2030-01-31' };
    await service.createWeeklySchedule(user() as never, dto);
    expect(repository.createRecurringBlocks).toHaveBeenCalledExactlyOnceWith({ ...dto, psychologistId: 10 });
  });

  it('requires the period to include each selected weekday, counting the final day', async () => {
    const { service, repository } = setup();
    const dto = { daysOfWeek: [1, 7], validFrom: '2099-01-05', startTime: '08:00', endTime: '09:00' };
    await expect(service.createWeeklySchedule(user() as never, { ...dto, validUntil: '2099-01-10' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(repository.createRecurringBlocks).not.toHaveBeenCalled();
    await service.createWeeklySchedule(user() as never, { ...dto, validUntil: '2099-01-11' });
    expect(repository.createRecurringBlocks).toHaveBeenCalledOnce();
  });

  it('creates a weekly recurring block', async () => {
    const { service, repository, policyService } = setup();

    await service.createMyRecurringBlock(user() as never, {
      dayOfWeek: 2,
      startTime: '08:00',
      endTime: '12:00',
      validFrom: '2026-10-01',
      validUntil: '2026-12-31',
    });

    expect(policyService.hasPsychologistAcceptedScheduleTerms).toHaveBeenCalledWith(10);
    expect(repository.createRecurringBlocks).toHaveBeenCalledWith({
      psychologistId: 10,
      daysOfWeek: [2],
      startTime: '08:00',
      endTime: '12:00',
      validFrom: '2026-10-01',
      validUntil: '2026-12-31',
    });
  });

  it('rejects an invalid recurring validity range', async () => {
    const { service, repository, policyService } = setup();

    await expect(
      service.createMyRecurringBlock(user() as never, {
        dayOfWeek: 2,
        startTime: '08:00',
        endTime: '12:00',
        validFrom: '2026-12-31',
        validUntil: '2026-10-01',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(policyService.hasPsychologistAcceptedScheduleTerms).not.toHaveBeenCalled();
    expect(repository.createRecurringBlocks).not.toHaveBeenCalled();
  });

  it('rejects overlapping recurring rules', async () => {
    const { service, repository } = setup();
    repository.createRecurringBlocks.mockResolvedValue(null);

    await expect(
      service.createMyRecurringBlock(user() as never, {
        dayOfWeek: 2,
        startTime: '08:00',
        endTime: '12:00',
        validFrom: '2026-10-01',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.createRecurringBlocks).toHaveBeenCalledOnce();
  });

  it('groups the secretary availability query by slot and psychologist', async () => {
    const { service, repository } = setup();
    repository.findAvailability.mockResolvedValue([
      {
        date: '2026-10-06',
        startTime: '09:00:00',
        endTime: '10:00:00',
        psychologistId: 10,
        psychologistName: 'Ana',
        speciality: 'Infantil',
      },
      {
        date: '2026-10-06',
        startTime: '09:00:00',
        endTime: '10:00:00',
        psychologistId: 11,
        psychologistName: 'Luis',
        speciality: 'General',
      },
    ]);

    await expect(
      service.findAvailability({
        appointmentStart: '2026-10-06T09:00:00.000Z',
        duration: 60,
        delayHours: 2,
      }),
    ).resolves.toEqual([
      {
        date: '2026-10-06',
        startTime: '09:00:00',
        endTime: '10:00:00',
        psychologists: [
          { id: 10, name: 'Ana', speciality: 'Infantil' },
          { id: 11, name: 'Luis', speciality: 'General' },
        ],
      },
    ]);
  });

  it('returns summarized slots without psychologist info for public availability', async () => {
    const { service, repository } = setup();
    repository.findAvailability.mockResolvedValue([
      {
        date: '2026-10-06',
        startTime: '09:00:00',
        endTime: '10:00:00',
        psychologistId: 10,
        psychologistName: 'Ana',
        speciality: 'Infantil',
      },
      {
        date: '2026-10-06',
        startTime: '09:00:00',
        endTime: '10:00:00',
        psychologistId: 11,
        psychologistName: 'Luis',
        speciality: 'General',
      },
      {
        date: '2026-10-06',
        startTime: '10:00:00',
        endTime: '11:00:00',
        psychologistId: 10,
        psychologistName: 'Ana',
        speciality: 'Infantil',
      },
    ]);

    const result = await service.findPublicAvailability({
      appointmentStart: '2026-10-06T09:00:00.000Z',
      duration: 60,
      delayHours: 24,
    });

    expect(result).toEqual([
      {
        date: '2026-10-06',
        startTime: '09:00:00',
        endTime: '10:00:00',
      },
      {
        date: '2026-10-06',
        startTime: '10:00:00',
        endTime: '11:00:00',
      },
    ]);
  });

  it('delegates assignment and occupancy persistence to one repository transaction', async () => {
    const { service, repository } = setup();
    const result = await service.assignAppointmentSlot({
      appId: 25,
      secretaryUserId: 99,
      psychologistId: 10,
      appDate: new Date('2026-10-15T09:00:00.000Z'),
      duration: 60,
    });

    expect(result).toBe('assigned');
    expect(repository.assignAppointmentSlot).toHaveBeenCalledWith({
      appId: 25,
      secretaryUserId: 99,
      psyId: 10,
      appDate: new Date('2026-10-15T09:00:00.000Z'),
      appDuration: 60,
    });
  });

  it('returns the repository conflict result without creating an occupancy separately', async () => {
    const { service, repository } = setup();
    repository.assignAppointmentSlot.mockResolvedValue('slot_taken');

    const result = await service.assignAppointmentSlot({
      appId: 25,
      secretaryUserId: 99,
      psychologistId: 10,
      appDate: new Date('2026-10-15T09:00:00.000Z'),
      duration: 60,
    });

    expect(result).toBe('slot_taken');
  });

  it('defensively discards wrapped midnight slots (23:00-00:00) in secretary and public availability', async () => {
    const { service, repository } = setup();
    repository.findAvailability.mockResolvedValue([
      {
        date: '2026-10-06',
        startTime: '09:00:00',
        endTime: '10:00:00',
        psychologistId: 10,
        psychologistName: 'Ana',
        speciality: 'Infantil',
      },
      {
        date: '2026-10-06',
        startTime: '23:00:00',
        endTime: '00:00:00',
        psychologistId: 10,
        psychologistName: 'Ana',
        speciality: 'Infantil',
      },
    ]);

    const secretarySlots = await service.findAvailability({
      appointmentStart: '2026-10-06T05:00:00.000Z',
      duration: 60,
      delayHours: 24,
      psychologistIds: '10',
    });
    expect(secretarySlots).toEqual([
      {
        date: '2026-10-06',
        startTime: '09:00:00',
        endTime: '10:00:00',
        psychologists: [{ id: 10, name: 'Ana', speciality: 'Infantil' }],
      },
    ]);

    const publicSlots = await service.findPublicAvailability({
      appointmentStart: '2026-10-06T05:00:00.000Z',
      duration: 60,
      delayHours: 24,
    });
    expect(publicSlots).toEqual([
      {
        date: '2026-10-06',
        startTime: '09:00:00',
        endTime: '10:00:00',
      },
    ]);
  });

  it('rejects equal block times even when one omits seconds (09:00 vs 09:00:00)', async () => {
    const { service, repository } = setup();

    await expect(
      service.createMyBlock(user() as never, {
        date: '2026-10-15',
        startTime: '09:00',
        endTime: '09:00:00',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.createMyRecurringBlock(user() as never, {
        dayOfWeek: 2,
        startTime: '09:00',
        endTime: '09:00:00',
        validFrom: '2026-10-01',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(repository.createBlock).not.toHaveBeenCalled();
    expect(repository.createRecurringBlocks).not.toHaveBeenCalled();
  });

  it('defaults availability duration to 40 minutes when omitted in public and secretary queries', async () => {
    const { service, repository } = setup();

    await service.findPublicAvailability({
      appointmentStart: '2026-10-06T05:00:00.000Z',
      delayHours: 24,
    });
    expect(repository.findAvailability).toHaveBeenNthCalledWith(1, {
      appointmentStart: '2026-10-06T05:00:00.000Z',
      delayHours: 24,
      duration: 40,
    });

    await service.findAvailability({
      appointmentStart: '2026-10-06T05:00:00.000Z',
      delayHours: 24,
    });
    expect(repository.findAvailability).toHaveBeenNthCalledWith(2, {
      appointmentStart: '2026-10-06T05:00:00.000Z',
      delayHours: 24,
      duration: 40,
      psychologistIds: undefined,
    });
  });
});
