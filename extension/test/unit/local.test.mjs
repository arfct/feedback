import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** chrome.storage and the calls local.js makes, in memory. */
const local = /** @type {Record<string, any>} */ ({});
const session = /** @type {Record<string, any>} */ ({});
let granted = true;
const area = (/** @type {Record<string, any>} */ data) => ({
  get: async () => structuredClone(data),
  set: async (/** @type {object} */ items) => { Object.assign(data, structuredClone(items)); },
  remove: async (/** @type {string | string[]} */ keys) => { for (const key of [keys].flat()) delete data[key]; },
});
Object.assign(globalThis, {
  chrome: {
    storage: { local: area(local), session: area(session) },
    permissions: { contains: async () => granted },
    runtime: { getManifest: () => ({ version: "0.2.0" }) },
  },
});

const { addressed } = await import("../../src/lib/envelope.js");
const { connect, contextRequest, pollPairing, proofFor, requestCapture, startPairing } = await import("../../src/lib/local.js");
const { deliver, pending, queue } = await import("../../src/lib/outbox.js");
const { relayOrigin } = await import("../../src/lib/settings.js");
const { project, startLocal } = await import("../stub-local.mjs");
const { startStub } = await import("../stub-relay.mjs");

const fixture = (/** @type {string} */ name) => JSON.parse(readFileSync(new URL(`../../../fixtures/local/${name}.json`, import.meta.url), "utf8"));
const without = (/** @type {Record<string, any>} */ data, /** @type {string[]} */ ...keys) => Object.fromEntries(Object.entries(data).filter(([key]) => !keys.includes(key)));
/** The fixture report with nothing local in it, as the overlay queues it. */
const plain = () => /** @type {Record<string, any>} */ (without(fixture("report-extension"), "attachments", "annotations", "context"));
const GITHUB = "gho_stub_token_for_tests";

/** @type {Awaited<ReturnType<typeof startLocal>>} */
let relay;
before(async () => { relay = await startLocal(); });
after(() => relay.close());
beforeEach(() => {
  for (const data of [local, session]) for (const key of Object.keys(data)) delete data[key];
  granted = true;
  Object.assign(relay, { impostor: false, log: [], projects: [project()], reports: [], events: [], handoffs: [], macWaiting: false });
  Object.assign(local, { localOn: true, localPort: relay.port, localToken: relay.mint() });
});

test("the proof matches fixtures/local/proof.json, and another port gives another proof", async () => {
  const { proof, ...input } = fixture("proof");
  assert.equal(await proofFor(input), proof);
  assert.notEqual(await proofFor({ ...input, port: 7385 }), proof);
});

test("a wrong proof stops the client before any token is sent", async () => {
  relay.impostor = true;
  const found = await connect();
  assert.equal(found.state, "untrusted");
  await assert.rejects(found.call("/local/v1/projects"), /nothing was sent/);
  assert.equal(relay.log.length, 1, "only the well-known document was asked for");
  assert.ok(!JSON.stringify(relay.log).includes(local.localToken));
  assert.ok(!JSON.stringify(relay.log).includes(local.localToken.split("_")[3]));
  assert.equal(relay.log[0].headers.authorization, undefined);
});

test("states: off without the permission or the setting, unpaired without a token, down with nothing listening", async () => {
  assert.equal((await connect()).state, "ready");
  granted = false;
  relay.log = [];
  assert.equal((await connect()).state, "off");
  granted = true;
  local.localOn = false;
  assert.equal((await connect()).state, "off");
  assert.equal(relay.log.length, 0);
  local.localOn = true;
  delete local.localToken;
  assert.equal((await connect()).state, "unpaired");
  local.localToken = GITHUB;
  assert.equal((await connect()).state, "unpaired", "a token that is not a local token is never used");
  const gone = await startLocal();
  await gone.close();
  local.localPort = gone.port;
  assert.equal((await connect()).state, "down");
  assert.ok(!JSON.stringify(relay.log).includes(GITHUB));
});

test("the local relay's address is never used as the hosted relay", async () => {
  assert.equal(await relayOrigin(), null, "there is no default");
  for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
    local.relay = `http://${host}:${relay.port}`;
    assert.equal(await relayOrigin(), null, host);
  }
  local.relay = "https://feedback.example.com";
  assert.equal(await relayOrigin(), "https://feedback.example.com");
});

test("pairing: pending, then a token that is kept once its proof is right", async () => {
  delete local.localToken;
  relay.origins.clear();
  // Node's fetch sends no Origin, which Chrome adds to a POST from the extension.
  const real = globalThis.fetch;
  globalThis.fetch = (url, init) => real(url, { ...init, headers: { ...init?.headers, ...(init?.method === "POST" && { Origin: "chrome-extension://abc" }) } });
  try {
    const { code } = await startPairing();
    assert.equal(code, "417-203");
    assert.deepEqual(await pollPairing(), { state: "pending" });
    assert.ok(relay.approve(code));
    assert.deepEqual(await pollPairing(), { state: "approved" });
    assert.match(local.localToken, /^rvl_c_/);
    assert.equal((await connect()).state, "ready");
    assert.deepEqual(await pollPairing(), { state: "expired" }, "collected once");

    delete local.localToken;
    relay.impostor = true;
    relay.approve((await startPairing()).code);
    assert.deepEqual(await pollPairing(), { state: "untrusted" });
    assert.equal(local.localToken, undefined);
  } finally {
    globalThis.fetch = real;
  }
});

