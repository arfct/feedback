import { DurableObject } from "cloudflare:workers";

export const REPORT_LIMIT = { count: 10, windowMs: 10 * 60_000 };

export interface RateResult {
  allowed: boolean;
  retryAfterMs: number;
}

/**
 * One object per key (an address), holding a sliding window in memory. An
 * eviction forgets the window, which errs toward letting reports through.
 */
export class RateLimiter extends DurableObject {
  private hits: number[] = [];

  hit(limit: number, windowMs: number): RateResult {
    const now = Date.now();
    this.hits = this.hits.filter((t) => now - t < windowMs);
    if (this.hits.length >= limit) return { allowed: false, retryAfterMs: windowMs - (now - this.hits[0]) };
    this.hits.push(now);
    return { allowed: true, retryAfterMs: 0 };
  }
}

export function limitReports(env: Env, address: string): Promise<RateResult> {
  const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(`reports:${address}`));
  return stub.hit(REPORT_LIMIT.count, REPORT_LIMIT.windowMs);
}
