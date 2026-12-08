import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHash } from "node:crypto";
import { createGitHubLocal } from "./github-local.mjs";
import { startLocal } from "./review-local.mjs";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/w0kAAAAASUVORK5CYII=", "base64");
const app = "http://localhost:5173";

async function fixture(t, options = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "local-feedback-test-"));
  let server;
  let origin;
  async function stop() {
    if (!server?.listening) return;
    await new Promise((resolve) => server.close(resolve));
  }
  async function start(newOptions = options) {
    server = await startLocal({ directory, port: 0, origins: [app], ...newOptions });
    origin = "http://127.0.0.1:" + server.address().port;
  }
  t.after(async () => {
    await stop();
    await rm(directory, { recursive: true, force: true });
  });
  await start();
  return {
    get origin() { return origin; },
    restart: async (options) => { await stop(); await start(options); },
    async create(message = "Button <size>", pins = [{ x: 0, y: 1, text: "Bottom left" }], from = origin, image = png) {
      const fields = new FormData();
      fields.set("message", message);
      fields.set("meta", JSON.stringify({ route: "/sample" }));
      if (image) fields.set("image", new Blob([image], { type: "image/png" }), "page.png");
      fields.set("pins", JSON.stringify(pins));
      return fetch(origin + "/v1/reports", { method: "POST", headers: { Origin: from }, body: fields });
    },
    event(number, event, from = origin) {
      return fetch(origin + "/local/reviews/" + number + "/events", {
        method: "POST", headers: { Origin: from, "Content-Type": "application/json" }, body: JSON.stringify(event),
      });
    },
  };
}

test("local screenshot, pins and simultaneous replies survive a restart; reopen and new pins retain their positions", async (t) => {
  const local = await fixture(t);
  const reports = await Promise.all([local.create(), local.create("Other review", [], app)]);
  assert.deepEqual(reports.map((r) => r.status), [201, 201]);
  assert.equal(reports[1].headers.get("Access-Control-Allow-Origin"), app);
  const first = await reports[0].json();
  assert.notEqual(first.number, (await reports[1].json()).number);
  assert.equal(first.as, "local");
  assert.equal(first.screenshot, "local");
  assert.equal(first.review, local.origin + "/review?local=" + first.number);
  const base = "/local/reviews/" + first.number;
  const read = async () => (await fetch(local.origin + base)).json();
  const pin = (await read()).pins[0];
  assert.deepEqual([pin.x, pin.y], [0, 1]);
  const post = async (event) => assert.equal((await local.event(first.number, event)).status, 201);
  await Promise.all(["one", "two", "three"].map((text) => post({ kind: "reply", pin: pin.id, text })));
  await post({ kind: "resolve", pin: pin.id });
  await post({ kind: "comment", text: "For the whole screen" });
  await local.restart();
  const restored = await read();
  assert.equal(restored.pins[0].resolved, true);
  assert.deepEqual(restored.pins[0].replies.map((r) => r.text).sort(), ["one", "three", "two"]);
  assert.equal(restored.comments[0].text, "For the whole screen");
  const image = await fetch(local.origin + base + "/image");
  assert.equal(image.headers.get("Content-Type"), "image/png");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  await post({ kind: "reopen", pin: pin.id });
  await post({ kind: "pin", x: 0.5, y: 0.25, text: "Second point" });
  const updated = await read();
  assert.equal(updated.pins[0].resolved, false);
  assert.deepEqual([updated.pins[1].x, updated.pins[1].y], [0.5, 0.25]);
  const catalog = await (await fetch(local.origin + "/reviews")).text();
  assert.ok(catalog.includes("Button &lt;size&gt;"));
  assert.ok(catalog.includes(first.review.slice(first.review.indexOf("/review?"))));
});

