"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowLeft, GitBranch, Lock, MapPin, Video } from "lucide-react";
import InlineMessage from "@/components/feedback/inline-message";
import LoadingStatus from "@/components/feedback/loading-status";
import Button from "@/components/ui/button";
import ExtraordinarySlotPicker from "../components/extraordinary-slot-picker";
import AppointmentStateBadge from "../components/appointment-state-badge";
import SlotPicker from "../components/slot-picker";
import { useAppointmentDetail } from "../hooks/use-appointment-detail";
import {
  APPOINTMENT_MODE_LABELS,
  isAwaitingSchedule,
  colombiaToday,
  formatCalendarDate,
  formatDate,
  formatDateTime,
  formatGender,
  formatSlotTime,
  isPlaceholderEmail,
  toColombiaDay,
} from "../lib/appointment-format";

/**
 * Defines the props type.
 */
type Props = {
  appointmentId: number;
};

/**
 * Defines the card class.
 */
const CARD_CLASS = "rounded-2xl border border-border bg-surface p-6";

/**
 * Renders the field component.
 * @param props Component properties.
 * @returns Rendered component.
 */
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-text-subtle">
        {label}
      </p>
      <div className="mt-1 text-sm text-text">{children}</div>
    </div>
  );
}

/**
 * Renders appointment request details and assistant actions.
 * For referred valuations, restricts calendar scheduling to the target psychologist
 * and displays their clinical specialization.
 * @param props Component properties.
 * @returns Rendered component.
 */
