import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  getAccessToken: vi.fn(),
}));

vi.mock("@/lib/auth0", () => ({
  auth0: { getAccessToken: mocks.getAccessToken },
}));

import { GET, PATCH, POST } from "../../src/app/api/backend/[...path]/route";

const routeContext = (path: string[]) => ({
  params: Promise.resolve({ path }),
});

describe("backend API route authentication forwarding", () => {
  const cancel = () => PATCH(
    new Request("https://sana.example.com/api/backend/appointments/1/cancel", {
      method: "PATCH", body: "{}",
    }),
    routeContext(["appointments", "1", "cancel"]),
  );

  it("renews a rejected token once before cancelling", async () => {
    vi.stubGlobal("fetch", mocks.fetch);
    mocks.getAccessToken.mockResolvedValueOnce({ token: "old" }).mockResolvedValueOnce({ token: "new" });
    mocks.fetch.mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect((await cancel()).status).toBe(204);
    expect(mocks.getAccessToken).toHaveBeenLastCalledWith({ refresh: true });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch.mock.calls[1][1].headers.Authorization).toBe("Bearer new");
  });

  it("hides technical errors when the session cannot be renewed", async () => {
    vi.stubGlobal("fetch", mocks.fetch);
    mocks.getAccessToken.mockRejectedValueOnce(new Error("missing session"));
    mocks.fetch.mockResolvedValueOnce(new Response("Access token is required", { status: 401 }));
    const response = await cancel();
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "SESSION_EXPIRED" });
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("does not forward the active session for public appointment requests", async () => {
    const body = JSON.stringify({
      patientType: "self",
      requesterName: "Consultante de prueba",
      requesterEmail: "consultante@example.com",
    });
    mocks.fetch.mockResolvedValue(
      new Response(JSON.stringify({ appId: 1 }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", mocks.fetch);

    const response = await POST(
      new Request("https://sana.example.com/api/backend/appointments/request", {
        method: "POST",
        body,
        headers: { "Content-Type": "application/json" },
      }),
      routeContext(["appointments", "request"]),
    );

    const [, options] = mocks.fetch.mock.calls[0] ?? [];
    expect(response.status).toBe(201);
    expect(mocks.getAccessToken).not.toHaveBeenCalled();
    expect(options.headers).not.toHaveProperty("Authorization");
    expect(options.body).toBe(body);
  });

  it("continues forwarding the active session for authenticated routes", async () => {
    mocks.getAccessToken.mockResolvedValue({ token: "session-token" });
    mocks.fetch.mockResolvedValue(
      new Response("[]", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", mocks.fetch);

    await GET(
      new Request("https://sana.example.com/api/backend/appointments/mine"),
      routeContext(["appointments", "mine"]),
    );

    const [, options] = mocks.fetch.mock.calls[0] ?? [];
    expect(mocks.getAccessToken).toHaveBeenCalledOnce();
    expect(options.headers).toHaveProperty(
      "Authorization",
      "Bearer session-token",
    );
  });

  it("downloads the public user manual without forwarding a session and preserves binary PDF bytes", async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0xff, 0xd8]);
    mocks.fetch.mockResolvedValue(
      new Response(pdfBytes, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition":
            'attachment; filename="SANA_Manual_de_Usuario.pdf"',
          "Content-Length": String(pdfBytes.byteLength),
          "Cache-Control": "public, max-age=3600",
        },
      }),
    );
    vi.stubGlobal("fetch", mocks.fetch);

    const response = await GET(
      new Request("https://sana.example.com/api/backend/manuals/user"),
      routeContext(["manuals", "user"]),
    );

    const [, options] = mocks.fetch.mock.calls[0] ?? [];
    expect(response.status).toBe(200);
    expect(mocks.getAccessToken).not.toHaveBeenCalled();
    expect(options.headers).not.toHaveProperty("Authorization");
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="SANA_Manual_de_Usuario.pdf"',
    );
    expect(response.headers.get("content-length")).toBe(
      String(pdfBytes.byteLength),
    );
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pdfBytes);
  });

  it("forwards the session token and binary payload for the administrator technical manual", async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0xfe, 0x00]);
    mocks.getAccessToken.mockResolvedValue({ token: "admin-token" });
    mocks.fetch.mockResolvedValue(
      new Response(pdfBytes, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition":
            'attachment; filename="SANA_Manual_Tecnico.pdf"',
          "Cache-Control": "private, no-store",
        },
      }),
    );
    vi.stubGlobal("fetch", mocks.fetch);

    const response = await GET(
      new Request("https://sana.example.com/api/backend/manuals/technical"),
      routeContext(["manuals", "technical"]),
    );

    const [, options] = mocks.fetch.mock.calls[0] ?? [];
    expect(response.status).toBe(200);
    expect(mocks.getAccessToken).toHaveBeenCalledOnce();
    expect(options.headers).toHaveProperty(
      "Authorization",
      "Bearer admin-token",
    );
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="SANA_Manual_Tecnico.pdf"',
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(pdfBytes);
  });
});
