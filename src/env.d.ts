import type { PageReviews } from "./studio";
import type { RateLimiter } from "./ratelimit";
import type { FeedbackSettings, ProductConfig } from "./products";

declare global {
  namespace Cloudflare {
    interface Env {
      GITHUB_OAUTH_CLIENT_ID: string;
      GITHUB_OAUTH_CLIENT_SECRET: string;
      FEEDBACK_GITHUB_TOKEN: string;
      /** An object from wrangler.jsonc, or a JSON string from .dev.vars. */
      ORG_DEFAULTS?: string | Record<string, Partial<FeedbackSettings>>;
      PRODUCTS: string | Record<string, ProductConfig>;
      /** Optional secret: JSON mapping product IDs to origins kept out of the public config. */
      EXTRA_ORIGINS?: string;
      PAGE_REVIEWS: DurableObjectNamespace<PageReviews>;
      RATE_LIMITER: DurableObjectNamespace<RateLimiter>;
      CF_VERSION_METADATA?: WorkerVersionMetadata;
      /** Canonical public origin for OAuth callbacks and issue review links, including local Wrangler runs. */
      PUBLIC_ORIGIN?: string;
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Env extends Cloudflare.Env {}
}
