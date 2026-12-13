"use client";

import { useEffect, useState } from "react";
import InlineMessage from "@/components/feedback/inline-message";
import LoadingStatus from "@/components/feedback/loading-status";
import ListPagination from "@/components/ui/list-pagination";
import { ApiError } from "@/types/api-types";
import { isAwaitingSchedule } from "../lib/appointment-format";
import AppointmentInboxCard from "../components/appointment-inbox-card";
import { listAppointments } from "../services/appointments-service";
import type {
  Appointment,
  AppointmentState,
} from "../types/appointment-types";

/**
 * Defines the filter type.
 */
type Filter = AppointmentState | "todas" | "sin-horario";

const ITEMS_PER_PAGE = 6;

/**
 * Defines the filters.
 */
const FILTERS: { value: Filter; label: string }[] = [
  { value: "pendiente", label: "Pendientes" },
  { value: "sin-horario", label: "Pendientes de horario" },
  { value: "asignada", label: "Asignadas" },
  { value: "confirmada", label: "Confirmadas" },
  { value: "descartada", label: "Descartadas" },
  { value: "todas", label: "Todas" },
];

/**
 * AppointmentsInboxPage component that displays a list of appointment requests with filtering and pagination.
 * @returns A React component that renders the appointments inbox page.
 */
export default function AppointmentsInboxPage() {
  const [filter, setFilter] = useState<Filter>("pendiente");
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [page, setPage] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    const state = filter === "sin-horario" ? "pendiente" : filter;
    listAppointments(state === "todas" ? undefined : state, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setAppointments(filter === "sin-horario" ? result.filter(isAwaitingSchedule) : result);
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(
          error instanceof ApiError
            ? error.message
            : "No pudimos cargar las solicitudes. Intenta de nuevo.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });

    return () => controller.abort();
  }, [filter]);

  function changeFilter(next: Filter) {
    if (next === filter) return;
    setFilter(next);
    setPage(0);
    setIsLoading(true);
    setLoadError(null);
  }

  const pageCount = Math.max(1, Math.ceil(appointments.length / ITEMS_PER_PAGE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageAppointments = appointments.slice(
    currentPage * ITEMS_PER_PAGE,
    (currentPage + 1) * ITEMS_PER_PAGE,
  );

  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="font-display text-3xl font-bold text-primary-dark">
        Solicitudes de cita
      </h1>
      <p className="mt-2 text-sm text-text-muted">
        Revisa las solicitudes que llegan desde el sitio web, asígnalas a un
        psicólogo y confirma la cita.
      </p>

      <div className="mt-6 flex flex-wrap gap-2">
        {FILTERS.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => changeFilter(option.value)}
            aria-pressed={filter === option.value}
            className={`cursor-pointer rounded-full border px-4 py-1.5 text-sm font-semibold transition ${
              filter === option.value
                ? "border-primary bg-primary text-white"
                : "border-border bg-surface text-text-muted hover:border-primary hover:text-primary"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {loadError && (
        <div className="mt-6">
          <InlineMessage tone="error">{loadError}</InlineMessage>
        </div>
      )}

      {isLoading && (
        <LoadingStatus
          className="mt-8"
          label="Cargando solicitudes…"
          placement="section"
        />
      )}

      {!isLoading && !loadError && (
        <>
          {appointments.length === 0 ? (
            <p className="mt-6 rounded-2xl border border-border bg-surface px-5 py-10 text-center text-sm text-text-subtle">
              No hay solicitudes en este estado.
            </p>
          ) : (
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {pageAppointments.map((appointment) => (
                <AppointmentInboxCard
                  key={appointment.appId}
                  appointment={appointment}
                  heading="Solicitud"
                  createdAtLabel="Recibida"
                />
              ))}
            </div>
          )}

          <ListPagination
            page={currentPage}
            pageSize={ITEMS_PER_PAGE}
            totalItems={appointments.length}
            itemLabel={appointments.length === 1 ? "solicitud" : "solicitudes"}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}