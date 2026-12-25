// The relay's HTTP server: docs/protocols/local-agent.md.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import path from "node:path";
import { isOwnHost, originAllowed } from "../../scripts/loopback-guard.mjs";
import { LIMITS, maxBytes, parseEnvelope, renderReportMarkdown, schema } from "../../src/generated/local.mjs";
import { failure } from "./failure.mjs";
import { openHome, openTokens, PORT, proofFor, PROTOCOL, readJSON, sha256, writeJSON } from "./files.mjs";
import { openHandoffs } from "./handoffs.mjs";
import { answer as mcpAnswer } from "./mcp.mjs";
import { openPairings } from "./pairings.mjs";
import { openProjects } from "./projects.mjs";
import { openReports } from "./reports.mjs";

const VERSION = "0.1.0";
const MB = 1024 * 1024;
const STATUSES = ["new", "triaged", "claimed", "fix_proposed", "fixed", "verified", "declined", "duplicate"];
const AGENT_STATUSES = ["triaged", "fix_proposed", "duplicate", "declined"];
const LINKS = ["pull_request", "commit", "preview", "issue"];
const EXTENSION = /^chrome-extension:\/\/[a-p]{32}$/;
const SECRETS = /(gh[a-z]|github_pat|rvl|st)_[\w-]+/g;

const bad = (message) => failure(400, "bad_event", message);
const invalid = (at, message) => Object.assign(failure(400, "invalid_envelope", message), { path: at });

