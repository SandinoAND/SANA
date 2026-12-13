import { afterEach, expect, it, vi } from "vitest";
import { request } from "@/services/api/http-client";

afterEach(() => vi.unstubAllGlobals());

it("takes the consultant to login after an expired session", async () => {
  const replace = vi.fn();
  vi.stubGlobal("window", { location: { replace } });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(
    { error: "SESSION_EXPIRED", message: "Access token is required" },
    { status: 401 },
  )));
  await expect(request("/appointments/1/cancel", { method: "PATCH" }))
    .rejects.toMatchObject({ status: 401, message: "Tu sesión expiró. Vuelve a iniciar sesión." });
  expect(replace).toHaveBeenCalledWith("/iniciar-sesion?motivo=expirada");
});
