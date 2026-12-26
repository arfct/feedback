// End to end: Chromium with the unpacked extension, the stub relay, and fixture pages.
//
// The keyboard command cannot be pressed from a test: Playwright's key events go to the
// page, and Chrome handles extension shortcuts in the browser window before the page
// sees them. The test triggers the extension's toolbar action through the DevTools
// protocol instead (Extensions.triggerAction), which Chrome treats as a click on the
// action: it grants activeTab and runs the same invoke() as the command.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ARTIFACTS, EXTENSION, OVERLAY, PAGES, RECORDED, inOverlay, setUp } from "./harness.mjs";
import { validator } from "../stub-relay.mjs";

/** @type {Awaited<ReturnType<typeof setUp>>} */
let env;
const validate = validator();

before(async () => {
  env = await setUp({ signedIn: false });
});
after(async () => {
  await env?.tearDown();
});

const invoke = (/** @type {import("playwright").Page} */ page) => env.invoke(page);

/** The page rectangle of an element's text (not its box), in CSS pixels. @param {import("playwright").Page} page @param {string} selector */
function textRect(page, selector) {
  return page.evaluate((sel) => {
    const range = document.createRange();
    range.selectNodeContents(/** @type {Element} */ (document.querySelector(sel)));
    const r = range.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight };
  }, selector);
}

/** The point on the overlay's canvas that shows a page element's centre. @param {import("playwright").Page} page @param {string} selector */
async function canvasPointFor(page, selector) {
  const { cx, cy, vw, vh } = await page.evaluate((sel) => {
    const r = /** @type {Element} */ (document.querySelector(sel)).getBoundingClientRect();
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, vw: innerWidth, vh: innerHeight };
  }, selector);
  const box = await inOverlay(page, "canvas").boundingBox();
  assert.ok(box);
  return { x: box.x + (cx / vw) * box.width, y: box.y + (cy / vh) * box.height };
}

test("signs in with the device flow from the options page", async () => {
  const options = await env.context.newPage();
  await options.goto(`chrome-extension://${env.extensionId}/src/options.html`);
  await options.getByRole("button", { name: "Sign in with GitHub" }).click();
  await options.getByText("ADA-1815").waitFor();
  await options.getByText(/^Signed in/).waitFor({ timeout: 15_000 });
  const stored = await env.worker.evaluate(() => chrome.storage.local.get("token"));
  assert.equal(stored.token, "gho_stub_token_for_tests");
  await options.close();
});

