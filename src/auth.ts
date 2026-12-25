import { GITHUB_USER_AGENT, InvalidToken, login, repo } from "./github";
import { failure, json, senderToken } from "./http";
import { appIds, findProduct, productOwner, returnUrlAllowed, type Product } from "./products";
import { endSession, grant, openSession, sessionCookie, sessionExists, sessionFor } from "./session";

const DEVICE_CODE_URL = "https://github.com/login/device/code";
const ACCESS_TOKEN_URL = "https://github.com/login/oauth/access_token";
const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
// A classic OAuth App can only write issues in private repos with `repo`.
const SCOPE = "repo";
const STATE_COOKIE = "feedback_oauth";
const CONFIRM_COOKIE = "feedback_confirm";
const STATE_TTL_SECONDS = 600;
const CODE_TTL_SECONDS = 120;

async function postGitHubForm(url: string, fields: Record<string, string>): Promise<Response> {
  const res = await fetch(url, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": GITHUB_USER_AGENT },
    body: new URLSearchParams(fields),
  });
  return json(await res.json(), res.status, { "Cache-Control": "no-store" });
}

/** Starts GitHub's device flow for a native app; the app shows the user code. */
export function startDevice(env: Env): Promise<Response> {
  return postGitHubForm(DEVICE_CODE_URL, { client_id: env.GITHUB_OAUTH_CLIENT_ID, scope: SCOPE });
}

/** One poll of the device flow; GitHub's `authorization_pending` and `slow_down` pass through. */
export async function pollDevice(request: Request, env: Env): Promise<Response> {
  const { device_code } = (await request.json().catch(() => ({}))) as { device_code?: unknown };
  if (typeof device_code !== "string" || !device_code) return failure(400, "bad_request", "Send { device_code }.");
  return postGitHubForm(ACCESS_TOKEN_URL, {
    client_id: env.GITHUB_OAUTH_CLIENT_ID,
    device_code,
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
  });
}

interface State {
  /** Keeps a signed value from one step from being used at another. */
  use: "state" | "confirm" | "code";
  product: string;
  returnUrl: string;
  nonce: string;
  /** An app's PKCE challenge: base64url SHA-256 of its verifier. */
  challenge?: string;
  /** The session an app's code or confirmation stands for. */
  session?: string;
  login?: string;
  expires: number;
}

const callbackUrl = (env: Env, url: URL) => new URL("/auth/callback", env.PUBLIC_ORIGIN ?? url.origin).href;

/**
 * Signs a web app's user in. A browser already signed in to this product's organization goes
 * straight back with a grant for this product; any other goes to GitHub first.
 */
