// Product mapping: which product a tab's origin reports to.
//
// GET /v2/products/resolve?origin= names the products whose configured surfaces match,
// cached for 10 minutes. One match is used. Several open a picker. None opens a picker
// of GET /v2/products, the products the signed-in person can read, and the choice is
// remembered for that origin.

import { RESOLVE_TTL_MS, account, read, relayOrigin, write } from "./settings.js";

/** @typedef {{ id: string, name?: string, keepQuery?: boolean }} Product */

export class RelayError extends Error {
  /** @param {number} status @param {string} code @param {string} message */
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A GET against the relay with the signed-in person's token. @param {string} path */
export async function relayGet(path) {
  const [relay, { token }] = await Promise.all([relayOrigin(), account()]);
  if (!token) throw new RelayError(401, "no_credential", "Sign in to send feedback.");
  const res = await fetch(relay + path, { headers: { Authorization: `token ${token}`, Accept: "application/json" } });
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
      out.push({ id, ...(typeof item.name === "string" && item.name !== id ? { name: item.name } : {}), ...(item.keepQuery === true ? { keepQuery: true } : {}) });
    }
  }
  return out;
}

/**
 * What the overlay needs to choose a product for an origin.
 * @param {string} origin
 * @param {{ now?: number }} [options]
 * @returns {Promise<{ mode: "one" | "several" | "none", products: Product[], chosen: string | null }>}
 */
export async function productsFor(origin, { now = Date.now() } = {}) {
  const cacheKey = `resolve:${origin}`;
  const choiceKey = `choice:${origin}`;
  const stored = await read([cacheKey, choiceKey]);
  /** @type {{ at: number, products: Product[] } | undefined} */
  let cached = stored[cacheKey];
  if (!cached || now - cached.at > RESOLVE_TTL_MS) {
    const products = productList(await relayGet(`/v2/products/resolve?origin=${encodeURIComponent(origin)}`));
    cached = { at: now, products };
    await write({ [cacheKey]: cached });
  }
  const remembered = typeof stored[choiceKey] === "string" ? stored[choiceKey] : null;
  if (cached.products.length === 1) return { mode: "one", products: cached.products, chosen: cached.products[0].id };
  if (cached.products.length > 1) {
    const chosen = cached.products.some((p) => p.id === remembered) ? remembered : null;
    return { mode: "several", products: cached.products, chosen };
  }
  const readable = productList(await relayGet("/v2/products"));
  const chosen = readable.some((p) => p.id === remembered) ? remembered : null;
  return { mode: "none", products: readable, chosen };
}

/** Remembers the product picked for an origin. @param {string} origin @param {string} product */
export function rememberChoice(origin, product) {
  return write({ [`choice:${origin}`]: product });
}