test("a report may carry only comments, with point and region comments kept in order", async (t) => {
  const local = await fixture(t);
  const comments = [
    { x: 0.2, y: 0.3, text: "Dot" },
    { x: 0.1, y: 0.5, w: 0.4, h: 0.25, text: "This whole card" },
  ];
  const res = await local.create("", comments);
  assert.equal(res.status, 201);
  const { number } = await res.json();
  const saved = await (await fetch(local.origin + "/local/reviews/" + number)).json();
  assert.equal(saved.message, "");
  assert.deepEqual(saved.pins.map(({ x, y, w, h, text }) => ({ x, y, w, h, text })),
    [{ x: 0.2, y: 0.3, w: undefined, h: undefined, text: "Dot" }, { x: 0.1, y: 0.5, w: 0.4, h: 0.25, text: "This whole card" }]);
  assert.ok((await (await fetch(local.origin + "/reviews")).text()).includes("Dot"));
  assert.equal((await local.create("", [])).status, 400);
  assert.equal((await local.create("", [{ x: 0.8, y: 0.1, w: 0.3, h: 0.1, text: "Past the edge" }])).status, 400);
  assert.equal((await local.create("", [{ x: 0.1, y: 0.1, w: 0, h: 0.1, text: "Empty" }])).status, 400);
  assert.equal((await local.create("", [{ x: 0.1, y: 0.1, w: 0.2, text: "Half a size" }])).status, 400);
});

test("only explicit app origins can submit reports; only the loopback viewer can access reviews", async (t) => {
  const local = await fixture(t);
  assert.equal((await local.create("No permission", [], "https://other.example")).status, 403);
  assert.equal((await local.create("Bad pin", [{ x: -1, y: 0.5, text: "Invalid" }])).status, 400);
  assert.equal((await local.create("Bad file", [], local.origin, Buffer.from("hello"))).status, 415);
  const first = await (await local.create()).json();
  const base = local.origin + "/local/reviews/" + first.number;
  assert.equal((await fetch(base, { headers: { Origin: app } })).status, 403);
  assert.equal((await local.event(first.number, { kind: "comment", text: "Foreign" }, app)).status, 403);
  assert.equal((await local.event(first.number, { kind: "reply", pin: "missing", text: "Unknown" })).status, 404);
  assert.equal((await fetch(base + "/events", { method: "POST" })).status, 403);
  assert.equal((await fetch(local.origin + "/v1/review", { headers: { Origin: app } })).status, 403);
  assert.equal((await fetch(local.origin + "/v1/review")).status, 404);
  const badHost = await new Promise((resolve, reject) => {
    const req = request(base, { headers: { Host: "other.example" } }, res => { resolve(res.statusCode); res.resume(); });
    req.on("error", reject);
    req.end();
  });
  assert.equal(badHost, 403);
});

test("a native app's report, sent with no Origin, is saved; other writes still need one", async (t) => {
  const local = await fixture(t);
  const fields = new FormData();
  fields.set("product", "demo");
  fields.set("message", "From the iOS sheet");
  fields.set("meta", JSON.stringify({ platform: "iOS" }));
  fields.set("review", "1");
  fields.set("pins", JSON.stringify([{ x: 0.1, y: 0.2, w: 0.3, h: 0.4, text: "This area" }]));
  fields.set("image", new Blob([png], { type: "image/png" }), "screenshot.png");
  const res = await fetch(local.origin + "/v1/reports", { method: "POST", body: fields });
  assert.equal(res.status, 201);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), null);
  const { number } = await res.json();
  const saved = await (await fetch(local.origin + "/local/reviews/" + number)).json();
  assert.equal(saved.message, "From the iOS sheet");
  assert.equal(saved.pins[0].text, "This area");
  assert.equal(saved.meta.platform, "iOS");
  assert.equal((await fetch(local.origin + "/new", { method: "POST", body: fields })).status, 403);
  assert.equal((await fetch(local.origin + "/local/reviews/" + number + "/events", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "comment", text: "No origin" }),
  })).status, 403);
});

