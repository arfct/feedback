// Context the overlay reads from the page with no permission beyond activeTab.

import { LIMITS } from "./ring.js";

// Initiator types whose requests are always GET. Resource timing does not record the
// method, so fetch, XHR and beacon lines say UNKNOWN until per-site recording is on.
const GET_INITIATORS = new Set(["navigation", "img", "image", "script", "link", "css", "iframe", "frame", "video", "audio", "track", "embed", "object", "icon", "font"]);

/** @param {number} ms since the time origin @param {number} timeOrigin */
const isoAt = (ms, timeOrigin) => new Date(timeOrigin + ms).toISOString();

/**
 * Request lines from the Resource Timing buffer, oldest first, at most 100.
 * @param {Performance} perf
 */
export function timingNetwork(perf) {
  const all = /** @type {PerformanceResourceTiming[]} */ (perf.getEntriesByType("resource"));
  const kept = all.slice(-LIMITS.networkEntries);
  const entries = kept.map((entry) => {
    /** @type {{ at: string, method: string, url: string, durationMs: number, status?: number }} */
    const line = {
      at: isoAt(entry.startTime, perf.timeOrigin),
      method: GET_INITIATORS.has(entry.initiatorType) ? "GET" : "UNKNOWN",
      url: entry.name,
      durationMs: Math.round(entry.duration),
    };
    // Chrome 109 and later report the status; 0 means cross-origin without Timing-Allow-Origin.
    const status = /** @type {any} */ (entry).responseStatus;
    if (Number.isInteger(status) && status > 0) line.status = status;
    return line;
  });
  return entries.length ? { entries, ...(all.length > kept.length ? { truncated: true } : {}) } : undefined;
}

const APP_KEYS = /** @type {const} */ (["id", "version", "build", "sha", "branch", "channel", "iteration"]);

/**
 * Build fields and custom values the page declares about itself with meta tags:
 *   <meta name="feedback:version" content="1.8.0">  (also build, sha, branch, channel, iteration, preview-url)
 *   <meta name="feedback:custom:featureFlag.newForm" content="true">
 * "true", "false" and plain numbers become booleans and numbers.
 * @param {Document} doc
 */
export function declaredApp(doc) {
  /** @type {Record<string, string>} */
  const app = {};
  /** @type {Record<string, string | number | boolean>} */
  const custom = {};
  for (const meta of Array.from(doc.querySelectorAll('meta[name^="feedback:"]'))) {
    const name = meta.getAttribute("name")?.slice("feedback:".length) ?? "";
    const value = meta.getAttribute("content") ?? "";
    if (name.startsWith("custom:")) {
      const key = name.slice("custom:".length);
      custom[key] = value === "true" ? true : value === "false" ? false : /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
    } else if (name === "preview-url") app.previewUrl = value;
    else if ((/** @type {readonly string[]} */ (APP_KEYS)).includes(name)) app[name] = value;
  }
  return { app: Object.keys(app).length ? app : undefined, custom: Object.keys(custom).length ? custom : undefined };
}

/**
 * What the page says about where its reports go: `<meta name="revision:product">` and
 * embed scripts. These are hints. Any page can write them.
 * @param {Document} doc
 * @returns {import("./detect.js").Hints}
 */
export function pageHints(doc) {
  const product = doc.querySelector('meta[name="revision:product"]')?.getAttribute("content") ?? undefined;
  const embeds = Array.from(doc.querySelectorAll("script[src]"), (el) => {
    const script = /** @type {HTMLScriptElement} */ (el);
    try {
      const { origin, pathname } = new URL(script.src);
      return pathname.endsWith("/v1/embed.js") ? { relay: origin, product: script.dataset.product } : null;
    } catch {
      return null;
    }
  }).filter((embed) => embed !== null);
  return { product, embeds };
}

/** Everything the overlay sends about the page and the browser, read at capture time. @param {Window & typeof globalThis} win */
export function collectContext(win) {
  const { location, document: doc, navigator: nav, performance: perf } = win;
  const scale = win.devicePixelRatio || 1;
  const { app, custom } = declaredApp(doc);
  return {
    app,
    custom,
    origin: location.origin,
    page: {
      url: location.href,
      route: location.pathname,
      title: doc.title,
      viewport: { width: win.innerWidth, height: win.innerHeight, scale },
    },
    device: {
      platform: "web",
      userAgent: nav.userAgent,
      locale: nav.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      screen: { width: win.screen.width, height: win.screen.height, scale },
      appearance: win.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    },
    uptime: Math.round(perf.now() / 1000),
    network: timingNetwork(perf),
  };
}