function imageType(h) {
  if (h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return "image/jpeg";
  if (h.toString("latin1", 0, 4) === "RIFF" && h.toString("latin1", 8, 12) === "WEBP") return "image/webp";
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) throw failure(413, "too_large", `The request is larger than ${Math.round(limit / MB)} MB.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readObject(req, limit = MB) {
  const body = await readBody(req, limit);
  let value;
  try { value = JSON.parse(body); } catch { /* answered below */ }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw failure(400, "bad_json", "Send a JSON object.");
  return value;
}

/** The report and its parts, as the hosted relay reads them. */
async function readReport(req) {
  const type = req.headers["content-type"] ?? "";
  const json = type.startsWith("application/json");
  if (!json && !type.startsWith("multipart/form-data")) throw failure(415, "unsupported_media_type", "Send multipart/form-data with a report part, or application/json.");
  const body = await readBody(req, LIMITS.requestBytes + MB);
  const parts = new Map();
  let report = body.toString("utf8");
  if (!json) {
    let form;
    try { form = await new Response(body, { headers: { "Content-Type": type } }).formData(); } catch { throw failure(400, "bad_form", "The multipart body could not be read."); }
    report = form.get("report") ?? "";
    if (typeof report !== "string") report = await report.text();
    for (const [name, value] of form) if (name !== "report" && typeof value !== "string") parts.set(name, Buffer.from(await value.arrayBuffer()));
  }
  let raw;
  try { raw = JSON.parse(report); } catch { throw invalid("", "The report is not JSON."); }
  const parsed = parseEnvelope(raw);
  if (parsed.invalid) throw invalid(parsed.invalid.path, parsed.invalid.message);
  return { envelope: parsed.envelope, parts };
}

/** Each listed attachment's bytes, checked against its entry. */
function readAttachments(envelope, parts) {
  let total = 0;
  return (envelope.attachments ?? []).map((a, i) => {
    if (a.type === "video") throw failure(415, "unsupported_attachment", "Video attachments are not accepted.");
    const data = parts.get(a.id);
    if (!data) throw failure(422, "missing_part", `The attachment ${a.id} has no part of that name.`);
    if (data.length > maxBytes(a.type) || (total += data.length) > LIMITS.requestBytes) throw failure(413, "too_large", `The attachment ${a.id} is too large.`);
    const hash = sha256(data);
    if (a.bytes !== undefined && a.bytes !== data.length) throw invalid(`/attachments/${i}/bytes`, `The part is ${data.length} bytes.`);
    if (a.sha256 !== undefined && a.sha256 !== hash) throw invalid(`/attachments/${i}/sha256`, "The part's SHA-256 differs.");
    if ((a.type === "screenshot" || a.type === "image") && imageType(data) !== a.mediaType) {
      throw failure(415, "unsupported_attachment", `The attachment ${a.id} must be a PNG, JPEG or WebP matching its mediaType.`);
    }
    return { id: a.id, type: a.type, mediaType: a.mediaType, sha256: hash, data };
  });
}

/** Starts the relay on 127.0.0.1. Rejects with EADDRINUSE when the port is taken. */
export async function startRelay({ home, port = PORT, now = Date.now, log = console.log, sweepMs = 10_000 }) {
  openHome(home);
  const settings = () => readJSON(path.join(home, "config.json"), {});
  const instanceFile = path.join(home, "instance.json");
  const instance = readJSON(instanceFile, null)?.instance ?? randomUUID();
  writeJSON(instanceFile, { instance });
  const tokens = openTokens(home);
  const reports = openReports(home, now);
  const handoffs = openHandoffs(reports.changes, now);
  const pairings = openPairings(tokens, now);
  const agents = new Map(); // name -> { product, open, ended }, for "listening"
  const listening = (id) => [...agents.values()].filter((a) => (!a.product || a.product === id) && (a.open || now() - a.ended < 60_000)).length;
  const projects = openProjects(path.join(home, "projects.json"), listening);
  const sent = new Map(); // token id -> times, for the rate limit
  let base;

  /** Runs `check` now and on every change, until it returns something, `seconds` pass or the client leaves. */
  function wait(res, seconds, check) {
    const first = check();
    if (first || !seconds) return first;
    return new Promise((resolve, reject) => {
      const end = (settle, value) => {
        clearTimeout(timer);
        reports.changes.off("change", again);
        res.off("close", leave);
        settle(value);
      };
      const again = () => {
        try {
          const found = check();
          if (found) end(resolve, found);
        } catch (e) { end(reject, e); }
      };
      const leave = () => end(resolve, null);
      const timer = setTimeout(leave, seconds * 1000);
      reports.changes.on("change", again);
      res.on("close", leave);
      if (res.destroyed) leave();
    });
  }

  function seconds(value) {
    const n = Number(value ?? 25);
    if (!(n >= 0 && n <= 25)) throw failure(400, "bad_query", "wait is 0 to 25 seconds.");
    return n;
  }

  function knownProduct(id) {
    if (id && !projects.get(id)) throw failure(400, "unknown_product", "No registered project has this id.");
    return id || undefined;
  }

  async function watch({ product, after = "0", claim }, actor, res, length) {
    knownProduct(product);
    if (!/^\d{1,19}$/.test(after)) throw failure(400, "bad_query", "after is 0 or a cursor from the last answer.");
    const agent = agents.get(actor.name) ?? { open: 0 };
    agents.set(actor.name, Object.assign(agent, { product, open: agent.open + 1 }));
    try {
      const found = await wait(res, length, () => reports.take({ product, after: Number(after), lease: claim, actor }));
      return {
        reports: (found?.reports ?? []).map((r) => {
          const { id, product: project, number, status, kind, title, claimedBy, claimExpiresAt, createdAt } = reports.view(r);
          return {
            id, product: project, number, status, kind, title, root: projects.get(project)?.root, claimedBy, claimExpiresAt, createdAt,
            markdown: `${base}/v2/reports/${id}.md`, files: reports.folder(id),
          };
        }),
        events: found?.events ?? [], cursor: found?.cursor ?? reports.cursor(),
      };
    } finally {
      agent.open--;
      agent.ended = now();
    }
  }

  function list({ product, status, since, iteration, cursor, limit = 50 }) {
    const statuses = status?.split(",").filter(Boolean);
    if (statuses?.some((s) => !STATUSES.includes(s))) throw failure(400, "bad_query", `status is one of ${STATUSES.join(", ")}.`);
    if (since && Number.isNaN(Date.parse(since))) throw failure(400, "bad_query", "since is an RFC 3339 time.");
    return reports.list({ product: knownProduct(product), statuses, iteration, since: since && Date.parse(since), cursor: Number(cursor) || 0, limit: Math.min(Math.max(Number(limit) || 50, 1), 200) });
  }

  function find(id) {
    const found = reports.get(id);
    if (!found) throw failure(404, "not_found", "No such report.");
    return found;
  }

  function attachment(id, name) {
    const found = reports.file(find(id), name);
    if (!found) throw failure(404, "not_found", "No such attachment.");
    return found;
  }

  function markdown(id) {
    const r = find(id);
    const v = reports.full(r);
    return renderReportMarkdown({
      envelope: v.envelope, number: v.number, status: v.status, title: v.title, repo: projects.list().find((p) => p.id === v.product)?.repo ?? "",
      reporterLogin: v.reporter, claimedBy: v.claimedBy, claimExpiresAt: r.record.claimExpiresAt, duplicateOf: v.duplicateOf, fixedIn: v.fixedIn,
      deliveries: v.deliveries, thread: v.thread,
    }, { base, marked: true, file: (name) => reports.file(r, name)?.path });
  }

  /** One event, with the hosted relay's bodies and answers. */
  function event(id, input, actor) {
    const r = find(id);
    if (actor.kind === "reporter") {
      if (input.type !== "verdict") throw failure(403, "not_permitted", "The status token may only add a verdict.");
      if (!["works", "still_broken"].includes(input.verdict)) throw bad("verdict is works or still_broken.");
      const text = typeof input.text === "string" ? input.text.slice(0, 5000) : "";
      return { event: reports.add(r, actor, "verdict", { verdict: input.verdict, ...(text ? { text } : {}) }) };
    }
    if (actor.kind === "agent") reports.seen(r);
    switch (input.type) {
      case "reply":
        if (typeof input.text !== "string" || !input.text.trim() || input.text.length > 5000) throw bad("A reply needs text of 1 to 5000 characters.");
        return { event: reports.add(r, actor, "reply", { text: input.text }) };
      case "link": {
        const url = typeof input.url === "string" && input.url.length <= 2000 && URL.canParse(input.url) ? new URL(input.url) : null;
        if (!LINKS.includes(input.kind) || url?.protocol !== "https:") throw bad(`A link needs a kind (${LINKS.join(", ")}) and an https url.`);
        return { event: reports.add(r, actor, "link", { kind: input.kind, url: url.href }) };
      }
      case "status": {
        const { status } = input;
        if (!STATUSES.includes(status)) throw bad(`status is one of ${STATUSES.join(", ")}.`);
        if (actor.kind === "agent" && !AGENT_STATUSES.includes(status)) throw failure(403, "not_permitted", `An agent may set ${AGENT_STATUSES.join(", ")}.`);
        const other = status === "duplicate" ? reports.get(input.duplicateOf) : null;
        if (status === "duplicate" && (!other || other === r || other.envelope.product !== r.envelope.product)) throw bad("duplicateOf names another report of this project.");
        const more = {
          ...(other ? { duplicateOf: input.duplicateOf } : {}),
          ...(/^[A-Za-z0-9._-]{1,64}$/.test(input.fixedIn ?? "") ? { fixedIn: input.fixedIn } : {}),
        };
        const note = typeof input.note === "string" && input.note ? { note: input.note.slice(0, 1000) } : {};
        const added = reports.add(r, actor, "status", { from: r.record.status, to: status, ...note, ...more }, { duplicateOf: null, ...more, status });
        return { event: added, report: reports.view(r) };
      }
      case "claim":
        reports.claim(r, actor, typeof input.minutes === "number" ? input.minutes : 30);
        return { report: reports.view(r), expiresAt: reports.view(r).claimExpiresAt };
      case "release":
        reports.release(r, actor);
        return { report: reports.view(r) };
      default: throw bad("type is reply, link, status, claim or release.");
    }
  }

  function limitReports(token) {
    const recent = (sent.get(token.id) ?? []).filter((at) => now() - at < 600_000);
    if (recent.length >= 60) {
      const after = Math.ceil((recent[0] + 600_000 - now()) / 1000);
      throw failure(429, "rate_limited", `Too many reports; try again in ${after} seconds.`, { "Retry-After": String(after) });
    }
    sent.set(token.id, [...recent, now()]);
  }

  async function postReport(req, token) {
    const { envelope, parts } = await readReport(req);
    if (!projects.get(envelope.product)) throw failure(400, "unknown_product", "No registered project has this id.");
    if ((envelope.routing?.destination ?? "agent") !== "agent") throw invalid("/routing/destination", "The local relay's only destination is agent.");
    limitReports(token);
    const files = readAttachments(envelope, parts);
    const before = reports.known(envelope, files);
    const via = token.name ?? envelope.client.name.replace(/[^\w .-]/g, "").slice(0, 64);
    const r = before ?? reports.put(envelope, files, `${token.kind === "a" ? "agent" : "local person"}, via ${via}`, projects.number(envelope.product, reports.highest(envelope.product)));
    const { id, number, status } = reports.view(r);
    return [before ? 200 : 201, { id, number, status, statusUrl: `${base}/r/${id}#${tokens.status(id)}`, deliveries: reports.deliveries(r), replayed: Boolean(before) }];
  }

  // Answers without a token: discovery, pairing, the schema and health. Undefined for any other route.
  async function openRoute(req, url, origin) {
    const route = `${req.method} ${url.pathname}`;
    if (route === "GET /.well-known/revision-local") {
      const nonce = url.searchParams.get("nonce");
      const token = tokens.find(url.searchParams.get("token"));
      const proof = /^[0-9a-f]{32}$/.test(nonce) && token ? { proof: proofFor(token.proofKey, { instance, port, nonce }) } : {};
      return [200, { protocol: PROTOCOL, instance, relay: { name: "revision-local", version: VERSION }, api: ["v2"], capabilities: ["reports", "agents", "detect", "handoff", "mcp"], ...proof }];
    }
    if (route === "GET /v2/schema/report.json") return [200, schema];
    if (route === "GET /v1/health") return [200, { ok: true }];
    if (route === "POST /local/v1/pairings") {
      if (!EXTENSION.test(origin)) throw failure(403, "origin_not_allowed", "Only a browser extension pairs. Other programs read the token file.");
      const input = await readObject(req);
      const made = pairings.start(input, origin);
      log(`${input.client.name} (${origin}) asks to pair. If you started this, run: approve <the code it shows>`);
      return [201, made];
    }
    const collect = /^POST \/local\/v1\/pairings\/(p_[0-9a-f]{8})\/token$/.exec(route);
    if (collect) return [200, pairings.collect(collect[1], (await readObject(req)).verifier, instance)];
  }

  /** The actor on events: a person's client, or an agent by the name it gives itself. */
  function actorOf(req, token) {
    if (token.kind === "c") return { name: token.name ?? "person", kind: "person" };
    const name = req.headers["x-revision-agent"] ?? "agent";
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(name)) throw failure(400, "bad_query", "X-Revision-Agent is up to 64 characters of A-Z a-z 0-9 . _ -");
    return { name, kind: "agent" };
  }

  async function route(req, res, url, token) {
    const query = Object.fromEntries(url.searchParams);
    const parts = url.pathname.split("/").slice(1);
    const at = `${req.method} ${url.pathname}`;
    const need = (kind) => { if (token.kind !== kind) throw failure(403, "not_permitted", `This needs a kind ${kind} token.`); };

    if (parts[0] === "v2" && parts[1] === "reports" && parts[2] && parts[2] !== "watch") {
      const id = parts[2].replace(/\.md$/, "");
      const byStatus = !token && req.headers["x-feedback-status-token"];
      if (byStatus && !tokens.checkStatus(id, byStatus)) throw failure(401, "invalid_token", "This status token is not for this report.");
      if (!token && !byStatus) throw failure(401, "no_credential", "Send a local token as Authorization: Bearer.");
      const actor = byStatus ? { name: "reporter", kind: "reporter" } : actorOf(req, token);
      const r = find(id);
      if (req.method === "POST" && parts[3] === "events" && parts.length === 4) return [201, event(id, await readObject(req), actor)];
      if (req.method !== "GET") throw failure(405, "method_not_allowed", "Method not allowed.");
      if (parts.length === 3) {
        if (actor.kind === "agent") reports.seen(r);
        return parts[2].endsWith(".md") ? [200, markdown(id), { "Content-Type": "text/markdown; charset=utf-8" }] : [200, reports.full(r)];
      }
      if (parts[3] === "attachments" && parts.length === 5) {
        const found = attachment(id, parts[4]);
        return [200, found.read(), { "Content-Type": found.mediaType, "Content-Disposition": "attachment", "Content-Security-Policy": "default-src 'none'; sandbox" }];
      }
      throw failure(404, "not_found", "No such endpoint.");
    }

    if (!token) throw failure(401, "no_credential", "Send a local token as Authorization: Bearer.");
    switch (at) {
      case "GET /v2/reports": return [200, list(query)];
      case "POST /v2/reports": return postReport(req, token);
      case "GET /v2/reports/watch":
        need("a");
        return [200, await watch({ ...query, claim: query.claim === "1" }, actorOf(req, token), res, seconds(query.wait))];
      case "GET /v2/products": return [200, { products: projects.summaries() }];
      case "GET /v2/products/resolve": return [200, { products: await projects.resolve(query) }];
      case "GET /local/v1/projects": return [200, { projects: projects.list() }];
      case "POST /local/v1/projects": {
        const { known, project } = projects.register(await readObject(req));
        return [known ? 200 : 201, { project }];
      }
      case "POST /local/v1/pairings/approve":
        need("c");
        return [200, pairings.approve((await readObject(req)).code)];
      case "GET /mcp": throw failure(405, "method_not_allowed", "POST one JSON-RPC message.", { Allow: "POST" });
      case "POST /mcp": {
        need("a");
        const actor = actorOf(req, token);
        const project = knownProduct(query.product);
        let message;
        try { message = JSON.parse(await readBody(req, MB)); } catch (e) {
          if (e.status) throw e;
          return [400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "The body is not JSON." } }];
        }
        const see = (use) => (id, ...rest) => { reports.seen(find(id)); return use(id, ...rest); };
        const api = {
          list, markdown: see(markdown), json: see((id) => reports.full(find(id))), attachment: see(attachment),
          event: (id, input) => event(id, input, actor), watch: (args) => watch(args, actor, res, 25),
        };
        const answered = await mcpAnswer(message, { api, project, version: VERSION });
        return answered ? [200, answered] : [202, ""];
      }
    }

    if (parts[0] === "local" && parts[1] === "v1") {
      if (req.method === "DELETE" && parts[2] === "projects" && parts.length === 4) {
        need("c");
        if (!projects.remove(parts[3])) throw failure(404, "not_found", "No such project.");
        return [204, ""];
      }
      if (parts[2] === "handoffs") {
        need("c");
        const [, , , id, sub] = parts;
        const from = `${req.method} ${id ? (id === "wait" ? "wait" : "one") : "all"}${sub ? `/${sub}` : ""}`;
        switch (parts.length > 5 ? "" : from) {
          case "GET all": return [200, handoffs.list(query.kind, query.state)];
          case "POST all": return [201, handoffs.post(await readObject(req))];
          case "GET wait": {
            const length = seconds(query.wait);
            handoffs.waiting(query.kind, 1);
            try { return [200, (await wait(res, length, () => handoffs.take(query.kind))) ?? { handoff: null }]; } finally { handoffs.waiting(query.kind, -1); }
          }
          case "GET one": return [200, (await wait(res, seconds(query.wait ?? 0), () => handoffs.answered(id))) ?? handoffs.get(id)];
          case "POST one/answer": return [200, handoffs.answer(id, await readObject(req))];
          case "DELETE one":
            handoffs.remove(id);
            return [204, ""];
        }
      }
    }
    throw failure(404, "not_found", "No such endpoint.");
  }

  /** The rules of section 7, then the route. Sets `cors` once the origin is allowed. */
  async function handle(req, res, cors) {
    if (!isOwnHost(req.headers.host, port)) throw failure(403, "forbidden_host", `Use http://127.0.0.1:${port}.`);
    const own = `http://${req.headers.host}`;
    const url = new URL(req.url, own);
    if (url.origin !== own) throw failure(404, "not_found", "No such endpoint.");
    const { origin } = req.headers;
    // An extension that isn't paired yet may find the relay and pair, and nothing else.
    const finding = url.pathname === "/.well-known/revision-local" || /^\/local\/v1\/pairings(\/p_[0-9a-f]+\/token)?$/.test(url.pathname);
    if (!originAllowed(origin, own, (value) => tokens.paired().some((t) => t.origin === value) || (finding && EXTENSION.test(value)))) {
      throw failure(403, "origin_not_allowed", "This origin may not use the local relay.");
    }
    if (origin) Object.assign(cors, { "Access-Control-Allow-Origin": origin, Vary: "Origin" });
    if (req.method === "OPTIONS" && origin) {
      return [204, "", { "Access-Control-Allow-Methods": "GET, POST, DELETE", "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Revision-Agent, X-Feedback-Status-Token" }];
    }
    const { authorization } = req.headers;
    const sentToken = /^(?:bearer|token)\s+(\S+)$/i.exec(authorization ?? "")?.[1];
    if (authorization && !sentToken?.startsWith("rvl_")) throw failure(400, "wrong_credential", "Send a local token only. Never send a GitHub token here.");
    const token = sentToken && tokens.check(sentToken);
    if (["cross-site", "same-site"].includes(req.headers["sec-fetch-site"]) && !origin && !token) throw failure(403, "origin_not_allowed", "This page may not use the local relay.");
    if (sentToken && !token) throw failure(401, "invalid_token", "This token is unknown or was revoked.");
    return (await openRoute(req, url, origin)) ?? route(req, res, url, token);
  }

  const server = createServer(async (req, res) => {
    const cors = {};
    let answer;
    try {
      answer = await handle(req, res, cors);
    } catch (e) {
      if (!e.status) log(`error: ${String(e.stack).replace(SECRETS, "$1_...")}`);
      answer = e.status ? [e.status, { error: e.code, message: e.message, path: e.path }, e.more] : [500, { error: "internal", message: "The relay failed. Its output says why." }];
      if (!req.complete) answer[2] = { ...answer[2], Connection: "close" };
    }
    const [status, body, headers] = answer;
    const plain = typeof body === "string" || Buffer.isBuffer(body);
    log(`${req.method} ${req.url.split("?")[0].replace(SECRETS, "$1_...")} ${status}`);
    if (res.destroyed) return;
    res.writeHead(status, { ...(plain ? {} : { "Content-Type": "application/json" }), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...cors, ...headers });
    res.end(plain ? body : JSON.stringify(body));
  });

  await new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
  const sweep = () => { try { reports.sweep(settings().retentionDays); } catch (e) { log(`error: ${e.message}`); } };
  sweep();
  const timer = setInterval(sweep, sweepMs);
  writeJSON(path.join(home, "relay.json"), { protocol: PROTOCOL, instance, url: base, pid: process.pid, startedAt: new Date().toISOString() });
  return {
    url: base, port, instance, sweep,
    close: () => new Promise((resolve) => { clearInterval(timer); server.close(resolve); server.closeAllConnections(); }),
  };
}
