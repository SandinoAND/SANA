"use client";

import { UsersRound } from "lucide-react";
import Button from "@/components/ui/button";
import InlineMessage from "@/components/feedback/inline-message";
import LoadingStatus from "@/components/feedback/loading-status";
import Modal from "@/components/ui/modal";
import AppointmentModeField from "@/features/consultation-requests/components/appointment-mode-field";
import ConsultationReasonField from "@/features/consultation-requests/components/consultation-reason-field";
import DataPolicyConsent from "@/features/consultation-requests/components/data-policy-consent";
import DependentPersonFields from "@/features/consultation-requests/components/dependent-person-fields";
import ConsultantSlotPicker from "@/features/consultation-requests/components/consultant-slot-picker";
import ValidatedSelectField from "@/features/consultation-requests/components/validated-select-field";
import { ACCOUNT_DEPENDENT_REQUEST_CONSENT } from "@/content/legal";
import { getRequestSubmitLabel } from "@/features/consultation-requests/lib/request-submit-label";
import type { OwnProfile, MyDependent } from "../types/my-account-types";
import {
  useDependentAppointmentRequest,
  type DependentRequestMode,
} from "../hooks/use-dependent-appointment-request";

type RequestState = ReturnType<typeof useDependentAppointmentRequest>;

/** Props for the new dependent request dialog */
type Props = {
  readonly profile: OwnProfile | null;
  readonly profileIsLoading: boolean;
  readonly profileLoadError: string | null;
  readonly dependents: readonly MyDependent[];
  readonly isDependentsLoading: boolean;
  readonly dependentsLoadError: string | null;
  readonly reloadDependents: () => void;
  readonly initialMode: DependentRequestMode;
  readonly initialDependentId: number | null;
  readonly onDependentRegistered: () => void;
  readonly onCreated: () => void;
  readonly onOpenFollowUpPackage: (
    dependentId: number,
    dependentName: string,
  ) => void;
  readonly onClose: () => void;
};

/**
 * Renders the dialog for creating new dependent requests.
 * @param param0 Parameters for the dialog
 * @returns JSX element representing the dialog
 */
export default function NewDependentRequestDialog({
  profile,
  profileIsLoading,
  profileLoadError,
  dependents,
  isDependentsLoading,
  dependentsLoadError,
  reloadDependents,
  initialMode,
  initialDependentId,
  onDependentRegistered,
  onCreated,
  onOpenFollowUpPackage,
  onClose,
}: Props) {
  const request = useDependentAppointmentRequest(
    profile,
    dependents,
    initialMode,
    initialDependentId,
    onDependentRegistered,
    onCreated,
  );
  const selectedDependent = request.selectedDependent;
  const submitButtonLabel = getRequestSubmitLabel(
    request.isSaving,
    request.canRequestWithoutSlot,
    "Enviar solicitud",
  );

  return (
    <Modal
      title="Dependientes y valoraciones"
      subtitle="Gestiona dependientes registrados en tu cuenta"
      icon={
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
          <UsersRound size={20} aria-hidden />
        </div>
      }
      onClose={onClose}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={onClose}
            disabled={request.isSaving}
          >
            Cancelar
          </Button>
          {request.mode === "new" ? (
            <Button
              variant="brand-primary"
              onClick={request.registerDependent}
              disabled={
                request.isSaving ||
                request.isRelationshipsLoading ||
                request.relationships.length === 0
              }
            >
              {request.isSaving ? "Guardando…" : "Registrar dependiente"}
            </Button>
          ) : (
            <Button
              variant="brand-primary"
              onClick={request.submitRequest}
              disabled={
                request.isSaving ||
                !selectedDependent ||
                Boolean(request.blockingMessage) ||
                (selectedDependent?.eligibility.canSelectFirstSlot === true &&
                  (request.isAvailabilityLoading ||
                    Boolean(request.availabilityError)))
              }
            >
              {submitButtonLabel}
            </Button>
          )}
        </>
      }
    >
      <div className="max-h-[70vh] space-y-5 overflow-y-auto pr-1">
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-surface-muted p-1">
          <button
            type="button"
            aria-pressed={request.mode === "existing"}
            onClick={() => request.changeMode("existing")}
            className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${
              request.mode === "existing"
                ? "bg-white text-primary-dark shadow-sm"
                : "text-text-muted hover:text-text"
            }`}
          >
            Dependiente registrado
          </button>
          <button
            type="button"
            aria-pressed={request.mode === "new"}
            onClick={() => request.changeMode("new")}
            className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${
              request.mode === "new"
                ? "bg-white text-primary-dark shadow-sm"
                : "text-text-muted hover:text-text"
            }`}
          >
            Agregar nuevo
          </button>
        </div>

        {request.mode === "new" ? (
          <DependentRegistrationSection request={request} />
        ) : (
          <DependentValuationSection
            request={request}
            profileIsLoading={profileIsLoading}
            profileLoadError={profileLoadError}
            isDependentsLoading={isDependentsLoading}
            dependentsLoadError={dependentsLoadError}
            reloadDependents={reloadDependents}
            onOpenFollowUpPackage={onOpenFollowUpPackage}
            onClose={onClose}
          />
        )}

        {request.registrationNotice && (
          <InlineMessage tone="success">{request.registrationNotice}</InlineMessage>
        )}
        {request.submitError && (
          <InlineMessage tone="error">{request.submitError}</InlineMessage>
        )}
      </div>
    </Modal>
  );
}