test("places a pin on a button, sends, and the relay receives a valid report", async () => {
  const page = await env.context.newPage();
  await page.goto(`${PAGES}/form.html`);
  await page.waitForLoadState("networkidle");
  await invoke(page);
  await inOverlay(page, "canvas").waitFor();
  await inOverlay(page, ".product").filter({ hasText: "To Menagerie" }).waitFor();

  // Hover outlines the element under the pointer; clicking pins a comment to it.
  const at = await canvasPointFor(page, "[data-testid=save-animal]");
  await page.mouse.move(at.x - 3, at.y - 2);
  await page.mouse.move(at.x, at.y);
  await inOverlay(page, ".pick").waitFor();
  await page.mouse.down();
  await page.mouse.up();
  const editor = inOverlay(page, ".note-editor");
  await editor.waitFor();
  assert.match(await inOverlay(page, ".note-editor .target").innerText(), /save-animal/);
  await inOverlay(page, "#fb-note").fill("Still grey after the error clears.");
  await inOverlay(page, '[data-action="save-note"]').click();

  // A box around the error and a redaction over the author's name, burned into the image.
  await inOverlay(page, '[data-tool="box"]').click();
  const err = await canvasPointFor(page, ".error");
  await page.mouse.move(err.x - 150, err.y - 14);
  await page.mouse.down();
  await page.mouse.move(err.x + 150, err.y + 14, { steps: 4 });
  await page.mouse.up();
  await inOverlay(page, '[data-tool="redact"]').click();
  const text = await textRect(page, "body > p");
  const frame = await inOverlay(page, "canvas").boundingBox();
  assert.ok(frame);
  const toCanvas = (/** @type {number} */ x, /** @type {number} */ y) => [frame.x + (x / text.vw) * frame.width, frame.y + (y / text.vh) * frame.height];
  await page.mouse.move(...toCanvas(text.left - 3, text.top - 3));
  await page.mouse.down();
  await page.mouse.move(...toCanvas(text.left + text.width + 3, text.top + text.height + 3), { steps: 4 });
  await page.mouse.up();
  await inOverlay(page, '[data-tool="comment"]').click();

  await inOverlay(page, "#fb-kind").selectOption("bug");
  await inOverlay(page, "#fb-message").fill("The Save button stays disabled after I fix the name field.");
  await page.mouse.move(5, 5);
  await page.screenshot({ path: join(ARTIFACTS, "overlay.png") });

  await inOverlay(page, '[data-action="send"]').click();
  await inOverlay(page, ".done-text").filter({ hasText: "Sent" }).waitFor({ timeout: 15_000 });
  assert.equal(await inOverlay(page, ".done-link").innerText(), "Open the issue");
  await page.screenshot({ path: join(ARTIFACTS, "sent.png") });

  assert.equal(env.stub.reports.length, 1);
  const { envelope, parts, valid, errors, headers } = env.stub.reports[0];
  assert.ok(valid, JSON.stringify(errors));
  assert.ok(validate(envelope));
  assert.equal(headers.authorization, "token gho_stub_token_for_tests");
  assert.match(String(headers["content-type"]), /^multipart\/form-data; boundary=/);
  assert.equal(envelope.product, "menagerie");
  assert.equal(envelope.client.kind, "extension");
  assert.equal(envelope.attachments.length, 1);
  assert.deepEqual(parts.map((p) => [p.name, p.type]), [["shot-1", "image/png"]]);
  assert.equal(parts[0].bytes, envelope.attachments[0].bytes);
  assert.equal(envelope.attachments[0].markup, "burned");

  const [note] = envelope.annotations;
  assert.equal(note.text, "Still grey after the error clears.");
  assert.equal(note.target.role, "button");
  assert.equal(note.target.name, "Save");
  assert.equal(note.target.identifier, "save-animal");
  const matches = await page.evaluate((sel) => {
    const found = document.querySelectorAll(sel);
    return found.length === 1 && found[0] === document.querySelector("[data-testid=save-animal]");
  }, note.target.selector);
  assert.ok(matches, `selector ${note.target.selector} finds the button`);

  // Context read with activeTab only.
  assert.equal(envelope.context.page.url, `${PAGES}/form.html`);
  assert.equal(envelope.context.surface.origin, PAGES);
  assert.deepEqual(envelope.context.app, { version: "1.8.0", sha: "5264906", channel: "preview" });
  assert.deepEqual(envelope.context.custom, { "featureFlag.newForm": true });
  const ping = envelope.context.network.entries.find((/** @type {any} */ e) => e.url.includes("/api/ping"));
  assert.ok(ping, "resource timing lists the page's request");
  assert.equal(ping.url, `${PAGES}/api/ping`, "the query string is removed");
  assert.equal(envelope.context.console, undefined, "no console without recording");

  // The redaction is black in the uploaded pixels.
  const image = env.stub.reports[0].parts[0].data;
  const pixel = await page.evaluate(async ({ b64, x, y }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext("2d"));
    ctx.drawImage(bitmap, 0, 0);
    return Array.from(ctx.getImageData(x, y, 1, 1).data);
  }, { b64: image.toString("base64"), x: Math.round(text.left + text.width / 2), y: Math.round(text.top + text.height / 2) });
  assert.deepEqual(pixel.slice(0, 3), [0, 0, 0]);
  await page.close();
});

test("a failed send is kept and retried with the same id", async () => {
  const page = await env.context.newPage();
  await page.goto(`${PAGES}/list.html`);
  await invoke(page);
  await inOverlay(page, "canvas").waitFor();
  await inOverlay(page, ".product").filter({ hasText: "To Menagerie" }).waitFor();
  await inOverlay(page, "#fb-message").fill("Edit buttons do nothing.");
  env.stub.failNext(1);
  await inOverlay(page, '[data-action="send"]').click();
  await inOverlay(page, ".done-text").filter({ hasText: "will be sent again" }).waitFor({ timeout: 15_000 });
  const before = env.stub.reports.length;
  const queued = await env.worker.evaluate(async () => Object.keys((await chrome.storage.local.get("outbox")).outbox ?? {}));
  assert.equal(queued.length, 1);
  const alarm = await env.worker.evaluate(() => chrome.alarms.get("outbox-retry"));
  assert.ok(alarm, "a retry alarm is set, so the retry survives the worker stopping");
  await env.worker.evaluate(() => /** @type {any} */ (globalThis).revisionRetryNow());
  assert.equal(await env.worker.evaluate(() => chrome.alarms.get("outbox-retry")), undefined);
  const outbox = await env.worker.evaluate(async () => (await chrome.storage.local.get("outbox")).outbox);
  assert.deepEqual(outbox, {});
  assert.equal(env.stub.reports.length, before + 1);
  assert.equal(env.stub.reports.at(-1)?.envelope.id, queued[0]);
  assert.ok(env.stub.reports.at(-1)?.valid);
  await page.close();
});

