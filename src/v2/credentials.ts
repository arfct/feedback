// Who may send a version 2 report, and who may read and act on stored ones.
// Order for POST /v2/reports (plan, Credentials): GitHub token, then key, then origin.
import { InvalidToken, login, repo, type Repo } from "../github";
import { failure, senderToken } from "../http";
import { productAllowsOrigin, type Product } from "../products";
import { checkStatusToken, findKeyByHash, sha256Hex, type KeyRow } from "../store";
import type { Envelope } from "./envelope";

export const KEY_LIMIT = { count: 60, windowMs: 10 * 60_000 };
export const KEY_PATTERN = /^fbk_(pub|sec)_[A-Za-z0-9]{32}$/;
export const STATUS_TOKEN_HEADER = "X-Feedback-Status-Token";

export type Sender =
  | { kind: "github"; login: string; token: string; repo: Repo }
  | { kind: "key"; key: KeyRow }
  | { kind: "origin"; origin: string };

const EXTENSION_ORIGIN = /^(chrome-extension|moz-extension|safari-web-extension):\/\//;

/** The sender of a POST /v2/reports for this product, or the refusal. */
export async function authorizeReport(request: Request, env: Env, product: Product, envelope: Envelope): Promise<Sender | Response> {
  const needsPerson = envelope.client.kind === "extension" || envelope.client.kind === "system";
  const token = senderToken(request, product.id);
  if (token) {
    let who: string;
    let target: Repo | null;
    try {
      who = await login(token);
      target = await repo(token, product.repo);
    } catch (e) {
      if (e instanceof InvalidToken) return failure(401, "invalid_token", "GitHub refused the sender's token. Sign in again.");
      throw e;
    }
    if (!target) return failure(403, "not_permitted", "This GitHub login can't read the product's repository.");
    return { kind: "github", login: who, token, repo: target };
  }
  if (needsPerson) return failure(401, "no_credential", "Extension and system clients must send a GitHub token.");

  const raw = request.headers.get("X-Feedback-Key");
  if (raw) {
    const key = await findKeyByHash(env, await sha256Hex(raw.trim()));
    if (!key) return failure(401, "no_credential", "This key is unknown to the relay.");
    if (key.revokedAt) return failure(403, "key_revoked", "This key was revoked.");
    if (key.product !== product.id) return failure(403, "not_permitted", "This key belongs to another product.");
    const appId = envelope.context?.app?.id;
    if (key.appIds?.length && (!appId || !key.appIds.includes(appId))) return failure(403, "not_permitted", "This key isn't issued for this app id.");
    const limited = await limitKey(env, key.id);
    if (limited) return limited;
    return { kind: "key", key };
  }

  const origin = request.headers.get("Origin");
  if (origin && /^https?:\/\//.test(origin) && !EXTENSION_ORIGIN.test(origin) && productAllowsOrigin(product, origin)) return { kind: "origin", origin };
  if (origin && !EXTENSION_ORIGIN.test(origin) && /^https?:\/\//.test(origin)) return failure(403, "origin_not_allowed", "This origin can't send reports for this product.");
  return failure(401, "no_credential", "Send a GitHub token, a product key or an allowed Origin.");
}

async function limitKey(env: Env, keyId: string): Promise<Response | null> {
  const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(`key:${keyId}`));
  const result = await stub.hit(KEY_LIMIT.count, KEY_LIMIT.windowMs);
  if (result.allowed) return null;
  const seconds = Math.ceil(result.retryAfterMs / 1000);
  return failure(429, "rate_limited", `Too many reports with this key; try again in ${seconds} seconds.`, { "Retry-After": String(seconds) });
}

/** The caller's login and push access on the product's repo, or the refusal. */
export async function pushAccess(request: Request, product: Product): Promise<{ login: string; token: string; repo: Repo } | Response> {
  const token = senderToken(request, product.id);
  if (!token) return failure(401, "no_credential", "Sign in with GitHub.");
  try {
    const target = await repo(token, product.repo);
    if (!target?.canPush) return failure(403, "not_permitted", "Only someone who can push to the product's repository can do this.");
    return { login: await login(token), token, repo: target };
  } catch (e) {
    if (e instanceof InvalidToken) return failure(401, "invalid_token", "GitHub refused this token. Sign in again.");
    throw e;
  }
}

/**
 * Reading one report: push access, or the reporter's status token in
 * X-Feedback-Status-Token. Push access is checked only when a GitHub token is sent.
 */
export async function reportAccess(request: Request, env: Env, product: Product, reportId: string): Promise<{ as: "push"; login: string } | { as: "reporter" } | Response> {
  const status = request.headers.get(STATUS_TOKEN_HEADER);
  if (status && await checkStatusToken(env, reportId, status.trim())) return { as: "reporter" };
  if (!senderToken(request, product.id)) return failure(401, "no_credential", "Send a GitHub token with push access or the report's status token.");
  const access = await pushAccess(request, product);
  return access instanceof Response ? access : { as: "push", login: access.login };
}

/**
 * The status token handed to the reporter: an HMAC of the report id, so a replayed
 * report gets the same receipt. Only its SHA-256 is stored.
 */
export async function statusToken(env: Env, reportId: string): Promise<string> {
  const secret = env.GITHUB_OAUTH_CLIENT_SECRET || env.FEEDBACK_GITHUB_TOKEN || "feedback-relay";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`status:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(reportId)));
  return `st_${[...mac.slice(0, 24)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
