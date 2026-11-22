import type { RateLimiter } from "./ratelimit";
import type { ProductConfig } from "./products";

declare global {
  namespace Cloudflare {
    interface Env {
      GITHUB_OAUTH_CLIENT_ID: string;
      GITHUB_OAUTH_CLIENT_SECRET: string;
      FEEDBACK_GITHUB_TOKEN: string;
      /** An object from wrangler.jsonc, or a JSON string from .dev.vars. */
      PRODUCTS: string | Record<string, ProductConfig>;
      RATE_LIMITER: DurableObjectNamespace<RateLimiter>;
      CF_VERSION_METADATA?: WorkerVersionMetadata;
      /** Overrides the callback origin for local OAuth testing; production leaves it unset. */
      PUBLIC_ORIGIN?: string;
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Env extends Cloudflare.Env {}
}
