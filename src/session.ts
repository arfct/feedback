// Shared sign-in. The relay keeps the GitHub token, encrypted, and a cookie on the relay's
// own origin names it, one per organization. A page gets a grant: an opaque token that works
// on this relay, for one product. The next product of the same organization gets its own
// grant from the cookie, without another trip through GitHub.
import { failure, SCOPE_HEADER } from "./http";
import { sha256Hex } from "./store";

export const SESSION_DAYS = 90;
const GRANT = /^rvs_[A-Za-z0-9_-]{43}$/;

export interface Session { id: string; login: string; token: string }

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const random = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

/** Derived from the OAuth client secret, so rotating that secret signs everyone out. */
async function cipherKey(env: Env): Promise<CryptoKey> {
  if (!env.GITHUB_OAUTH_CLIENT_SECRET) throw new Error("GITHUB_OAUTH_CLIENT_SECRET is not set.");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`session:${env.GITHUB_OAUTH_CLIENT_SECRET}`));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(env: Env, id: string, token: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) }, await cipherKey(env), new TextEncoder().encode(token));
  return `${b64url(iv)}.${b64url(new Uint8Array(data))}`;
}

async function unseal(env: Env, id: string, sealed: string): Promise<string | null> {
  const [iv, data] = sealed.split(".");
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv), additionalData: new TextEncoder().encode(id) }, await cipherKey(env), fromB64url(data));
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

const cookieName = (owner: string) => `__Host-revision_${encodeURIComponent(owner)}`;

/** Lax: sent when a product's page opens the relay's sign-in, never on its fetches. */
export function sessionCookie(owner: string, secret: string): string {
  return `${cookieName(owner)}=${secret}; Path=/; Max-Age=${SESSION_DAYS * 86_400}; HttpOnly; Secure; SameSite=Lax`;
}

export async function openSession(env: Env, owner: string, login: string, token: string, now = Date.now()): Promise<{ id: string; secret: string }> {
  const secret = random();
  const id = await sha256Hex(secret);
  await env.DB.prepare("INSERT INTO sessions (id, owner, login, token, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(id, owner, login, await seal(env, id, token), now, now + SESSION_DAYS * 86_400_000).run();
  return { id, secret };
}

/** This browser's sign-in for the organization, if it has one. */
export async function sessionFor(request: Request, env: Env, owner: string, now = Date.now()): Promise<Session | null> {
  const name = cookieName(owner);
  const secret = (request.headers.get("Cookie") ?? "").split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
  if (!secret) return null;
  const row = await env.DB.prepare("SELECT id, login, token FROM sessions WHERE id = ?1 AND owner = ?2 AND expires_at > ?3")
    .bind(await sha256Hex(secret), owner, now).first<{ id: string; login: string; token: string }>();
  const token = row && await unseal(env, row.id, row.token);
  return row && token ? { id: row.id, login: row.login, token } : null;
}

export async function grant(env: Env, sessionId: string, product: string, now = Date.now()): Promise<string> {
  const value = `rvs_${random()}`;
  await env.DB.prepare("INSERT INTO session_grants (hash, session_id, product, created_at) VALUES (?1, ?2, ?3, ?4)").bind(await sha256Hex(value), sessionId, product, now).run();
  return value;
}

export async function sessionExists(env: Env, id: string, now = Date.now()): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 FROM sessions WHERE id = ?1 AND expires_at > ?2").bind(id, now).first());
}

export async function endSession(env: Env, id: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM session_grants WHERE session_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM sessions WHERE id = ?1").bind(id),
  ]);
}

async function readGrant(env: Env, value: string, now = Date.now()): Promise<{ session: string; product: string; token: string } | null> {
  if (!GRANT.test(value)) return null;
  const row = await env.DB.prepare("SELECT s.id, s.token, g.product FROM session_grants g JOIN sessions s ON s.id = g.session_id WHERE g.hash = ?1 AND s.expires_at > ?2")
    .bind(await sha256Hex(value), now).first<{ id: string; token: string; product: string }>();
  const token = row && await unseal(env, row.id, row.token);
  return row && token ? { session: row.id, product: row.product, token } : null;
}

const presented = (request: Request) => request.headers.get("Authorization")?.match(/^(?:token|bearer)\s+(rvs_\S+)$/i)?.[1] ?? null;

/**
 * Exchanges a grant for the GitHub token it stands for before any handler runs, and marks the
 * request with the one product the grant is good for. Other requests lose any mark they sent.
 */
export async function admit(request: Request, env: Env): Promise<Request | Response> {
  const value = presented(request);
  if (!value && !request.headers.has(SCOPE_HEADER)) return request;
  const headers = new Headers(request.headers);
  headers.delete(SCOPE_HEADER);
  if (value) {
    const found = await readGrant(env, value);
    if (!found) return failure(401, "invalid_token", "This sign-in has ended. Sign in again.");
    headers.set("Authorization", `token ${found.token}`);
    headers.set(SCOPE_HEADER, found.product);
  }
  return new Request(request, { headers });
}

/** POST /v1/auth/signout: ends the sign-in for every product that shares it. */
export async function signOut(request: Request, env: Env): Promise<Response> {
  const value = presented(request);
  const found = value ? await readGrant(env, value) : null;
  if (found) await endSession(env, found.session);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

/** The daily Cron: sign-ins past their 90 days. */
export async function sweepSessions(env: Env, now = Date.now()): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM session_grants WHERE session_id IN (SELECT id FROM sessions WHERE expires_at <= ?1)").bind(now),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?1").bind(now),
  ]);
}
