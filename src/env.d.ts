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
      /** The static site in site/. Absent in a deployment without the assets binding. */
      ASSETS?: Fetcher;
      /** Canonical public origin for OAuth callbacks and issue review links, including local Wrangler runs. */
      PUBLIC_ORIGIN?: string;
      /** The inbox destination's records: entries, counters and events (migrations/0001_inbox.sql). */
      DB: D1Database;
      /** The inbox destination's screenshots, keyed <product>/<date>/<entry>.<ext>. */
      CAPTURES: R2Bucket;
      /** Optional secret: JSON mapping a lowercase GitHub owner to a Discord or Slack incoming webhook URL for new inbox entries. */
      INBOX_WEBHOOK?: string;
      /** Local demo only (scripts/demo-inbox.mjs): a loopback origin that stands in for api.github.com. Ignored unless the request is on loopback too. */
      DEV_GITHUB_STUB?: string;
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Env extends Cloudflare.Env {}
}
