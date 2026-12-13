// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CarePackage } from "@/features/care-packages/types/care-package-types";
import { OPEN_DEPENDENT_CARE_PACKAGE_EVENT } from "@/features/care-packages/lib/dependent-package-navigation";
import MyCarePackagesSection from "@/features/care-packages/components/my-care-packages-section";

const mocks = vi.hoisted(() => ({
  listMyCarePackages: vi.fn(),
  listMyRequests: vi.fn(),
}));
const originalScrollIntoView = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollIntoView",
);
const scrollIntoView = vi.fn();

vi.mock("@/features/care-packages/services/care-packages-service", () => ({
  listMyCarePackages: mocks.listMyCarePackages,
}));
vi.mock("@/features/my-account/services/my-account-service", () => ({
  listMyRequests: mocks.listMyRequests,
}));
vi.mock("@/features/care-packages/components/care-package-booking", () => ({
  default: ({ carePackage }: { carePackage: CarePackage }) => (
    <div data-testid={`booking-package-${carePackage.id}`} />
  ),
}));

function createPackage(
  id: number,
  state: CarePackage["state"],
  patientType: CarePackage["patientType"] = "self",
  patientDependentId?: number,
): CarePackage {
  return {
    id,
    state,
    priority: "media",
    sessionLimit: 6,
    createdAt: "2026-11-17T10:00:00.000Z",
    closedAt: null,
    psychologistId: 7,
    psychologistName: "Psicóloga",
    patientType,
    patientName: patientType === "dependent" ? "Lucía Ejemplo" : "Ana Ejemplo",
    patientDependentId,
    completedSessions: state === "activo" ? 6 : 0,
    reservedSessions: 0,
  };
}

describe("my care packages section", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    mocks.listMyCarePackages.mockResolvedValue([
      createPackage(1, "activo"),
      createPackage(2, "sugerido"),
    ]);
    mocks.listMyRequests.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    scrollIntoView.mockClear();
    if (originalScrollIntoView) {
      Object.defineProperty(
        HTMLElement.prototype,
        "scrollIntoView",
        originalScrollIntoView,
      );
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
    vi.clearAllMocks();
  });

  it("shows active packages first and keeps other states in a collapsible list", async () => {
    render(<MyCarePackagesSection />);

    await waitFor(() =>
      expect(screen.getByText("Paquete #1")).toBeTruthy(),
    );
    expect(
      screen.getByRole("heading", { name: "Paquetes activos" }),
    ).toBeTruthy();

    const otherPackagesSummary = screen.getByText("Otros paquetes (1)");
    const otherPackagesDisclosure = otherPackagesSummary.closest("details");
    expect(otherPackagesDisclosure?.open).toBe(false);

    fireEvent.click(otherPackagesSummary);

    expect(otherPackagesDisclosure?.open).toBe(true);
    expect(screen.getByText("Paquete #2")).toBeTruthy();
    expect(screen.getByText("Pendiente de aprobación")).toBeTruthy();
  });

  it("offers a follow-up valuation from an eligible finalized package", async () => {
    mocks.listMyCarePackages.mockResolvedValue([
      createPackage(1, "finalizado"),
    ]);

    render(<MyCarePackagesSection />);
    await waitFor(() =>
      expect(screen.getByText("Otros paquetes (1)")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("Otros paquetes (1)"));

    expect(
      screen.getByRole("button", { name: "Solicitar nueva valoración" }),
    ).toBeTruthy();
  });

  it("shows package sessions waiting for secretary coordination", async () => {
    mocks.listMyCarePackages.mockResolvedValue([
      {
        ...createPackage(1, "activo"),
        completedSessions: 2,
        reservedSessions: 1,
        pendingSessions: 1,
      },
    ]);

    render(<MyCarePackagesSection />);
    expect(
      await screen.findByText(/1 sesión está pendiente de horario. Asistencia administrativa te contactará/),
    ).toBeTruthy();
  });

  it("does not offer follow-up for a patient with another active package", async () => {
    mocks.listMyCarePackages.mockResolvedValue([
      createPackage(1, "activo"),
      createPackage(2, "finalizado"),
    ]);

    render(<MyCarePackagesSection />);
    await waitFor(() =>
      expect(screen.getByText("Paquete #1")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("Otros paquetes (1)"));

    expect(
      screen.queryByRole("button", { name: "Solicitar nueva valoración" }),
    ).toBeNull();
    expect(screen.getByText(/tiene un paquete activo/)).toBeTruthy();
  });

  it("opens the exact dependent package and its follow-up booking from the dependent action", async () => {
    mocks.listMyCarePackages.mockResolvedValue([
      createPackage(1, "finalizado", "dependent", 31),
      createPackage(2, "finalizado", "dependent", 32),
    ]);

    render(<MyCarePackagesSection />);
    await waitFor(() =>
      expect(screen.getByText("Otros paquetes (2)")).toBeTruthy(),
    );

    window.dispatchEvent(
      new CustomEvent(OPEN_DEPENDENT_CARE_PACKAGE_EVENT, {
        detail: {
          dependentId: 32,
          dependentName: "Lucía Ejemplo",
          bookingMode: "follow-up",
        },
      }),
    );

    expect(await screen.findByTestId("booking-package-2")).toBeTruthy();
    expect(screen.queryByTestId("booking-package-1")).toBeNull();
    expect(screen.getByText("Otros paquetes (2)").closest("details")?.open).toBe(
      true,
    );
    window.dispatchEvent(
      new CustomEvent(OPEN_DEPENDENT_CARE_PACKAGE_EVENT, {
        detail: {
          dependentId: 32,
          dependentName: "Lucía Ejemplo",
          bookingMode: "follow-up",
        },
      }),
    );
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2));
  });

  it("opens the active dependent package for booking appointments", async () => {
    const activePackage = {
      ...createPackage(2, "activo", "dependent", 32),
      completedSessions: 2,
    };
    mocks.listMyCarePackages.mockResolvedValue([
      createPackage(1, "finalizado", "dependent", 31),
      activePackage,
    ]);

    render(<MyCarePackagesSection />);
    await waitFor(() =>
      expect(screen.getByText("Paquete #2")).toBeTruthy(),
    );

    window.dispatchEvent(
      new CustomEvent(OPEN_DEPENDENT_CARE_PACKAGE_EVENT, {
        detail: {
          dependentId: 32,
          dependentName: "Lucía Ejemplo",
          bookingMode: "active",
        },
      }),
    );

    expect(await screen.findByTestId("booking-package-2")).toBeTruthy();
    expect(screen.queryByTestId("booking-package-1")).toBeNull();
  });
});
