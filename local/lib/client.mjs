// How the command line and the MCP shim reach the relay: relay.json, the token file, and the
// proof before every request, so a token never goes to a process that took the port.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { proofFor, proofKey, readJSON } from "./files.mjs";

const NOT_RUNNING = "The local relay is not running. Start it with: npm run relay:local";

/** The running relay's address, once it has proved itself. */
export async function findRelay(home, token) {
  const state = readJSON(path.join(home, "relay.json"), null);
  if (!state) throw new Error(NOT_RUNNING);
  const { port } = new URL(state.url);
  const url = `http://127.0.0.1:${port}`;
  const nonce = randomBytes(16).toString("hex");
  let found;
  try {
    found = await (await fetch(`${url}/.well-known/revision-local?nonce=${nonce}&token=${token.split("_")[2]}`, { signal: AbortSignal.timeout(5000) })).json();
  } catch { throw new Error(NOT_RUNNING); }
  if (found.proof !== proofFor(proofKey(token), { instance: found.instance, port, nonce })) throw new Error(`Another process answers on port ${port}. Nothing was sent to it.`);
  return url;
}

export const readToken = (home, kind) => {
  try { return readFileSync(path.join(home, kind === "a" ? "agent.token" : "token"), "utf8").trim(); } catch { throw new Error(NOT_RUNNING); }
};

/** One request. Throws the relay's message when it refuses. */
export async function call(home, kind, method, route, body, { signal, agent } = {}) {
  const token = readToken(home, kind);
  const url = await findRelay(home, token);
  const res = await fetch(url + route, {
    method, signal, body: body && JSON.stringify(body),
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}), ...(agent ? { "X-Revision-Agent": agent } : {}) },
  });
  const text = await res.text();
  const answer = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(answer?.message ?? `The relay answered ${res.status}.`);
  return answer;
}

/** The stdio MCP server: registers the working folder and passes each message to POST /mcp. */
export function runShim(home, root) {
  const waiting = new Map(); // message id -> AbortController
  let agent = `agent-${process.pid}`;
  let project;
  const register = () => (project ??= call(home, "a", "POST", "/local/v1/projects", { root }).then((a) => a.project.id).catch((e) => { project = undefined; throw e; }));

  const lines = createInterface({ input: process.stdin });
  lines.on("line", async (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return console.log(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Not JSON." } })); }
    if (message.method === "notifications/cancelled") return waiting.get(message.params?.requestId)?.abort();
    if (message.id === undefined) return;
    const name = message.method === "initialize" && String(message.params?.clientInfo?.name ?? "").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 50);
    if (name) agent = `${name}-${process.pid}`;
    const stop = new AbortController();
    waiting.set(message.id, stop);
    try {
      const answer = await call(home, "a", "POST", `/mcp?product=${await register()}`, message, { signal: stop.signal, agent });
      console.log(JSON.stringify(answer));
    } catch (e) {
      if (!stop.signal.aborted) console.log(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: e.message } }));
    } finally { waiting.delete(message.id); }
  });
  // The agent is gone: a wait left open could lease a report to nobody.
  lines.on("close", () => { for (const stop of waiting.values()) stop.abort(); });
}
