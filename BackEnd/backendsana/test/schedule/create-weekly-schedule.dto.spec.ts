import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateWeeklyScheduleDto } from '../../src/schedule/dto/create-recurring-schedule-block.dto.js';

describe('CreateWeeklyScheduleDto', () => {
  const period = {
    startTime: '06:00',
    endTime: '22:00',
    validFrom: '2099-01-05',
  };

  it.each(
    [[], [1, 1], [0], [8], [1.5], ['2']].map((daysOfWeek) => ({ daysOfWeek })),
  )('rejects invalid selections $daysOfWeek', async ({ daysOfWeek }) => {
    const dto = plainToInstance(CreateWeeklyScheduleDto, {
      ...period,
      daysOfWeek,
    });
    expect(await validate(dto)).toMatchObject([{ property: 'daysOfWeek' }]);
  });

  it('validates the inherited fields and allows an open-ended week', async () => {
    const dto = plainToInstance(CreateWeeklyScheduleDto, {
      ...period,
      daysOfWeek: [1, 7],
    });
    expect(await validate(dto)).toEqual([]);
    dto.validUntil = '2099-02-30';
    expect(await validate(dto)).toMatchObject([{ property: 'validUntil' }]);
  });
});
