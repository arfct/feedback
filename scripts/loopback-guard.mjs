// The Host and Origin rules both loopback servers use: scripts/review-local.mjs and local/.

/** Whether a Host header names this server. A page on a re-pointed name still sends its own name. */
export const isOwnHost = (host, port) => host === `127.0.0.1:${port}` || host === `localhost:${port}`;

/** Whether a request may go on: it has no Origin, the server's own, or an allowed one. */
export const originAllowed = (origin, own, allowed) => !origin || origin === own || allowed(origin);

/** Whether a value is exactly a loopback HTTP(S) origin. `names` also accepts *.localhost. */
export function isLoopbackOrigin(value, { names = false } = {}) {
  if (!URL.canParse(value)) return false;
  const { protocol, origin, hostname } = new URL(value);
  return ["http:", "https:"].includes(protocol) && origin === value &&
    (["localhost", "127.0.0.1", "[::1]"].includes(hostname) || (names && hostname.endsWith(".localhost")));
}
