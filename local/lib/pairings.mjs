// Pairing: how a client that can't read files gets a token. Kept in memory only.
import { randomBytes, randomInt } from "node:crypto";
import { failure } from "./failure.mjs";
import { sha256 } from "./files.mjs";

const LASTS = 2 * 60_000;

export function openPairings(tokens, now) {
  const waiting = new Map();
  let wrong = 0;
  const sweep = () => { for (const [id, p] of waiting) if (p.expiresAt <= now()) waiting.delete(id); };

  return {
    start({ client, challenge }, origin) {
      sweep();
      if (!/^[\w .-]{1,64}$/.test(client?.name) || !/^[0-9a-f]{64}$/.test(challenge)) throw failure(400, "bad_json", "Send client.name and a challenge of 64 hex characters.");
      if (waiting.size >= 5) throw failure(429, "rate_limited", "Five pairings are waiting. Try again in two minutes.", { "Retry-After": "120" });
      const digits = String(randomInt(1_000_000)).padStart(6, "0");
      const pairing = "p_" + randomBytes(4).toString("hex");
      const made = { code: `${digits.slice(0, 3)}-${digits.slice(3)}`, name: client.name, challenge, origin, expiresAt: now() + LASTS, approved: false };
      waiting.set(pairing, made);
      return { pairing, code: made.code, expiresAt: new Date(made.expiresAt).toISOString() };
    },
    approve(code) {
      sweep();
      const found = [...waiting.values()].find((p) => p.code === code && !p.approved);
      if (!found) {
        if (++wrong >= 5) { waiting.clear(); wrong = 0; }
        throw failure(410, "pairing_expired", "No pairing waits with this code.");
      }
      wrong = 0;
      found.approved = true;
      return { client: found.name, origin: found.origin };
    },
    collect(id, verifier, instance) {
      sweep();
      const found = waiting.get(id);
      if (!found || typeof verifier !== "string" || sha256(verifier) !== found.challenge) throw failure(410, "pairing_expired", "This pairing ran out or was collected.");
      if (!found.approved) return { state: "pending" };
      waiting.delete(id);
      return { state: "approved", token: tokens.pair({ name: found.name, origin: found.origin }), instance };
    },
  };
}
