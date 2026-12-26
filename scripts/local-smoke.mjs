#!/usr/bin/env node
// Runs the worked example of docs/protocols/local-agent.md against a started relay and prints
// each answer. The relay has a scratch folder and a free port, and is stopped at the end.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const at = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/w0kAAAAASUVORK5CYII=", "base64");
const dir = mkdtempSync(path.join(tmpdir(), "revision-smoke-"));
const home = path.join(dir, "home");
const root = path.join(dir, "menagerie");
mkdirSync(root);
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const probe = createServer();
const port = await listen(probe);
await new Promise((resolve) => probe.close(resolve));
const base = `http://127.0.0.1:${port}`;

const relay = spawn(process.execPath, [at("local/relay.mjs"), "start", "--port", String(port)], { env: { ...process.env, REVISION_HOME: home }, stdio: ["ignore", "pipe", "inherit"] });
const dev = spawn(process.execPath, ["-e", "const s = require('http').createServer().listen(0, '127.0.0.1', () => console.log(s.address().port))"], { cwd: root });
try {
  await new Promise((resolve, reject) => {
    relay.stdout.on("data", (chunk) => String(chunk).includes("Files:") && resolve());
    relay.on("exit", () => reject(new Error("The relay did not start.")));
  });
  const devPort = Number(await new Promise((resolve) => dev.stdout.once("data", resolve)));
  const tokens = { c: readFileSync(path.join(home, "token"), "utf8").trim(), a: readFileSync(path.join(home, "agent.token"), "utf8").trim() };

  async function step(name, status, kind, method, route, body) {
    const form = body instanceof FormData;
    const res = await fetch(base + route, {
      method, body: body && !form ? JSON.stringify(body) : body,
      headers: { ...(kind ? { Authorization: `Bearer ${tokens[kind]}` } : {}), ...(kind === "a" ? { "X-Revision-Agent": "shell-1" } : {}), ...(body && !form ? { "Content-Type": "application/json" } : {}) },
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    const image = res.headers.get("content-type") === "image/png";
    console.log(`\n# ${name}\n${method} ${route} ${res.status}\n${image ? `${bytes.length} bytes of PNG` : bytes.toString().replace(/#st_[\w-]+/, "#st_...")}`);
    assert.equal(res.status, status, name);
    return res.headers.get("content-type") === "application/json" ? JSON.parse(bytes) : bytes;
  }

  await step("Find the relay", 200, null, "GET", "/.well-known/revision-local");
  await step("Register the project", 201, "c", "POST", "/local/v1/projects", { root });
  const { products } = await step("See what a page maps to", 200, "c", "GET", `/v2/products/resolve?origin=http://localhost:${devPort}`);
  if (process.platform === "darwin") assert.equal(products[0].evidence[0].signal, "port");

  const envelope = JSON.parse(readFileSync(at("fixtures/local/report-extension.json")));
  const form = () => {
    const made = new FormData();
    made.set("report", new Blob([JSON.stringify(envelope)], { type: "application/json" }));
    made.set("shot-1", new Blob([png], { type: "image/png" }), "shot-1.png");
    return made;
  };
  await step("Send a report", 201, "c", "POST", "/v2/reports", form());
  assert.equal((await step("Send it again", 200, "c", "POST", "/v2/reports", form())).replayed, true);
  const watched = await step("The agent waits and leases it", 200, "a", "GET", "/v2/reports/watch?product=menagerie&after=0&wait=25&claim=1");
  assert.equal(watched.reports[0].claimedBy, "shell-1");
  const report = `/v2/reports/${envelope.id}`;
  await step("Read it", 200, "a", "GET", `${report}.md`);
  assert.deepEqual(await step("Read the screenshot", 200, "a", "GET", `${report}/attachments/shot-1`), png);
  const event = (name, body) => step(name, 201, "a", "POST", `${report}/events`, body);
  await event("Reply", { type: "reply", text: "The button read the old validity. Fixed in form.js." });
  await event("Link the commit", { type: "link", kind: "commit", url: "https://github.com/arfct/menagerie/commit/5264906" });
  await event("Propose the fix", { type: "status", status: "fix_proposed" });
  await event("Release", { type: "release" });
  const last = await step("The person looks", 200, "c", "GET", report);
  assert.equal(last.status, "fix_proposed");
  assert.deepEqual(last.thread.map((e) => e.type), ["claim", "reply", "link", "status", "release"]);
  await step("Send the smallest report", 201, "c", "POST", "/v2/reports", JSON.parse(readFileSync(at("fixtures/local/report-minimal.json"))));
  console.log("\nEvery answer was as the protocol says.");
} finally {
  dev.kill();
  relay.removeAllListeners("exit");
  if (relay.exitCode === null) await new Promise((resolve) => { relay.on("exit", resolve); relay.kill(); });
  rmSync(dir, { recursive: true, force: true });
}
