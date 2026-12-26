// ~/.revision: who may use it, its JSON files, and the tokens.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const PROTOCOL = "revision.local/1";
export const PORT = 7384;

export const homePath = () => path.resolve(process.env.REVISION_HOME || path.join(homedir(), ".revision"));
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Makes the folder, or refuses one that someone else owns or can write to. */
export function openHome(home) {
  mkdirSync(path.join(home, "reports"), { recursive: true, mode: 0o700 });
  const { uid, mode } = statSync(home);
  if (uid !== process.getuid()) throw new Error(`${home} belongs to another person.`);
  if (mode & 0o022) throw new Error(`Other people can write to ${home}. Run: chmod 700 ${home}`);
  chmodSync(home, 0o700);
}

export function readJSON(file, fallback) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
  try { return JSON.parse(text); } catch { throw new Error(`${file} is not valid JSON.`); }
}

/** Replaces the file in one step, so a stopped relay never leaves half of one. */
export function writeJSON(file, value) {
  writeFileSync(file + ".tmp", JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

// ---- tokens: rvl_<kind>_<id>_<secret>

export const mint = (kind) => `rvl_${kind}_${randomBytes(4).toString("hex")}_${randomBytes(16).toString("hex")}`;
export const proofKey = (token) => sha256("proof:" + token);
export const proofFor = (key, { instance, port, nonce }) =>
  createHmac("sha256", Buffer.from(key, "hex")).update(`${instance}\n${port}\n${nonce}`).digest("hex");

/** What is kept of a token: hashes, never the token. */
function entry(token, more) {
  const [, kind, id] = token.split("_");
  return { id, kind, ...more, hash: sha256(token), proofKey: proofKey(token) };
}

export function openTokens(home) {
  const file = path.join(home, "tokens.json");
  const paired = () => readJSON(file, []); // Read each time, so a revoke on the command line works at once.
  const own = [["c", "token"], ["a", "agent.token"]].map(([kind, name]) => {
    const at = path.join(home, name);
    if (!existsSync(at)) writeFileSync(at, mint(kind) + "\n", { mode: 0o600, flag: "wx" });
    chmodSync(at, 0o600);
    return readFileSync(at, "utf8").trim();
  });
  const all = () => [...own.map((token) => entry(token)), ...paired()];
  const status = (id) => "st_" + createHmac("sha256", sha256("status:" + own[0])).update(id).digest("base64url");
  return {
    paired,
    find: (id) => all().find((t) => t.id === id),
    check: (token) => all().find((t) => same(t.hash, sha256(token))),
    pair(more) {
      const token = mint("c");
      writeJSON(file, [...paired(), entry(token, { ...more, pairedAt: new Date().toISOString() })]);
      return token;
    },
    revoke(id) {
      const rest = paired().filter((t) => t.id !== id);
      if (rest.length === paired().length) return false;
      writeJSON(file, rest);
      return true;
    },
    /** A report's status token. Made from the person's own token, so a replayed receipt repeats it and it is stored nowhere. */
    status,
    checkStatus: (id, token) => same(status(id), token),
  };
}