test("handoffs: the capture request matches the fixture when Chrome gives the address", async () => {
  relay.macWaiting = true;
  const found = await connect();
  const { page } = fixture("handoff-capture").context;
  await requestCapture(found, page);
  await requestCapture(found, {});
  const [withPage, bare] = relay.handoffs.map((handoff) => without(handoff, "id", "state"));
  assert.deepEqual(withPage, fixture("handoff-capture"));
  assert.deepEqual(bare.context, { surface: { kind: "web" } });
  relay.macWaiting = false;
  await assert.rejects(requestCapture(found, page), { code: "no_consumer" });

  assert.equal(await contextRequest(found), null);
  const request = fixture("handoff-context");
  relay.handoffs = [{ id: "old", state: "queued", ...request, capturedAt: "2026-12-25T18:10:00Z" }, { id: "new", state: "queued", ...request }];
  assert.equal((await contextRequest(found)).id, "new");
  relay.capabilities = ["reports", "agents"];
  assert.equal(await contextRequest(await connect()), null, "a relay without handoffs is not asked");
  relay.capabilities = ["reports", "agents", "detect", "handoff", "mcp"];
});

test("x-local is on the local copy and absent from the hosted one", () => {
  const report = fixture("report-extension");
  const { root, signal, relay: instance } = report.context["x-local"];
  assert.deepEqual(addressed(report, { relay: "local", product: "menagerie", local: { root, signal, relay: instance } }), report);
  const hosted = addressed(report, { relay: "hosted", product: "menagerie-web" });
  assert.equal(hosted.id, report.id);
  assert.equal(hosted.product, "menagerie-web");
  assert.equal(hosted.routing, undefined);
  assert.ok(!JSON.stringify(hosted).includes("x-local") && !JSON.stringify(hosted).includes(root));
  assert.ok(report.context["x-local"], "the original is not changed");
});

test("both: one id, each relay's own token, and the issue linked on the local report", async () => {
  const hosted = await startStub({ port: 0 });
  try {
    Object.assign(local, { relay: hosted.url, token: GITHUB });
    const report = { ...plain(), context: without(fixture("report-extension").context, "x-local") };
    await queue(report, [], {
      local: { product: "menagerie", root: "/Users/ada/Code/menagerie", signal: "port", state: "queued", tries: 0 },
      hosted: { product: "menagerie", relay: hosted.url, state: "queued", tries: 0 },
    });
    const [a, again, b] = await Promise.all([deliver(report.id, "local"), deliver(report.id, "local"), deliver(report.id, "hosted")]);
    assert.deepEqual([a.state, again.state, b.state], ["sent", "sent", "sent"]);
    assert.equal(relay.reports.length, 1, "a second call during a send makes no second request");
    assert.equal(relay.reports[0].envelope.id, hosted.reports[0].envelope.id);
    assert.equal(relay.reports[0].envelope.context["x-local"].relay, relay.instance);
    assert.equal(hosted.reports[0].envelope.context["x-local"], undefined);
    assert.equal(hosted.reports[0].headers.authorization, `token ${GITHUB}`);
    assert.ok(!JSON.stringify(relay.log).includes(GITHUB));
    assert.deepEqual(relay.events, [{ id: report.id, body: { type: "link", kind: "issue", url: b.receipt.deliveries[0].url } }]);
    assert.deepEqual(await pending(), {});
  } finally {
    await hosted.close();
  }
});

test("a report for a relay that is not running waits; a refused one is kept with its error", async () => {
  const report = plain();
  const target = /** @type {const} */ ({ product: "menagerie", root: "/Users/ada/Code/menagerie", state: "queued", tries: 0 });
  const { localPort } = local;
  const gone = await startLocal();
  await gone.close();
  local.localPort = gone.port;
  await queue(report, [], { local: { ...target } });
  for (let i = 0; i < 25; i++) assert.equal((await deliver(report.id, "local")).state, "queued");
  local.localPort = localPort;
  relay.projects = [];
  assert.deepEqual([(await deliver(report.id, "local")).state, (await pending())[report.id].to.local?.error], ["failed", "unknown_product"]);
  relay.projects = [project()];
  assert.equal((await deliver(report.id, "local")).state, "sent");
});

test("a folder nobody registered is registered first, and its id is used", async () => {
  const report = plain();
  await queue(report, [], { local: { product: "engine", root: "/Users/ada/Code/difference-engine", register: true, state: "queued", tries: 0 } });
  assert.equal((await deliver(report.id, "local")).state, "sent");
  assert.equal(relay.reports[0].envelope.product, "difference-engine");
});

test("a report for a relay the person has since replaced is not sent to the new one", async () => {
  const hosted = await startStub({ port: 0 });
  try {
    Object.assign(local, { relay: hosted.url, token: GITHUB });
    const report = plain();
    await queue(report, [], { hosted: { product: "menagerie", relay: "https://old.example.com", state: "queued", tries: 0 } });
    assert.equal((await deliver(report.id, "hosted")).state, "failed");
    assert.equal(hosted.reports.length, 0);
  } finally {
    await hosted.close();
  }
});