function DependentRegistrationSection({
  request,
}: {
  readonly request: RequestState;
}) {
  return (
    <section aria-label="Registrar dependiente" className="space-y-4">
      <p>
        Registra los datos del menor para vincularlo a tu cuenta. Después podrás
        solicitar su valoración según su elegibilidad.
      </p>
      <DependentPersonFields
        fullName={request.registration.name}
        birthdate={request.registration.birthdate}
        gender={request.registration.gender}
        identityDocument={request.registration.identityDocument}
        confirmIdentityDocument={request.registration.identityDocument}
        errors={{
          fullName: request.registrationErrors.name,
          birthdate: request.registrationErrors.birthdate,
          gender: request.registrationErrors.gender,
          identityDocument: request.registrationErrors.identityDocument,
        }}
        onFullNameChange={(value) =>
          request.setRegistrationField("name", value)
        }
        onBirthdateChange={(value) =>
          request.setRegistrationField("birthdate", value)
        }
        onGenderChange={(value) => request.setRegistrationField("gender", value)}
        onIdentityDocumentChange={(value) =>
          request.setRegistrationField("identityDocument", value)
        }
        onConfirmIdentityDocumentChange={() => undefined}
        confirmIdentityDocumentLabel="Documento de identidad"
        identityDocumentLabel="Documento de identidad"
        identityDocumentHint="Escribe el número del registro civil o de la tarjeta de identidad."
        showConfirmIdentityDocument={false}
        layout="stacked"
      />
      <ValidatedSelectField
        label="Parentesco con el menor"
        value={request.registration.relationshipId}
        options={request.relationships}
        error={request.registrationErrors.relationshipId}
        onChange={(value) =>
          request.setRegistrationField(
            "relationshipId",
            value ? Number(value) : "",
          )
        }
      />
      {request.isRelationshipsLoading && (
        <LoadingStatus label="Cargando parentescos…" placement="section" />
      )}
      {request.relationshipsError && (
        <div className="flex flex-wrap items-center gap-3">
          <InlineMessage tone="error">{request.relationshipsError}</InlineMessage>
          <Button
            variant="secondary"
            onClick={request.reloadRelationships}
            disabled={request.isRelationshipsLoading}
          >
            Reintentar
          </Button>
        </div>
      )}
      {!request.isRelationshipsLoading &&
        !request.relationshipsError &&
        request.relationships.length === 0 && (
          <InlineMessage tone="error">
            No hay parentescos disponibles para registrar al dependiente.
          </InlineMessage>
        )}
    </section>
  );
}

function DependentValuationSection({
  request,
  profileIsLoading,
  profileLoadError,
  isDependentsLoading,
  dependentsLoadError,
  reloadDependents,
  onOpenFollowUpPackage,
  onClose,
}: {
  readonly request: RequestState;
  readonly profileIsLoading: boolean;
  readonly profileLoadError: string | null;
  readonly isDependentsLoading: boolean;
  readonly dependentsLoadError: string | null;
  readonly reloadDependents: () => void;
  readonly onOpenFollowUpPackage: Props["onOpenFollowUpPackage"];
  readonly onClose: () => void;
}) {
  return (
    <section aria-label="Solicitar valoración" className="space-y-4">
      {isDependentsLoading && (
        <LoadingStatus label="Cargando dependientes…" placement="section" />
      )}
      {dependentsLoadError && (
        <div className="flex flex-wrap items-center gap-3">
          <InlineMessage tone="error">{dependentsLoadError}</InlineMessage>
          <Button
            variant="secondary"
            onClick={reloadDependents}
            disabled={isDependentsLoading}
          >
            Reintentar
          </Button>
        </div>
      )}
      {!isDependentsLoading && request.dependents.length === 0 && (
        <InlineMessage tone="info">
          No tienes dependientes registrados. Selecciona «Agregar nuevo» para
          registrar uno.
        </InlineMessage>
      )}
      {request.dependents.length > 0 && (
        <ValidatedSelectField
          label="Dependiente"
          value={request.selectedDependentId ?? ""}
          options={request.dependents.map((dependent) => ({
            value: dependent.depId,
            label: dependent.name,
          }))}
          onChange={(value) =>
            request.setSelectedDependentId(value ? Number(value) : null)
          }
          emptyLabel="Selecciona un dependiente"
        />
      )}
      {request.selectedDependent && (
        <SelectedDependentValuation
          request={request}
          profileIsLoading={profileIsLoading}
          profileLoadError={profileLoadError}
          onOpenFollowUpPackage={onOpenFollowUpPackage}
          onClose={onClose}
        />
      )}
    </section>
  );
}

