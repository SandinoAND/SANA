export const NO_SHOW_MINUTES = 15;
const NO_SHOW_WAIT_MS = NO_SHOW_MINUTES * 60 * 1000;

/**
 * Returns the earliest time a confirmed appointment can be marked as a no-show.
 * @param appDate Scheduled appointment start, or null when it has no date.
 * @returns The earliest eligible timestamp, or null for an invalid/missing date.
 */
export function getNoShowAvailableAt(appDate: string | null): number | null {
  if (!appDate) return null;

  const startTime = Date.parse(appDate);
  return Number.isNaN(startTime) ? null : startTime + NO_SHOW_WAIT_MS;
}