test("an origin with no product opens a picker and remembers the choice", async () => {
  const page = await env.context.newPage();
  // Another origin for the same pages.
  const url = `${PAGES.replace("localhost", "other.localhost")}/table.html`;
  await page.goto(url);
  // Without this, the product the last report went to is preselected.
  await env.worker.evaluate(() => chrome.storage.local.remove("choice:last"));
  await invoke(page);
  const picker = inOverlay(page, "#fb-product");
  await picker.waitFor();
  assert.deepEqual(await picker.locator("option").allInnerTexts(), ["Choose…", "Menagerie", "Difference Engine", "Nowhere, only copy or save"]);
  assert.ok(await inOverlay(page, '[data-action="send"]').isDisabled());
  await picker.selectOption("hosted:difference-engine");
  await inOverlay(page, "#fb-message").fill("Years are right-aligned.");
  await inOverlay(page, '[data-action="close"]').first().click();
  await page.waitForFunction((tag) => !document.querySelector(tag), OVERLAY);
  await invoke(page);
  await inOverlay(page, "#fb-product").waitFor();
  assert.equal(await inOverlay(page, "#fb-product").inputValue(), "hosted:difference-engine");
  await inOverlay(page, "#fb-message").fill("Years are right-aligned.");
  await inOverlay(page, '[data-action="send"]').click();
  await inOverlay(page, ".done-text").filter({ hasText: "Sent" }).waitFor({ timeout: 15_000 });
  assert.equal(env.stub.reports.at(-1)?.envelope.product, "difference-engine");
  await page.close();
});

test("the recorder keeps bounded console and request lines inside the page", async () => {
  const page = await env.context.newPage();
  await page.goto(`${PAGES}/nested.html`);
  await page.addScriptTag({ content: readFileSync(join(EXTENSION, "build/recorder.js"), "utf8") });
  const snapshot = await page.evaluate(async () => {
    for (let i = 0; i < 250; i++) console.log("line", i);
    console.error(new Error("boom"));
    console.warn("x".repeat(5000));
    await fetch("/api/validate?name=Ada", { method: "POST", body: "secret body" });
    await new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", "/missing?q=1");
      xhr.onloadend = resolve;
      xhr.send();
    });
    setTimeout(() => { throw new Error("uncaught"); });
    await new Promise((r) => setTimeout(r, 50));
    let out = null;
    document.addEventListener("revision-extension:snapshot", (e) => { out = JSON.parse(/** @type {CustomEvent} */ (e).detail); }, { once: true });
    document.dispatchEvent(new CustomEvent("revision-extension:collect"));
    return out;
  });
  assert.ok(snapshot);
  assert.equal(snapshot.console.entries.length, 200);
  assert.equal(snapshot.console.truncated, true);
  const levels = snapshot.console.entries.map((/** @type {any} */ e) => e.level);
  assert.ok(levels.includes("error") && levels.includes("exception"));
  assert.ok(snapshot.console.entries.every((/** @type {any} */ e) => e.text.length <= 2000));
  const lines = snapshot.network.entries.map((/** @type {any} */ e) => [e.method, new URL(e.url).pathname, e.status]);
  assert.deepEqual(lines, [["POST", "/api/validate", 422], ["GET", "/missing", 404]]);
  assert.ok(!JSON.stringify(snapshot).includes("secret body"));
  await page.close();
});

test("recording is registered for one origin and port, and stops", async () => {
  const options = await env.context.newPage();
  await options.goto(`chrome-extension://${env.extensionId}/src/options.html`);
  const send = (/** @type {object} */ message) => options.evaluate((m) => chrome.runtime.sendMessage(m), message);
  assert.deepEqual((await send({ type: "startRecording", origin: RECORDED })).value, { ok: true });
  const page = await env.context.newPage();
  await page.goto(`${RECORDED}/form.html`);
  await invoke(page);
  await inOverlay(page, "#fb-product").waitFor();
  await inOverlay(page, "#fb-product").selectOption("hosted:menagerie");
  await inOverlay(page, '[data-action="send"]').click();
  await inOverlay(page, ".done-text").filter({ hasText: "Sent" }).waitFor();
  assert.match(env.stub.reports.at(-1)?.envelope.context.console.entries[0].text, /Cannot read properties/);
  await send({ type: "stopRecording", origin: RECORDED });
  assert.deepEqual(await env.worker.evaluate(() => chrome.scripting.getRegisteredContentScripts()), []);
  await page.close();
  await options.close();
});
