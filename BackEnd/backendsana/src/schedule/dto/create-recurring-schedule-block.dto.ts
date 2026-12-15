import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsInt,
  IsOptional,
  Max,
  Matches,
  Min,
} from 'class-validator';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/**
 * DTO for creating a recurring schedule block, containing the day of the week, time range, and validity period.
 */
class RecurringPeriodDto {
  @Matches(TIME_PATTERN)
  startTime!: string;

  @Matches(TIME_PATTERN)
  endTime!: string;

  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  validFrom!: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  validUntil?: string;
}

/** Single weekday request used by existing clients. */
export class CreateRecurringScheduleBlockDto extends RecurringPeriodDto {
  @IsInt()
  @Min(1)
  @Max(7)
  dayOfWeek!: number;
}

/** One weekly pattern, with unique ISO weekdays. */
export class CreateWeeklyScheduleDto extends RecurringPeriodDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  daysOfWeek!: number[];
}
