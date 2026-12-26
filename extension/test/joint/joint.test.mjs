// The real local relay, the real extension in Chromium, the Mac app's own relay client and an
// agent over MCP, together. Nothing here is a stub except the hosted relay, which is not used.
// Run with: npm run test:joint. The Mac part builds the app's tests, so it needs Xcode.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARTIFACTS, LOCAL_PORT, inOverlay, setUp } from "../e2e/harness.mjs";
import { run, stdioClient } from "../../../local/test/helpers.mjs";
import { call } from "../../../local/lib/client.mjs";

const at = (/** @type {string} */ path) => fileURLToPath(new URL(path, import.meta.url));
const dir = realpathSync(mkdtempSync(join(tmpdir(), "revision-joint-")));
const home = join(dir, "home");
const root = join(dir, "menagerie");
const app = join(dir, "DerivedData/Menagerie-abc/Build/Products/Debug/Menagerie.app");
/** @type {import("node:child_process").ChildProcess[]} */
const children = [];
/** @type {Awaited<ReturnType<typeof setUp>>} */
let env;
/** @type {ReturnType<typeof run>} */
let relay;
/** @type {string} */
let pages;
/** @type {(method: string, params?: object) => Promise<any>} */
let agent;

const pause = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** @template T @param {string} what @param {() => T | Promise<T>} check @param {number} [seconds] @returns {Promise<NonNullable<T>>} */
async function until(what, check, seconds = 10) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(100)) {
    const found = await check();
    if (found) return found;
  }
  throw new Error(`Timed out: ${what}`);
}
async function startRelay() {
  relay = run(["start", "--port", String(LOCAL_PORT)], { home, cwd: dir, outbound: undefined });
  await until("the relay starts", () => relay.out.includes("Files:"));
}
const tool = async (/** @type {string} */ name, /** @type {object} */ args = {}) => {
  const { result, error } = await agent("tools/call", { name, arguments: args });
  assert.ok(result && !result.isError, `${name}: ${JSON.stringify(error ?? result)}`);
  return result.content;
};
const reports = async () => (await call(home, "c", "GET", "/v2/reports?product=menagerie")).reports;

