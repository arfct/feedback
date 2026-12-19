// Bounded buffers for captured context. The bounds are Settled 7 in the plan.

export const LIMITS = Object.freeze({
  consoleEntries: 200,
  consoleText: 2000,
  networkEntries: 100,
  urlLength: 2000,
  errorLength: 300,
  sourceLength: 300,
});

/** Cuts a string to `max` characters, ending in an ellipsis when it was longer. @param {unknown} value @param {number} max */
export function clip(value, max) {
  const text = typeof value === "string" ? value : String(value ?? "");
  return text.length <= max ? text : text.slice(0, max - 1) + "…";
}

/** A first-in, first-out buffer that keeps the newest `capacity` items and remembers whether it dropped any. */
export class Ring {
  /** @param {number} capacity */
  constructor(capacity) {
    if (!(capacity > 0)) throw new RangeError("capacity must be positive");
    this.capacity = capacity;
    /** @type {unknown[]} */
    this.items = [];
    this.dropped = 0;
  }

  /** @param {unknown} item */
  push(item) {
    this.items.push(item);
    if (this.items.length > this.capacity) {
      this.items.splice(0, this.items.length - this.capacity);
      this.dropped++;
    }
  }

  get truncated() {
    return this.dropped > 0;
  }

  /** The kept items, oldest first, as `{ entries, truncated? }`. */
  snapshot() {
    return this.truncated ? { truncated: true, entries: [...this.items] } : { entries: [...this.items] };
  }

  clear() {
    this.items = [];
    this.dropped = 0;
  }
}

const LEVELS = new Set(["debug", "log", "info", "warn", "error", "exception"]);

/**
 * One console entry within bounds.
 * @param {{ at?: string, level: string, text: unknown, source?: string }} entry
 */
export function consoleEntry({ at, level, text, source }) {
  const out = /** @type {Record<string, string>} */ ({});
  if (at) out.at = at;
  out.level = LEVELS.has(level) ? level : "log";
  out.text = clip(text, LIMITS.consoleText);
  if (source) out.source = clip(source, LIMITS.sourceLength);
  return out;
}

/**
 * One network request line within bounds. Bodies and headers are never accepted.
 * @param {{ at?: string, method?: string, url: string, status?: number, durationMs?: number, error?: string }} entry
 */
export function networkEntry({ at, method, url, status, durationMs, error }) {
  const out = /** @type {Record<string, string | number>} */ ({});
  if (at) out.at = at;
  out.method = clip(String(method || "GET").toUpperCase(), 10);
  out.url = clip(url, LIMITS.urlLength);
  if (Number.isInteger(status) && /** @type {number} */ (status) >= 0 && /** @type {number} */ (status) <= 599) out.status = /** @type {number} */ (status);
  if (typeof durationMs === "number" && durationMs >= 0 && Number.isFinite(durationMs)) out.durationMs = Math.round(durationMs);
  if (error) out.error = clip(error, LIMITS.errorLength);
  return out;
}

/**
 * Applies the bounds to a whole block received from elsewhere (the page, storage),
 * keeping the newest entries, as the relay does.
 * @param {{ entries?: unknown[], truncated?: boolean } | undefined} block
 * @param {number} max
 * @param {(entry: any) => object} shape
 */
export function boundBlock(block, max, shape) {
  if (!block || !Array.isArray(block.entries) || block.entries.length === 0) return undefined;
  const dropped = block.entries.length > max;
  const entries = block.entries.slice(-max).map(shape);
  return block.truncated || dropped ? { truncated: true, entries } : { entries };
}
