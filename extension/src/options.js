// Options page: the local relay and pairing, the hosted relay and GitHub device-flow
// sign-in through it (POST /v1/auth/device and /v1/auth/device/poll), the sites with
// recording on, and the outbox. The service worker makes the local relay's requests.

import { ext } from "./lib/shim.js";
import { originPattern } from "./lib/net.js";
import { discard, pending } from "./lib/outbox.js";
import { account, forget, isLoopback, localPattern, localSettings, read, relayOrigin, write } from "./lib/settings.js";

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

/** @param {string} path @param {unknown} body */
async function relayPost(path, body) {
  const res = await fetch((await relayOrigin()) + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data.error) throw new Error(`The relay answered ${res.status}.`);
  return data;
}

/** @param {string} type @param {Record<string, unknown>} [data] */
async function call(type, data = {}) {
  const answer = await ext.runtime.sendMessage({ type, ...data });
  if (!answer?.ok) throw new Error(answer?.error ?? "The extension did not answer.");
  return answer.value;
}

/** @param {HTMLElement} parent @param {string} text @param {() => unknown} onClick */
function button(parent, text, onClick) {
  const el = Object.assign(document.createElement("button"), { type: "button", textContent: text });
  el.addEventListener("click", () => void onClick());
  parent.append(el);
}

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** The login for a token, from GitHub's API (which allows any origin). Best effort. @param {string} token */
async function lookUpLogin(token) {
  try {
    const res = await fetch("https://api.github.com/user", { headers: { Authorization: `token ${token}`, Accept: "application/vnd.github+json" } });
    if (!res.ok) return null;
    const user = await res.json();
    return typeof user.login === "string" ? user.login : null;
  } catch {
    return null;
  }
}