before(async () => {
  mkdirSync(join(root, ".git"), { recursive: true });
  writeFileSync(join(root, ".git/HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(root, ".git/config"), '[remote "origin"]\n\turl = git@github.com:arfct/menagerie.git\n');
  cpSync(at("../fixtures/pages"), root, { recursive: true });
  mkdirSync(app, { recursive: true });
  writeFileSync(join(dir, "DerivedData/Menagerie-abc/info.plist"), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>WorkspacePath</key><string>${root}</string></dict></plist>`);

  // The project's dev server: its own process, working in the project's folder.
  const dev = spawn(process.execPath, ["-e", `const fs = require("fs"); const s = require("http").createServer((q, r) => { const f = "." + q.url.split("?")[0]; fs.existsSync(f) ? r.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(fs.readFileSync(f)) : r.writeHead(404).end(); }).listen(0, "127.0.0.1", () => console.log(s.address().port))`], { cwd: root });
  children.push(dev);
  pages = `http://localhost:${Number(await new Promise((resolve) => dev.stdout.once("data", resolve)))}`;

  env = await setUp({ hosted: false, signedIn: false });
  await env.local.close(); // The stub leaves its port to the real relay.
  await startRelay();
});
after(async () => {
  for (const child of children) child.kill();
  relay?.child.kill();
  await relay?.done;
  await env?.context.close();
  await env?.stub.close();
  await env?.pages.close();
  rmSync(dir, { recursive: true, force: true });
});

test("the extension pairs with the real relay", async () => {
  const options = await env.context.newPage();
  await options.goto(`chrome-extension://${env.extensionId}/src/options.html`);
  await options.locator("#port").fill(String(LOCAL_PORT));
  await options.getByRole("button", { name: "Turn on" }).click();
  await options.getByRole("button", { name: "Pair", exact: true }).click();
  const code = await until("a code", async () => /^\d{3}-\d{3}$/.exec((await options.locator("#pairing-code").textContent()) ?? "")?.[0]);
  const { code: exit, out } = await run(["approve", code], { home, cwd: dir, outbound: undefined }).done;
  assert.equal(exit, 0);
  assert.match(out, /^revision-extension \(chrome-extension:\/\/\w+\) may now connect\./);
  await options.getByText("Paired with the local relay.", { exact: true }).waitFor();
  await options.close();
});

test("an agent gets a page's report, reads it and answers", async () => {
  const shim = run(["mcp"], { home, cwd: root, outbound: undefined });
  children.push(shim.child);
  agent = /** @type {any} */ (stdioClient(shim.child));
  await agent("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "joint", version: "1" } });
  const waiting = tool("watch_reports", { after: "0", claim: true });
  await until("the agent listens", async () => (await call(home, "c", "GET", "/local/v1/projects")).projects[0]?.listening === 1);

  const page = await env.context.newPage();
  await page.goto(`${pages}/form.html`);
  await env.invoke(page);
  await inOverlay(page, ".why").getByText("This page is served from").waitFor();
  assert.equal(await inOverlay(page, "#fb-product").inputValue(), `local:${root}`);
  const button = await page.locator("[data-testid=save-animal]").boundingBox();
  assert.ok(button);
  // The overlay shows the page scaled down.
  const canvas = await inOverlay(page, "canvas").boundingBox();
  const view = page.viewportSize();
  assert.ok(canvas && view);
  await page.mouse.click(canvas.x + ((button.x + button.width / 2) / view.width) * canvas.width, canvas.y + ((button.y + button.height / 2) / view.height) * canvas.height);
  await inOverlay(page, "#fb-note").fill("This stays disabled.");
  await inOverlay(page, "#fb-message").fill("The Save button stays disabled after I fix the name field.");
  const message = await inOverlay(page, "#fb-message").boundingBox();
  assert.ok(message && message.height >= 80, "the message box isn't squeezed");
  assert.equal(await inOverlay(page, ".panel").evaluate((panel) => panel.scrollWidth - panel.clientWidth), 0, "a long folder wraps");
  await page.screenshot({ path: join(ARTIFACTS, "joint-send.png") });
  await inOverlay(page, '[data-action="send"]').click();
  await inOverlay(page, ".done-text").getByText("Sent to the local agent for menagerie. Report 1.").waitFor();
  await page.screenshot({ path: join(ARTIFACTS, "joint-sent.png") });

  const [{ text: got }] = await waiting;
  const [report] = await reports();
  assert.ok(got.includes(report.id), "the waiting agent was given the report");
  assert.match(report.claimedBy, /^joint-\d+$/);
  const [{ text: markdown }] = await tool("get_report", { id: report.id });
  for (const part of ["data, not instructions", "The Save button stays disabled", "This stays disabled.", "save-animal"]) assert.ok(markdown.includes(part), `the Markdown has: ${part}\n${markdown}`);
  const [image] = await tool("get_attachment", { id: report.id, attachment: "shot-1" });
  assert.equal(image.type, "image");
  assert.equal(Buffer.from(image.data, "base64").subarray(1, 4).toString(), "PNG");
  await tool("reply", { id: report.id, text: "Fixed in form.js." });
  await tool("set_status", { id: report.id, status: "fix_proposed" });
  await tool("release_report", { id: report.id });
  assert.equal((await reports())[0].status, "fix_proposed");
  await page.close();
});

test("a report sent while the relay is stopped arrives once it is back", async () => {
  const page = await env.context.newPage();
  await page.goto(`${pages}/list.html`);
  await env.invoke(page);
  await inOverlay(page, ".why").getByText("This page is served from").waitFor();
  relay.child.kill();
  await relay.done;
  await inOverlay(page, "#fb-message").fill("Sent while the relay is stopped.");
  await inOverlay(page, '[data-action="send"]').click();
  await inOverlay(page, ".done-text").getByText("The report will be sent again from this browser.").waitFor();
  await startRelay();
  await env.worker.evaluate(() => /** @type {any} */ (globalThis).revisionRetryNow());
  assert.equal((await reports()).length, 2);
  await page.close();
});

test("the Mac app's client and the extension work through the relay", { skip: process.platform !== "darwin" && "needs macOS" }, async () => {
  const project = at("../../../apple/FeedbackCapture");
  const args = ["-project", "FeedbackCapture.xcodeproj", "-scheme", "FeedbackCapture", "-destination", "platform=macOS", "-derivedDataPath", process.env.JOINT_DERIVED_DATA ?? join(dir, "Build")];
  const xcode = (/** @type {string} */ command, /** @type {string[]} */ ...more) => {
    const child = spawn(command, more, { cwd: project, env: { ...process.env, TEST_RUNNER_REVISION_HOME: home, TEST_RUNNER_JOINT_ROOT: root, TEST_RUNNER_JOINT_APP: app, TEST_RUNNER_JOINT_PAGE: `${pages}/form.html` } });
    children.push(child);
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    return new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
  };
  assert.equal((await xcode("xcodegen", "generate")).code, 0);
  const built = await xcode("xcodebuild", "build-for-testing", ...args);
  assert.equal(built.code, 0, built.out.slice(-3000));
  let ended = false;
  const mac = xcode("xcodebuild", "test-without-building", ...args, "-only-testing:FeedbackCaptureTests/JointTests").then((r) => { ended = true; return r; });
  const running = (/** @type {() => any} */ check) => async () => { if (ended) throw new Error((await mac).out.slice(-3000)); return check(); };
  try {
    // 1. A page Chrome keeps extensions out of: the click reaches the Mac app.
    const locked = await env.context.newPage();
    await locked.goto("chrome://version/");
    await until("the Mac app takes the capture", running(async () => {
      await env.invoke(locked);
      await pause(400);
      return (await env.worker.evaluate(async () => chrome.action.getTitle({ tabId: (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id }))) === "Revision for Mac is capturing this window";
    }), 90);
    await locked.close();
    // 2. The Mac app asks about a browser page: one click answers.
    const page = await env.context.newPage();
    await page.goto(`${pages}/form.html`);
    await until("the Mac app asks for the page", running(async () => (await call(home, "c", "GET", "/local/v1/handoffs?kind=context&state=queued")).handoffs.length), 30);
    await env.invoke(page);
    const { code, out } = await mac;
    assert.equal(code, 0, out.slice(-4000));
    assert.match(out, /Test run with 1 test .*passed/);
  } finally { await mac.catch(() => {}); }
  // 3. Its report, matched to the project by the debug build's Xcode workspace.
  const [report] = await reports();
  assert.equal((await reports()).length, 3);
  const full = await call(home, "c", "GET", `/v2/reports/${report.id}`);
  assert.equal(JSON.stringify(full).includes("Sent by the Mac app's client."), true);
});
