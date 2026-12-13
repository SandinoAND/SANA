import { auth0 } from "@/lib/auth0";

/**
 * Defines the backend url.
 */
const BACKEND_URL = process.env.BACKEND_API_URL ?? "http://localhost:3000/api/v1";

/**
 * Client IP as reported by the hosting edge. Vercel overwrites both headers,
 * so the browser cannot spoof them. The backend reads it through
 * X-Forwarded-For when TRUST_PROXY_HOPS is configured.
 * @param request HTTP request to process.
 * @returns Result of the operation.
 */
function clientIp(request: Request): string | undefined {
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined;
}

/**
 * Proxies requests to the backend with the session token when available.
 * Public endpoints can be forwarded without a session; backend guards remain
 * responsible for enforcing authentication and authorization.
 *
 * `auth0.getAccessToken()` throws `AccessTokenError` when no session exists.
 * @param request HTTP request to process.
 * @param context Route execution context.
 */
async function forward(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const routePath = path.join("/");
  const isPublicWithoutSession =
    (request.method === "POST" && routePath === "appointments/request") ||
    (request.method === "GET" && routePath === "manuals/user");

  let token: string | undefined;
  if (!isPublicWithoutSession) {
    try {
      const accessToken = await auth0.getAccessToken();
      token = accessToken?.token;
    } catch {
      // Forward requests without Authorization when no session is active.
      token = undefined;
    }
  }

  const url = new URL(request.url);
  const target = `${BACKEND_URL}/${path.join("/")}${url.search}`;
  const body = ["GET", "HEAD"].includes(request.method)
    ? undefined
    : await request.text();

  const forwardedFor = clientIp(request);

  const send = (accessToken?: string) =>
    fetch(target, {
      method: request.method,
      headers: {
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(forwardedFor ? { "X-Forwarded-For": forwardedFor } : {}),
        "Content-Type": "application/json",
        Origin: process.env.APP_BASE_URL ?? "http://localhost:5173",
      },
      body: body || undefined,
      cache: "no-store",
    });

  let response: Response;
  try {
    response = await send(token);
    // The SDK handles expiration. Retry once if the guard rejected a cached token.
    if (response.status === 401 && token) {
      const renewed = await auth0.getAccessToken({ refresh: true }).catch(() => null);
      if (renewed?.token && renewed.token !== token) {
        await response.body?.cancel();
        response = await send(renewed.token);
      }
    }
    if (response.status === 401 && !isPublicWithoutSession) {
      return Response.json(
        { error: "SESSION_EXPIRED", message: "Tu sesión expiró. Vuelve a iniciar sesión." },
        { status: 401 },
      );
    }
  } catch {
    return Response.json(
      { message: "No pudimos conectarnos con el servidor." },
      { status: 502 },
    );
  }

  if (response.status === 204) return new Response(null, { status: 204 });

  const responseHeaders = new Headers({
    "Content-Type":
      response.headers.get("content-type") ?? "application/json",
  });
  for (const headerName of [
    "content-disposition",
    "content-length",
    "cache-control",
  ]) {
    const value = response.headers.get(headerName);
    if (value) {
      responseHeaders.set(headerName, value);
    }
  }

  return new Response(await response.arrayBuffer(), {
    status: response.status,
    headers: responseHeaders,
  });
}

/**
 * Forwards GET requests to the backend.
 */
export const GET = forward;
/**
 * Forwards POST requests to the backend.
 */
export const POST = forward;
/**
 * Forwards PATCH requests to the backend.
 */
export const PATCH = forward;
/**
 * Forwards DELETE requests to the backend.
 */
export const DELETE = forward;