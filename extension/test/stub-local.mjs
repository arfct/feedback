// A stand-in for the local relay, written from docs/protocols/local-agent.md. It serves
// what the extension calls, checks what the protocol says a relay checks, and keeps every
// request so a test can look for a token that should not be there.
//
// Usage: node test/stub-local.mjs [port] [origin]   a relay with one project, for trying
// the extension by hand. It approves every pairing.

import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { parseMultipart, validator } from "./stub-relay.mjs";

const sha256 = (/** @type {string} */ text) => createHash("sha256").update(text).digest();

/** A project as GET /local/v1/projects lists it. @param {Record<string, any>} [project] */
export const project = (project = {}) => ({
  id: "menagerie", root: "/Users/ada/Code/menagerie", repo: "arfct/menagerie", branch: "main", product: "menagerie",
  origins: [], bundleIds: [], packages: [], listening: 1, registeredAt: "2026-12-25T18:05:40Z", ...project,
});

/** A resolve candidate for a project. @param {ReturnType<typeof project>} p @param {string} signal @param {boolean} [registered] */
export const candidate = (p, signal, registered = true) => ({
  product: p.id, repo: p.repo, canPush: true, destinations: ["agent"], root: p.root, registered, listening: p.listening,
  evidence: [{ signal, detail: `${signal} evidence for ${p.root}` }],
});

