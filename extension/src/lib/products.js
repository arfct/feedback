// The hosted relay's products: which ones list a page's origin, and which ones the
// signed-in person can read.

import { RESOLVE_TTL_MS, account, read, relayOrigin, write } from "./settings.js";

/** @typedef {import("./detect.js").Product} Product */

export class RelayError extends Error {
  /** @param {number} status @param {string} code @param {string} message */
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A GET against the hosted relay with the signed-in person's token. @param {string} path */
export async function relayGet(path) {
  const [relay, { token }] = await Promise.all([relayOrigin(), account()]);
  if (!relay || !token) throw new RelayError(401, "no_credential", "Sign in to send feedback.");
  const headers = { Authorization: `token ${token}`, Accept: "application/json" };
  const res = await fetch(relay + path, { headers, signal: AbortSignal.timeout(8000) }).catch(() => {
    throw new RelayError(0, "offline", `${new URL(relay).host} could not be reached.`);
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new RelayError(res.status, body.error ?? "http_" + res.status, body.message ?? `The relay answered ${res.status}.`);
  return body;
}

/**
 * The relay's answer as a list of products. Accepts `{ products: [...] }`, `{ matches: [...] }`
 * or a bare array, of objects with an `id` (or `product`/`name`) or of plain names.
 * @param {unknown} body
 * @returns {Product[]}
 */
export function productList(body) {
  const b = /** @type {any} */ (body);
  const list = Array.isArray(b) ? b : Array.isArray(b?.products) ? b.products : Array.isArray(b?.matches) ? b.matches : [];
  /** @type {Product[]} */
  const out = [];
  for (const item of list) {
    if (typeof item === "string") out.push({ id: item });
    else if (item && typeof item === "object") {
      const id = item.id ?? item.product ?? item.name;
      if (typeof id !== "string" || !id) continue;
      out.push({ id, ...(typeof item.name === "string" && item.name !== id ? { name: item.name } : {}), ...(typeof item.repo === "string" ? { repo: item.repo } : {}), ...(Array.isArray(item.destinations) ? { destinations: item.destinations } : {}), ...(item.keepQuery === true ? { keepQuery: true } : {}) });
    }
  }
  return out;
}

/**
 * The products that list an origin and all the products the person can read, cached for 10 minutes.
 * @param {string} origin
 * @returns {Promise<{ matches: Product[], readable: Product[] }>}
 */
export async function productsFor(origin) {
  const key = `resolve:${origin}`;
  const { [key]: cached } = await read(key);
  if (cached && Date.now() - cached.at < RESOLVE_TTL_MS) return cached;
  const [matches, readable] = (await Promise.all([relayGet(`/v2/products/resolve?origin=${encodeURIComponent(origin)}`), relayGet("/v2/products")])).map(productList);
  await write({ [key]: { at: Date.now(), matches, readable } });
  return { matches, readable };
}
