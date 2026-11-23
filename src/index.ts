import { callback, pollDevice, startDevice, startWeb, whoami } from "./auth";
import { failure, json, preflight, withCors } from "./http";
import client from "./generated/client";
import { handleReport } from "./reports";

// The client's built-in relay address; served copies point at the relay they came from.
const CLIENT_RELAY = "https://feedback.artifact.com";

/** The sheet as one module for sites without a bundler; any page may load it, since it holds no secret. */
function serveClient(url: URL, env: Env): Response {
  const origin = env.PUBLIC_ORIGIN ?? url.origin;
  return new Response(client.replace(JSON.stringify(CLIENT_RELAY), JSON.stringify(origin)), {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300",
    },
  });
}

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
    case "GET /v1/feedback.js":
      return serveClient(url, env);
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
