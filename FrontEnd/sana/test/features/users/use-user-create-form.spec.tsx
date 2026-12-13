// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/types/api-types";
import { createUser } from "@/features/users/services/users-service";
import { useUserCreateForm } from "@/features/users/hooks/use-user-create-form";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/features/users/services/users-service", () => ({
  createUser: vi.fn(),
}));

describe("useUserCreateForm role selection", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows the duplicate document error next to the field until corrected", async () => {
    const { result } = renderHook(() => useUserCreateForm());
    const message = "Verifica el documento.";
    vi.mocked(createUser).mockRejectedValueOnce(
      new ApiError(message, 409, { identityDocument: message }, "DOCUMENT_ALREADY_REGISTERED"),
    );
    act(() => result.current.reset({
      ...result.current.values,
      fullName: "Ana Ejemplo",
      identityDocument: "88776655",
      confirmIdentityDocument: "88776655",
      email: "ana@gmail.com",
      confirmEmail: "ana@gmail.com",
      contactNumber: "3001234567",
      roleIds: [1],
    }));
    await act(async () => result.current.save());
    expect(result.current.errors.identityDocument).toBe(message);
    act(() => result.current.setValue("identityDocument", "88776656"));
    expect(result.current.errors.identityDocument).toBeUndefined();
  });

  it("allows one role to be selected, replaced, and cleared", () => {
    const { result } = renderHook(() => useUserCreateForm());

    act(() => result.current.toggleRole(4));
    expect(result.current.values.roleIds).toEqual([4]);

    act(() => result.current.toggleRole(1));
    expect(result.current.values.roleIds).toEqual([1]);

    act(() => result.current.toggleRole(1));
    expect(result.current.values.roleIds).toEqual([]);
  });
});
