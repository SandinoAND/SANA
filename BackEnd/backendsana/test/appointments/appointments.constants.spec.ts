import { describe, expect, it } from 'vitest';
import {
  APPOINTMENT_DURATION_MINUTES,
  NO_SHOW_GRACE_MINUTES,
  hasAppointmentStarted,
  hasNoShowGracePeriodElapsed,
  parseAppointmentStartMs,
} from '../../src/appointments/appointments.constants.js';

describe('appointments timing constants and helpers', () => {
  it('defines the business constants (40-minute duration, 15-minute no-show grace)', () => {
    expect(APPOINTMENT_DURATION_MINUTES).toBe(40);
    expect(NO_SHOW_GRACE_MINUTES).toBe(15);
  });

  describe('parseAppointmentStartMs', () => {
    it('returns null for missing or invalid dates', () => {
      expect(parseAppointmentStartMs(null)).toBeNull();
      expect(parseAppointmentStartMs(undefined)).toBeNull();
      expect(parseAppointmentStartMs('')).toBeNull();
      expect(parseAppointmentStartMs('not-a-date')).toBeNull();
      expect(parseAppointmentStartMs(new Date('invalid'))).toBeNull();
    });

    it('parses Date objects, UTC ISO strings, and Bogota offset strings identically', () => {
      const expected = Date.parse('2026-10-06T14:00:00.000Z');
      expect(parseAppointmentStartMs(new Date('2026-10-06T14:00:00.000Z'))).toBe(expected);
      expect(parseAppointmentStartMs('2026-10-06T14:00:00.000Z')).toBe(expected);
      expect(parseAppointmentStartMs('2026-10-06T09:00:00-05:00')).toBe(expected);
    });
  });

  describe('hasAppointmentStarted', () => {
    const startIso = '2026-10-06T14:00:00.000Z';
    const startMs = Date.parse(startIso);

    it('returns false before the scheduled start time or when date is missing', () => {
      expect(hasAppointmentStarted(null, startMs)).toBe(false);
      expect(hasAppointmentStarted(startIso, startMs - 60_000)).toBe(false);
      expect(hasAppointmentStarted(startIso, startMs - 1)).toBe(false);
    });

    it('returns true at the exact start time and any time after', () => {
      expect(hasAppointmentStarted(startIso, startMs)).toBe(true);
      expect(hasAppointmentStarted(startIso, startMs + 1)).toBe(true);
      expect(hasAppointmentStarted(startIso, startMs + 40 * 60_000)).toBe(true);
      expect(hasAppointmentStarted(startIso, startMs + 86_400_000)).toBe(true);
    });
  });

  describe('hasNoShowGracePeriodElapsed', () => {
    const startIso = '2026-10-06T14:00:00.000Z';
    const startMs = Date.parse(startIso);
    const fifteenMinutesMs = 15 * 60_000;

    it('returns false before 15 full minutes have elapsed or when date is missing', () => {
      expect(hasNoShowGracePeriodElapsed(null, startMs + fifteenMinutesMs)).toBe(false);
      expect(hasNoShowGracePeriodElapsed(startIso, startMs - 60_000)).toBe(false);
      expect(hasNoShowGracePeriodElapsed(startIso, startMs)).toBe(false);
      expect(hasNoShowGracePeriodElapsed(startIso, startMs + 14 * 60_000)).toBe(false);
      expect(hasNoShowGracePeriodElapsed(startIso, startMs + fifteenMinutesMs - 1)).toBe(false);
    });

    it('returns true at exactly 15 minutes elapsed and any time after without upper bound', () => {
      expect(hasNoShowGracePeriodElapsed(startIso, startMs + fifteenMinutesMs)).toBe(true);
      expect(hasNoShowGracePeriodElapsed(startIso, startMs + 40 * 60_000)).toBe(true);
      expect(hasNoShowGracePeriodElapsed(startIso, startMs + 86_400_000)).toBe(true);
    });
  });
});
