import { describe, expect, it, vi } from 'vitest';
import {
  ScheduleRepository,
  toBogotaSlotRange,
} from '../../src/schedule/schedule.repository.js';

describe('toBogotaSlotRange', () => {
  it('computes same-day local bounds for normal daytime and late-evening slots', () => {
    expect(toBogotaSlotRange(new Date('2026-10-06T14:00:00.000Z'), 60)).toEqual({
      dateStr: '2026-10-06',
      startTimeStr: '09:00:00',
      endDateStr: '2026-10-06',
      endTimeStr: '10:00:00',
      crossesMidnight: false,
    });

    expect(toBogotaSlotRange(new Date('2026-10-07T03:00:00.000Z'), 60)).toEqual({
      dateStr: '2026-10-06',
      startTimeStr: '22:00:00',
      endDateStr: '2026-10-06',
      endTimeStr: '23:00:00',
      crossesMidnight: false,
    });

    expect(toBogotaSlotRange(new Date('2026-10-07T04:00:00.000Z'), 30)).toEqual({
      dateStr: '2026-10-06',
      startTimeStr: '23:00:00',
      endDateStr: '2026-10-06',
      endTimeStr: '23:30:00',
      crossesMidnight: false,
    });
    expect(toBogotaSlotRange(new Date('2026-10-07T04:00:00.000Z'), 40)).toEqual({
      dateStr: '2026-10-06',
      startTimeStr: '23:00:00',
      endDateStr: '2026-10-06',
      endTimeStr: '23:40:00',
      crossesMidnight: false,
    });
  });

  it('flags slots ending at midnight or crossing into the next local day', () => {
    // 23:20 -> 00:00 America/Bogota (40 min)
    expect(toBogotaSlotRange(new Date('2026-10-07T04:20:00.000Z'), 40)).toMatchObject({
      dateStr: '2026-10-06',
      startTimeStr: '23:20:00',
      endDateStr: '2026-10-07',
      endTimeStr: '00:00:00',
      crossesMidnight: true,
    });

    // 23:00 -> 00:00 America/Bogota (60 min)
    expect(toBogotaSlotRange(new Date('2026-10-07T04:00:00.000Z'), 60)).toMatchObject({
      dateStr: '2026-10-06',
      startTimeStr: '23:00:00',
      endDateStr: '2026-10-07',
      endTimeStr: '00:00:00',
      crossesMidnight: true,
    });

    // 23:30 -> 00:30 America/Bogota
    expect(toBogotaSlotRange(new Date('2026-10-07T04:30:00.000Z'), 60)).toMatchObject({
      crossesMidnight: true,
    });

    // 22:00 -> 00:00 America/Bogota (120 min)
    expect(toBogotaSlotRange(new Date('2026-10-07T03:00:00.000Z'), 120)).toMatchObject({
      crossesMidnight: true,
    });

    // Non-positive duration or invalid date
    expect(toBogotaSlotRange(new Date('2026-10-06T14:00:00.000Z'), 0).crossesMidnight).toBe(true);
    expect(toBogotaSlotRange(new Date('invalid'), 60).crossesMidnight).toBe(true);
  });
});

