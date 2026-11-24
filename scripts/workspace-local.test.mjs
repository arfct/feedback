import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startLocal } from "./review-local.mjs";

const app = "http://localhost:5173", other = "http://localhost:5174";
const product = "example";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/w0kAAAAASUVORK5CYII=", "base64");
const note = (id, extra = {}) => ({ action: "add", id, device: "desktop", theme: "dark",
  route: "/news", entry: "/news?tab=home", x: 0.2, y: 0.7, text: "A comment " + id, ...extra });

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "workspace-review-test-"));
  const servers = [];
  t.after(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
    await rm(directory, { recursive: true, force: true });
  });
  return async function start(options = {}) {
    const server = await startLocal({ directory, product, origins: [app, other], port: 0, ...options });
    servers.push(server);
    const base = "http://127.0.0.1:" + server.address().port + "/v1/studio";
    function request(route, method = "GET", body, headers = {}) {
      return fetch(base + route, { method, body, headers: { Origin: app,
        "X-Feedback-Session": options.iteration || "current", ...headers } });
    }
    return { request, post: input => request("", "POST", JSON.stringify(input), { "Content-Type": "application/json" }) };
  };
}

test("Page review persists saved notes and original captures by app, product and iteration", async t => {
  const start = await fixture(t);
  const local = await start();
  const note1 = note("mark", { strokes: [[{ x: 0.23, y: 0.77 }]], anchor: "#news" });
  const note2 = note("whole", { wholePage: true });
  assert.equal((await local.post(note1)).status, 200);
  const notes = (await (await local.post(note2)).json()).notes;
  assert.equal(notes.length, 2);
  assert.deepEqual(notes[0].strokes, note1.strokes);
  assert.equal((await local.post(note("bad-path", { entry: "/.//other.test/news" }))).status, 400);
  assert.equal((await local.post(note1)).status, 200);
  assert.equal((await local.post({ ...note1, text: "New content, same ID" })).status, 409);
  const image = "/snapshots/mark";
  assert.equal((await local.request(image, "PUT", "invalid", { "Content-Type": "image/png" })).status, 415);
  assert.equal((await local.request(image, "PUT", png, { "Content-Type": "image/png" })).status, 200);
  assert.equal((await local.request(image, "PUT", png, { "Content-Type": "image/png" })).status, 200);
  const second = Buffer.from(png);
  second[26] += 1;
  assert.equal((await local.request(image, "PUT", second, { "Content-Type": "image/png" })).status, 409);
  assert.equal((await local.request("?product=other")).status, 404);
  assert.deepEqual((await (await local.request("", "GET", undefined, { Origin: other })).json()).notes, []);
  assert.equal((await local.request(image, "GET", undefined, { Origin: other })).status, 404);
  assert.equal((await local.request("", "GET", undefined, { Origin: "https://unconfigured.example" })).status, 403);
  assert.match((await local.request("", "OPTIONS")).headers.get("Access-Control-Allow-Headers"), /X-Feedback-Session/);
  const restarted = await start({ iteration: "version-2" });
  assert.deepEqual((await (await restarted.request("")).json()).notes, []);
  const archived = await (await restarted.request("/archive/mark")).json();
  assert.equal(archived.snapshotUrl, "/v1/studio/snapshots/mark");
  assert.deepEqual(Buffer.from(await (await restarted.request(image)).arrayBuffer()), png);
  assert.equal((await restarted.request(image, "PUT", png, { "Content-Type": "image/png" })).status, 409);
  assert.equal((await restarted.request("", "POST", JSON.stringify(note("another")), { "Content-Type": "application/json", "X-Feedback-Session": "current" })).status, 409);
});

test("optimistic edits and removal preserve newer comments and remove the associated image", async t => {
  const start = await fixture(t);
  const a = await start(), b = await start();
  await a.post(note("first"));
  await a.request("/snapshots/first", "PUT", png, { "Content-Type": "image/png" });
  const edit = { action: "edit", id: "first", previousText: "A comment first" };
  const responses = await Promise.all([a.post({ ...edit, text: "A" }), b.post({ ...edit, text: "B" })]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200,409]);
  const latest = (await (await a.request("")).json()).notes[0];
  const remove = { action: "remove", id: "first", previousText: latest.text };
  assert.equal((await b.post(remove)).status, 200);
  assert.equal((await a.post(remove)).status, 200);
  assert.equal((await a.request("/snapshots/first")).status, 404);
  assert.equal((await a.post(note("first"))).status, 409);
});

test("draft conversion and publication are retryable, pinned to the configured repository and serialized across relays", async t => {
  const start = await fixture(t);
  const a = await start();
  await a.post(note("a"));
  await a.post(note("b"));
  const convert = { action: "convert", ids: ["a", "b"], requestId: "group-request", mode: "combined" };
  const draft = (await (await a.post(convert)).json()).issues[0];
  assert.match(draft.body, /http:\/\/localhost:5173\/news\?tab=home&feedback-note=b/);
  assert.deepEqual(draft.noteIds, ["a", "b"]);
  assert.equal((await a.post({ ...convert, mode: "separate" })).status, 409);
  assert.equal((await (await a.post(convert)).json()).issues.length, 1);
  const action = { action: "publish", id: draft.id, repository: "untrusted/redirect" };
  assert.equal((await a.post(action)).status, 409);
  const entered = Promise.withResolvers();
  const complete = Promise.withResolvers();
  let calls = 0;
  async function publish(saved) {
    calls++;
    assert.equal(saved.repository, "team/site");
    entered.resolve();
    await complete.promise;
    if (calls === 1) throw new Error("Connection interrupted");
    return "https://github.com/team/site/issues/10";
  }
  const b = await start({ github: "team/site", adapter: { publishWorkspace: publish } });
  const c = await start({ github: "team/site", adapter: { publishWorkspace: publish } });
  const d = await start({ github: "different/site", adapter: { publishWorkspace: publish } });
  const first = b.post(action);
  await entered.promise;
  assert.equal((await c.post(action)).status, 409);
  assert.deepEqual((await (await d.request("")).json()).notes, []);
  assert.equal((await d.post(action)).status, 404);
  complete.resolve();
  assert.equal((await first).status, 502);
  assert.equal((await d.post(action)).status, 404);
  const synced = await (await c.post(action)).json();
  assert.deepEqual(synced.notes.map(n => n.githubUrl), Array(2).fill("https://github.com/team/site/issues/10"));
  assert.equal((await b.post(action)).status, 200);
  assert.equal(calls, 2);
});
