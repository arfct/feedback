import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { startRelay } from "../lib/server.mjs";

export const RELAY = fileURLToPath(new URL("../relay.mjs", import.meta.url));
export const OUTBOUND = fileURLToPath(new URL("outbound.mjs", import.meta.url));
export const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/w0kAAAAASUVORK5CYII=", "base64");
export const fixture = (name) => JSON.parse(readFileSync(new URL(`../../fixtures/local/${name}.json`, import.meta.url)));
export const minimal = (id, message = "Hello") => ({ ...fixture("report-minimal"), id: `0e5b8d3a-1c46-4a7f-9e20-${String(id).padStart(12, "0")}`, message });

/** A scratch folder with a REVISION_HOME and a checkout named menagerie. */
export function scratch(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "revision-local-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "menagerie");
  mkdirSync(path.join(root, ".git"), { recursive: true });
  mkdirSync(path.join(root, ".revision"));
  writeFileSync(path.join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(path.join(root, ".git", "config"), '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:arfct/menagerie.git\n\tfetch = x\n');
  writeFileSync(path.join(root, ".revision", "project.json"), JSON.stringify({
    product: "menagerie", origins: ["http://localhost:5173", "https://evil.example"], bundleIds: ["com.artifact.menagerie"], command: ["rm"],
  }));
  return { dir, root, home: path.join(dir, "home") };
}

export const freePort = () => new Promise((resolve) => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

/** A relay in this process, with a clock the test can move. */
export async function relay(t, options = {}) {
  const made = { ...scratch(t), ...(options.home ? { home: options.home } : {}) };
  const clock = { ahead: 0 };
  const log = [];
  const server = await startRelay({ home: made.home, port: 0, now: () => Date.now() + clock.ahead, log: (line) => log.push(line), ...options });
  t.after(() => server.close());
  const read = (name) => readFileSync(path.join(made.home, name), "utf8").trim();
  const tokens = { c: read("token"), a: read("agent.token") };

  /** One request. `as` is c, a, or a whole token. */
  async function ask(method, route, { as, body, agent, headers = {}, signal } = {}) {
    const form = body instanceof FormData;
    const res = await fetch(server.url + route, {
      method, signal, body: body === undefined || form ? body : JSON.stringify(body),
      headers: {
        ...(as ? { Authorization: `Bearer ${tokens[as] ?? as}` } : {}), ...(agent ? { "X-Revision-Agent": agent } : {}),
        ...(body === undefined || form ? {} : { "Content-Type": "application/json" }), ...headers,
      },
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    const text = bytes.toString("utf8");
    return { status: res.status, headers: res.headers, bytes, text, body: res.headers.get("content-type")?.includes("json") && text ? JSON.parse(text) : undefined };
  }
  /** fetch sets Host and Sec-Fetch-Site itself, so the guard tests write the headers by hand. */
  const raw = (route, headers, method = "GET") => new Promise((resolve, reject) => {
    const req = request(server.url + route, { method, headers }, (res) => {
      let text = "";
      res.on("data", (chunk) => (text += chunk)).on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text) : null }));
    });
    req.on("error", reject).end();
  });
  const register = async (root = made.root) => (await ask("POST", "/local/v1/projects", { as: "c", body: { root } })).body.project;
  const post = (envelope, files = {}, as = "c") => {
    const form = new FormData();
    form.set("report", new Blob([JSON.stringify(envelope)], { type: "application/json" }));
    for (const [name, data] of Object.entries(files)) form.set(name, new Blob([data], { type: "image/png" }), `${name}.png`);
    return ask("POST", "/v2/reports", { as, body: form });
  };
  const event = (id, body, as = "a", agent = "one") => ask("POST", `/v2/reports/${id}/events`, { as, agent: as === "a" ? agent : undefined, body });
  return { ...made, server, clock, log, tokens, ask, raw, register, post, event };
}

/** The command line in a child process. */
export function run(args, { home, cwd, outbound }) {
  const child = spawn(process.execPath, [...(outbound ? ["--import", OUTBOUND] : []), RELAY, ...args], {
    cwd, env: { ...process.env, REVISION_HOME: home, npm_lifecycle_event: "", ...(outbound ? { REVISION_TEST_OUTBOUND: outbound } : {}) },
  });
  const result = { child, out: "", err: "" };
  child.stdout.on("data", (chunk) => (result.out += chunk));
  child.stderr.on("data", (chunk) => (result.err += chunk));
  result.done = new Promise((resolve) => child.on("close", (code) => resolve({ code, out: result.out, err: result.err })));
  return result;
}

/** A started relay in a child process that also records the connections it opens. */
export async function started(t) {
  const made = scratch(t);
  const port = await freePort();
  const outbound = path.join(made.dir, "outbound.txt");
  const relay = run(["start", "--port", String(port)], { home: made.home, cwd: made.dir, outbound });
  t.after(async () => { relay.child.kill(); await relay.done; });
  while (!relay.out.includes("Files:")) {
    if (relay.child.exitCode !== null) throw new Error(relay.err);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return { ...made, port, relay, outbound: () => (existsSync(outbound) ? readFileSync(outbound, "utf8") : "") };
}

/** A JSON-RPC client for a program that speaks one message per line. */
export function stdioClient(child) {
  const waiting = new Map();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
  });
  let id = 0;
  return (method, params) => new Promise((resolve) => {
    waiting.set(++id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}
