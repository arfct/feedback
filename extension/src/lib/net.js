// URL handling shared by the recorder, the overlay and the encoder.

/**
 * Removes the query string and fragment from a URL, unless the product keeps queries.
 * Relative URLs are resolved against `base` first, so the result is always absolute
 * when it can be. A string that is not a URL is returned with anything after `?` or `#` cut.
 * @param {string} url
 * @param {{ keepQuery?: boolean, base?: string }} [options]
 */
export function stripQuery(url, { keepQuery = false, base } = {}) {
  let parsed;
  try {
    parsed = new URL(url, base);
  } catch {
    return keepQuery ? url : url.replace(/[?#].*$/s, "");
  }
  if (parsed.protocol === "data:" || parsed.protocol === "blob:") return parsed.protocol + "…";
  // Credentials in a URL never leave the page.
  parsed.username = "";
  parsed.password = "";
  parsed.hash = "";
  if (!keepQuery) parsed.search = "";
  return parsed.href;
}

/** The scheme, host and port of a URL, or null for a page the extension cannot report on. @param {string | undefined} url */
export function originOf(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** The match pattern that covers one origin, for permissions and content-script registration. @param {string} origin */
export function originPattern(origin) {
  const { protocol, hostname } = new URL(origin);
  // Match patterns cannot name a port; the host pattern covers every port of that host.
  return `${protocol}//${hostname}/*`;
}