let signingIn = false;
async function signIn() {
  if (signingIn) return;
  signingIn = true;
  const wait = $("device-wait");
  wait.classList.remove("error");
  try {
    const start = await relayPost("/v1/auth/device", {});
    if (!start.device_code) throw new Error(start.error_description ?? start.message ?? "The relay did not start a sign-in.");
    const link = /** @type {HTMLAnchorElement} */ ($("device-link"));
    link.href = start.verification_uri;
    link.textContent = start.verification_uri.replace(/^https:\/\//, "");
    $("device-code").textContent = start.user_code;
    wait.textContent = "Waiting for GitHub…";
    $("device").hidden = false;
    let interval = Math.max(1, Number(start.interval) || 5) * 1000;
    const deadline = Date.now() + (Number(start.expires_in) || 900) * 1000;
    while (Date.now() < deadline) {
      await sleep(interval);
      const answer = await relayPost("/v1/auth/device/poll", { device_code: start.device_code });
      if (answer.access_token) {
        const login = await lookUpLogin(answer.access_token);
        await write({ token: answer.access_token, login });
        $("device").hidden = true;
        await render();
        return;
      }
      if (answer.error === "slow_down") interval += 5000;
      else if (answer.error !== "authorization_pending") throw new Error(answer.error_description ?? answer.error ?? "Sign-in failed.");
    }
    throw new Error("The code expired. Sign in again.");
  } catch (e) {
    wait.textContent = /** @type {Error} */ (e).message;
    wait.classList.add("error");
    $("device").hidden = false;
  } finally {
    signingIn = false;
  }
}

async function signOut() {
  await forget(["token", "login"]);
  // The product lists belong to the account and relay that made them.
  const all = await ext.storage.local.get(null);
  await forget(Object.keys(all).filter((k) => k.startsWith("resolve:")));
  await render();
}

// ---- the local relay

let pairing = false;
/** Shows the code and asks for the token every 2 seconds, until it is approved or expires. */
async function pair() {
  if (pairing) return;
  pairing = true;
  let message = "";
  try {
    const code = (await call("local")).code ?? (await call("pair")).code;
    $("pairing-code").textContent = code;
    $("pairing-command").textContent = `node local/relay.mjs approve ${code}`;
    $("pairing").hidden = false;
    $("local-state").textContent = "Waiting for you to approve this code:";
    $("pair").hidden = true;
    let state = "pending";
    while (state === "pending") {
      await sleep(2000);
      ({ state } = await call("pollPairing"));
    }
    if (state === "expired") message = "The code expired. Pair again.";
    if (state === "untrusted") message = "The answer did not come from a relay that can prove itself. Pair again.";
  } catch (e) {
    message = /** @type {Error} */ (e).message;
  } finally {
    pairing = false;
    $("pairing").hidden = true;
  }
  await renderLocal();
  if (message) $("local-state").textContent = message;
}

/** Asks Chrome for the relay's address and port, and nothing wider. @param {number} port */
const allowPort = (port) => ext.permissions.request({ origins: [localPattern(port)] });

async function renderLocal() {
  const { port } = await localSettings();
  /** @type {HTMLInputElement} */ ($("port")).value = String(port);
  const { state, text, code } = await call("local");
  $("local-state").textContent = text;
  $("local-on").hidden = state !== "off";
  $("local-off").hidden = state === "off";
  $("local-check").hidden = state !== "down";
  $("pair").hidden = pairing || !["unpaired", "untrusted"].includes(state);
  $("unpair").hidden = state !== "ready" && state !== "untrusted";
  if (code && state !== "off") void pair();
}

// ---- the page

async function render() {
  const [relay, { token, login }] = await Promise.all([relayOrigin(), account()]);
  /** @type {HTMLInputElement} */ ($("relay")).value = relay ?? "";
  $("account").hidden = !relay;
  $("account-state").textContent = token ? (login ? `Signed in as ${login}.` : "Signed in.") : "Not signed in.";
  $("sign-in").hidden = Boolean(token);
  $("sign-out").hidden = !token;

  const { recording } = await read("recording");
  const list = $("recording-list");
  list.replaceChildren();
  const sites = Array.isArray(recording) ? recording : [];
  if (!sites.length) list.append(Object.assign(document.createElement("li"), { textContent: "None." }));
  for (const origin of sites) {
    const item = Object.assign(document.createElement("li"), { textContent: origin });
    button(item, "Stop", () => call("stopRecording", { origin }));
    list.append(item);
  }

  const box = Object.entries(await pending());
  const waiting = $("outbox-list");
  waiting.replaceChildren();
  if (!box.length) waiting.append(Object.assign(document.createElement("li"), { textContent: "None." }));
  for (const [id, { envelope, to }] of box) {
    const sends = Object.entries(to).filter(([, target]) => target.state !== "sent")
      .map(([where, target]) => `${target.product} ${where === "local" ? "on this computer" : "on the hosted relay"}: ${target.error ?? "not tried yet."}`);
    const item = Object.assign(document.createElement("li"), { textContent: `${envelope.message ?? "A report with no message"} (${sends.join(" ")})` });
    button(item, "Discard", () => discard(id));
    waiting.append(item);
  }
  $("retry").hidden = box.length === 0;
}

$("sign-in").addEventListener("click", () => void signIn());
$("sign-out").addEventListener("click", () => void signOut());
$("retry").addEventListener("click", () => void call("retry"));
$("pair").addEventListener("click", () => void pair());
$("local-check").addEventListener("click", () => void renderLocal());
$("unpair").addEventListener("click", async () => { await call("unpair"); await renderLocal(); });
$("local-off").addEventListener("click", async () => {
  const { port } = await localSettings();
  await write({ localOn: false });
  await ext.permissions.remove({ origins: [localPattern(port)] }).catch(() => false);
  await renderLocal();
});
$("local-on").addEventListener("click", async () => {
  // Chrome asks only during the click, so the port comes from the form, not from storage.
  const port = Number(/** @type {HTMLInputElement} */ ($("port")).value);
  if (await allowPort(port)) await write({ localOn: true, localPort: port });
  await renderLocal();
});
$("port-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const port = Number(/** @type {HTMLInputElement} */ ($("port")).value);
  if ($("local-on").hidden && !(await allowPort(port))) return;
  await write({ localPort: port });
  await renderLocal();
});
$("relay-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const hint = $("relay-hint");
  hint.textContent = "";
  const value = /** @type {HTMLInputElement} */ ($("relay")).value.trim();
  const origin = value ? new URL(value).origin : "";
  if (origin) {
    if (!origin.startsWith("https://") && !isLoopback(origin)) {
      hint.textContent = "The address must start with https://.";
      return;
    }
    if (!(await ext.permissions.request({ origins: [originPattern(origin)] }))) {
      hint.textContent = "Chrome did not allow that address.";
      return;
    }
    // A GitHub token must never go to a local relay, on any port.
    if (isLoopback(origin) && await fetch(`${origin}/.well-known/revision-local`).then((res) => res.ok, () => false)) {
      hint.textContent = "That is a local relay. Turn it on above instead.";
      return;
    }
  }
  if (origin === ((await relayOrigin()) ?? "")) return;
  await write({ relay: origin });
  // The sign-in belongs to the relay it was made through.
  await signOut();
});
ext.storage.onChanged.addListener((_changes, area) => { if (area === "local") void render(); });
void render();
void renderLocal();
