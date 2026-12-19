// Options page: GitHub device-flow sign-in through the relay (POST /v1/auth/device and
// /v1/auth/device/poll), the sites with recording on, the outbox, and the relay address.

import { ext } from "./lib/shim.js";
import { pending } from "./lib/outbox.js";
import { DEFAULT_RELAY, account, forget, read, relayOrigin, write } from "./lib/settings.js";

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
  // Product choices and the resolve cache belong to the account that made them.
  const all = await ext.storage.local.get(null);
  await forget(Object.keys(all).filter((k) => k.startsWith("resolve:") || k.startsWith("choice:")));
  await render();
}

async function render() {
  const { token, login } = await account();
  $("account-state").textContent = token ? (login ? `Signed in as ${login}.` : "Signed in.") : "Not signed in.";
  $("sign-in").hidden = Boolean(token);
  $("sign-out").hidden = !token;

  const { recording } = await read("recording");
  const list = $("recording-list");
  list.replaceChildren();
  const sites = Array.isArray(recording) ? recording : [];
  if (!sites.length) list.append(Object.assign(document.createElement("li"), { textContent: "None." }));
  for (const origin of sites) {
    const item = document.createElement("li");
    item.textContent = origin;
    const stop = Object.assign(document.createElement("button"), { type: "button", textContent: "Stop" });
    stop.addEventListener("click", async () => {
      await ext.runtime.sendMessage({ type: "stopRecording", origin });
      await render();
    });
    item.append(stop);
    list.append(item);
  }

  const box = Object.values(await pending());
  $("outbox-state").textContent = box.length ? `${box.length} report${box.length === 1 ? "" : "s"} not sent yet. The last error: ${box[0].lastError ?? "none yet"}.` : "Nothing waiting.";
  $("retry").hidden = box.length === 0;

  /** @type {HTMLInputElement} */ ($("relay")).value = await relayOrigin();
  $("relay-hint").textContent = `Default ${DEFAULT_RELAY}. Another address needs its host permission, which Chrome asks for when you save.`;
}

$("sign-in").addEventListener("click", () => void signIn());
$("sign-out").addEventListener("click", () => void signOut());
$("retry").addEventListener("click", async () => {
  await ext.runtime.sendMessage({ type: "retry" });
  await render();
});
$("relay-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const value = /** @type {HTMLInputElement} */ ($("relay")).value.trim().replace(/\/+$/, "");
  const url = new URL(value);
  if (url.origin !== new URL(DEFAULT_RELAY).origin) {
    const granted = await ext.permissions.request({ origins: [`${url.protocol}//${url.hostname}/*`] });
    if (!granted) {
      $("relay-hint").textContent = "Chrome did not allow that address.";
      return;
    }
  }
  await write({ relay: url.origin });
  await forget(["token", "login"]);
  await render();
});
ext.storage.onChanged.addListener(() => void render());
void render();
