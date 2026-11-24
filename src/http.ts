import { anyProductAllowsOrigin } from "./products";

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return Response.json(body, { status, headers });
}

export function failure(status: number, error: string, message: string, headers: HeadersInit = {}): Response {
  return json({ error, message }, status, headers);
}

/** Adds CORS headers when the request's origin belongs to a configured product. */
export function withCors(env: Env, request: Request, response: Response): Response {
  const origin = request.headers.get("Origin");
  if (!origin || !anyProductAllowsOrigin(env, origin)) return response;
  const res = new Response(response.body, response);
  res.headers.set("Access-Control-Allow-Origin", origin);
  res.headers.append("Vary", "Origin");
  return res;
}

export function preflight(env: Env, request: Request): Response {
  const origin = request.headers.get("Origin");
  if (!origin || !anyProductAllowsOrigin(env, origin)) return new Response(null, { status: 403 });
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": new URL(request.url).pathname.startsWith("/v1/studio") ? "GET, POST, PUT" : "GET, POST",
      "Access-Control-Allow-Headers": new URL(request.url).pathname.startsWith("/v1/studio") ? "Authorization, Content-Type, X-Feedback-Session" : "Authorization, Content-Type",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    },
  });
}

/** The sender's token from `Authorization: token <t>` (or `Bearer <t>`), if any. */
export function senderToken(request: Request): string | null {
  const header = request.headers.get("Authorization");
  const match = header?.match(/^(?:token|bearer)\s+(\S+)$/i);
  return match ? match[1] : null;
}
