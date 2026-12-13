"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { allowsInPersonAppointments } from "@/config/residence-zones";
import { useForm } from "@/hooks/use-form";
import { ApiError } from "@/types/api-types";
import { scrollToFirstError } from "../lib/scroll-to-first-error";
import { submitConsultationRequest } from "../services/consultation-requests-service";
import { useGuardianRelationships } from "./use-guardian-relationships";
import { useConsultantAvailability } from "./use-consultant-availability";
import { buildSlotDateTime } from "@/lib/date/slot-datetime";
import type {
  AppointmentMode,
  CardType,
  ConsultantAvailabilitySlot,
  ConsultationRequestPayload,
  Gender,
  PatientType,
} from "../types/consultation-request-types";
import {
  validateGuardianRequest,
  validateSelfRequest,
  type RequestFormErrors,
  type RequestFormValues,
} from "../validation/consultation-request-validation";

/**
 * Initial values shared by self and guardian request forms.
 */
const EMPTY_FORM: RequestFormValues = {
  fullName: "",
  documentType: "",
  identityDocument: "",
  confirmIdentityDocument: "",
  birthDate: "",
  gender: "",
  email: "",
  confirmEmail: "",
  phone: "",
  appType: "virtual",
  relationship: "",
  minorFullName: "",
  minorBirthDate: "",
  minorGender: "",
  minorIdentityDocument: "",
  confirmMinorIdentityDocument: "",
  department: "",
  municipality: "",
  consultationReason: "",
  vulnerablePopulation: "",
  hasAcceptedDataPolicy: false,
  hasAcceptedGuardianDataPolicy: false,
  hasAcceptedMinorDataPolicy: false,
  appDate: "",
};

/**
 * Maps the optional vulnerable population answer to the API field.
 * No answer is not sent; "none" is sent as an empty list.
 * @param value Selected category.
 * @returns The vulnerabilities list, or undefined when not answered.
 */
function toVulnerabilities(
  value: RequestFormValues["vulnerablePopulation"],
): string[] | undefined {
  if (!value) return undefined;
  return value === "none" ? [] : [value];
}

/**
 * Display labels used in the validation error summary.
 */
const FIELD_LABELS: Record<keyof RequestFormValues, string> = {
  fullName: "Nombre completo",
  documentType: "Tipo de documento",
  identityDocument: "Número de documento",
  confirmIdentityDocument: "Confirmación del documento",
  birthDate: "Fecha de nacimiento",
  gender: "Género",
  email: "Correo",
  confirmEmail: "Confirmación del correo",
  phone: "Teléfono",
  appType: "Modalidad de la cita",
  relationship: "Parentesco",
  minorFullName: "Nombre del menor",
  minorBirthDate: "Fecha de nacimiento del menor",
  minorGender: "Género del menor",
  minorIdentityDocument: "Documento del menor",
  confirmMinorIdentityDocument: "Confirmación del documento del menor",
  department: "Departamento",
  municipality: "Municipio",
  consultationReason: "Motivo de la consulta",
  vulnerablePopulation: "Población vulnerable",
  hasAcceptedDataPolicy: "Autorización de datos",
  hasAcceptedGuardianDataPolicy: "Autorización de datos del acudiente",
  hasAcceptedMinorDataPolicy: "Autorización de datos del menor",
  appDate: "Horario de la cita de evaluación",
};

/**
 * Maps backend DTO property names to frontend form fields.
 */
const BACKEND_FIELDS: Record<string, keyof RequestFormValues> = {
  requesterName: "fullName",
  requesterCardType: "documentType",
  requesterIdentityDocument: "identityDocument",
  requesterContactNumber: "phone",
  requesterEmail: "email",
  requesterBirthdate: "birthDate",
  requesterGender: "gender",
  dependentName: "minorFullName",
  dependentIdentityDocument: "minorIdentityDocument",
  dependentBirthdate: "minorBirthDate",
  dependentGender: "minorGender",
  relationshipId: "relationship",
  appType: "appType",
  appReason: "consultationReason",
  residenceZone: "municipality",
  appDate: "appDate",
  vulnerabilities: "vulnerablePopulation",
};

