"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import PublicHeader from "@/components/navigation/public-header";
import PublicFooter from "@/components/navigation/public-footer";
import InlineMessage from "@/components/feedback/inline-message";
import LoadingStatus from "@/components/feedback/loading-status";
import TextField from "@/components/forms/text-field";
import Button from "@/components/ui/button";
import { REQUEST_CONTENT } from "@/content/consultation-request";
import { keepDigits } from "@/lib/format/text";
import EmergencyNotice from "@/components/legal/emergency-notice";
import {
  GUARDIAN_DATA_TREATMENT_CONSENT,
  GUARDIAN_REQUEST_NOTICE,
} from "@/content/legal";
import AppointmentModeField from "../components/appointment-mode-field";
import ConfirmedField from "../components/confirmed-field";
import ConsultationReasonField from "../components/consultation-reason-field";
import DataPolicyConsent from "../components/data-policy-consent";
import DependentPersonFields from "../components/dependent-person-fields";
import EvaluationAppointmentSection from "../components/evaluation-appointment-section";
import ResidenceFields from "../components/residence-fields";
import ValidatedSelectField from "../components/validated-select-field";
import { useConsultationRequestForm } from "../hooks/use-consultation-request-form";
import { getRequestSubmitLabel } from "../lib/request-submit-label";
import { scrollToFirstError } from "../lib/scroll-to-first-error";
import {
  validateFullName,
  validateIdentityDocument,
  validateConfirmIdentityDocument,
  validateDocumentType,
  validateAdultBirthDate,
  validateGender,
  validateRelationship,
  validateEmail,
  validateConfirmEmail,
  validatePhone,
  validateMinorBirthDate,
  validateMinorIdentityDocument,
  validateConfirmMinorIdentityDocument,
  validateDistinctIdentityDocuments,
  type RequestFormValues,
} from "../validation/consultation-request-validation";
import type { CardType, Gender } from "../types/consultation-request-types";

/**
 * Content configuration for the guardian request form.
 */
const { guardianForm } = REQUEST_CONTENT;

/**
 * Document types available in the guardian request form.
 */
const DOCUMENT_TYPES: { value: CardType; label: string }[] = [
  { value: "CC", label: "Cédula de ciudadanía" },
  { value: "CE", label: "Cédula de extranjería" },
];

/**
 * Gender options available in the guardian request form.
 */
const GENDER_OPTIONS: { value: Gender; label: string }[] = [
  { value: "M", label: "Hombre" },
  { value: "F", label: "Mujer" },
  { value: "O", label: "Otro" },
  { value: "P", label: "No quiero especificar" },
];

/**
 * Fields validated before advancing from the guardian request's first step.
 */
const STEP1_FIELDS: (keyof RequestFormValues)[] = [
  "fullName",
  "documentType",
  "identityDocument",
  "confirmIdentityDocument",
  "birthDate",
  "gender",
  "relationship",
  "email",
  "confirmEmail",
  "phone",
  "minorFullName",
  "minorBirthDate",
  "minorIdentityDocument",
  "confirmMinorIdentityDocument",
  "minorGender",
];

/**
 * Returns labels for invalid fields in the first form step.
 * @param values The current form values.
 * @returns Labels of fields that failed validation.
 */
function getStep1Failed(values: RequestFormValues): string[] {
  const checks: [string, string | undefined][] = [
    ["Nombre completo", validateFullName(values.fullName)],
    ["Tipo de documento", validateDocumentType(values.documentType)],
    ["Número de documento", validateIdentityDocument(values.identityDocument)],
    [
      "Confirmación del documento",
      validateConfirmIdentityDocument(
        values.identityDocument,
        values.confirmIdentityDocument,
      ),
    ],
    ["Tu fecha de nacimiento", validateAdultBirthDate(values.birthDate)],
    ["Tu género", validateGender(values.gender)],
    ["Parentesco", validateRelationship(values.relationship)],
    ["Correo", validateEmail(values.email)],
    [
      "Confirmación del correo",
      validateConfirmEmail(values.email, values.confirmEmail),
    ],
    ["Teléfono", validatePhone(values.phone)],
    ["Nombre del menor", validateFullName(values.minorFullName)],
    [
      "Fecha de nacimiento del menor",
      validateMinorBirthDate(values.minorBirthDate),
    ],
    [
      "Documento del menor",
      validateMinorIdentityDocument(values.minorIdentityDocument) ??
        validateDistinctIdentityDocuments(
          values.minorIdentityDocument,
          values.identityDocument,
        ),
    ],
    [
      "Confirmación del documento del menor",
      validateConfirmMinorIdentityDocument(
        values.minorIdentityDocument,
        values.confirmMinorIdentityDocument,
      ),
    ],
    ["Género del menor", validateGender(values.minorGender)],
  ];

  return checks.filter(([, error]) => error).map(([label]) => label);
}

