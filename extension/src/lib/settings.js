// Settings and storage shared by the service worker and the extension pages.

import { ext } from "./shim.js";

export const DEFAULT_RELAY = "https://feedback.artifact.com";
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

/** The relay origin with no trailing slash. */
export async function relayOrigin() {
  const { relay } = await read("relay");
  return typeof relay === "string" && relay ? relay.replace(/\/+$/, "") : DEFAULT_RELAY;
}

/** The signed-in person: the GitHub token from the device flow and the login, when known. */
export async function account() {
  const { token, login } = await read(["token", "login"]);
  return { token: typeof token === "string" && token ? token : null, login: typeof login === "string" ? login : null };
}