function SelectedDependentValuation({
  request,
  profileIsLoading,
  profileLoadError,
  onOpenFollowUpPackage,
  onClose,
}: {
  readonly request: RequestState;
  readonly profileIsLoading: boolean;
  readonly profileLoadError: string | null;
  readonly onOpenFollowUpPackage: Props["onOpenFollowUpPackage"];
  readonly onClose: () => void;
}) {
  const dependent = request.selectedDependent;
  if (!dependent) return null;

  return (
    <div className="space-y-4">
      {profileIsLoading && (
        <LoadingStatus label="Cargando tus datos…" placement="section" />
      )}
      {profileLoadError && (
        <InlineMessage tone="error">{profileLoadError}</InlineMessage>
      )}
      <p className="text-xs text-text-subtle">
        Parentesco: {dependent.relationshipDescription ?? "No especificado"}
      </p>
      {request.blockingMessage ? (
        <DependentBlockingMessage
          request={request}
          onOpenFollowUpPackage={onOpenFollowUpPackage}
          onClose={onClose}
        />
      ) : (
        <InitialDependentValuationForm
          request={request}
          profileIsLoading={profileIsLoading}
        />
      )}
    </div>
  );
}

function DependentBlockingMessage({
  request,
  onOpenFollowUpPackage,
  onClose,
}: {
  readonly request: RequestState;
  readonly onOpenFollowUpPackage: Props["onOpenFollowUpPackage"];
  readonly onClose: () => void;
}) {
  const dependent = request.selectedDependent;
  if (!dependent || !request.blockingMessage) return null;

  let action = null;
  if (
    dependent.eligibility.blockingReason ===
    "FOLLOW_UP_VALUATION_REQUIRED_WITH_TREATING_PSYCHOLOGIST"
  ) {
    action = (
      <button
        type="button"
        onClick={() =>
          onOpenFollowUpPackage(dependent.depId, dependent.name)
        }
        className="font-semibold text-primary underline"
      >
        Agendar continuidad en su paquete
      </button>
    );
  } else if (dependent.eligibility.carePackageState) {
    action = (
      <a
        href="#mis-paquetes"
        onClick={onClose}
        className="font-semibold text-primary underline"
      >
        Ver mis paquetes
      </a>
    );
  }

  return (
    <InlineMessage tone="info">
      {request.blockingMessage} {action}
    </InlineMessage>
  );
}

function InitialDependentValuationForm({
  request,
  profileIsLoading,
}: {
  readonly request: RequestState;
  readonly profileIsLoading: boolean;
}) {
  const dependent = request.selectedDependent;
  if (!dependent) return null;

  return (
    <>
      {!dependent.eligibility.canSelectFirstSlot && (
        <InlineMessage tone="info">
          La solicitud quedará pendiente de horario. Asistencia administrativa
          te contactará para acordar la fecha y la hora.
        </InlineMessage>
      )}
      {request.canRequestWithoutSlot && (
        <InlineMessage tone="info">
          No hay horarios disponibles para la primera valoración. Puedes enviar
          la solicitud sin fecha. Asistencia administrativa te contactará.
        </InlineMessage>
      )}
      {!profileIsLoading && request.missingProfileData.length > 0 && (
        <InlineMessage tone="error">
          Completa tus datos en «Editar mis datos»:{" "}
          {request.missingProfileData.join(", ")}.
        </InlineMessage>
      )}
      <AppointmentModeField
        department={request.residenceDepartment}
        value={request.appointmentMode}
        error={request.requestErrors.appType}
        onChange={request.setAppointmentMode}
        onBlur={() => undefined}
      />
      <ConsultationReasonField
        value={request.reason}
        error={undefined}
        onChange={request.setReason}
      />
      {dependent.eligibility.canSelectFirstSlot && !request.canRequestWithoutSlot && (
        <fieldset className="space-y-3">
          <legend className="font-semibold text-text">
            Horario de la valoración
          </legend>
          <p className="text-sm text-text-muted">
            Selecciona un horario disponible para la primera valoración de este
            dependiente.
          </p>
          <ConsultantSlotPicker
            availableDays={request.availableDays}
            slotsForDay={request.slotsForDay}
            isLoading={request.isAvailabilityLoading}
            error={request.availabilityError}
            onReload={request.reloadAvailability}
            selectedSlot={request.selectedSlot}
            onSelect={request.setSelectedSlot}
            disabled={request.isSaving}
          />
          {request.requestErrors.appDate && (
            <p role="alert" className="text-xs text-danger">
              {request.requestErrors.appDate}
            </p>
          )}
        </fieldset>
      )}
      <DataPolicyConsent
        checked={request.accepted}
        onChange={request.setAccepted}
        error={request.requestErrors.accepted}
        label={ACCOUNT_DEPENDENT_REQUEST_CONSENT}
      />
    </>
  );
}