function getStepSummary(
  step: 1 | 2,
  step1Attempted: boolean,
  values: RequestFormValues,
  errorSummary: string[],
): string[] {
  if (step !== 1 || !step1Attempted) return errorSummary;

  const step1Failed = getStep1Failed(values);
  return step1Failed.length > 0 ? step1Failed : errorSummary;
}

/**
 * Renders the guardian request form for a dependent.
 * @returns The guardian request page.
 */
export default function GuardianRequestPage() {
  const [step, setStep] = useState<1 | 2>(1);
  const [step1Attempted, setStep1Attempted] = useState(false);

  const {
    values,
    errors,
    errorSummary,
    isSaving,
    submitError,
    relationships,
    isRelationshipsLoading,
    relationshipsError,
    reloadRelationships,
    setValue,
    setFieldTouched,
    setRelationship,
    setDocumentType,
    setGender,
    setMinorGender,
    setAppointmentMode,
    toggleGuardianDataPolicy,
    toggleMinorDataPolicy,
    selectedSlot,
    setSelectedSlot,
    availableDays,
    slotsForDay,
    isAvailabilityLoading,
    availabilityError,
    reloadAvailability,
    canRequestWithoutSlot,
    send,
  } = useConsultationRequestForm("dependent");

  const summary = getStepSummary(step, step1Attempted, values, errorSummary);
  const submitButtonLabel = getRequestSubmitLabel(
    isSaving,
    canRequestWithoutSlot,
    guardianForm.submit,
  );

  /**
   * Validates the first step and advances when all its fields are valid.
   * @returns Nothing.
   */
  function goToStep2() {
    STEP1_FIELDS.forEach((field) => setFieldTouched(field));
    setStep1Attempted(true);

    if (relationships.length === 0) return;

    if (getStep1Failed(values).length === 0) {
      setStep(2);
      return;
    }

    window.setTimeout(scrollToFirstError, 50);
  }

  /**
   * Submits the request and returns to step one if it has invalid fields.
   * @returns A promise that resolves after submission handling completes.
   */
  async function handleSend() {
    const rejected = await send();

    if (rejected.some((field) => STEP1_FIELDS.includes(field))) {
      setStep(1);
    }
  }

  return (
    <div className="flex min-h-full flex-col">
      <PublicHeader />

      <main className="relative flex-1 overflow-hidden">
        <div className="relative z-10 mx-auto max-w-3xl px-6 py-16">
          <Link
            href="/solicitar-cita"
            className="inline-flex items-center gap-2 text-sm text-text-muted transition hover:text-primary"
          >
            <ArrowLeft size={16} aria-hidden />
            Volver
          </Link>

          <div className="mt-6 flex items-center gap-3">
            {guardianForm.steps.map((label, index) => {
              const stepNumber = (index + 1) as 1 | 2;
              const isActive = stepNumber === step;
              const isDone = stepNumber < step;

              return (
                <div key={label} className="flex items-center gap-3">
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                      isActive || isDone
                        ? "bg-primary text-white"
                        : "bg-surface-muted text-text-subtle"
                    }`}
                  >
                    {stepNumber}
                  </span>
                  <span
                    className={`text-xs font-semibold ${
                      isActive ? "text-primary" : "text-text-subtle"
                    }`}
                  >
                    {label}
                  </span>
                  {stepNumber === 1 && (
                    <span className="h-px w-8 bg-border" aria-hidden />
                  )}
                </div>
              );
            })}
          </div>

          <h1 className="mt-6 font-display text-3xl font-extrabold text-primary-dark sm:text-4xl">
            {guardianForm.title}
          </h1>

          <p className="mt-3 text-sm text-text-muted">
            {guardianForm.description}
          </p>

          <EmergencyNotice className="mt-6" />

          {step === 1 ? (
            <div className="mt-8 space-y-8 rounded-2xl border border-border bg-surface p-6">
              <fieldset className="space-y-5">
                <legend className="text-sm font-semibold text-text">
                  {guardianForm.sections.guardian}
                </legend>

                <TextField
                  label={guardianForm.fields.fullName}
                  required
                  value={values.fullName}
                  error={errors.fullName}
                  maxLength={100}
                  onChange={(value) => setValue("fullName", value)}
                  onBlur={() => setFieldTouched("fullName")}
                />

                <div className="grid gap-5 sm:grid-cols-[160px_1fr]">
                  <label className="block">
                    <span className="text-sm font-semibold text-text">
                      Tipo{" "}
                      <span className="text-danger" aria-hidden>
                        *
                      </span>
                    </span>
                    <select
                      value={values.documentType}
                      onChange={(event) =>
                        setDocumentType(event.target.value as CardType | "")
                      }
                      onBlur={() => setFieldTouched("documentType")}
                      aria-invalid={errors.documentType ? true : undefined}
                      className="mt-2 w-full cursor-pointer rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary/40"
                    >
                      <option value="">Selecciona</option>
                      {DOCUMENT_TYPES.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    {errors.documentType && (
                      <span role="alert" className="mt-1.5 block text-xs text-danger">
                        {errors.documentType}
                      </span>
                    )}
                  </label>

                  <TextField
                    label={guardianForm.fields.identityDocument}
                    required
                    inputMode="numeric"
                    value={values.identityDocument}
                    error={errors.identityDocument}
                    maxLength={12}
                    onChange={(value) =>
                      setValue("identityDocument", keepDigits(value))
                    }
                    onBlur={() => setFieldTouched("identityDocument")}
                  />
                </div>

                <TextField
                  label="Confirma el número de documento"
                  required
                  inputMode="numeric"
                  value={values.confirmIdentityDocument}
                  error={errors.confirmIdentityDocument}
                  maxLength={12}
                  placeholder="Escríbelo de nuevo"
                  hint="Por seguridad, escríbelo manualmente; no se permite pegar."
                  preventPaste
                  onChange={(value) =>
                    setValue("confirmIdentityDocument", keepDigits(value))
                  }
                  onBlur={() => setFieldTouched("confirmIdentityDocument")}
                />

                <p className="rounded-xl bg-primary-soft/40 px-4 py-3 text-xs text-text-muted">
                  ¿Ya pediste una cita antes? Entra por Ingresar → Consultantes
                  con tu cuenta de Google para ver cómo va.
                </p>

                <div className="grid gap-5 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-sm font-semibold text-text">
                      Tu fecha de nacimiento{" "}
                      <span className="text-danger" aria-hidden>
                        *
                      </span>
                    </span>
                    <input
                      type="date"
                      value={values.birthDate}
                      max={new Date().toISOString().split("T")[0]}
                      onChange={(event) =>
                        setValue("birthDate", event.target.value)
                      }
                      onBlur={() => setFieldTouched("birthDate")}
                      aria-invalid={errors.birthDate ? true : undefined}
                      className="mt-2 w-full rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary/40"
                    />
                    <span className="mt-1.5 block text-xs text-text-subtle">
                      Debes ser mayor de edad para solicitar la cita.
                    </span>
                    {errors.birthDate && (
                      <span role="alert" className="mt-1.5 block text-xs text-danger">
                        {errors.birthDate}
                      </span>
                    )}
                  </label>

                  <label className="block">
                    <span className="text-sm font-semibold text-text">
                      Género{" "}
                      <span className="text-danger" aria-hidden>
                        *
                      </span>
                    </span>
                    <select
                      value={values.gender}
                      onChange={(event) =>
                        setGender(event.target.value as Gender | "")
                      }
                      onBlur={() => setFieldTouched("gender")}
                      aria-invalid={errors.gender ? true : undefined}
                      className="mt-2 w-full cursor-pointer rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary/40"
                    >
                      <option value="">Selecciona</option>
                      {GENDER_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    {errors.gender && (
                      <span role="alert" className="mt-1.5 block text-xs text-danger">
                        {errors.gender}
                      </span>
                    )}
                  </label>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <TextField
                    label={guardianForm.fields.phone}
                    required
                    type="tel"
                    inputMode="numeric"
                    value={values.phone}
                    error={errors.phone}
                    maxLength={12}
                    onChange={(value) => setValue("phone", keepDigits(value))}
                    onBlur={() => setFieldTouched("phone")}
                  />

                  <ValidatedSelectField
                    label={guardianForm.fields.relationship}
                    value={values.relationship}
                    options={relationships}
                    emptyLabel="Selecciona una opción"
                    error={errors.relationship}
                    onChange={(relationship) =>
                      setRelationship(
                        relationship
                          ? Number(relationship)
                          : "",
                      )
                    }
                    onBlur={() => setFieldTouched("relationship")}
                  />
                </div>
                {isRelationshipsLoading && (
                  <LoadingStatus
                    label="Cargando parentescos…"
                    placement="inline"
                  />
                )}
                {relationshipsError && (
                  <div className="flex flex-wrap items-center gap-3">
                    <InlineMessage tone="error">{relationshipsError}</InlineMessage>
                    <Button
                      variant="secondary"
                      onClick={reloadRelationships}
                      disabled={isRelationshipsLoading}
                    >
                      Reintentar
                    </Button>
                  </div>
                )}
                {!isRelationshipsLoading &&
                  !relationshipsError &&
                  relationships.length === 0 && (
                    <InlineMessage tone="error">
                      No hay parentescos disponibles para continuar.
                    </InlineMessage>
                  )}

                <ConfirmedField
                  label={guardianForm.fields.email}
                  confirmLabel="Confirma tu correo"
                  type="email"
                  inputMode="email"
                  value={values.email}
                  confirmValue={values.confirmEmail}
                  error={errors.email}
                  confirmError={errors.confirmEmail}
                  onChange={(value) => setValue("email", value)}
                  onConfirmChange={(value) => setValue("confirmEmail", value)}
                  onBlur={() => setFieldTouched("email")}
                  onConfirmBlur={() => setFieldTouched("confirmEmail")}
                />
              </fieldset>

              <fieldset className="space-y-5">
                <legend className="text-sm font-semibold text-text">
                  {guardianForm.sections.minor}
                </legend>

                <DependentPersonFields
                  fullName={values.minorFullName}
                  birthdate={values.minorBirthDate}
                  gender={values.minorGender}
                  identityDocument={values.minorIdentityDocument}
                  confirmIdentityDocument={values.confirmMinorIdentityDocument}
                  errors={{
                    fullName: errors.minorFullName,
                    birthdate: errors.minorBirthDate,
                    gender: errors.minorGender,
                    identityDocument: errors.minorIdentityDocument,
                    confirmIdentityDocument:
                      errors.confirmMinorIdentityDocument,
                  }}
                  onFullNameChange={(value) =>
                    setValue("minorFullName", value)
                  }
                  onBirthdateChange={(value) =>
                    setValue("minorBirthDate", value)
                  }
                  onGenderChange={setMinorGender}
                  onIdentityDocumentChange={(value) =>
                    setValue("minorIdentityDocument", value)
                  }
                  onConfirmIdentityDocumentChange={(value) =>
                    setValue("confirmMinorIdentityDocument", value)
                  }
                  onFullNameBlur={() => setFieldTouched("minorFullName")}
                  onBirthdateBlur={() => setFieldTouched("minorBirthDate")}
                  onGenderBlur={() => setFieldTouched("minorGender")}
                  onIdentityDocumentBlur={() =>
                    setFieldTouched("minorIdentityDocument")
                  }
                  onConfirmIdentityDocumentBlur={() =>
                    setFieldTouched("confirmMinorIdentityDocument")
                  }
                  nameLabel={guardianForm.fields.minorFullName}
                  birthdateLabel={guardianForm.fields.minorBirthDate}
                  genderLabel="Género del menor"
                />

              </fieldset>

              <p className="flex items-start gap-2 text-xs leading-relaxed text-text-subtle">
                <ShieldCheck size={16} className="mt-0.5 shrink-0" aria-hidden />
                {guardianForm.privacyNote}
              </p>

              {summary.length > 0 && (
                <InlineMessage tone="error">
                  Revisa estos campos: {summary.join(", ")}.
                </InlineMessage>
              )}
            </div>
          ) : (
            <div className="mt-8 space-y-8 rounded-2xl border border-border bg-surface p-6">
              <fieldset className="space-y-5">
                <legend className="text-sm font-semibold text-text">
                  {guardianForm.sections.detail}
                </legend>

                <ResidenceFields
                  department={values.department}
                  municipality={values.municipality}
                  municipalityError={errors.municipality}
                  helperText="El departamento donde vive el menor."
                  onDepartmentChange={(value) => {
                    setValue("department", value);
                    setValue("municipality", "");
                  }}
                  onMunicipalityChange={(value) => setValue("municipality", value)}
                  onMunicipalityBlur={() => setFieldTouched("municipality")}
                />

                <AppointmentModeField
                  department={values.department}
                  value={values.appType}
                  error={errors.appType}
                  onChange={setAppointmentMode}
                  onBlur={() => setFieldTouched("appType")}
                />

                <ConsultationReasonField
                  value={values.consultationReason}
                  error={errors.consultationReason}
                  rows={4}
                  placeholder="Opcional. Esta información nos ayuda a orientar al profesional más adecuado."
                  onChange={(value) =>
                    setValue("consultationReason", value)
                  }
                />

                <p className="rounded-xl bg-primary-soft/40 p-4 text-sm text-text-muted">
                  Si eliges un horario, la cita del menor queda confirmada al
                  enviar la solicitud. Si no hay horarios, puedes enviarla sin fecha.
                  Asistencia administrativa te contactará para coordinar el horario.
                </p>
              </fieldset>

              <EvaluationAppointmentSection
                selectedSlot={selectedSlot}
                onSelect={setSelectedSlot}
                error={errors.appDate}
                availableDays={availableDays}
                slotsForDay={slotsForDay}
                isLoading={isAvailabilityLoading}
                loadError={availabilityError}
                reload={reloadAvailability}
                canRequestWithoutSlot={canRequestWithoutSlot}
                disabled={isSaving}
              />

              <div className="space-y-3">
                <p className="flex items-start gap-2 text-xs leading-relaxed text-text-muted">
                  <ShieldCheck size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden />
                  {GUARDIAN_REQUEST_NOTICE}
                </p>

                <DataPolicyConsent
                  checked={values.hasAcceptedGuardianDataPolicy}
                  onChange={toggleGuardianDataPolicy}
                  error={errors.hasAcceptedGuardianDataPolicy}
                  label={GUARDIAN_DATA_TREATMENT_CONSENT}
                />

                <DataPolicyConsent
                  checked={values.hasAcceptedMinorDataPolicy}
                  onChange={toggleMinorDataPolicy}
                  error={errors.hasAcceptedMinorDataPolicy}
                  policyType="dependent_consent"
                />
              </div>

              {summary.length > 0 && (
                <InlineMessage tone="error">
                  Revisa estos campos: {summary.join(", ")}.
                </InlineMessage>
              )}

              {submitError && (
                <InlineMessage tone="error">{submitError}</InlineMessage>
              )}
            </div>
          )}

          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            {step === 1 ? (
              <Button
                onClick={goToStep2}
                disabled={isRelationshipsLoading || relationships.length === 0}
              >
                {guardianForm.nextStep}
              </Button>
            ) : (
              <>
                <Button variant="secondary" onClick={() => setStep(1)}>
                  {guardianForm.previousStep}
                </Button>
                <Button
                  onClick={handleSend}
                  disabled={isSaving || isAvailabilityLoading}
                >
                  {submitButtonLabel}
                </Button>
              </>
            )}
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}