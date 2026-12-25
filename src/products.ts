export interface FeedbackSettings {
  reviewMode: "pins" | "markup";
  /** Applies only to the persistent workspace. */
  autoCreateIssues?: boolean;
  /** Whether pin reviews get the web viewer: its record in the issue, its link comment and the /review pages. */
  webReview: boolean;
  /**
   * The GitHub login that "Send and assign" assigns the issue to. Unset means the
   * sheet offers only Send. Only a signed-in sender who can push gets the choice,
   * and the assignment is made with that sender's token, never the relay's.
   */
  assignee?: string;
  /**
   * Where a report goes: "github" files an issue on arrival; "inbox" keeps it in the
   * relay's D1 and R2 until someone who can push accepts it. Resolves product, then
   * ORG_DEFAULTS.<owner>, then "github".
   */
  destination: "github" | "inbox";
}

/** One entry of a product's ordered destinations. The first is the primary. */
export interface DestinationConfig {
  adapter: string;
  /** The webhook adapter's endpoint, or the chat adapters' incoming webhook when not in a secret. */
  url?: string;
  /** The name of a Worker secret: the webhook's signing key, or the chat adapters' webhook URL. */
  secret?: string;
}

/** What system-level clients may report on, for GET /v2/products/resolve. */
export interface SurfaceConfig {
  origins?: string[];
  bundleIds?: string[];
  packages?: string[];
}

export interface ProductConfig extends Partial<FeedbackSettings> {
  /** Setting an iteration enables a persistent workspace for this product. */
  workspaceIteration?: string;
  repo: string;
  origins: string[];
  /** Ordered destinations; replaces `destination` when set. */
  destinations?: DestinationConfig[];
  surfaces?: SurfaceConfig;
  /** Refuse /v1/reports requests that carry no key, token or allowed origin. */
  requireKey?: boolean;
  /** Keep query strings on captured network URLs. */
  keepQuery?: boolean;
  /** false hides the product's reports from agents (MCP). */
  agents?: boolean;
}

export interface Product extends ProductConfig {
  id: string;
}

export function configuredProducts(env: Env): Record<string, ProductConfig> {
  const products: Record<string, ProductConfig> = typeof env.PRODUCTS === "string" ? JSON.parse(env.PRODUCTS) : env.PRODUCTS;
  const extra = extraOrigins(env);
  if (Object.keys(extra).length === 0) return products;
  const merged: Record<string, ProductConfig> = { ...products };
  for (const [id, origins] of Object.entries(extra)) {
    if (Object.hasOwn(merged, id)) merged[id] = { ...merged[id], origins: [...merged[id].origins, ...origins] };
  }
  return merged;
}

/**
 * Origins kept out of the public config, from the optional EXTRA_ORIGINS secret: JSON
 * mapping a configured product ID to more allowed origins. Unknown products are
 * ignored, and a malformed value adds no origins.
 */
export function extraOrigins(env: Env): Record<string, string[]> {
  if (!env.EXTRA_ORIGINS) return {};
  try {
    const parsed: unknown = JSON.parse(env.EXTRA_ORIGINS);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, string[]> = {};
    for (const [id, origins] of Object.entries(parsed)) {
      if (Array.isArray(origins)) result[id] = origins.filter((o): o is string => typeof o === "string");
    }
    return result;
  } catch {
    return {};
  }
}

export function findProduct(env: Env, id: string | null | undefined): Product | undefined {
  if (!id) return undefined;
  const config = configuredProducts(env);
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
  return Object.values(configuredProducts(env)).some((p) => p.origins.some((pattern) => originMatches(pattern, origin)));
}

/** A return URL is allowed when its origin is one of the product's. */
export function returnUrlAllowed(product: Product, returnUrl: string): boolean {
  try {
    return productAllowsOrigin(product, new URL(returnUrl).origin);
  } catch {
    return false;
  }
}

/** Resolve each field independently using the owner of the server-configured repository. */
export function productSettings(env: Env, product: Product): FeedbackSettings {
  const owner = product.repo.split("/")[0].toLowerCase();
  const defaults = typeof env.ORG_DEFAULTS === "string" ? JSON.parse(env.ORG_DEFAULTS) : env.ORG_DEFAULTS;
  const org = defaults && Object.hasOwn(defaults, owner) ? defaults[owner] : undefined;
  const autoCreateIssues = product.autoCreateIssues ?? org?.autoCreateIssues;
  const assignee = validLogin(product.assignee ?? org?.assignee);
  return {
    ...(autoCreateIssues === undefined ? {} : { autoCreateIssues }),
    ...(assignee ? { assignee } : {}),
    reviewMode: (product.reviewMode ?? org?.reviewMode) === "markup" ? "markup" : "pins",
    webReview: (product.webReview ?? org?.webReview) !== false,
    destination: (product.destination ?? org?.destination) === "inbox" ? "inbox" : "github",
  };
}

/** A GitHub login: letters, digits and single hyphens, 39 characters at most. */
function validLogin(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(value) ? value : undefined;
}

/**
 * The product's destinations in order. `destinations` wins; otherwise the resolved
 * `destination` string: "github" is [{ adapter: "github" }], "inbox" is [{ adapter: "inbox" }].
 */
export function productDestinations(env: Env, product: Product): DestinationConfig[] {
  if (Array.isArray(product.destinations) && product.destinations.length) {
    return product.destinations.filter((d): d is DestinationConfig => !!d && typeof d === "object" && typeof d.adapter === "string");
  }
  return [{ adapter: productSettings(env, product).destination }];
}