test("each promotion transfers exactly one thread, freezes its local copy and reuses its GitHub issue across retries", async (t) => {
  const uploads = [];
  let resume;
  const release = new Promise((resolve) => { resume = resolve; });
  let began;
  const busy = new Promise((resolve) => { began = resolve; });
  const adapter = Object.assign(async () => Response.json({}), {
    async promote(input) {
      uploads.push(input);
      if (uploads.length === 1) {
        began();
        await release;
        throw new Error("GitHub response lost");
      }
      const number = uploads.length + 30;
      return { issue: "https://github.com/test/project/issues/" + number, review: input.origin + "/review?cli=1&product=project&issue=" + number };
    },
  });
  const options = { github: "test/project", adapter };
  const local = await fixture(t, options);
  const { number } = await (await local.create()).json();
  const base = "/local/reviews/" + number;
  const read = async () => (await fetch(local.origin + base)).json();
  const state = await read();
  assert.equal(state.canPromote, true);
  const pin = state.pins[0].id;
  async function promote(pin, from = local.origin) {
    return fetch(local.origin + base + "/promote", { method: "POST", headers: { Origin: from, "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
  }
  assert.equal((await promote(pin, app)).status, 403);
  await local.event(number, { kind: "reply", pin, text: "Specific reply" });
  await local.event(number, { kind: "comment", text: "General discussion" });
  const promotion = promote(pin);
  await busy;
  assert.equal((await local.event(number, { kind: "reply", pin, text: "Mid-transfer" })).status, 409);
  assert.equal((await local.event(number, { kind: "comment", text: "Unrelated" })).status, 201);
  resume();
  assert.equal((await promotion).status, 502);
  await local.restart(options);
  const [destination, repeated] = await Promise.all([promote(pin), promote(pin)]);
  assert.equal(destination.status, 200);
  assert.deepEqual(await repeated.json(), await destination.json());
  assert.equal(uploads.length, 2);
  assert.equal(uploads[0].key, uploads[1].key);
  assert.equal(uploads[0].startedAt, uploads[1].startedAt);
  assert.ok(Number.isFinite(Date.parse(uploads[1].startedAt)));
  assert.equal(uploads[1].meta.route, "/sample");
  assert.equal(uploads[1].pin.replies[0].text, "Specific reply");
  assert.deepEqual(uploads[1].comments, []);
  assert.deepEqual(uploads[1].image, png);
  const completed = await read();
  assert.equal(completed.promotions[pin].repo, options.github);
  assert.equal(completed.promotions[pin].product, "project");
  assert.ok(completed.promotions[pin].review.startsWith(local.origin));
  assert.equal((await local.event(number, { kind: "resolve", pin })).status, 409);
  await promote("general");
  assert.equal(uploads.length, 3);
  assert.equal(uploads[2].pin, undefined);
  assert.deepEqual(uploads[2].comments.map(c => c.text), ["General discussion", "Unrelated"]);
  assert.equal((await local.event(number, { kind: "comment", text: "After transfer" })).status, 409);
  assert.equal((await local.event(number, { kind: "pin", x: 0.1, y: 0.9, text: "Independent" })).status, 201);
  await local.restart({ github: "elsewhere/other", adapter });
  const elsewhere = await read();
  assert.equal(elsewhere.promotions[pin].review, elsewhere.promotions[pin].issue);
  await promote(pin);
  assert.equal(uploads.length, 3);
});

test("text-only feedback stays on disk and can be promoted without an image", async (t) => {
  let saved;
  const adapter = Object.assign(async () => Response.json({}), {
    async promote(input) { saved = input; return { issue: "https://github.com/test/app/issues/9" }; },
  });
  const local = await fixture(t, { github: "test/app", adapter });
  const answer = await (await local.create("Just text", [], local.origin, null)).json();
  assert.equal(answer.screenshot, "none");
  const base = local.origin + "/local/reviews/" + answer.number;
  assert.equal((await (await fetch(base)).json()).hasImage, false);
  assert.equal((await fetch(base + "/image")).status, 404);
  assert.equal((await local.event(answer.number, { kind: "pin", x: 0, y: 0, text: "Missing image" })).status, 400);
  assert.equal(saved, undefined);
  const res = await fetch(base + "/promote", { method: "POST", headers: { Origin: local.origin, "Content-Type": "application/json" }, body: JSON.stringify({ pin: "general" }) });
  assert.equal(res.status, 200);
  assert.equal(saved.image, undefined);
  assert.equal(saved.type, undefined);
  assert.equal(saved.message, "Just text");
});

test("a GitHub promotion stores the screenshot as an attachment and the viewer reads it back without forwarding the token", async (t) => {
  const repo = "test/project";
  const asset = "https://github.com/user-attachments/assets/1c3d6f0e-7b0a-4a51-9f62-1d2c3b4a5e6f";
  const signed = "https://github-production-user-asset-6210df.s3.amazonaws.com/2/1c3d6f0e.png?X-Amz-Signature=abc";
  const calls = [];
  let issueBody;
  const passThrough = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "127.0.0.1") return passThrough(input, init);
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    calls.push({ method, url, authorization: headers.get("Authorization") });
    const route = method + " " + url.origin + url.pathname;
    switch (route) {
      case `GET https://api.github.com/repos/${repo}/issues`: return Response.json([]);
      case `GET https://api.github.com/repos/${repo}`: return Response.json({ id: 2, full_name: repo, default_branch: "main", permissions: { push: false } });
      case "POST https://uploads.github.com/user-attachments/assets": return Response.json({ url: asset }, { status: 201 });
      case `POST https://api.github.com/repos/${repo}/labels`: return Response.json({}, { status: 422 });
      case `POST https://api.github.com/repos/${repo}/issues`:
        issueBody = JSON.parse(init.body).body;
        return Response.json({ html_url: `https://github.com/${repo}/issues/5`, number: 5 }, { status: 201 });
      case `GET https://api.github.com/repos/${repo}/issues/5`: return Response.json({ body: issueBody, html_url: `https://github.com/${repo}/issues/5` });
      case `GET https://api.github.com/repos/${repo}/issues/5/comments`: return Response.json([]);
      case `POST https://api.github.com/repos/${repo}/issues/5/comments`: return Response.json({ id: 1 }, { status: 201 });
      case "GET " + asset: return new Response(null, { status: 302, headers: { Location: signed } });
      case "GET " + new URL(signed).origin + new URL(signed).pathname: return new Response(png);
      default: throw new Error("unmocked " + route);
    }
  };
  t.after(() => { globalThis.fetch = passThrough; });
  const adapter = createGitHubLocal(repo, "project", async () => "local-token");
  const local = await fixture(t, { github: repo, adapter });
  const { number } = await (await local.create()).json();
  const base = local.origin + "/local/reviews/" + number;
  const pin = (await (await fetch(base)).json()).pins[0].id;
  const promoted = await fetch(base + "/promote", { method: "POST", headers: { Origin: local.origin, "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
  assert.equal(promoted.status, 200);
  assert.ok(issueBody.includes(`![Screenshot](${asset})`));
  assert.equal(calls.find(c => c.url.hostname === "uploads.github.com").authorization, "token local-token");
  assert.ok(!calls.some(c => c.method === "PUT" || c.url.pathname.includes("/contents/") || c.url.pathname.includes("/git/")));
  const encoded = /<!-- feedback-review:v1 ([A-Za-z0-9+/=]+) -->$/.exec(issueBody.trimEnd())[1];
  const record = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  // Promotion writes the record's single screenshot as `images`.
  assert.equal(record.images.length, 1);
  assert.equal(record.images[0].url, asset);
  assert.equal(record.images[0].sha256, createHash("sha256").update(png).digest("hex"));
  const image = await fetch(local.origin + "/v1/review/image?product=project&issue=5");
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("Content-Type"), "image/png");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  const signedCall = calls.find(c => c.url.hostname === new URL(signed).hostname);
  assert.equal(signedCall.authorization, null);
  assert.equal(calls.find(c => c.url.href === asset).authorization, "token local-token");
});

test("the home page resumes a visual review and the library can start one without an upload", async (t) => {
  const local = await fixture(t);
  const home = () => fetch(local.origin, { redirect: "manual" });
  assert.match(await (await home()).text(), /Pin this page/);
  const visual = await (await local.create("Check the button")).json();
  await local.create("General feedback", [], local.origin, null);
  const resume = await home();
  assert.equal(resume.status, 302);
  assert.equal(resume.headers.get("Location"), "/review?local=" + visual.number);
  const library = await (await fetch(local.origin + "/reviews")).text();
  assert.match(library, /Check the button/);
  assert.match(library, /General feedback/);
  assert.match(library, /<feedback-widget local>/);
});
