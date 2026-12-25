// The local relay (docs/protocols/local-agent.md): finding it, checking its proof,
// pairing, and handoffs with the Mac app. Only the service worker calls these. Every
// request is answered at once: Chrome stops a worker that waits.

import { ext } from "./shim.js";
import { forget, localPattern, localSettings, write } from "./settings.js";

const PROTOCOL = "revision.local/1";
const TOKEN = /^rvl_c_([^_\s]{8})_\S{32}$/;

const bytes = (/** @type {string} */ text) => new TextEncoder().encode(text);
const hex = (/** @type {ArrayBuffer | Uint8Array} */ data) => Array.from(new Uint8Array(data), (b) => b.toString(16).padStart(2, "0")).join("");
const random = (/** @type {number} */ size) => hex(crypto.getRandomValues(new Uint8Array(size)));
const sha256 = (/** @type {string} */ text) => crypto.subtle.digest("SHA-256", bytes(text));

/**
 * What a relay that holds the token answers for a nonce.
 * @param {{ token: string, instance: string, port: number, nonce: string }} input
 */
export async function proofFor({ token, instance, port, nonce }) {
  const key = await crypto.subtle.importKey("raw", await sha256("proof:" + token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, bytes(`${instance}\n${port}\n${nonce}`)));
}

/**
 * @param {number} port
 * @param {string} path
 * @param {{ method?: string, body?: FormData | object, token?: string, timeout?: number }} [options]
 */
async function request(port, path, { method = "GET", body, token, timeout = 5000 } = {}) {
  const form = body instanceof FormData;
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { Accept: "application/json", ...(token && { Authorization: `Bearer ${token}` }), ...(body && !form && { "Content-Type": "application/json" }) },
      body: form ? body : body && JSON.stringify(body),
      credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw Object.assign(new Error("The local relay could not be reached."), { status: 0, code: "offline" });
  }
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(answer.message ?? `The local relay answered ${res.status}.`), { status: res.status, code: answer.error ?? `http_${res.status}` });
  return answer;
}

/**
 * @typedef {"off" | "down" | "unpaired" | "untrusted" | "ready"} LocalState
 * @typedef {{ state: LocalState, port: number, instance?: string, capabilities?: string[],
 *   call: (path: string, options?: { method?: string, body?: FormData | object, timeout?: number }) => Promise<any> }} LocalRelay
 */

/**
 * Finds the relay and checks its proof. `call` sends the token, and works only when the
 * state is "ready". Call this again for each piece of work: another process can take the port.
 * @param {string | null} [newToken] a token that is not stored yet
 * @returns {Promise<LocalRelay>}
 */
export async function connect(newToken) {
  const { on, port, token: stored } = await localSettings();
  const token = newToken ?? stored;
  const without = (/** @type {LocalState} */ state) => ({
    state, port,
    call: () => Promise.reject(Object.assign(new Error(explain({ state, port })), { status: 0, code: state })),
  });
  if (!on || !(await ext.permissions.contains({ origins: [localPattern(port)] }))) return without("off");
  const id = token && TOKEN.exec(token)?.[1];
  const nonce = random(16);
  let doc;
  try {
    doc = await request(port, "/.well-known/revision-local" + (id ? `?nonce=${nonce}&token=${id}` : ""), { timeout: 1500 });
  } catch (e) {
    return without(/** @type {any} */ (e).status === 0 ? "down" : "untrusted");
  }
  if (doc.protocol !== PROTOCOL || typeof doc.instance !== "string") return without("untrusted");
  if (!token || !id) return without("unpaired");
  if (doc.proof !== (await proofFor({ token, instance: doc.instance, port, nonce }))) return without("untrusted");
  return {
    state: "ready", port, instance: doc.instance,
    capabilities: Array.isArray(doc.capabilities) ? doc.capabilities : [],
    call: (path, options) => request(port, path, { ...options, token }),
  };
}

/** What a person can do about the relay's state. @param {{ state: LocalState, port: number }} relay */
export function explain({ state, port }) {
  switch (state) {
    case "off": return "The local relay is off.";
    case "down": return `The local relay isn't running on port ${port}. Start it with "npm run relay:local" in your revision checkout.`;
    case "unpaired": return "This browser isn't paired with the local relay.";
    case "untrusted": return `The program on port ${port} didn't prove that it is your local relay, so nothing was sent to it. If you revoked this browser, pair it again.`;
    default: return "Paired with the local relay.";
  }
}

// ---- pairing

/** Asks for a code. The person approves it on the relay's side. */
export async function startPairing() {
  const { port } = await localSettings();
  const verifier = random(32);
  const { version } = ext.runtime.getManifest();
  const answer = await request(port, "/local/v1/pairings", {
    method: "POST",
    body: { client: { name: "revision-extension", version, kind: "extension" }, challenge: hex(await sha256(verifier)) },
  });
  const pairing = { id: String(answer.pairing), code: String(answer.code), expiresAt: String(answer.expiresAt), verifier };
  await ext.storage.session.set({ pairing });
  return { code: pairing.code };
}

/** The pairing that waits for approval, if any. */
export async function currentPairing() {
  const { pairing } = await ext.storage.session.get("pairing");
  return /** @type {{ id: string, code: string, expiresAt: string, verifier: string } | undefined} */ (pairing);
}

/** One request for the token. The options page asks every 2 seconds. */
export async function pollPairing() {
  const pairing = await currentPairing();
  if (!pairing) return { state: "expired" };
  const { port } = await localSettings();
  let answer;
  try {
    answer = await request(port, `/local/v1/pairings/${encodeURIComponent(pairing.id)}/token`, { method: "POST", body: { verifier: pairing.verifier } });
  } catch (e) {
    const { status } = /** @type {any} */ (e);
    if (status !== 410 && Date.parse(pairing.expiresAt) > Date.now()) throw e;
    await ext.storage.session.remove("pairing");
    return { state: "expired" };
  }
  if (answer.state !== "approved") return { state: "pending" };
  await ext.storage.session.remove("pairing");
  if (!TOKEN.test(answer.token) || (await connect(answer.token)).state !== "ready") return { state: "untrusted" };
  await write({ localToken: answer.token });
  return { state: "approved" };
}

export async function unpair() {
  await ext.storage.session.remove("pairing");
  await forget("localToken");
}

// ---- handoffs

/** The newest request from the Mac app for a page's context, or null. @param {LocalRelay} relay */
export async function contextRequest(relay) {
  if (!relay.capabilities?.includes("handoff")) return null;
  const { handoffs = [] } = await relay.call("/local/v1/handoffs?kind=context&state=queued");
  return handoffs.sort((/** @type {any} */ a, /** @type {any} */ b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0] ?? null;
}

/** @param {LocalRelay} relay @param {string} id @param {object} answer */
export function answerContext(relay, id, answer) {
  return relay.call(`/local/v1/handoffs/${encodeURIComponent(id)}/answer`, { method: "POST", body: answer });
}

/**
 * Asks the Mac app to capture this window. Chrome gives no address or title for its own
 * pages without the tabs permission, so `page` is often left out.
 * @param {LocalRelay} relay @param {{ url?: string, title?: string }} tab
 */
export function requestCapture(relay, { url, title }) {
  const { version } = ext.runtime.getManifest();
  return relay.call("/local/v1/handoffs", {
    method: "POST",
    body: {
      kind: "capture",
      from: { name: "revision-extension", version, kind: "extension" },
      reason: "restricted_page",
      context: { surface: { kind: "web" }, ...(url && { page: { url, ...(title && { title }) } }) },
    },
  });
}
