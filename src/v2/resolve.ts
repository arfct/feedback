// GET /v2/products and GET /v2/products/resolve. Both need a GitHub token and list only
// products whose repo the token's login can read.
import { destinationsFor } from "../destinations";
import { InvalidToken, login, repo } from "../github";
import { failure, json, senderToken, tokenScope } from "../http";
import { configuredProducts, findProduct, originMatches, type Product } from "../products";

const NO_STORE = { "Cache-Control": "private, no-store", Vary: "Authorization" };

async function readable(token: string, products: Product[]): Promise<{ product: Product; canPush: boolean }[]> {
  const out: { product: Product; canPush: boolean }[] = [];
  for (const product of products) {
    const target = await repo(token, product.repo);
    if (target) out.push({ product, canPush: target.canPush });
  }
  return out;
}

/** What a client's picker shows. Destinations are adapter names only: never a URL or a secret's name. */
function summary(env: Env, product: Product, canPush: boolean) {
  return { product: product.id, repo: product.repo, canPush, destinations: [...new Set(destinationsFor(env, product).map((d) => d.adapter))] };
}

/** Whether the product's configured surfaces (or, for an origin, its origins) match. */
export function surfaceMatches(product: Product, query: { origin?: string | null; bundleId?: string | null; package?: string | null }): boolean {
  const surfaces = product.surfaces ?? {};
  if (query.origin) {
    const patterns = [...(surfaces.origins ?? []), ...product.origins];
    if (patterns.some((p) => originMatches(p, query.origin!))) return true;
  }
  if (query.bundleId && (surfaces.bundleIds ?? []).includes(query.bundleId)) return true;
  if (query.package && (surfaces.packages ?? []).includes(query.package)) return true;
  return false;
}

export async function handleProducts(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "GET") return failure(405, "method_not_allowed", "Method not allowed.");
  const scope = tokenScope(request);
  const token = senderToken(request, scope);
  if (!token) return failure(401, "no_credential", "Sign in with GitHub.");
  const all = Object.keys(configuredProducts(env)).filter((id) => scope === null || id === scope).map((id) => findProduct(env, id)!);
  try {
    await login(token);
    if (url.pathname === "/v2/products/resolve") {
      const query = { origin: url.searchParams.get("origin"), bundleId: url.searchParams.get("bundleId"), package: url.searchParams.get("package") };
      if (!query.origin && !query.bundleId && !query.package) return failure(400, "bad_query", "Send origin, bundleId or package.");
      const matched = all.filter((p) => surfaceMatches(p, query));
      const products = (await readable(token, matched)).map(({ product, canPush }) => summary(env, product, canPush));
      return json({ products }, 200, NO_STORE);
    }
    const products = (await readable(token, all)).map(({ product, canPush }) => summary(env, product, canPush));
    return json({ products }, 200, NO_STORE);
  } catch (e) {
    if (e instanceof InvalidToken) return failure(401, "invalid_token", "GitHub refused this token. Sign in again.");
    throw e;
  }
}
