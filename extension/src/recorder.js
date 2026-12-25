// Per-site recorder. Registered by the extension only for origins the person turned
// "Record errors on this site" on for, and runs in the page's main world from
// document_start. It keeps ring buffers of console calls, uncaught errors and
// fetch/XMLHttpRequest request lines within the bounds in ring.js. Nothing leaves the
// page: the overlay asks for a snapshot with a DOM event when the person sends a report.

import { LIMITS, Ring, clip, consoleEntry, networkEntry } from "./lib/ring.js";

const FLAG = "__revisionExtensionRecorder";
const COLLECT = "revision-extension:collect";
const SNAPSHOT = "revision-extension:snapshot";

(() => {
  const win = /** @type {any} */ (window);
  if (win[FLAG]) return;
  Object.defineProperty(win, FLAG, { value: true });

  const consoleRing = new Ring(LIMITS.consoleEntries);
  const networkRing = new Ring(LIMITS.networkEntries);
  const now = () => new Date().toISOString();

  /** @param {unknown} value */
  function describe(value) {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.stack?.split("\n").slice(0, 3).join("\n") || `${value.name}: ${value.message}`;
    try {
      const json = JSON.stringify(value);
      return json === undefined ? String(value) : json;
    } catch {
      return String(value);
    }
  }

  /** @param {unknown[]} args */
  const textOf = (args) => clip(args.map(describe).join(" "), LIMITS.consoleText);

  for (const level of /** @type {const} */ (["debug", "log", "info", "warn", "error"])) {
    const original = console[level];
    if (typeof original !== "function") continue;
    console[level] = function (...args) {
      try {
        consoleRing.push(consoleEntry({ at: now(), level, text: textOf(args) }));
      } catch { /* never break the page's console */ }
      return original.apply(this, args);
    };
  }

  win.addEventListener("error", (/** @type {ErrorEvent} */ e) => {
    if (!(e instanceof ErrorEvent)) return;
    const source = e.filename ? `${e.filename.replace(/[?#].*$/, "").split("/").pop()}:${e.lineno}` : undefined;
    consoleRing.push(consoleEntry({ at: now(), level: "exception", text: e.error ? describe(e.error) : e.message, source }));
  }, true);
  win.addEventListener("unhandledrejection", (/** @type {PromiseRejectionEvent} */ e) => {
    consoleRing.push(consoleEntry({ at: now(), level: "exception", text: "Unhandled rejection: " + describe(e.reason) }));
  });

  // Request lines only: method, URL, status, duration. No headers, no bodies. The query
  // string is kept here, inside the page, and removed by the extension when it builds the
  // report unless the product keeps queries.
  const originalFetch = win.fetch;
  if (typeof originalFetch === "function") {
    win.fetch = function (/** @type {RequestInfo | URL} */ input, /** @type {RequestInit | undefined} */ init) {
      const started = performance.now();
      const at = now();
      let method = "GET";
      let url = "";
      try {
        method = init?.method ?? (input instanceof Request ? input.method : "GET");
        url = new URL(input instanceof Request ? input.url : String(input), location.href).href;
      } catch { url = String(input); }
      const record = (/** @type {number | undefined} */ status, /** @type {string | undefined} */ error) =>
        networkRing.push(networkEntry({ at, method, url, status, durationMs: performance.now() - started, error }));
      return originalFetch.call(this, input, init).then(
        (/** @type {Response} */ res) => { record(res.status); return res; },
        (/** @type {unknown} */ err) => { record(undefined, describe(err)); throw err; },
      );
    };
  }

  const XHR = win.XMLHttpRequest;
  if (XHR) {
    const open = XHR.prototype.open;
    const send = XHR.prototype.send;
    const meta = new WeakMap();
    XHR.prototype.open = function (/** @type {string} */ method, /** @type {string | URL} */ url, ...rest) {
      try { meta.set(this, { method, url: new URL(String(url), location.href).href }); } catch { meta.set(this, { method, url: String(url) }); }
      return open.call(this, method, url, ...rest);
    };
    XHR.prototype.send = function (...args) {
      const info = meta.get(this);
      if (info) {
        const started = performance.now();
        const at = now();
        this.addEventListener("loadend", () => {
          networkRing.push(networkEntry({ at, method: info.method, url: info.url, status: this.status || undefined, durationMs: performance.now() - started, error: this.status ? undefined : "network error" }));
        }, { once: true });
      }
      return send.apply(this, args);
    };
  }

  // The overlay lives in an isolated world and cannot see these buffers, so it asks with
  // an event; the answer is a JSON string because objects do not cross worlds.
  document.addEventListener(COLLECT, () => {
    const detail = JSON.stringify({ console: consoleRing.snapshot(), network: networkRing.snapshot() });
    document.dispatchEvent(new CustomEvent(SNAPSHOT, { detail }));
  });
})();
