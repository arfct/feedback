// POST /v2/keys, GET /v2/keys?product=, DELETE /v2/keys/<id>. Push access on the product's repo.
import { failure, json } from "../http";
import { findProduct } from "../products";
import { createKey, getKey, listKeys, ownerOf, revokeKey, sha256Hex, type KeyRow } from "../store";
import { pushAccess } from "./credentials";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const NO_STORE = { "Cache-Control": "private, no-store" };

function randomKey(kind: "pub" | "sec"): string {
  // Rejection sampling: only bytes below 248 (62 * 4) are used, so every character is equally likely.
  let out = "";
  while (out.length < 32) {
    for (const b of crypto.getRandomValues(new Uint8Array(48))) {
      if (b < 248 && out.length < 32) out += ALPHABET[b % 62];
    }
  }
  return `fbk_${kind}_${out}`;
}

const view = (k: KeyRow) => ({ id: k.id, product: k.product, kind: k.kind, appIds: k.appIds, createdBy: k.createdBy, createdAt: new Date(k.createdAt).toISOString(), revokedAt: k.revokedAt ? new Date(k.revokedAt).toISOString() : null });

export async function handleKeys(request: Request, env: Env, url: URL): Promise<Response> {
  const [, , , id, ...more] = url.pathname.split("/");
  if (more.length || id === "") return failure(404, "not_found", "No such endpoint.");

  if (id !== undefined) {
    if (request.method !== "DELETE") return failure(405, "method_not_allowed", "Method not allowed.");
    const key = await getKey(env, id);
    const product = key ? findProduct(env, key.product) : undefined;
    if (!key || !product) return failure(404, "not_found", "No such key.");
    const access = await pushAccess(request, product);
    if (access instanceof Response) return access;
    await revokeKey(env, id);
    console.log(JSON.stringify({ event: "key", action: "revoke", product: product.id, key: id }));
    return json(view((await getKey(env, id))!), 200, NO_STORE);
  }

  if (request.method === "GET") {
    const product = findProduct(env, url.searchParams.get("product"));
    if (!product) return failure(400, "unknown_product", "Unknown product.");
    const access = await pushAccess(request, product);
    if (access instanceof Response) return access;
    return json({ keys: (await listKeys(env, product.id)).map(view) }, 200, NO_STORE);
  }

  if (request.method === "POST") {
    let body: { product?: unknown; kind?: unknown; appIds?: unknown };
    try { body = await request.json(); } catch { return failure(400, "bad_json", "Send a JSON object."); }
    const product = findProduct(env, typeof body?.product === "string" ? body.product : null);
    if (!product) return failure(400, "unknown_product", "Unknown product.");
    const kind = body.kind ?? "pub";
    if (kind !== "pub" && kind !== "sec") return failure(400, "bad_kind", "kind is pub or sec.");
    const appIds = body.appIds;
    if (appIds !== undefined && (!Array.isArray(appIds) || appIds.length > 20 || !appIds.every((a) => typeof a === "string" && a.length > 0 && a.length <= 300))) {
      return failure(400, "bad_app_ids", "appIds is a list of up to 20 app ids.");
    }
    const access = await pushAccess(request, product);
    if (access instanceof Response) return access;
    const key = randomKey(kind);
    const row = await createKey(env, { owner: ownerOf(env, product.id), product: product.id, kind, hash: await sha256Hex(key), appIds: appIds as string[] | undefined, createdBy: access.login });
    console.log(JSON.stringify({ event: "key", action: "create", product: product.id, key: row.id, kind }));
    // The key itself is shown once, here.
    return json({ ...view(row), key }, 201, NO_STORE);
  }
  return failure(405, "method_not_allowed", "Method not allowed.");
}