export async function startWeb(request: Request, url: URL, env: Env): Promise<Response> {
  const product = findProduct(env, url.searchParams.get("product"));
  if (!product) return failure(400, "unknown_product", "Unknown product.");
  const returnUrl = url.searchParams.get("return") ?? "";
  const back = URL.canParse(returnUrl) ? new URL(returnUrl) : null;
  const relayPage = back?.origin === new URL(callbackUrl(env, url)).origin && (back.pathname === "/review" || back.pathname === "/inbox") && !back.username && !back.password && back.searchParams.get("product") === product.id;
  const app = appReturn(product, returnUrl);
  const challenge = url.searchParams.get("challenge") ?? "";
  if (app && !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return failure(400, "bad_challenge", "Send challenge, the base64url SHA-256 of a verifier.");
  if (!relayPage && !app && !returnUrlAllowed(product, returnUrl)) return failure(400, "bad_return", "The return URL isn't one of this product's origins.");
  const session = await sessionFor(request, env, productOwner(product));
  if (session) {
    try {
      const who = await login(session.token);
      if (app) return await confirmApp(env, { product: product.id, returnUrl, challenge, session: session.id, login: who }, app);
      return redirectWith(back!, { feedback_token: await grant(env, session.id, product.id), feedback_login: who });
    } catch (e) {
      if (!(e instanceof InvalidToken)) throw e;
      // Revoked at GitHub since: start over.
      await endSession(env, session.id);
    }
  }
  const state: State = { use: "state", ...(app ? { challenge } : {}), product: product.id, returnUrl, nonce: crypto.randomUUID(), expires: Date.now() + STATE_TTL_SECONDS * 1000 };
  const authorize = new URL(AUTHORIZE_URL);
  authorize.search = new URLSearchParams({
    client_id: env.GITHUB_OAUTH_CLIENT_ID,
    redirect_uri: callbackUrl(env, url),
    scope: SCOPE,
    state: await sign(env, state),
  }).toString();
  return new Response(null, {
    status: 302,
    headers: {
      Location: authorize.href,
      // Binds the callback to the browser that started the flow.
      "Set-Cookie": `${STATE_COOKIE}=${state.nonce}; Path=/auth/callback; Max-Age=${STATE_TTL_SECONDS}; HttpOnly; Secure; SameSite=Lax`,
      "Cache-Control": "no-store",
    },
  });
}

export async function callback(request: Request, url: URL, env: Env): Promise<Response> {
  const state = await verify(env, url.searchParams.get("state"));
  const nonce = cookie(request, STATE_COOKIE);
  if (state?.use !== "state" || state.expires < Date.now() || !nonce || nonce !== state.nonce) {
    return new Response("This sign-in link has expired or was started in another browser. Start again from the app.", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const back = new URL(state.returnUrl);
  const product = findProduct(env, state.product);
  if (!product) return redirectWith(back, { feedback_error: "unknown_product" });
  const code = url.searchParams.get("code");
  if (!code) return redirectWith(back, { feedback_error: url.searchParams.get("error") ?? "no_code" });

  const res = await fetch(ACCESS_TOKEN_URL, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": GITHUB_USER_AGENT },
    body: new URLSearchParams({
      client_id: env.GITHUB_OAUTH_CLIENT_ID,
      client_secret: env.GITHUB_OAUTH_CLIENT_SECRET,
      code,
      redirect_uri: callbackUrl(env, url),
    }),
  });
  const exchanged = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!exchanged.access_token) return redirectWith(back, { feedback_error: exchanged.error ?? "exchange_failed" });
  const who = await login(exchanged.access_token).catch(() => null);
  if (!who) return redirectWith(back, { feedback_error: "login_failed" });
  // The page never sees the GitHub token, which has `repo` scope: it gets a grant for its product.
  const owner = productOwner(product);
  const session = await openSession(env, owner, who, exchanged.access_token);
  if (state.challenge) {
    const app = appReturn(product, state.returnUrl);
    if (!app) return failure(400, "bad_return", "The return URL isn't one of this product's apps.");
    return confirmApp(env, { product: product.id, returnUrl: state.returnUrl, challenge: state.challenge, session: session.id, login: who }, app, sessionCookie(owner, session.secret));
  }
  return redirectWith(back, { feedback_token: await grant(env, session.id, product.id), feedback_login: who }, sessionCookie(owner, session.secret));
}

/** The app a return URL belongs to: `revision.<bundle ID or package>://signin`, for one the product lists. */
function appReturn(product: Product, returnUrl: string): string | null {
  return appIds(product).find((id) => returnUrl === `revision.${id.toLowerCase()}://signin`) ?? null;
}

const html = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Any app can claim a URL scheme, so an app never gets a sign-in without the person seeing
 * which app asks and agreeing. Web pages skip this: their origin proves who they are.
 */
async function confirmApp(env: Env, fields: Required<Pick<State, "product" | "returnUrl" | "challenge" | "session" | "login">>, app: string, setCookie?: string): Promise<Response> {
  const nonce = crypto.randomUUID();
  const ticket = await sign(env, { ...fields, use: "confirm", nonce, expires: Date.now() + STATE_TTL_SECONDS * 1000 });
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    // No form-action: browsers apply it to the redirect into the app's scheme too.
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    "X-Frame-Options": "DENY",
  });
  headers.append("Set-Cookie", `${CONFIRM_COOKIE}=${nonce}; Path=/v1/auth/confirm; Max-Age=${STATE_TTL_SECONDS}; HttpOnly; Secure; SameSite=Strict`);
  if (setCookie) headers.append("Set-Cookie", setCookie);
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>Sign in</title>
<style>body{font:17px/1.45 system-ui,sans-serif;max-width:22rem;margin:18vh auto 0;padding:0 1.5rem}h1{font-size:1.4rem;line-height:1.25}p{overflow-wrap:anywhere}button{font:inherit;font-weight:600;width:100%;padding:.8rem;border:0;border-radius:.75rem;background:#c6ff00;color:#0b0d12}small{opacity:.7}</style>
<h1>Send feedback as @${html(fields.login)}?</h1>
<p>The app <b>${html(app)}</b> will send feedback to ${html(fields.product)} with your GitHub login.</p>
<form method="post" action="/v1/auth/confirm"><input type="hidden" name="ticket" value="${ticket}"><button>Continue</button></form>
<p><small>If you didn't start this from the app, close this page.</small></p></html>`, { headers });
}

