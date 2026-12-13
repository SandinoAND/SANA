// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useAppointmentTiming } from "@/features/my-appointments/hooks/use-appointment-timing";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("enables recording at start and no-show exactly 15 minutes later", () => {
  const start = "2026-12-10T08:00:00-05:00";
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(start) - 1);
  const { result, rerender } = renderHook((date: string | null) => useAppointmentTiming(date), {
    initialProps: start as string | null,
  });
  expect(result.current).toEqual({ started: false, canMarkNoShow: false });
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toEqual({ started: true, canMarkNoShow: false });
  act(() => vi.advanceTimersByTime(899999));
  expect(result.current.canMarkNoShow).toBe(false);
  act(() => vi.advanceTimersByTime(1));
  expect(result.current.canMarkNoShow).toBe(true);
  rerender(null);
  expect(result.current).toEqual({ started: false, canMarkNoShow: false });
});
