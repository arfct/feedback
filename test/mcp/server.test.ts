import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import extension from "../../fixtures/v2/report-extension.json";
import { renderReportMarkdown, type EnvelopeView } from "../../src/agentformat";
import { HANDLERS } from "../../src/mcp/handlers";
import { claim, listEvents, putReport, recordDelivery, releaseExpiredClaims, sha256Hex, getReport, type EnvelopeJson } from "../../src/store";
import { FetchRouter } from "../fetch-router";
import { PNG, REPO } from "../helpers";

const RELAY = "https://relay.example.test";
/** Tokens and the logins and push access GitHub reports for them. */
const PEOPLE: Record<string, { login: string; push: boolean }> = {
  "tok-babbage": { login: "babbage-bot", push: true },
  "tok-lovelace": { login: "lovelace-bot", push: true },
  "tok-reader": { login: "reader-only", push: false },
};

function github(): FetchRouter {
  const who = (call: { headers: Headers }) => PEOPLE[call.headers.get("Authorization")?.replace(/^token /, "") ?? ""];
  return new FetchRouter()
    .on("user", (url) => url.hostname === "api.github.com" && url.pathname === "/user", (call) => {
      const p = who(call);
      return p ? Response.json({ login: p.login }) : new Response("{}", { status: 401 });
    }, -1)
    .on("repo", (url, call) => call.method === "GET" && url.hostname === "api.github.com" && url.pathname === `/repos/${REPO}`, (call) => {
      const p = who(call);
      return p ? Response.json({ id: 42, full_name: REPO, default_branch: "main", permissions: { push: p.push, pull: true } }) : new Response("{}", { status: 401 });
    }, -1)
    .on("comment", (url, call) => call.method === "POST" && /^\/repos\/arfct\/menagerie\/issues\/\d+\/comments$/.test(url.pathname),
      () => Response.json({ id: 1 }, { status: 201 }), -1);
}