/**
 * Maps backend validation codes to the related form field.
 */
const ERROR_CODE_FIELDS: Record<string, keyof RequestFormValues> = {
  REQUESTER_BIRTHDATE_REQUIRED: "birthDate",
  REQUESTER_MUST_BE_ADULT: "birthDate",
  INVALID_DEPENDENT_BIRTHDATE: "minorBirthDate",
  DEPENDENT_MUST_BE_MINOR: "minorBirthDate",
  DEPENDENT_SAME_DOCUMENT_AS_REQUESTER: "minorIdentityDocument",
  DEPENDENT_BELONGS_TO_ANOTHER_REQUESTER: "minorIdentityDocument",
  DEPENDENT_RELATIONSHIP_REQUIRED: "relationship",
  INVALID_RELATIONSHIP: "relationship",
  DEPENDENT_TERMS_NOT_ACCEPTED: "hasAcceptedMinorDataPolicy",
  INVALID_APPOINTMENT_DATE: "appDate",
  SCHEDULE_SLOT_TAKEN: "appDate",
  INVALID_VULNERABILITY: "vulnerablePopulation",
};

/** Mapping of error codes to user-facing messages */
const ERROR_CODE_MESSAGES: Record<string, string> = {
  DEPENDENT_SAME_DOCUMENT_AS_REQUESTER:
    "El documento del menor debe ser distinto al del acudiente.",
  DEPENDENT_BELONGS_TO_ANOTHER_REQUESTER:
    "Este documento del menor ya está asociado a otra cuenta. Verifica los datos o inicia sesión con la cuenta responsable.",
  SCHEDULE_SLOT_TAKEN:
    "Ese horario acaba de ser reservado. Selecciona otro horario disponible.",
};

/**
 * Maps package-flow conflicts to instructions for public requesters.
 * @param error Backend API error.
 * @returns A specific instruction for package-related conflicts, or undefined.
 */
function packageRequestErrorMessage(error: ApiError): string | undefined {
  const messages: Record<string, string> = {
    ACTIVE_CARE_PACKAGE_EXISTS:
      "Ya tienes un paquete activo. Inicia sesión y agenda tus sesiones desde «Mi espacio» → «Mis paquetes».",
    FOLLOW_UP_VALUATION_REQUIRED_WITH_TREATING_PSYCHOLOGIST:
      "Para solicitar una valoración de continuidad, inicia sesión y agenda desde «Mis paquetes» con tu psicólogo tratante.",
    SUGGESTED_CARE_PACKAGE_PENDING:
      "Ya hay una sugerencia de paquete pendiente de revisión por secretaría. Consulta el estado desde «Mi espacio».",
    VALUATION_ALREADY_IN_PROGRESS:
      "Ya tienes una valoración en curso. Inicia sesión para consultar su estado desde «Mi espacio».",
    NEWER_CARE_PACKAGE_EXISTS:
      "Hay un paquete más reciente para este paciente. Inicia sesión y continúa desde «Mi espacio» → «Mis paquetes».",
  };

  return messages[error.code ?? ""];
}

/**
 * User-facing fallback for unexpected backend failures.
 */
const SERVER_ERROR_MESSAGE =
  "No pudimos registrar tu solicitud. Si ya pediste una cita antes con estos datos, entra por Ingresar → Consultantes. Si el problema continúa, intenta más tarde o comunícate con la fundación.";

/**
 * Maps backend validation errors to frontend form fields.
 * @param error API error containing field errors or a validation code.
 * @returns Validation errors keyed by frontend form field.
 */
function mapServerErrors(error: ApiError): RequestFormErrors {
  const mapped: RequestFormErrors = {};

  for (const [property, message] of Object.entries(error.fieldErrors)) {
    const field = BACKEND_FIELDS[property];
    if (field) mapped[field] = message;
  }

  const codeField = error.code ? ERROR_CODE_FIELDS[error.code] : undefined;
  if (codeField) {
    mapped[codeField] =
      ERROR_CODE_MESSAGES[error.code ?? ""] ?? error.message;
  }

  return mapped;
}

