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

/** Set by src/session.ts on a request that came with a grant; a client's own value is removed. */
export const SCOPE_HEADER = "X-Revision-Scope";

/** The one product a request's credential is good for, or null for a GitHub token. */
export const tokenScope = (request: Request): string | null => request.headers.get(SCOPE_HEADER);

/**
 * The sender's token from an `Authorization` header with the `token` or `Bearer` scheme, if any.
 * `product` is the product the request acts on: a grant for another product counts as no token.
 */
export function senderToken(request: Request, product: string | null): string | null {
  const scope = tokenScope(request);
  if (scope !== null && scope !== product) return null;
  const match = request.headers.get("Authorization")?.match(/^(?:token|bearer)\s+(\S+)$/i);
  return match ? match[1] : null;
}