/** POST /v1/auth/confirm: the person agreed; send the app a short-lived code. */
export async function confirm(request: Request, env: Env): Promise<Response> {
  const form = await request.formData().catch(() => null);
  const ticket = form?.get("ticket");
  const state = typeof ticket === "string" ? await verify(env, ticket) : null;
  const nonce = cookie(request, CONFIRM_COOKIE);
  if (state?.use !== "confirm" || state.expires < Date.now() || !nonce || nonce !== state.nonce) {
    return failure(400, "expired", "This sign-in has expired. Start again from the app.");
  }
  const code = await sign(env, { ...state, use: "code", nonce: crypto.randomUUID(), expires: Date.now() + CODE_TTL_SECONDS * 1000 });
  return new Response(null, { status: 303, headers: { Location: `${state.returnUrl}?code=${code}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

/** POST /v1/auth/exchange with `{ code, verifier }`: the app's grant. Only the app that made the challenge has the verifier. */
export async function exchange(request: Request, env: Env): Promise<Response> {
  const { code, verifier } = (await request.json().catch(() => ({}))) as { code?: unknown; verifier?: unknown };
  const state = typeof code === "string" ? await verify(env, code) : null;
  if (state?.use !== "code" || state.expires < Date.now() || !state.session || !state.challenge || typeof verifier !== "string") {
    return failure(400, "bad_code", "This sign-in has expired. Start again.");
  }
  const digest = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  if (!timingSafeEqual(digest, state.challenge)) return failure(400, "bad_code", "This sign-in was started by another app.");
  if (!(await sessionExists(env, state.session))) return failure(400, "bad_code", "This sign-in has ended. Start again.");
  return json({ token: await grant(env, state.session, state.product), login: state.login }, 200, { "Cache-Control": "no-store" });
}

/** The grant travels in the fragment, which browsers never send to a server. */
function redirectWith(back: URL, fragment: Record<string, string>, setCookie?: string): Response {
  back.hash = new URLSearchParams(fragment).toString();
  const response = new Response(null, {
    status: 302,
    headers: {
      Location: back.href,
      "Set-Cookie": `${STATE_COOKIE}=; Path=/auth/callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
  if (setCookie) response.headers.append("Set-Cookie", setCookie);
  return response;
}

/** Who a sender token belongs to, and whether issues it files in the product's repo will be its own. */
export async function whoami(request: Request, url: URL, env: Env): Promise<Response> {
  const product = findProduct(env, url.searchParams.get("product"));
  if (!product) return failure(400, "unknown_product", "Unknown product.");
  const token = senderToken(request, product.id);
  if (!token) return failure(401, "no_token", "Send Authorization: token <GitHub token>.");
  try {
    const who = await login(token);
    const target = await repo(token, product.repo);
    return json({ login: who, canWrite: target?.canPush === true }, 200, { "Cache-Control": "no-store" });
  } catch (e) {
    if (e instanceof InvalidToken) return failure(401, "invalid_token", "GitHub refused this token. Sign in again.");
    throw e;
  }
}

function cookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

// The state is signed with the OAuth client secret, so only this relay can mint one.
async function hmac(env: Env, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.GITHUB_OAUTH_CLIENT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data))));
}

async function sign(env: Env, state: State): Promise<string> {
  const payload = b64url(new TextEncoder().encode(JSON.stringify(state)));
  return `${payload}.${await hmac(env, payload)}`;
}

async function verify(env: Env, token: string | null): Promise<State | null> {
  const [payload, mac] = token?.split(".") ?? [];
  if (!payload || !mac) return null;
  const expected = await hmac(env, payload);
  if (!timingSafeEqual(expected, mac)) return null;
  try {
    return JSON.parse(new TextDecoder().decode(fromB64url(payload))) as State;
  } catch {
    return null;
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(text: string): Uint8Array {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
