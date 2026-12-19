// The one place that names the browser's extension namespace. Firefox and
// Safari expose `browser`, Chrome exposes `chrome`; every other file imports `ext`.
export const ext = /** @type {typeof chrome} */ (globalThis.browser ?? globalThis.chrome);
