import { useEffect, useState } from "react";
import { getNoShowAvailableAt } from "../lib/appointment-actions";

/** Refresh the controls at each deadline, even if the page stays open. */
export function useAppointmentTiming(appDate: string | null) {
  const [now, setNow] = useState(() => Date.now());
  const start = appDate ? Date.parse(appDate) : NaN;
  const noShow = getNoShowAvailableAt(appDate);
  const started = now >= start;
  const canMarkNoShow = noShow !== null && now >= noShow;
  const next = started ? noShow : start;

  useEffect(() => {
    if (next === null || !Number.isFinite(next) || canMarkNoShow) return;
    const delay = Math.max(0, next - Date.now());
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(delay, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [next, now, canMarkNoShow]);

  return { started, canMarkNoShow };
}
