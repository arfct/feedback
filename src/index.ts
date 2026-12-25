import { callback, confirm, exchange, pollDevice, startDevice, startWeb, whoami } from "./auth";
import { failure, json, preflight, withCors } from "./http";
import studioClient from "./generated/studio-client";
import { handleStudio } from "./studio";
import client from "./generated/client";
import embed from "./generated/embed-client";
import screenshot from "./generated/screenshot-client";
import reviewPage from "./generated/review-page";
import inboxPage from "./generated/inbox-page";
import { useGitHubStub } from "./github";
import { handleInbox, sweep } from "./inbox";
import { appIds, findProduct, productForOrigin, productSettings } from "./products";
import { handleReview, MAX_SCREENSHOTS } from "./review";
import { handleReport } from "./reports";
import { retryDeliveries } from "./destinations";
import { admit, signOut, sweepSessions } from "./session";
import { releaseExpiredClaims, sweepReportAttachments } from "./store";
import { handleKeys } from "./v2/keys";
import { handlePostReport, handleReadReports, serveSchema } from "./v2/reports";
import { handleProducts } from "./v2/resolve";

/** The ES module reads import.meta.url so the browser uses the actual serving origin. */
function serveClient(bundle: string): Response {
  return new Response(bundle, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300",
    },
  });
}

export { PageReviews } from "./studio";
export { RateLimiter } from "./ratelimit";

const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

const loopback = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";

/**
 * The local inbox demo's GitHub stand-in. DEV_GITHUB_STUB is honored only when it
 * names a loopback origin and the request itself arrived on loopback, so a deployed
 * relay (public hostname) never routes GitHub calls anywhere else even if the
 * variable were set by mistake.
 */
export function githubStub(env: Env, request: Request): string | null {
  if (!env.DEV_GITHUB_STUB || !URL.canParse(env.DEV_GITHUB_STUB)) return null;
  const stub = new URL(env.DEV_GITHUB_STUB);
  if (stub.protocol !== "http:" || !loopback(stub.hostname) || !loopback(new URL(request.url).hostname)) return null;
  return stub.origin;
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const key = `${request.method} ${url.pathname}`;
  if (url.pathname === "/v1/studio" || url.pathname.startsWith("/v1/studio/")) return handleStudio(request, env);
  if (url.pathname === "/v1/inbox" || url.pathname.startsWith("/v1/inbox/")) return handleInbox(request, env);
  if (key === "POST /v2/reports") return handlePostReport(request, env, ctx);
  if (url.pathname === "/v2/reports" || url.pathname.startsWith("/v2/reports/")) return handleReadReports(request, env, ctx, url);
  if (url.pathname === "/v2/keys" || url.pathname.startsWith("/v2/keys/")) return handleKeys(request, env, url);
  if (url.pathname === "/v2/products" || url.pathname === "/v2/products/resolve") return handleProducts(request, env, url);
  switch (key) {
    case "GET /v2/schema/report.json":
      return serveSchema();
    case "POST /v1/reports":
      return handleReport(request, env, ctx);
    case "POST /v1/auth/device":
      return startDevice(env);
    case "POST /v1/auth/device/poll":
      return pollDevice(request, env);
    case "GET /v1/auth/start":
      return startWeb(request, url, env);
    case "GET /auth/callback":
      return callback(request, url, env);
    case "POST /v1/auth/confirm":
      return confirm(request, env);
    case "POST /v1/auth/exchange":
      return exchange(request, env);
    case "GET /v1/whoami":
      return whoami(request, url, env);
    case "GET /v1/embed.js":
      return serveClient(embed);
    case "GET /v1/feedback.js":
      return serveClient(client);
    case "GET /v1/studio.js":
      return serveClient(studioClient);
    // The screenshot library. feedback.js and studio.js import it when a capture starts.
    case "GET /v1/screenshot.js":
      return serveClient(screenshot);
    case "GET /v1/settings": {
      const named = url.searchParams.get("product");
      const product = named ? findProduct(env, named) : productForOrigin(env, request.headers.get("Origin"));
      if (!product) return failure(404, "unknown_product", named ? "Unknown product." : "No single product lists this origin. Name the product.");
      // maxScreenshots tells a client this relay files every `image` of a report.
      // appSignIn answers an app that asks whether it can sign in through the browser.
      const app = url.searchParams.get("app");
      return json({ product: product.id, ...productSettings(env, product), maxScreenshots: MAX_SCREENSHOTS, ...(app ? { appSignIn: appIds(product).includes(app) } : {}) }, 200, { "Cache-Control": "no-store" });
    }
    case "GET /review":
      return new Response(reviewPage, { headers: PAGE_HEADERS });
    case "GET /inbox":
      return new Response(inboxPage, { headers: PAGE_HEADERS });
    case "GET /v1/review":
    case "GET /v1/review/image":
    case "POST /v1/review/events":
      return handleReview(request, env);
    case "GET /v1/health":
      return json({ ok: true, version: env.CF_VERSION_METADATA?.id ?? "dev" });
    default:
      return failure(404, "not_found", "No such endpoint.");
  }
}

export default {
  async fetch(request, bindings, ctx): Promise<Response> {
    // Links point at the host that was asked unless the deployment names a canonical one.
    const env: Env = { ...bindings, PUBLIC_ORIGIN: bindings.PUBLIC_ORIGIN ?? new URL(request.url).origin };
    if (request.method === "OPTIONS") return preflight(env, request);
    useGitHubStub(githubStub(env, request));
    try {
      if (request.method === "POST" && new URL(request.url).pathname === "/v1/auth/signout") return withCors(env, request, await signOut(request, env));
      const admitted = await admit(request, env);
      return withCors(env, request, admitted instanceof Response ? admitted : await route(admitted, env, ctx));
    } catch (e) {
      console.log(JSON.stringify({ event: "error", path: new URL(request.url).pathname, message: e instanceof Error ? e.message : String(e) }));
      return withCors(env, request, failure(502, "upstream_failed", "Something upstream failed. Try again later."));
    }
  },
  async scheduled(controller, env, ctx): Promise<void> {
    useGitHubStub(null);
    // Every 5 minutes: due delivery retries and expired claims. Daily: the retention sweeps too.
    ctx.waitUntil(retryDeliveries(env, controller.scheduledTime).then(() => undefined));
    ctx.waitUntil(releaseExpiredClaims(env, controller.scheduledTime).then(() => undefined));
    if (controller.cron !== "*/5 * * * *") {
      ctx.waitUntil(sweepSessions(env, controller.scheduledTime));
      ctx.waitUntil(sweep(env).then(() => undefined));
      ctx.waitUntil(sweepReportAttachments(env, controller.scheduledTime).then(() => undefined));
    }
  },
} satisfies ExportedHandler<Env>;