let rpcId = 0;
async function rpc(token: string | null, method: string, params: Record<string, unknown> = {}): Promise<{ status: number; body: { result?: Record<string, unknown>; error?: { code: number; message: string } } }> {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await SELF.fetch(`${RELAY}/mcp`, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  return { status: res.status, body: await res.json() };
}
const call = (token: string, name: string, args: Record<string, unknown>) => rpc(token, "tools/call", { name, arguments: args });
const textOf = (result: Record<string, unknown> | undefined) => (result?.content as { type: string; text: string }[])[0].text;

/** Stores a copy of report-extension.json under a fresh id, delivered to GitHub issue 211. */
async function seed(overrides: Partial<EnvelopeJson> = {}, options: { delivered?: boolean; at?: number } = {}): Promise<string> {
  const id = crypto.randomUUID();
  const envelope = { ...(extension as unknown as EnvelopeJson), ...overrides, id };
  const bytes = PNG.slice().buffer as ArrayBuffer;
  const result = await putReport(env, {
    envelope, owner: "arfct", title: String((envelope as { message?: string }).message ?? "Report").slice(0, 80), reporterLogin: "adalovelace",
    attachments: [{ id: "shot-1", type: "screenshot", mediaType: "image/png", bytes, sha256: await sha256Hex(bytes) }],
    statusTokenHash: await sha256Hex(`st-${id}`), destinations: ["github"], now: options.at,
  });
  expect(result.outcome).toBe("created");
  if (options.delivered !== false) {
    await recordDelivery(env, id, "github", 0, { state: "delivered", url: `https://github.com/${REPO}/issues/211`, externalId: "211" });
  }
  return id;
}

describe("POST /mcp", () => {
  it("initializes, statelessly, and answers a notification with 202", async () => {
    github();
    const init = await rpc("tok-babbage", "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    expect(init.status).toBe(200);
    expect(init.body.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "feedback-relay" } });
    const note = await SELF.fetch(`${RELAY}/mcp`, {
      method: "POST",
      headers: { Authorization: "Bearer tok-babbage", "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    expect(note.status).toBe(202);
    expect((await SELF.fetch(`${RELAY}/mcp`, { headers: { Authorization: "Bearer tok-babbage" } })).status).toBe(405);
  });

  it("lists ten tools, each with a JSON Schema input", async () => {
    github();
    const { body } = await rpc("tok-babbage", "tools/list");
    const tools = body.result!.tools as { name: string; inputSchema: { type: string; properties: object } }[];
    expect(tools.map((t) => t.name)).toEqual([
      "list_reports", "get_report", "get_attachment", "find_similar", "claim_report",
      "release_report", "reply", "link", "set_status", "watch_reports",
    ]);
    for (const t of tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(typeof t.inputSchema.properties).toBe("object");
    }
  });

  it("refuses a request with no token or a token GitHub refuses", async () => {
    github();
    const none = await rpc(null, "tools/list");
    expect(none.status).toBe(401);
    expect(none.body.error?.code).toBe(-32001);
    const bad = await rpc("tok-nobody", "tools/list");
    expect(bad.status).toBe(401);
    expect(bad.body.result).toBeUndefined();
  });

  it("gives a token without push access a JSON-RPC error and no data", async () => {
    github();
    const id = await seed();
    for (const [name, args] of [["list_reports", { product: "menagerie" }], ["get_report", { id }], ["get_attachment", { id, attachment: "shot-1" }], ["claim_report", { id }], ["reply", { id, text: "hi" }]] as const) {
      const { status, body } = await call("tok-reader", name, args);
      expect(status).toBe(200);
      expect(body.result, name).toBeUndefined();
      expect(body.error?.code, name).toBeLessThan(0);
      expect(JSON.stringify(body)).not.toContain("Save button");
    }
  });

  it("refuses arguments that do not match the schema", async () => {
    github();
    const { body } = await call("tok-babbage", "claim_report", { id: "not-a-uuid" });
    expect(body.error?.code).toBe(-32602);
    const extra = await call("tok-babbage", "list_reports", { product: "menagerie", colour: "red" });
    expect(extra.body.error?.message).toContain("unknown argument colour");
  });

  it("lists, reads and finds reports", async () => {
    github();
    const id = await seed();
    const listed = await call("tok-babbage", "list_reports", { product: "menagerie", status: "new" });
    expect(textOf(listed.body.result)).toContain(`id: "${id}"`);
    const rows = listed.body.result!.structuredContent as { reports: { id: string; route: string }[] };
    expect(rows.reports.find((r) => r.id === id)?.route).toBe("/animals/new");

    const md = await call("tok-babbage", "get_report", { id });
    expect(textOf(md.body.result)).toContain("# The Save button stays disabled after I fix the name field.");
    expect(textOf(md.body.result)).toContain(`- github: delivered https://github.com/${REPO}/issues/211`);
    expect(textOf(md.body.result)).toContain(`${RELAY}/v2/reports/${id}/attachments/shot-1`);

    const json = await call("tok-babbage", "get_report", { id, format: "json" });
    expect(json.body.result!.structuredContent).toMatchObject({ id, status: "new", repo: REPO, envelope: { id } });

    const image = await call("tok-babbage", "get_attachment", { id, attachment: "shot-1" });
    expect((image.body.result!.content as unknown[])[0]).toEqual({ type: "image", mimeType: "image/png", data: btoa(String.fromCharCode(...PNG)) });

    const other = await seed({ message: "Save stays disabled on the new animal form" });
    const unrelated = await seed({ message: "Wrong colour on the about page", annotations: [], context: { page: { route: "/about" } } });
    const similar = await call("tok-babbage", "find_similar", { id });
    const found = (similar.body.result!.structuredContent as { similar: { id: string; score: number }[] }).similar;
    expect(found.map((s) => s.id)).toContain(other);
    expect(found.find((s) => s.id === other)!.score).toBeGreaterThanOrEqual(0.7);
    expect(found.map((s) => s.id)).not.toContain(unrelated);
  });

  it("claims, refuses a second identity while the lease holds, and lets it claim after expiry", async () => {
    github();
    const id = await seed();
    const first = await call("tok-babbage", "claim_report", { id, minutes: 30 });
    expect(first.body.result!.structuredContent).toMatchObject({ id, claimedBy: "babbage-bot", status: "claimed" });

    const second = await call("tok-lovelace", "claim_report", { id });
    expect(second.body.result).toBeUndefined();
    expect(second.body.error?.message).toContain("babbage-bot holds report");
    const release = await call("tok-lovelace", "release_report", { id });
    expect(release.body.error?.message).toContain("babbage-bot holds report");

    // Backdate the lease so it has already run out.
    await claim(env, id, { name: "babbage-bot", kind: "agent" }, 1, Date.now() - 5 * 60_000);
    const after = await call("tok-lovelace", "claim_report", { id, minutes: 10 });
    expect(after.body.result!.structuredContent).toMatchObject({ id, claimedBy: "lovelace-bot" });

    const mine = await call("tok-lovelace", "release_report", { id });
    expect(mine.body.result!.structuredContent).toEqual({ id, released: true });
    expect((await getReport(env, id))!.claimedBy).toBeNull();
  });

  it("releases expired leases in the sweep with a release event", async () => {
    const id = await seed();
    await claim(env, id, { name: "babbage-bot", kind: "agent" }, 1, Date.now() - 5 * 60_000);
    expect(await releaseExpiredClaims(env)).toContain(id);
    const report = (await getReport(env, id))!;
    expect(report.claimedBy).toBeNull();
    expect(report.status).toBe("triaged");
    const last = (await listEvents(env, id)).at(-1)!;
    expect(last).toMatchObject({ type: "release", actor: "relay", actorKind: "relay", body: { reason: "expired" } });
  });

  it("replies and links, mirroring both to the GitHub issue", async () => {
    const router = github();
    const id = await seed();
    const replied = await call("tok-babbage", "reply", { id, text: "The validator keeps the old result. cc @someone" });
    expect(replied.body.result!.structuredContent).toMatchObject({ mirrored: { mirrored: true, adapter: "github" } });
    const linked = await call("tok-babbage", "link", { id, kind: "pull_request", url: `https://github.com/${REPO}/pull/9` });
    expect(linked.body.result!.structuredContent).toMatchObject({ mirrored: { mirrored: true } });

    const comments = router.calls.filter((c) => c.method === "POST" && c.url.pathname === `/repos/${REPO}/issues/211/comments`);
    expect(comments).toHaveLength(2);
    expect(comments[0].headers.get("Authorization")).toBe("token machine-token");
    expect(JSON.parse(comments[0].body!).body).toBe("**babbage-bot** (agent) replied:\n\nThe validator keeps the old result. cc @\u200bsomeone");
    expect(JSON.parse(comments[1].body!).body).toBe(`**babbage-bot** (agent) linked a pull request: https://github.com/${REPO}/pull/9`);

    const md = textOf((await call("tok-babbage", "get_report", { id })).body.result);
    expect(md).toContain("babbage-bot (agent) replied:\n  > The validator keeps the old result.");
    expect(md).toContain(`babbage-bot (agent) linked pull_request https://github.com/${REPO}/pull/9`);
  });

  it("keeps a reply in the thread when the report is not delivered yet", async () => {
    const router = github();
    const id = await seed({}, { delivered: false });
    const replied = await call("tok-babbage", "reply", { id, text: "Looking." });
    expect(replied.body.result!.structuredContent).toMatchObject({ mirrored: { mirrored: false } });
    expect(router.calls.filter((c) => c.method === "POST")).toHaveLength(0);
    expect((await listEvents(env, id)).map((e) => e.type)).toContain("reply");
  });

  it("refuses fixed and verified from an agent, and allows fix_proposed and duplicate", async () => {
    github();
    const id = await seed();
    for (const status of ["fixed", "verified"]) {
      const { body } = await call("tok-babbage", "set_status", { id, status });
      expect(body.result).toBeUndefined();
      expect(body.error?.code).toBe(-32003);
    }
    expect((await getReport(env, id))!.status).toBe("new");
    const proposed = await call("tok-babbage", "set_status", { id, status: "fix_proposed", note: "PR 9" });
    expect(proposed.body.result!.structuredContent).toMatchObject({ status: "fix_proposed" });

    const original = await seed();
    const dup = await call("tok-babbage", "set_status", { id, status: "duplicate", duplicateOf: original });
    expect(dup.body.result!.structuredContent).toMatchObject({ status: "duplicate", duplicateOf: original });
    const noTarget = await call("tok-babbage", "set_status", { id, status: "duplicate" });
    expect(noTarget.body.error?.message).toContain("duplicateOf");
  });

  it("refuses a status change from another identity while a lease holds", async () => {
    github();
    const id = await seed();
    await call("tok-babbage", "claim_report", { id });
    const { body } = await call("tok-lovelace", "set_status", { id, status: "triaged" });
    expect(body.error?.message).toContain("babbage-bot holds report");
  });

  it("watches for new reports and events with a cursor", async () => {
    github();
    const start = await call("tok-babbage", "watch_reports", { product: "menagerie", after: "0" });
    const first = start.body.result!.structuredContent as { cursor: string };
    const id = await seed({}, { at: Date.now() + 1000 });
    const caller = { token: "tok-babbage", login: "babbage-bot", base: RELAY, watchMs: 50 };
    const next = await HANDLERS.watch_reports(env, caller, { product: "menagerie", after: first.cursor });
    const seen = next.structuredContent as { reports: { id: string }[]; events: unknown[]; cursor: string };
    expect(seen.reports.map((r) => r.id)).toEqual([id]);

    await call("tok-babbage", "reply", { id, text: "On it." });
    const events = await HANDLERS.watch_reports(env, caller, { product: "menagerie", after: seen.cursor });
    expect((events.structuredContent as { events: { reportId: string; type: string }[] }).events).toEqual([expect.objectContaining({ reportId: id, type: "reply" })]);

    const quiet = await HANDLERS.watch_reports(env, caller, { product: "menagerie", after: (events.structuredContent as { cursor: string }).cursor });
    expect(quiet.content[0]).toMatchObject({ type: "text", text: expect.stringContaining("Nothing new.") });
  });
});

describe("GET /v2/reports/<id>.md", () => {
  it("serves the rendering to a token with push access and to the status token", async () => {
    github();
    const id = await seed();
    const res = await SELF.fetch(`${RELAY}/v2/reports/${id}.md`, { headers: { Authorization: "token tok-babbage" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    const body = await res.text();
    const report = (await getReport(env, id))!;
    expect(body).toBe(renderReportMarkdown({
      envelope: report.envelope as unknown as EnvelopeView, number: report.number, status: "new", repo: REPO, title: report.title,
      reporterLogin: "adalovelace", deliveries: [{ adapter: "github", state: "delivered", url: `https://github.com/${REPO}/issues/211` }],
    }, { base: RELAY }));

    const reporter = await SELF.fetch(`${RELAY}/v2/reports/${id}.md`, { headers: { "X-Feedback-Status-Token": `st-${id}` } });
    expect(reporter.status).toBe(200);
  });

  it("refuses no credential, a reader, and a wrong status token", async () => {
    github();
    const id = await seed();
    expect((await SELF.fetch(`${RELAY}/v2/reports/${id}.md`)).status).toBe(401);
    expect((await SELF.fetch(`${RELAY}/v2/reports/${id}.md`, { headers: { Authorization: "token tok-reader" } })).status).toBe(404);
    expect((await SELF.fetch(`${RELAY}/v2/reports/${id}.md`, { headers: { "X-Feedback-Status-Token": "st-wrong" } })).status).toBe(404);
  });
});
