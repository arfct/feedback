import { callback, pollDevice, startDevice, startWeb, whoami } from "./auth";
import { failure, json, preflight, withCors } from "./http";
import { handleReport } from "./reports";

export { RateLimiter } from "./ratelimit";

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const key = `${request.method} ${url.pathname}`;
  switch (key) {
    case "POST /v1/reports":
      return handleReport(request, env);
    case "POST /v1/auth/device":
      return startDevice(env);
    case "POST /v1/auth/device/poll":
      return pollDevice(request, env);
    case "GET /v1/auth/start":
      return startWeb(url, env);
    case "GET /auth/callback":
      return callback(request, url, env);
    case "GET /v1/whoami":
      return whoami(request, url, env);
    case "GET /v1/health":
      return json({ ok: true, version: env.CF_VERSION_METADATA?.id ?? "dev" });
    default:
      return failure(404, "not_found", "No such endpoint.");
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    if (request.method === "OPTIONS") return preflight(env, request);
    try {
      return withCors(env, request, await route(request, env));
    } catch (e) {
      console.log(JSON.stringify({ event: "error", path: new URL(request.url).pathname, message: e instanceof Error ? e.message : String(e) }));
      return withCors(env, request, failure(502, "upstream_failed", "Something upstream failed. Try again later."));
    }
  },
} satisfies ExportedHandler<Env>;
