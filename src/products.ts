export interface ProductConfig {
  repo: string;
  origins: string[];
}

export interface Product extends ProductConfig {
  id: string;
}

function configured(env: Env): Record<string, ProductConfig> {
  return typeof env.PRODUCTS === "string" ? JSON.parse(env.PRODUCTS) : env.PRODUCTS;
}

export function findProduct(env: Env, id: string | null | undefined): Product | undefined {
  if (!id) return undefined;
  const config = configured(env);
  if (!Object.hasOwn(config, id)) return undefined;
  return { id, ...config[id] };
}

/** Exact match, or "scheme://host:*" for any numeric port on that host. */
export function originMatches(pattern: string, origin: string): boolean {
  if (!pattern.endsWith(":*")) return pattern === origin;
  const prefix = pattern.slice(0, -1);
  return origin.startsWith(prefix) && /^\d{1,5}$/.test(origin.slice(prefix.length));
}

export function productAllowsOrigin(product: Product, origin: string): boolean {
  return product.origins.some((pattern) => originMatches(pattern, origin));
}

/** Preflights carry no product, so CORS answers for any configured origin. */
export function anyProductAllowsOrigin(env: Env, origin: string): boolean {
  return Object.values(configured(env)).some((p) => p.origins.some((pattern) => originMatches(pattern, origin)));
}

/** A return URL is allowed when its origin is one of the product's. */
export function returnUrlAllowed(product: Product, returnUrl: string): boolean {
  try {
    return productAllowsOrigin(product, new URL(returnUrl).origin);
  } catch {
    return false;
  }
}
