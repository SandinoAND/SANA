// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WeeklyAvailabilityPage from "@/features/schedule/pages/weekly-availability-page";
import { httpClient } from "@/services/api/http-client";

vi.mock("@/services/api/http-client", () => ({
  httpClient: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("@/features/schedule/hooks/use-schedule-terms", () => ({
  useScheduleTerms: () => ({ hasAccepted: true }),
}));
vi.mock("@/features/my-appointments/hooks/use-my-appointments", () => ({
  useMyAppointments: () => ({ appointments: [] }),
}));
vi.mock("react-big-calendar", () => ({
  dateFnsLocalizer: vi.fn(),
  Calendar: ({
    date,
    onSelectSlot,
  }: {
    date: Date;
    onSelectSlot: (slot: { start: Date; end: Date }) => void;
  }) => (
    <button
      onClick={() =>
        onSelectSlot({
          start: new Date(2099, 0, 6, 8),
          end: new Date(2099, 0, 6, 10),
        })
      }
    >
      Calendario {date.getDate()}
    </button>
  ),
}));

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.mocked(httpClient.get).mockResolvedValue([]);
  vi.mocked(httpClient.post).mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

it("shows the editable date above the calendar and synchronizes selections both ways", async () => {
  render(<WeeklyAvailabilityPage psyTermsAccepted />);
  const calendar = await screen.findByRole("button", { name: /Calendario/ });
  const date = screen.getByLabelText("Fecha") as HTMLInputElement;
  expect(
    date.compareDocumentPosition(calendar) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  change("Fecha", "2099-01-05");
  expect(calendar.textContent).toBe("Calendario 5");
  fireEvent.click(calendar);
  expect(date.value).toBe("2099-01-06");
  fireEvent.click(screen.getByText("Guardar horario"));
  await screen.findByRole("status");
  expect(httpClient.post).toHaveBeenCalledWith("/schedule/me/blocks", {
    date: "2099-01-06",
    startTime: "08:00",
    endTime: "10:00",
  });
});

it("blocks night, reversed and midnight ranges before submitting", async () => {
  render(<WeeklyAvailabilityPage psyTermsAccepted />);
  await screen.findByRole("button", { name: /Calendario/ });
  change("Fecha", "2099-01-05");
  for (const [start, end] of [
    ["01:00", "07:00"],
    ["23:00", "00:00"],
    ["21:00", "22:01"],
    ["10:00", "09:00"],
  ]) {
    change("Desde", start);
    change("Hasta", end);
    expect(
      (screen.getByText("Guardar horario") as HTMLButtonElement).disabled,
    ).toBe(true);
  }
  expect(httpClient.post).not.toHaveBeenCalled();
});

it("saves Monday to Friday in one request with inclusive validity and both hour limits", async () => {
  render(<WeeklyAvailabilityPage psyTermsAccepted />);
  await screen.findByRole("button", { name: /Calendario/ });
  fireEvent.click(screen.getByText("Regla semanal"));
  fireEvent.click(screen.getByText("Lunes a viernes"));
  change("Válido desde", "2099-01-05");
  change("Válido hasta (opcional)", "2099-01-06");
  change("Desde", "06:00");
  change("Hasta", "22:00");
  const save = screen.getByText("Guardar regla") as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  change("Válido hasta (opcional)", "2099-01-09");
  fireEvent.click(save);
  await waitFor(() =>
    expect(httpClient.post).toHaveBeenCalledExactlyOnceWith(
      "/schedule/me/recurring-blocks/batch",
      {
        daysOfWeek: [1, 2, 3, 4, 5],
        startTime: "06:00",
        endTime: "22:00",
        validFrom: "2099-01-05",
        validUntil: "2099-01-09",
      },
    ),
  );
  await screen.findByText(/Regla guardada/);
});

it("keeps selected weekdays after a rejected save", async () => {
  vi.mocked(httpClient.post).mockRejectedValueOnce(new Error("Conflict"));
  render(<WeeklyAvailabilityPage psyTermsAccepted />);
  await screen.findByRole("button", { name: /Calendario/ });
  fireEvent.click(screen.getByText("Regla semanal"));
  fireEvent.click(screen.getByText("Lunes a viernes"));
  fireEvent.click(screen.getByLabelText("Martes"));
  change("Desde", "08:00");
  change("Hasta", "11:00");
  fireEvent.click(screen.getByText("Guardar regla"));
  await screen.findByRole("alert");
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(4);
});
