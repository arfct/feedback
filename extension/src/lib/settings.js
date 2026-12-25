// Settings and storage shared by the service worker and the extension pages.

import { ext } from "./shim.js";

export const LOCAL_PORT = 7384;
export const RESOLVE_TTL_MS = 10 * 60 * 1000;

/** @param {string[] | string} keys */
export async function read(keys) {
  return /** @type {Record<string, any>} */ (await ext.storage.local.get(keys));
}

/** @param {Record<string, unknown>} items */
export function write(items) {
  return ext.storage.local.set(items);
}

/** @param {string[] | string} keys */
export function forget(keys) {
  return ext.storage.local.remove(keys);
}

/** Whether an address is this computer. @param {string} address */
export function isLoopback(address) {
  const { hostname } = new URL(address);
  return hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "[::1]" || /^127\./.test(hostname);
}

/**
 * The hosted relay's origin, or null when none is set. There is no default. The local
 * relay's own address counts as none, because a GitHub token must never be sent to it.
 */
export async function relayOrigin() {
  const { relay } = await read("relay");
  if (typeof relay !== "string" || !relay) return null;
  const { port } = await localSettings();
  return isLoopback(relay) && Number(new URL(relay).port) === port ? null : new URL(relay).origin;
}

/** The signed-in person: the GitHub token from the device flow and the login, when known. */
export async function account() {
  const { token, login } = await read(["token", "login"]);
  return { token: typeof token === "string" && token ? token : null, login: typeof login === "string" ? login : null };
}

/** Whether the local relay is turned on, its port, and this browser's token for it. */
export async function localSettings() {
  const { localOn, localPort, localToken } = await read(["localOn", "localPort", "localToken"]);
  return {
    on: localOn === true,
    port: Number.isInteger(localPort) ? /** @type {number} */ (localPort) : LOCAL_PORT,
    token: typeof localToken === "string" ? localToken : null,
  };
}

/** The host permission for the local relay: one address and one port. @param {number} port */
export const localPattern = (port) => `http://127.0.0.1:${port}/*`;