export default function AppointmentDetailPage({ appointmentId }: Props) {
  const detail = useAppointmentDetail(appointmentId);
  const [slotMode, setSlotMode] = useState<"published" | "extraordinary">(
    "published",
  );
  const { appointment } = detail;
  const streakByPsychologistId = useMemo(
    () =>
      new Map<number, number>(
        detail.psychologistHistory.map(
          (history): [number, number] => [
            history.psyId,
            history.currentStreak,
          ],
        ),
      ),
    [detail.psychologistHistory],
  );

  const targetPsychologist = appointment?.psychologistId
    ? detail.psychologistOptions.find(
        (p) => p.psyId === appointment.psychologistId,
      )
    : null;

  const backLink = (
    <Link
      href="/solicitudes"
      className="inline-flex items-center gap-2 text-sm text-text-muted transition hover:text-primary"
    >
      <ArrowLeft size={16} aria-hidden />
      Volver a solicitudes
    </Link>
  );

  if (detail.isLoading) {
    return (
      <div className="mx-auto max-w-3xl">
        {backLink}
        <LoadingStatus
          className="mt-8"
          label="Cargando solicitud…"
          placement="section"
        />
      </div>
    );
  }

  if (detail.loadError || !appointment) {
    return (
      <div className="mx-auto max-w-3xl">
        {backLink}
        <div className="mt-8">
          <InlineMessage tone="error">
            {detail.loadError ?? "No encontramos la solicitud."}
          </InlineMessage>
        </div>
      </div>
    );
  }

  const isPending = appointment.appState === "pendiente";
  const isAssigned = appointment.appState === "asignada";
  const isConfirmed = appointment.appState === "confirmada";
  const isReferred = appointment.appState === "remitida";
  const isReferralAppointment =
    isReferred || appointment.referredFromAppId != null;
  const isPackageAppointment = appointment.carePackageId !== null;
  const hasFixedPsychologist =
    isReferralAppointment || isPackageAppointment;
  const canAssign = isPending || isReferred || (isAssigned && detail.isChangingSlot);
  const canDiscard = isPending || isAssigned || isReferred;
  const ModeIcon = appointment.appType === "virtual" ? Video : MapPin;
  let assignmentHeading = "Asignar psicólogo y horario";
  if (isAssigned) {
    assignmentHeading = "Reasignar";
    if (isPackageAppointment) {
      assignmentHeading = "Cambiar horario de sesión del paquete";
    }
    if (isReferralAppointment) {
      assignmentHeading = "Cambiar horario de la remisión";
    }
  } else if (isReferred) {
    assignmentHeading = "Asignar horario a valoración remitida";
  }

  // Start the search on the preferred date, or today if that date has passed.
  const today = colombiaToday();
  const preferredDay = appointment.appDateIdeal
    ? toColombiaDay(appointment.appDateIdeal)
    : today;
  const defaultDate = preferredDay < today ? today : preferredDay;

  const selectedPsychologist = detail.selection?.slot.psychologists.find(
    (psychologist) => psychologist.id === detail.selection?.psychologistId,
  );
  let assignmentDescription =
    "Busca una franja publicada o registra un horario extraordinario acordado con el paciente y el psicólogo.";
  if (isReferralAppointment) {
    assignmentDescription = `Selecciona una fecha y franja para ${appointment.psychologistName ?? "el psicólogo destino"}.`;
  } else if (isPackageAppointment) {
    assignmentDescription = `Esta sesión debe permanecer con ${appointment.psychologistName ?? "el psicólogo tratante"}.`;
  }

  let schedulePicker = (
    <ExtraordinarySlotPicker
      key={appointment.appId}
      defaultDate={defaultDate}
      psychologistOptions={detail.psychologistOptions}
      restrictedPsychologistId={
        hasFixedPsychologist ? appointment.psychologistId : undefined
      }
      restrictedPsychologistName={appointment.psychologistName}
      restrictedPsychologistRole={
        isPackageAppointment
          ? "Psicólogo tratante"
          : "Psicólogo de la remisión"
      }
      selection={detail.selection}
      onSelect={detail.setSelection}
      disabled={detail.isWorking}
    />
  );
  if (slotMode === "published") {
    schedulePicker = (
      <SlotPicker
        key={`${appointment.appId}-${detail.availabilityReloadKey}`}
        defaultDate={defaultDate}
        selection={detail.selection}
        onSelect={detail.setSelection}
        streakByPsychologistId={streakByPsychologistId}
        disabled={detail.isWorking}
        restrictedPsychologistId={
          hasFixedPsychologist ? appointment.psychologistId : undefined
        }
        restrictedPsychologistName={
          hasFixedPsychologist ? appointment.psychologistName : undefined
        }
        restrictedPsychologistSpeciality={
          hasFixedPsychologist ? targetPsychologist?.speciality : undefined
        }
      />
    );
  }
  if (hasFixedPsychologist && appointment.psychologistId === null) {
    schedulePicker = (
      <InlineMessage tone="error">
        No se pudo identificar el psicólogo que debe atender esta solicitud. No
        es posible asignar otro profesional.
      </InlineMessage>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      {backLink}

      <div className="mt-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-primary-dark">
            Solicitud #{appointment.appId}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-muted">
            <span className="inline-flex items-center gap-1">
              <ModeIcon size={14} aria-hidden />
              {APPOINTMENT_MODE_LABELS[appointment.appType] ??
                appointment.appType}
            </span>
            <span>Recibida {formatDate(appointment.appCreatedAt)}</span>
          </p>
        </div>

        <AppointmentStateBadge
          state={appointment.appState}
          awaitingSchedule={isAwaitingSchedule(appointment)}
        />
      </div>

      <div className="mt-6 space-y-6">
        <section className={CARD_CLASS}>
          <h2 className="font-display text-lg font-bold text-text">
            Quien solicita
          </h2>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Nombre">{appointment.requesterName}</Field>
            <Field label="Documento">
              {appointment.requesterCardType ?? ""}{" "}
              {appointment.requesterIdentityDocument ?? "—"}
            </Field>
            <Field label="Teléfono">
              {appointment.requesterContactNumber ?? "—"}
            </Field>
            <Field label="Correo">
              {isPlaceholderEmail(appointment.requesterEmail) ? (
                <span className="text-text-muted">
                  Sin correo: el sistema guardó uno interno, así que el aviso
                  por correo no llegaría.
                </span>
              ) : (
                (appointment.requesterEmail ?? "—")
              )}
            </Field>
          </div>
        </section>

        <section className={CARD_CLASS}>
          <h2 className="font-display text-lg font-bold text-text">
            {appointment.patientType === "dependent"
              ? "Menor de edad"
              : "Paciente"}
          </h2>

          {appointment.patientType === "dependent" ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="Nombre">{appointment.patientName}</Field>
              <Field label="Parentesco del acudiente">
                {appointment.relationshipDescription ?? "—"}
              </Field>
              <Field label="Documento">
                {appointment.patientIdentityDocument ?? "Sin documento"}
              </Field>
              <Field label="Fecha de nacimiento">
                {appointment.patientBirthdate
                  ? formatCalendarDate(appointment.patientBirthdate)
                  : "—"}
              </Field>
              <Field label="Género">
                {formatGender(appointment.patientGender)}
              </Field>
            </div>
          ) : (
            <p className="mt-3 text-sm text-text-muted">
              La persona solicita la cita para sí misma.
            </p>
          )}

          <p className="mt-5 flex items-start gap-2 text-xs text-text-subtle">
            <Lock size={14} className="mt-0.5 shrink-0" aria-hidden />
            El motivo de consulta es visible únicamente para el profesional
            tratante.
          </p>
        </section>

        <section className={CARD_CLASS}>
          <h2 className="font-display text-lg font-bold text-text">Cita</h2>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Psicólogo asignado">
              <div>
                <span>{appointment.psychologistName ?? "Sin asignar"}</span>
                {targetPsychologist?.speciality && (
                  <span className="block text-xs font-semibold text-primary">
                    Especialidad: {targetPsychologist.speciality}
                  </span>
                )}
              </div>
            </Field>
            <Field label="Fecha y hora">
              {appointment.appDate
                ? formatDateTime(appointment.appDate)
                : "Sin asignar"}
            </Field>
            <Field label="Duración">
              {appointment.appDuration
                ? `${appointment.appDuration} minutos`
                : "—"}
            </Field>
            {appointment.secretaryName && (
              <Field label="Gestionada por">{appointment.secretaryName}</Field>
            )}
          </div>
        </section>

        {appointment.appState === "descartada" && (
          <section className="rounded-2xl border border-accent-soft bg-accent-soft/40 p-6">
            <h2 className="font-display text-lg font-bold text-accent-strong">
              Solicitud descartada
            </h2>
            <p className="mt-2 text-sm text-text">
              {appointment.appDiscardReason ?? "Sin motivo registrado."}
            </p>
          </section>
        )}

        {isReferralAppointment && (
          <section className="rounded-2xl border border-primary/30 bg-[#EAF0FF] p-6">
            <div className="flex items-start gap-3">
              <GitBranch className="mt-1 text-primary shrink-0" size={20} aria-hidden />
              <div>
                <h2 className="font-display text-lg font-bold text-primary-dark">
                  Valoración remitida
                </h2>
                <p className="mt-1 text-sm text-text">
                  Esta valoración proviene de una remisión y debe ser atendida por{" "}
                  <strong>{appointment.psychologistName ?? "el psicólogo destino"}</strong>
                  {targetPsychologist?.speciality && (
                    <span className="font-semibold text-primary">
                      {" "}(Especialidad: {targetPsychologist.speciality})
                    </span>
                  )}
                  . El calendario está restringido exclusivamente a la disponibilidad de este profesional.
                </p>
                {appointment.referralReason && (
                  <p className="mt-2 text-xs text-text-muted">
                    <span className="font-semibold text-text">Motivo registrado:</span>{" "}
                    {appointment.referralReason}
                  </p>
                )}
              </div>
            </div>
          </section>
        )}

        {isAssigned && !detail.isChangingSlot && (
          <section className="rounded-2xl border border-primary/30 bg-primary-soft/40 p-6">
            <h2 className="font-display text-lg font-bold text-text">
              Falta confirmar la cita
            </h2>
            <p className="mt-2 text-sm text-text-muted">
              Al confirmar, la franja queda ocupada en la agenda del psicólogo.
              Debe coincidir con la que se asignó.
            </p>

            <div className="mt-4 flex flex-col gap-3 sm:flex-row">
              <Button
                onClick={detail.confirm}
                disabled={detail.isWorking || !appointment.appDate}
              >
                {detail.isWorking ? "Confirmando…" : "Confirmar cita"}
              </Button>
              <Button
                variant="secondary"
                onClick={detail.startChangingSlot}
                disabled={detail.isWorking}
              >
                {isReferralAppointment
                  ? "Cambiar horario"
                  : "Cambiar horario o psicólogo"}
              </Button>
            </div>
          </section>
        )}

        {canAssign && (
          <section className={CARD_CLASS}>
            <h2 className="font-display text-lg font-bold text-text">
              {assignmentHeading}
            </h2>
            <p className="mt-1 text-sm text-text-muted">
              {assignmentDescription}
            </p>

            <div className="mt-4">
              <span className="text-xs font-semibold uppercase tracking-wider text-text-subtle">
                Modalidad de la cita
              </span>
              <div className="mt-2 flex gap-4">
                {(["presencial", "virtual"] as const).map((mode) => (
                  <label key={mode} className="flex cursor-pointer items-center gap-2 text-sm text-text">
                    <input
                      type="radio"
                      name="appType"
                      value={mode}
                      checked={detail.selectedMode === mode}
                      onChange={() => detail.setSelectedMode(mode)}
                      disabled={detail.isWorking}
                      className="accent-primary"
                    />
                    {APPOINTMENT_MODE_LABELS[mode]}
                  </label>
                ))}
              </div>
            </div>

            <div className="mt-5">
              {detail.psychologistHistoryError && (
                <div className="mb-4">
                  <InlineMessage tone="error">
                    {detail.psychologistHistoryError} Puedes continuar sin ese
                    dato.
                  </InlineMessage>
                </div>
              )}
              <fieldset className="mb-4 flex min-w-0 flex-wrap gap-2 border-0 p-0">
                <legend className="sr-only">Tipo de horario</legend>
                <Button
                  variant={slotMode === "published" ? "brand-primary" : "secondary"}
                  onClick={() => {
                    setSlotMode("published");
                    detail.setSelection(null);
                  }}
                  disabled={detail.isWorking}
                >
                  Horarios publicados
                </Button>
                <Button
                  variant={
                    slotMode === "extraordinary" ? "brand-primary" : "secondary"
                  }
                  onClick={() => {
                    setSlotMode("extraordinary");
                    detail.setSelection(null);
                  }}
                  disabled={detail.isWorking}
                >
                  Horario extraordinario
                </Button>
              </fieldset>

              {schedulePicker}
            </div>

            {detail.selection && (
              <p className="mt-5 rounded-xl bg-surface-muted px-4 py-3 text-sm text-text">
                Elegiste{" "}
                <strong>
                  {formatCalendarDate(detail.selection.slot.date)},{" "}
                  {formatSlotTime(detail.selection.slot.startTime)} –{" "}
                  {formatSlotTime(detail.selection.slot.endTime)}
                </strong>{" "}
                con <strong>{selectedPsychologist?.name ?? "el psicólogo"}</strong>{" "}
                ({detail.selection.duration} minutos).
              </p>
            )}

            <div className="mt-5 flex flex-col gap-3 sm:flex-row">
              <Button
                onClick={detail.assign}
                disabled={detail.isWorking || !detail.selection}
              >
                {detail.isWorking
                  ? "Guardando…"
                  : isAssigned
                    ? "Reasignar"
                    : "Asignar"}
              </Button>

              {isPending && detail.selection?.allowExtraordinarySlot && (
                <Button
                  variant="secondary"
                  onClick={detail.confirmExtraordinary}
                  disabled={
                    detail.isWorking ||
                    detail.selectedMode !== appointment.appType
                  }
                >
                  {detail.isWorking
                    ? "Confirmando…"
                    : "Confirmar directamente (acuerdo previo)"}
                </Button>
              )}

              {isAssigned && (
                <Button
                  variant="secondary"
                  onClick={detail.cancelChangingSlot}
                  disabled={detail.isWorking}
                >
                  Cancelar el cambio
                </Button>
              )}
            </div>
            {isPending &&
              detail.selection?.allowExtraordinarySlot &&
              detail.selectedMode !== appointment.appType && (
                <p className="mt-3 text-xs text-text-muted">
                  La confirmación directa conserva la modalidad solicitada.
                  Para cambiarla, asigna primero y confirma después.
                </p>
              )}
          </section>
        )}

        {canDiscard && (
          <section className={CARD_CLASS}>
            <h2 className="font-display text-lg font-bold text-text">
              Descartar solicitud
            </h2>

            {detail.isDiscarding ? (
              <div className="mt-3 space-y-4">
                <p className="text-sm text-text-muted">
                  Sale de los pendientes y se conserva el motivo. Úsalo si no
                  corresponde a un servicio de la fundación o está duplicada.
                </p>

                <label className="block">
                  <span className="text-sm font-medium text-text">
                    Motivo del descarte
                  </span>
                  <textarea
                    value={detail.discardReason}
                    onChange={(event) =>
                      detail.setDiscardReason(event.target.value)
                    }
                    rows={3}
                    maxLength={500}
                    placeholder="Ej. Solicitud duplicada, o fuera del servicio de la fundación."
                    className="mt-2 w-full resize-none rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text placeholder:text-text-subtle focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                  <span className="mt-1 block text-right text-xs text-text-subtle">
                    {detail.discardReason.length}/500
                  </span>
                </label>

                <div className="flex flex-col gap-3 sm:flex-row">
                  <Button
                    onClick={detail.discard}
                    disabled={detail.isWorking || !detail.discardReason.trim()}
                  >
                    {detail.isWorking ? "Descartando…" : "Descartar definitivamente"}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={detail.cancelDiscarding}
                    disabled={detail.isWorking}
                  >
                    Volver
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-3">
                <p className="text-sm text-text-muted">
                  Si la solicitud no se puede atender, puedes descartarla
                  indicando el motivo.
                </p>
                <div className="mt-4">
                  <Button
                    variant="secondary"
                    onClick={detail.startDiscarding}
                    disabled={detail.isWorking}
                  >
                    Descartar solicitud
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}

        {isConfirmed && (
          <section className={CARD_CLASS}>
            <h2 className="font-display text-lg font-bold text-text">
              Cancelar cita
            </h2>

            {detail.isCancelling ? (
              <div className="mt-3 space-y-4">
                <p className="text-sm text-text-muted">
                  Vas a cancelar la cita de{" "}
                  <strong className="text-text">{appointment.patientName}</strong>
                  {appointment.appDate
                    ? ` del ${formatDateTime(appointment.appDate)}`
                    : ""}
                  . Esta acción no se puede deshacer, y el sistema intenta
                  avisar por correo a la persona y al psicólogo.
                </p>

                <div className="flex flex-col gap-3 sm:flex-row">
                  <Button
                    variant="danger"
                    onClick={detail.cancel}
                    disabled={detail.isWorking}
                  >
                    {detail.isWorking ? "Cancelando…" : "Sí, cancelar cita"}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={detail.stopCancelling}
                    disabled={detail.isWorking}
                  >
                    Volver
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-3">
                <p className="text-sm text-text-muted">
                  Si la persona no puede asistir, puedes cancelar la cita
                  confirmada.
                </p>
                <div className="mt-4">
                  <Button
                    variant="secondary"
                    onClick={detail.startCancelling}
                    disabled={detail.isWorking}
                  >
                    Cancelar cita
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}

        {detail.notice && (
          <div className="rounded-xl border border-primary/30 bg-primary-soft/50 px-4 py-3 text-sm text-text">
            {detail.notice}
          </div>
        )}

        {detail.actionError && (
          <InlineMessage tone="error">{detail.actionError}</InlineMessage>
        )}
      </div>
    </div>
  );
}