/**
 * Combines department and municipality into the API residence field.
 * @param department Selected department.
 * @param municipality Selected municipality.
 * @returns Residence in "Municipality, Department" format, or undefined.
 */
function buildResidenceZone(
  department: string,
  municipality: string,
): string | undefined {
  if (!department || !municipality.trim()) return undefined;
  return `${municipality.trim()}, ${department}`;
}

/**
 * Manages validation, selection, and submission for public request forms.
 * @param patientType Request type, either self or dependent.
 * @returns Form state, field handlers, selected slot, and submit action.
 */
export function useConsultationRequestForm(patientType: PatientType) {
  const router = useRouter();
  const relationshipCatalog = useGuardianRelationships(
    patientType === "dependent",
  );
  const availability = useConsultantAvailability();
  const reloadConsultantAvailability = availability.reload;
  const [selectedSlot, setSelectedSlot] =
    useState<ConsultantAvailabilitySlot | null>(null);
  const canRequestWithoutSlot =
    !availability.isLoading &&
    !availability.error &&
    availability.availableDays.size === 0;
  const selectedSlotIsAvailable = Boolean(
    selectedSlot &&
      !availability.isLoading &&
      !availability.error &&
      availability
        .slotsForDay(selectedSlot.date)
        .some((slot) => slot.startTime === selectedSlot.startTime),
  );
  const validate = useCallback(
    (values: RequestFormValues): RequestFormErrors => {
      const requestErrors =
        patientType === "dependent"
          ? validateGuardianRequest(values)
          : validateSelfRequest(values);
      const currentErrors = { ...requestErrors };
      if (canRequestWithoutSlot) {
        delete currentErrors.appDate;
      } else if (!selectedSlotIsAvailable) {
        currentErrors.appDate = "Selecciona un horario disponible.";
      }
      return currentErrors;
    },
    [canRequestWithoutSlot, patientType, selectedSlotIsAvailable],
  );

  const form = useForm<RequestFormValues>({
    initialValues: EMPTY_FORM,
    validate,
  });

  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<RequestFormErrors>({});

  const { setValue: baseSetValue, submit } = form;

  /**
   * Updates a field and clears its previous backend validation error.
   * @param field Field to update.
   * @param value New field value.
   * @returns Nothing.
   */
  const setValue = useCallback(
    <K extends keyof RequestFormValues>(
      field: K,
      value: RequestFormValues[K],
    ) => {
      const forcesVirtualMode =
        field === "department" &&
        typeof value === "string" &&
        !allowsInPersonAppointments(value);

      setServerErrors((current) => {
        if (!current[field] && !(forcesVirtualMode && current.appType)) {
          return current;
        }
        const next = { ...current };
        delete next[field];
        if (forcesVirtualMode) delete next.appType;
        return next;
      });
      if (forcesVirtualMode) {
        baseSetValue("appType", "virtual");
      }
      baseSetValue(field, value);
    },
    [baseSetValue],
  );

  const errors = useMemo<RequestFormErrors>(
    () => ({ ...form.errors, ...serverErrors }),
    [form.errors, serverErrors],
  );

  const showSummary =
    form.wasSubmitted || Object.keys(serverErrors).length > 0;

  /**
   * Builds the visible labels for the current validation summary.
   * @returns Invalid field labels, or an empty array when hidden.
   */
  const errorSummary = useMemo(
    () =>
      showSummary
        ? (Object.keys(errors) as (keyof RequestFormValues)[]).map(
          (key) => FIELD_LABELS[key],
        )
        : [],
    [errors, showSummary],
  );

  /**
   * Updates the selected guardian relationship.
   * @param relationship Relationship identifier or empty value.
   * @returns Nothing.
   */
  const setRelationship = useCallback(
    (relationship: number | "") => {
      setValue("relationship", relationship);
    },
    [setValue],
  );

  /**
   * Updates the selected identity document type.
   * @param documentType Document type or empty value.
   * @returns Nothing.
   */
  const setDocumentType = useCallback(
    (documentType: CardType | "") => {
      setValue("documentType", documentType);
    },
    [setValue],
  );

  /**
   * Updates the requester's gender.
   * @param gender Gender code or empty value.
   * @returns Nothing.
   */
  const setGender = useCallback(
    (gender: Gender | "") => {
      setValue("gender", gender);
    },
    [setValue],
  );

  /**
   * Updates the dependent's gender.
   * @param gender Gender code or empty value.
   * @returns Nothing.
   */
  const setMinorGender = useCallback(
    (gender: Gender | "") => {
      setValue("minorGender", gender);
    },
    [setValue],
  );

  /**
   * Updates the appointment delivery mode.
   * @param appType Appointment mode or empty value.
   * @returns Nothing.
   */
  const setAppointmentMode = useCallback(
    (appType: AppointmentMode | "") => {
      setValue(
        "appType",
        allowsInPersonAppointments(form.values.department)
          ? appType
          : "virtual",
      );
    },
    [form.values.department, setValue],
  );

  /**
   * Updates requester data processing consent.
   * @param accepted Whether consent was accepted.
   * @returns Nothing.
   */
  const toggleDataPolicy = useCallback(
    (accepted: boolean) => {
      setValue("hasAcceptedDataPolicy", accepted);
    },
    [setValue],
  );

  /**
   * Updates guardian data processing consent.
   * @param accepted Whether consent was accepted.
   * @returns Nothing.
   */
  const toggleGuardianDataPolicy = useCallback(
    (accepted: boolean) => {
      setValue("hasAcceptedGuardianDataPolicy", accepted);
    },
    [setValue],
  );

  /**
   * Updates dependent data processing consent.
   * @param accepted Whether consent was accepted.
   * @returns Nothing.
   */
  const toggleMinorDataPolicy = useCallback(
    (accepted: boolean) => {
      setValue("hasAcceptedMinorDataPolicy", accepted);
    },
    [setValue],
  );

  /**
   * Currently selected evaluation appointment slot.
   */
  /**
   * Stores the selected slot and updates the form's appointment datetime.
   * @param slot Selected availability slot, or null to clear it.
   * @returns Nothing.
   */
  const selectSlot = useCallback(
    (slot: ConsultantAvailabilitySlot | null) => {
      setSelectedSlot(slot);
      if (slot) {
        setValue("appDate", buildSlotDateTime(slot.date, slot.startTime));
      } else {
        setValue("appDate", "");
      }
    },
    [setValue],
  );

  const reloadAvailability = useCallback(() => {
    selectSlot(null);
    reloadConsultantAvailability();
  }, [reloadConsultantAvailability, selectSlot]);

  /**
   * Builds the API payload for the active request type.
   * @param submitted Validated form values.
   * @returns The self or dependent request payload.
   */
  const buildPayload = useCallback(
    (submitted: RequestFormValues): ConsultationRequestPayload => {
      const residenceZone = buildResidenceZone(
        submitted.department,
        submitted.municipality,
      );

      if (patientType === "dependent") {
        const payload = {
          patientType: "dependent" as const,
          requesterName: submitted.fullName.trim(),
          requesterCardType: submitted.documentType as CardType,
          requesterIdentityDocument: submitted.identityDocument.trim(),
          requesterContactNumber: submitted.phone.trim(),
          requesterEmail: submitted.email.trim().toLowerCase(),
          requesterBirthdate: submitted.birthDate,
          requesterGender: submitted.gender as Gender,
          requesterTermsAccepted: submitted.hasAcceptedGuardianDataPolicy,
          dependentName: submitted.minorFullName.trim(),
          dependentIdentityDocument: submitted.minorIdentityDocument.trim(),
          dependentBirthdate: submitted.minorBirthDate,
          dependentGender: submitted.minorGender as Gender,
          dependentContactNumber: submitted.phone.trim(),
          relationshipId: submitted.relationship as number,
          dependentTermsAccepted: submitted.hasAcceptedMinorDataPolicy,
          appType: submitted.appType as AppointmentMode,
          appReason: submitted.consultationReason.trim(),
          residenceZone,
        };
        return selectedSlotIsAvailable && submitted.appDate
          ? { ...payload, appDate: submitted.appDate }
          : payload;
      }

      const payload = {
        patientType: "self" as const,
        requesterName: submitted.fullName.trim(),
        requesterCardType: submitted.documentType as CardType,
        requesterIdentityDocument: submitted.identityDocument.trim(),
        requesterContactNumber: submitted.phone.trim(),
        requesterEmail: submitted.email.trim().toLowerCase(),
        requesterBirthdate: submitted.birthDate,
        requesterGender: submitted.gender as Gender,
        requesterTermsAccepted: submitted.hasAcceptedDataPolicy,
        appType: submitted.appType as AppointmentMode,
        appReason: submitted.consultationReason.trim(),
        residenceZone,
        vulnerabilities: toVulnerabilities(submitted.vulnerablePopulation),
      };
      return selectedSlotIsAvailable && submitted.appDate
        ? { ...payload, appDate: submitted.appDate }
        : payload;
    },
    [patientType, selectedSlotIsAvailable],
  );

  /**
   * Submits the request and identifies fields rejected by the backend.
   * @returns Rejected form fields, or an empty array when none are identified.
   */
  const send = useCallback(async (): Promise<
    (keyof RequestFormValues)[]
  > => {
    if (
      patientType === "dependent" &&
      relationshipCatalog.relationships.length === 0
    ) {
      setSubmitError(
        relationshipCatalog.error ??
          "No pudimos verificar los parentescos. Intenta de nuevo.",
      );
      return [];
    }

    const submitted = submit();

    if (!submitted) {
      window.setTimeout(scrollToFirstError, 50);
      return [];
    }

    setIsSaving(true);
    setSubmitError(null);
    setServerErrors({});

    try {
      const payload = buildPayload(submitted);
      const result = await submitConsultationRequest(payload);

      const params = new URLSearchParams({
        radicado: String(result.appId),
      });
      if (payload.appDate) params.set("horario", payload.appDate);

      router.push(`/solicitar-cita/confirmacion?${params.toString()}`);
      return [];
    } catch (error: unknown) {
      if (!(error instanceof ApiError)) {
        setSubmitError(
          "No pudimos enviar tu solicitud. Intenta de nuevo en unos minutos.",
        );
        return [];
      }

      if (error.code === "AVAILABILITY_EXISTS") {
        reloadAvailability();
        setSubmitError(
          "Ahora hay horarios disponibles. Actualizamos el calendario; selecciona una franja para continuar.",
        );
        return [];
      }

      const mapped = mapServerErrors(error);
      const fields = Object.keys(mapped) as (keyof RequestFormValues)[];
      const packageErrorMessage = packageRequestErrorMessage(error);

      if (fields.length > 0) {
        setServerErrors(mapped);
        window.setTimeout(scrollToFirstError, 50);
      } else if (packageErrorMessage) {
        setSubmitError(packageErrorMessage);
      } else if (error.status >= 500) {
        setSubmitError(SERVER_ERROR_MESSAGE);
      } else {
        setSubmitError(error.message);
      }

      return fields;
    } finally {
      setIsSaving(false);
    }
  }, [
    submit,
    buildPayload,
    router,
    patientType,
    relationshipCatalog.relationships.length,
    relationshipCatalog.error,
    reloadAvailability,
  ]);

  return {
    ...form,
    errors,
    errorSummary,
    setValue,
    setRelationship,
    setDocumentType,
    setGender,
    setMinorGender,
    setAppointmentMode,
    toggleDataPolicy,
    toggleGuardianDataPolicy,
    toggleMinorDataPolicy,
    selectedSlot,
    setSelectedSlot: selectSlot,
    isSaving,
    submitError,
    send,
    relationships: relationshipCatalog.relationships.map((relationship) => ({
      value: relationship.relId,
      label: relationship.relDescription,
    })),
    isRelationshipsLoading: relationshipCatalog.isLoading,
    relationshipsError: relationshipCatalog.error,
    reloadRelationships: relationshipCatalog.reload,
    availableDays: availability.availableDays,
    slotsForDay: availability.slotsForDay,
    isAvailabilityLoading: availability.isLoading,
    availabilityError: availability.error,
    reloadAvailability,
    canRequestWithoutSlot,
  };
}