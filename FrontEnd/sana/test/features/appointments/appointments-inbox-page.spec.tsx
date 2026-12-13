// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AppointmentsInboxPage from "@/features/appointments/pages/appointments-inbox-page";
import { listAppointments } from "@/features/appointments/services/appointments-service";
import type { Appointment } from "@/features/appointments/types/appointment-types";

vi.mock("@/features/appointments/services/appointments-service", () => ({
  listAppointments: vi.fn(),
}));

afterEach(cleanup);

it("filters undated valuations and package sessions and opens the scheduling detail", async () => {
  const pending = {
    appState: "pendiente", appKind: "valoracion", appType: "virtual",
    appCreatedAt: "2026-12-01T13:00:00Z", appDate: null, patientType: "self",
    appId: 42, requesterName: "Ana Ejemplo",
  } as Appointment;
  vi.mocked(listAppointments).mockResolvedValue([
    pending,
    { ...pending, appId: 43, appKind: "paquete" },
    { ...pending, appId: 44, appDate: "2099-01-05T15:00:00Z" },
  ]);
  render(<AppointmentsInboxPage />);
  expect(await screen.findAllByText("Pendiente de horario")).toHaveLength(2);
  expect(screen.getAllByRole("link")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "Pendientes de horario" }));
  await waitFor(() => expect(screen.getAllByRole("link")).toHaveLength(2));
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    "/solicitudes/42", "/solicitudes/43",
  ]);
  expect(listAppointments).toHaveBeenLastCalledWith("pendiente", expect.anything());
});