describe('ScheduleRepository.confirmWithSchedule', () => {
  it('confirms a pending request and upserts its occupancy in one transaction', async () => {
    const manager = { query: vi.fn() };
    const dataSource = { query: vi.fn(), transaction: vi.fn() };
    manager.query
      .mockResolvedValueOnce([{ psy_id: null, app_state: 'pendiente' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ exists: true }])
      .mockResolvedValueOnce([{ exists: false }])
      .mockResolvedValueOnce([{ exists: false }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    dataSource.transaction.mockImplementation(async (callback) => callback(manager));

    const repository = new ScheduleRepository(dataSource as never);
    await expect(
      repository.confirmWithSchedule({
        appId: 42,
        secretaryUserId: 3,
        psyId: 8,
        appDate: new Date('2026-10-06T14:00:00.000Z'),
        appDuration: 60,
      }),
    ).resolves.toBe('confirmed');

    expect(dataSource.transaction).toHaveBeenCalledOnce();
    expect(manager.query).toHaveBeenCalledTimes(8);
    expect(manager.query.mock.calls[3][0]).toContain(
      "($2::date + $3::time + ($4 || ' minutes')::interval)::date = $2::date",
    );
    expect(manager.query.mock.calls[3][0]).not.toContain(
      "($3::time + ($4 || ' minutes')::interval)::time",
    );
    expect(manager.query.mock.calls[4][0]).toContain('app_id IS DISTINCT FROM $5');
    expect(manager.query.mock.calls[4][1]).toEqual([
      8,
      '2026-10-06',
      '09:00:00',
      60,
      42,
    ]);
    expect(manager.query.mock.calls[6][0]).toContain("app_state = 'confirmada'");
    expect(manager.query.mock.calls[7][0]).toContain('ON CONFLICT (app_id) DO UPDATE');
  });

  it('rejects a 23:00-00:00 Bogota slot before checking availability or inserting occupancy', async () => {
    const manager = { query: vi.fn() };
    const dataSource = { query: vi.fn(), transaction: vi.fn() };
    manager.query.mockResolvedValueOnce([{ psy_id: null, app_state: 'pendiente' }]);
    dataSource.transaction.mockImplementation(async (callback) => callback(manager));

    const repository = new ScheduleRepository(dataSource as never);
    await expect(
      repository.confirmWithSchedule({
        appId: 42,
        secretaryUserId: 3,
        psyId: 8,
        appDate: new Date('2026-10-07T04:00:00.000Z'), // 23:00 Bogota
        appDuration: 60,
      }),
    ).resolves.toBe('slot_taken');

    expect(manager.query).toHaveBeenCalledOnce();
  });
});

describe('ScheduleRepository.assignAppointmentSlot', () => {
  it('rejects slots crossing Bogota midnight (23:00-00:00 and 22:00-00:00) with slot_taken', async () => {
    const manager = { query: vi.fn() };
    const dataSource = { query: vi.fn(), transaction: vi.fn() };
    manager.query.mockResolvedValue([{ app_state: 'remitida', psy_id: 8 }]);
    dataSource.transaction.mockImplementation(async (callback) => callback(manager));

    const repository = new ScheduleRepository(dataSource as never);

    await expect(
      repository.assignAppointmentSlot({
        appId: 50,
        secretaryUserId: 3,
        psyId: 8,
        appDate: new Date('2026-10-07T04:00:00.000Z'), // 23:00-00:00 Bogota
        appDuration: 60,
      }),
    ).resolves.toBe('slot_taken');

    await expect(
      repository.assignAppointmentSlot({
        appId: 50,
        secretaryUserId: 3,
        psyId: 8,
        appDate: new Date('2026-10-07T03:00:00.000Z'), // 22:00-00:00 Bogota
        appDuration: 120,
      }),
    ).resolves.toBe('slot_taken');

    expect(manager.query).toHaveBeenCalledTimes(2);
  });

  it('uses timestamp-based availability and conflict checks without ::time wraparound', async () => {
    const manager = { query: vi.fn() };
    const dataSource = { query: vi.fn(), transaction: vi.fn() };
    manager.query
      .mockResolvedValueOnce([{ app_state: 'remitida', psy_id: 8 }])
      .mockResolvedValueOnce([]) // advisory lock
      .mockResolvedValueOnce([{ exists: true }]) // hasAvailability
      .mockResolvedValueOnce([{ exists: false }]) // occupiedConflict
      .mockResolvedValueOnce([{ exists: false }]) // assignedConflict
      .mockResolvedValueOnce([]) // update appointment
      .mockResolvedValueOnce([]); // upsert schedule_occupancy
    dataSource.transaction.mockImplementation(async (callback) => callback(manager));

    const repository = new ScheduleRepository(dataSource as never);
    await expect(
      repository.assignAppointmentSlot({
        appId: 50,
        secretaryUserId: 3,
        psyId: 8,
        appDate: new Date('2026-10-07T03:00:00.000Z'), // 22:00-23:00 Bogota
        appDuration: 60,
      }),
    ).resolves.toBe('assigned');

    const availabilitySql = manager.query.mock.calls[2][0] as string;
    const occupancySql = manager.query.mock.calls[3][0] as string;
    const appointmentsSql = manager.query.mock.calls[4][0] as string;

    expect(availabilitySql).toContain('(sch_date + sch_end_time) >= ($2::date + $3::time + ($4 ||');
    expect(availabilitySql).toContain('($2::date + srb_end_time) >= ($2::date + $3::time + ($4 ||');
    expect(availabilitySql).not.toContain("($3::time + ($4 || ' minutes')::interval)::time");
    expect(occupancySql).toContain('(occ_date + occ_start_time) < ($2::date + $3::time + ($4 ||');
    expect(appointmentsSql).toContain("(app_date AT TIME ZONE 'America/Bogota') < ($3::date + $4::time + ($5 ||");
  });
});

describe('ScheduleRepository.findAvailability', () => {
  it('anchors generated slots to each psychologist availability block start and filters same-day bounds without midnight wraparound', async () => {
    const dataSource = { query: vi.fn().mockResolvedValue([]) };
    const repository = new ScheduleRepository(dataSource as never);

    await repository.findAvailability({
      appointmentStart: '2026-10-06T05:00:00.000Z',
      duration: 40,
      delayHours: 24,
      psychologistIds: [8],
    });

    const [sql, params] = dataSource.query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(['2026-10-06T05:00:00.000Z', 24, 40, [8]]);
    expect(sql).toContain('FROM schedule b');
    expect(sql).toContain('JOIN schedule_recurring_blocks r');
    expect(sql).toContain('CROSS JOIN LATERAL generate_series(');
    expect(sql).toContain('ab.block_start,');
    expect(sql).toContain("ab.block_end - ($3 || ' minutes')::interval,");
    expect(sql).toContain('SELECT DISTINCT');
    expect(sql).toContain('WHERE cs.local_end::date = cs.slot_date');
    expect(sql).toContain('AND cs.local_end > cs.local_start');
    expect(sql).toContain('AND cs.start_at >= w.start_at');
    expect(sql).toContain('AND cs.end_at <= w.end_at');
    expect(sql).toContain('AND (o.occ_date + o.occ_start_time) < s.local_end');
    expect(sql).toContain('AND (o.occ_date + o.occ_end_time) > s.local_start');
    expect(sql).toContain('SELECT s.slot_date AS "date", s.start_time AS "startTime"');
    expect(sql).toContain('FROM schedule_occupancy o');
    expect(sql).toContain("a.app_state IN ('asignada', 'confirmada')");
    expect(sql).toContain('AND a.app_date < s.end_at');
    expect(sql).toContain("AND a.app_date + (a.app_duration || ' minutes')::interval > s.start_at");
    expect(sql).not.toContain(
      "b.sch_end_time >= ((s.start_at + ($3 || ' minutes')::interval) AT TIME ZONE 'America/Bogota')::time",
    );
    expect(sql).not.toContain(
      "o.occ_start_time < ((s.start_at + ($3 || ' minutes')::interval) AT TIME ZONE 'America/Bogota')::time",
    );
  });

  it('returns an empty list without querying when duration or delayHours is non-positive', async () => {
    const dataSource = { query: vi.fn() };
    const repository = new ScheduleRepository(dataSource as never);

    await expect(
      repository.findAvailability({
        appointmentStart: '2026-10-06T05:00:00.000Z',
        duration: 0,
        delayHours: 24,
      }),
    ).resolves.toEqual([]);
    await expect(
      repository.findAvailability({
        appointmentStart: '2026-10-06T05:00:00.000Z',
        duration: 40,
        delayHours: 0,
      }),
    ).resolves.toEqual([]);
    expect(dataSource.query).not.toHaveBeenCalled();
  });
});

describe('ScheduleRepository.checkPsychologistAvailability', () => {
  it('evaluates recurring validity using Colombia local date rather than session CURRENT_DATE', async () => {
    const dataSource = { query: vi.fn().mockResolvedValue([{ has_availability: true }]) };
    const repository = new ScheduleRepository(dataSource as never);

    await expect(repository.checkPsychologistAvailability(8)).resolves.toBe(true);
    const sql = dataSource.query.mock.calls[0][0] as string;
    expect(sql).toContain("(now() AT TIME ZONE 'America/Bogota')::date");
    expect(sql).not.toContain('CURRENT_DATE');
  });
});

describe('ScheduleRepository.findCalendar', () => {
  it('returns availability, occupancy, and recurring rules separately in a single query', async () => {
    const calendar = { availability: [], occupancy: [], recurring: [] };
    const dataSource = { query: vi.fn().mockResolvedValue([calendar]) };
    const repository = new ScheduleRepository(dataSource as never);

    await expect(repository.findCalendar(5)).resolves.toBe(calendar);

    const [sql, params] = dataSource.query.mock.calls[0] as [string, number[]];
    expect(params).toEqual([5]);
    expect(sql).toContain('FROM schedule');
    expect(sql).toContain('AS availability');
    expect(sql).toContain('FROM schedule_occupancy');
    expect(sql).toContain("'sourceType', source_type");
    expect(sql).toContain('AS occupancy');
    expect(sql).toContain('FROM schedule_recurring_blocks');
    expect(sql).toContain("'dayOfWeek', srb_day_of_week");
    expect(sql).toContain("'validFrom', srb_valid_from::text");
    expect(sql).toContain("'validUntil', srb_valid_until::text");
    expect(sql).toContain("'active', srb_active");
    expect(sql).toContain('AS recurring');
    expect(sql).not.toContain('sch_reason');
    expect(sql).not.toContain('srb_reason');
    expect(sql).not.toContain('generate_series');
  });
});

describe('ScheduleRepository.deleteBlock', () => {
  it('deletes an unoccupied block based on the returned row', async () => {
    const dataSource = {
      query: vi.fn().mockResolvedValueOnce([[{ sch_id: 12 }], 1]),
    };
    const repository = new ScheduleRepository(dataSource as never);

    await expect(repository.deleteBlock(5, 12)).resolves.toBe('deleted');
    expect(dataSource.query).toHaveBeenCalledOnce();
    expect(dataSource.query.mock.calls[0][0]).toContain('NOT EXISTS');
    expect(dataSource.query.mock.calls[0][0]).toContain('RETURNING s.sch_id');
    expect(dataSource.query.mock.calls[0][1]).toEqual([12, 5]);
  });

  it('reports an appointment overlap without deleting the block', async () => {
    const dataSource = {
      query: vi
        .fn()
        .mockResolvedValueOnce([[], 0])
        .mockResolvedValueOnce([{ exists: true, occupied: true }]),
    };
    const repository = new ScheduleRepository(dataSource as never);

    await expect(repository.deleteBlock(5, 12)).resolves.toBe('occupied');
    expect(dataSource.query).toHaveBeenCalledTimes(2);
    expect(dataSource.query.mock.calls[1][0]).toContain(
      "a.app_state IN ('asignada', 'confirmada')",
    );
  });

  it('reports a block that does not belong to the psychologist as missing', async () => {
    const dataSource = {
      query: vi
        .fn()
        .mockResolvedValueOnce([[], 0])
        .mockResolvedValueOnce([{ exists: false, occupied: false }]),
    };
    const repository = new ScheduleRepository(dataSource as never);

    await expect(repository.deleteBlock(5, 12)).resolves.toBe('not_found');
  });
});

describe('ScheduleRepository.deleteRecurringBlock', () => {
  it('deletes an unoccupied recurring rule using the returned row', async () => {
    const dataSource = {
      query: vi.fn().mockResolvedValueOnce([[{ srb_id: 12 }], 1]),
    };
    const repository = new ScheduleRepository(dataSource as never);

    await expect(repository.deleteRecurringBlock(5, 12)).resolves.toBe('deleted');
    expect(dataSource.query).toHaveBeenCalledOnce();
    expect(dataSource.query.mock.calls[0][0]).toContain('NOT EXISTS');
    expect(dataSource.query.mock.calls[0][0]).toContain('RETURNING r.srb_id');
  });

  it('reports an appointment overlapping a recurring rule', async () => {
    const dataSource = {
      query: vi
        .fn()
        .mockResolvedValueOnce([[], 0])
        .mockResolvedValueOnce([{ exists: true, occupied: true }]),
    };
    const repository = new ScheduleRepository(dataSource as never);

    await expect(repository.deleteRecurringBlock(5, 12)).resolves.toBe('occupied');
    expect(dataSource.query.mock.calls[0][0]).toContain('srb_day_of_week');
  });
});