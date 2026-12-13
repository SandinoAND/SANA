"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { requiresProfessionalData } from "@/config/roles";
import { ApiError } from "@/types/api-types";
import { useForm } from "@/hooks/use-form";
import { getUserMutationErrorMessage } from "../lib/user-error-message";
import { createUser } from "../services/users-service";
import {
  validateUserForm,
  type UserFormValues,
} from "../validation/user-validation";

/**
 * Defines the empty form.
 */
const EMPTY_FORM: UserFormValues = {
  fullName: "",
  identityDocument: "",
  confirmIdentityDocument: "",
  email: "",
  confirmEmail: "",
  contactNumber: "",
  roleIds: [],
  licenseNumber: "",
  speciality: "",
};

/** Manages user creation form state and submission. */
export function useUserCreateForm() {
  const router = useRouter();
  const form = useForm<UserFormValues>({
    initialValues: EMPTY_FORM,
    validate: validateUserForm,
  });

  const [isSaving, setIsSaving] = useState(false);
  const [documentError, setDocumentError] = useState<{ value: string; message: string } | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const { values, setValue, submit } = form;

  const toggleRole = useCallback(
    (roleId: number) => {
      const current = values.roleIds;
      if (current.includes(roleId)) {
        setValue("roleIds", []);
        return;
      }

      setValue(
        "roleIds",
        [roleId],
      );
    },
    [values.roleIds, setValue],
  );

  const needsProfessionalData = requiresProfessionalData(values.roleIds);

  const save = useCallback(async () => {
    const submitted = submit();
    if (!submitted) return;

    setIsSaving(true);
    setSubmitError(null);
    setDocumentError(null);

    try {
      const result = await createUser({
        fullName: submitted.fullName.trim(),
        identityDocument: submitted.identityDocument.trim(),
        email: submitted.email.trim().toLowerCase(),
        contactNumber: submitted.contactNumber.trim(),
        roleIds: submitted.roleIds,
        professionalData: needsProfessionalData
          ? {
              licenseNumber: submitted.licenseNumber.trim(),
              speciality: submitted.speciality.trim(),
            }
          : undefined,
      });

      // Pass the reactivation state so the list page can show its banner.
      if (result.wasReactivated) {
        router.push("/usuarios?reactivated=1");
        return;
      }

      router.push("/usuarios");
    } catch (error: unknown) {
      if (error instanceof ApiError && error.fieldErrors.identityDocument) {
        setDocumentError({ value: submitted.identityDocument, message: error.fieldErrors.identityDocument });
        return;
      }
      setSubmitError(
        getUserMutationErrorMessage(error, "No pudimos crear la cuenta."),
      );
    } finally {
      setIsSaving(false);
    }
  }, [submit, needsProfessionalData, router]);

  return {
    ...form,
    errors: documentError?.value === values.identityDocument
      ? { ...form.errors, identityDocument: documentError.message }
      : form.errors,
    toggleRole,
    needsProfessionalData,
    isSaving,
    submitError,
    save,
    cancel: () => router.push("/usuarios"),
  };
}