/** @param {{ port?: number }} [options] */
export async function startLocal({ port = 0 } = {}) {
  const validate = validator();
  const stub = {
    port,
    instance: randomUUID(),
    capabilities: ["reports", "agents", "detect", "handoff", "mcp"],
    /** @type {ReturnType<typeof project>[]} */
    projects: [],
    /** Resolve answers by origin. @type {Record<string, any[]>} */
    candidates: {},
    /** Whether a Mac app waits for capture handoffs. */
    macWaiting: false,
    /** A process that took the port: it answers with a proof it made up. */
    impostor: false,
    approveAll: false,
    /** @type {any[]} */
    handoffs: [],
    /** @type {{ envelope: any, parts: any[] }[]} */
    reports: [],
    /** @type {{ id: string, body: any }[]} */
    events: [],
    /** @type {{ method: string, path: string, headers: import("node:http").IncomingHttpHeaders, body: string }[]} */
    log: [],
    /** @type {Map<string, string>} */
    tokens: new Map(),
    origins: new Set(),
    /** @type {Map<string, { code: string, challenge: string, origin: string, approved: boolean }>} */
    pairings: new Map(),
    /** What `revision-local approve <code>` does. @param {string} code */
    approve(code) {
      const pairing = [...stub.pairings.values()].find((p) => p.code === code);
      if (pairing) pairing.approved = true;
      return Boolean(pairing);
    },
    mint() {
      const id = randomBytes(4).toString("hex");
      const token = `rvl_c_${id}_${randomBytes(16).toString("hex")}`;
      stub.tokens.set(id, token);
      return token;
    },
    listen: () => new Promise((resolve) => server.listen(stub.port, "127.0.0.1", () => resolve(undefined))),
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
  /** @type {Map<string, any>} */
  const receipts = new Map();

  /** @param {import("node:http").IncomingMessage} req @param {Buffer} body @returns {[number, any]} */
  function answer(req, body) {
    const { host, origin, authorization = "" } = req.headers;
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${stub.port}`);
    const route = `${req.method} ${url.pathname}`;
    const fail = (/** @type {number} */ status, /** @type {string} */ error, message = error, path = undefined) => /** @type {[number, any]} */ ([status, { error, message, path }]);
    if (host !== `127.0.0.1:${stub.port}` && host !== `localhost:${stub.port}`) return fail(403, "forbidden_host");

    if (route === "GET /.well-known/revision-local") {
      const nonce = url.searchParams.get("nonce");
      const token = stub.tokens.get(url.searchParams.get("token") ?? "");
      const proof = nonce && token ? createHmac("sha256", sha256("proof:" + token)).update(`${stub.instance}\n${stub.port}\n${nonce}`).digest("hex") : undefined;
      return [200, { protocol: "revision.local/1", instance: stub.instance, relay: { name: "revision-local", version: "0.1.0" }, api: ["v2"], capabilities: stub.capabilities, proof: stub.impostor ? "0".repeat(64) : proof }];
    }
    const json = () => JSON.parse(body.toString() || "{}");
    if (route === "POST /local/v1/pairings") {
      if (!origin?.startsWith("chrome-extension://")) return fail(403, "origin_not_allowed");
      const { client, challenge } = json();
      if (client?.kind !== "extension" || !/^[0-9a-f]{64}$/.test(challenge)) return fail(400, "bad_json");
      const id = "p_" + randomBytes(4).toString("hex");
      const code = "417-203";
      stub.pairings.set(id, { code, challenge, origin, approved: stub.approveAll });
      return [201, { pairing: id, code, expiresAt: new Date(Date.now() + 120_000).toISOString() }];
    }
    const collect = /^POST \/local\/v1\/pairings\/([^/]+)\/token$/.exec(route);
    if (collect) {
      const pairing = stub.pairings.get(collect[1]);
      if (!pairing || sha256(json().verifier).toString("hex") !== pairing.challenge) return fail(410, "pairing_expired");
      if (!pairing.approved) return [200, { state: "pending" }];
      stub.pairings.delete(collect[1]);
      stub.origins.add(pairing.origin);
      return [200, { state: "approved", token: stub.mint(), instance: stub.instance }];
    }

    if (origin && !stub.origins.has(origin)) return fail(403, "origin_not_allowed");
    const token = /^Bearer (\S+)$/.exec(authorization)?.[1];
    if (authorization && !token?.startsWith("rvl_")) return fail(400, "wrong_credential");
    if (!token) return fail(401, "no_credential");
    if (![...stub.tokens.values()].includes(token)) return fail(401, "invalid_token");

    const handoff = /^\/local\/v1\/handoffs\/([^/]+)\/answer$/.exec(url.pathname);
    if (req.method === "POST" && handoff) {
      const found = stub.handoffs.find((x) => x.id === handoff[1]);
      if (!found) return fail(404, "not_found");
      Object.assign(found, { state: "answered", answer: json() });
      return [200, { handoff: found }];
    }
    const event = /^\/v2\/reports\/([^/]+)\/events$/.exec(url.pathname);
    if (req.method === "POST" && event) {
      if (!receipts.has(event[1])) return fail(404, "not_found");
      stub.events.push({ id: event[1], body: json() });
      return [201, { event: json() }];
    }
    switch (route) {
      case "GET /v2/products/resolve": return [200, { products: stub.candidates[url.searchParams.get("origin") ?? ""] ?? [] }];
      case "GET /local/v1/projects": return [200, { projects: stub.projects }];
      case "POST /local/v1/projects": {
        const { root } = json();
        const known = stub.projects.find((p) => p.root === root);
        if (known) return [200, { project: known }];
        const added = project({ id: root.split("/").pop(), root, product: undefined, repo: undefined, listening: 0 });
        stub.projects.push(added);
        return [201, { project: added }];
      }
      case "GET /local/v1/handoffs":
        return [200, { handoffs: stub.handoffs.filter((x) => x.kind === url.searchParams.get("kind") && x.state === url.searchParams.get("state")) }];
      case "POST /local/v1/handoffs": {
        if (json().kind === "capture" && !stub.macWaiting) return fail(409, "no_consumer", "No Mac app is waiting.");
        const added = { id: randomUUID(), state: "queued", ...json() };
        stub.handoffs.push(added);
        return [201, { id: added.id }];
      }
      case "POST /v2/reports": {
        const parts = parseMultipart(body, String(req.headers["content-type"] ?? ""));
        const envelope = JSON.parse(parts.find((p) => p.name === "report")?.data.toString("utf8") ?? "null");
        if (!validate(envelope)) return fail(400, "invalid_envelope", validate.errors?.[0]?.message, /** @type {any} */ (validate.errors?.[0]?.instancePath));
        if ((envelope.routing?.destination ?? "agent") !== "agent") return fail(400, "invalid_envelope", "No such destination.", /** @type {any} */ ("/routing/destination"));
        if (!stub.projects.some((p) => p.id === envelope.product)) return fail(400, "unknown_product");
        for (const { id } of envelope.attachments ?? []) if (!parts.some((p) => p.name === id)) return fail(422, "missing_part");
        stub.reports.push({ envelope, parts: parts.filter((p) => p.name !== "report") });
        const first = receipts.get(envelope.id);
        if (first) return [200, { ...first, replayed: true }];
        const receipt = { id: envelope.id, number: receipts.size + 12, status: "new", statusUrl: `http://127.0.0.1:${stub.port}/r/${envelope.id}#st_stub`, deliveries: [{ adapter: "agent", state: "pending" }], replayed: false };
        receipts.set(envelope.id, receipt);
        return [201, receipt];
      }
      default: return fail(404, "not_found", route);
    }
  }

  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    stub.log.push({ method: req.method ?? "", path: req.url ?? "", headers: req.headers, body: body.toString("latin1") });
    /** @type {[number, any]} */
    let result;
    try { result = answer(req, body); } catch (e) { result = [500, { error: "stub_error", message: String(e) }]; }
    res.writeHead(result[0], { "Content-Type": "application/json" }).end(JSON.stringify(result[1]));
  });
  await stub.listen();
  stub.port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
  return stub;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const stub = await startLocal({ port: Number(process.argv[2] ?? 7384) });
  const p = project();
  Object.assign(stub, { projects: [p], candidates: { [process.argv[3] ?? "http://localhost:5173"]: [candidate(p, "port")] }, approveAll: true });
  console.log(`Stub local relay on http://127.0.0.1:${stub.port}`);
}
