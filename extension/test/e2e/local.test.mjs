// End to end with the local relay's stub: pairing, detection, sending to the local agent,
// the hosted relay or both, handoffs with the Mac app, and working with no relay at all.

import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ARTIFACTS, LOCAL_PORT, OVERLAY, PAGES, RELAY, inOverlay, setUp } from "./harness.mjs";
import { candidate, project } from "../stub-local.mjs";
import { STUB_TOKEN, validator } from "../stub-relay.mjs";

/** @type {Awaited<ReturnType<typeof setUp>>} */
let env;
const validate = validator();
/** A picture, after checking that nothing runs past the panel's edge. @param {import("playwright").Page} page @param {string} name */
async function shot(page, name) {
  const over = await page.evaluate((tag) => {
    const panel = document.querySelector(tag)?.shadowRoot?.querySelector(".panel:not([hidden])") ?? document.documentElement;
    return panel.scrollWidth - panel.clientWidth;
  }, OVERLAY);
  assert.equal(over, 0, `${name}: nothing overflows`);
  await page.screenshot({ path: join(ARTIFACTS, `${name}.png`) });
}

before(async () => { env = await setUp({ hosted: false, signedIn: false }); });
after(async () => { await env?.tearDown(); });
beforeEach(() => {
  const web = project();
  Object.assign(env.local, { projects: [web], candidates: { [PAGES]: [candidate(web, "port")] }, handoffs: [], events: [], reports: [], log: [], macWaiting: false, impostor: false });
  env.stub.reports.length = 0;
});

/** Changes the extension's storage, and forgets what earlier tests chose. @param {Record<string, unknown>} items */
const settings = (items) => env.worker.evaluate(async (next) => {
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(all).filter((k) => /^(choice|resolve):/.test(k)));
  await chrome.storage.local.set(next);
}, items);
const alone = { relay: "", token: "" };
const hosted = () => ({ relay: RELAY, token: STUB_TOKEN, login: "ada-lovelace" });

/** @param {string} [path] */
async function openOn(path = "/form.html") {
  const page = await env.context.newPage();
  await page.goto(PAGES + path);
  await env.invoke(page);
  await inOverlay(page, "canvas").waitFor();
  return page;
}
const picked = (/** @type {import("playwright").Page} */ page) => inOverlay(page, "#fb-product").inputValue();
async function sendFrom(/** @type {import("playwright").Page} */ page, message = "The Save button stays disabled after I fix the name field.") {
  await inOverlay(page, "#fb-message").fill(message);
  await inOverlay(page, '[data-action="send"]').click();
}

test("with no relay set up, Copy image and Save to file work and Send does not", async () => {
  await env.context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: PAGES });
  const page = await openOn();
  await inOverlay(page, ".sender").getByText("To send reports, set up a local agent or a hosted relay.").waitFor();
  await page.mouse.click(300, 300);
  await inOverlay(page, "#fb-note").fill("Say which name was taken.");
  await inOverlay(page, "#fb-message").fill("The form doesn't say what to change.");
  assert.ok(await inOverlay(page, '[data-action="send"]').isDisabled());
  await inOverlay(page, '[data-action="copy"]').click();
  await inOverlay(page, ".status").getByText("Copied.").waitFor();
  await shot(page, "no-relay");
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const image = await createImageBitmap(await item.getType("image/png"));
    return { width: image.width, height: image.height };
  });
  assert.equal(copied.width, 1280);
  assert.ok(copied.height > 800, "the comments are written below the screenshot");
  const waiting = page.waitForEvent("download");
  await inOverlay(page, '[data-action="save"]').click();
  const download = await waiting;
  assert.match(download.suggestedFilename(), /^revision-localhost-[\d-]+\.png$/);
  await download.saveAs(join(ARTIFACTS, "saved-file.png"));
  assert.equal(readFileSync(join(ARTIFACTS, "saved-file.png")).subarray(1, 4).toString(), "PNG");
  assert.equal(env.local.log.length + env.stub.reports.length, 0, "no request was made");
  await page.close();
});

test("pairing from the options page, and the headers Chrome sends", async () => {
  const options = await env.context.newPage();
  await options.goto(`chrome-extension://${env.extensionId}/src/options.html`);
  await options.getByText("The local relay is off.").waitFor();
  await options.locator("#port").fill(String(LOCAL_PORT));
  await options.getByRole("button", { name: "Turn on" }).click();
  await options.getByText("This browser isn't paired with the local relay.").waitFor();
  await options.getByRole("button", { name: "Pair", exact: true }).click();
  await options.locator("#pairing-code").getByText("417-203").waitFor();
  await options.waitForTimeout(2500);
  await shot(options, "pairing");
  assert.ok(env.local.approve("417-203"));
  await options.getByText("Paired with the local relay.", { exact: true }).waitFor();
  await shot(options, "options");

  const post = env.local.log.find((r) => r.path === "/local/v1/pairings");
  assert.equal(post?.headers.origin, `chrome-extension://${env.extensionId}`);
  assert.equal(post?.headers["sec-fetch-site"], "none");
  const get = env.local.log.find((r) => r.path.startsWith("/.well-known/"));
  assert.equal(get?.headers.origin, undefined, "a GET carries no Origin");
  assert.equal(get?.headers["sec-fetch-site"], "none");

  // An address that answers as a local relay is refused as the hosted one.
  await options.locator("#relay").fill(`http://127.0.0.1:${LOCAL_PORT}`);
  await options.locator("#relay-form button").click();
  await options.getByText("That is a local relay.").waitFor();
  await options.close();
});

test("a page served from a project's folder goes to its agent", async () => {
  await settings(alone);
  const page = await openOn();
  await inOverlay(page, ".why").getByText("This page is served from ~/Code/menagerie.").waitFor();
  assert.equal(await picked(page), "local:/Users/ada/Code/menagerie");
  await sendFrom(page);
  await inOverlay(page, ".done-text").getByText("Sent to the local agent for menagerie. Report 12.").waitFor();
  const [{ envelope, parts }] = env.local.reports;
  assert.ok(validate(envelope), JSON.stringify(validate.errors));
  assert.deepEqual([envelope.product, envelope.routing, envelope.client.name], ["menagerie", { destination: "agent" }, "revision-extension"]);
  assert.deepEqual(envelope.context["x-local"], { root: "/Users/ada/Code/menagerie", signal: "port", relay: env.local.instance });
  assert.deepEqual(parts.map((p) => [p.name, p.type]), [["shot-1", "image/png"]]);
  await page.close();
});

test("the overlay can't read the extension's storage", async () => {
  const page = await openOn();
  const read = await env.worker.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: /** @type {number} */ (tab.id) }, func: () => chrome.storage.local.get(null).then(() => "read", () => "refused") });
    return [url, result];
  }, PAGES);
  assert.equal(read[1], "refused");
  await page.close();
});

test("a listening agent is preselected alone, and Also send to makes two requests with one id", async () => {
  await settings(hosted());
  const page = await openOn();
  await inOverlay(page, ".also").getByText("Also send to Menagerie on feedback.example.com").waitFor();
  assert.equal(await picked(page), "local:/Users/ada/Code/menagerie");
  assert.equal(await inOverlay(page, "#fb-also").isChecked(), false);
  await inOverlay(page, "#fb-message").fill("The Save button stays disabled after I fix the name field.");
  await shot(page, "send-local");
  await inOverlay(page, "#fb-also").check();
  await inOverlay(page, ".product").getByText("To the local agent for menagerie and Menagerie on feedback.example.com").waitFor();
  await shot(page, "send-both");
  await inOverlay(page, '[data-action="send"]').click();
  await inOverlay(page, ".done-text").getByText("Sent to the local agent for menagerie.").waitFor();
  await inOverlay(page, ".done-link").getByText("Open the issue").waitFor();
  await shot(page, "sent-both");

  const [here] = env.local.reports;
  const [there] = env.stub.reports;
  assert.deepEqual([env.local.reports.length, env.stub.reports.length], [1, 1]);
  assert.equal(here.envelope.id, there.envelope.id);
  assert.ok(there.valid, JSON.stringify(there.errors));
  assert.equal(there.envelope.context["x-local"], undefined);
  assert.equal(there.envelope.routing, undefined);
  assert.ok(!JSON.stringify(there.envelope).includes("/Users/"));
  assert.match(String(there.headers.authorization), /^token gho_/);
  assert.ok(!JSON.stringify(env.local.log).includes(STUB_TOKEN), "no GitHub token reached the local relay");
  assert.ok(env.local.log.every((r) => !r.path.includes("wait=")));
  for (let i = 0; i < 50 && !env.local.events.length; i++) await page.waitForTimeout(50);
  assert.deepEqual(env.local.events, [{ id: here.envelope.id, body: { type: "link", kind: "issue", url: "https://github.com/arfct/menagerie/issues/101" } }]);
  await page.close();

  const next = await openOn();
  await inOverlay(next, ".why").getByText("Your last choice for this site.").waitFor();
  assert.ok(await inOverlay(next, "#fb-also").isChecked(), "both is remembered for the site");
  await next.close();
});

test("with no agent listening, the hosted product is preselected", async () => {
  await settings(hosted());
  const idle = project({ listening: 0 });
  Object.assign(env.local, { projects: [idle], candidates: { [PAGES]: [candidate(idle, "port")] } });
  const page = await openOn();
  await inOverlay(page, ".also").getByText("Also send to the local agent for menagerie").waitFor();
  assert.equal(await picked(page), "hosted:menagerie");
  await inOverlay(page, "#fb-message").fill("The Save button stays disabled after I fix the name field.");
  await shot(page, "send-hosted");
  await inOverlay(page, "#fb-product").selectOption("local:/Users/ada/Code/menagerie");
  await inOverlay(page, ".why").getByText("No agent is listening, so the report will wait.").waitFor();
  await page.close();
});

test("a page's own claim preselects nothing", async () => {
  await settings(alone);
  env.local.candidates = {};
  const page = await env.context.newPage();
  await page.goto(`${PAGES}/list.html`);
  await page.evaluate(() => document.head.append(Object.assign(document.createElement("meta"), { name: "revision:product", content: "menagerie" })));
  await env.invoke(page);
  await inOverlay(page, "#fb-product").waitFor();
  assert.equal(await picked(page), "");
  assert.ok(await inOverlay(page, '[data-action="send"]').isDisabled());
  await page.close();
});

test("a relay that can't prove itself is told nothing", async () => {
  await settings(alone);
  env.local.impostor = true;
  const page = await openOn();
  await inOverlay(page, ".sender").getByText("didn't prove that it is your local relay").waitFor();
  assert.ok(env.local.log.length > 0);
  assert.ok(env.local.log.every((r) => r.path.startsWith("/.well-known/") && !r.headers.authorization));
  await page.close();
});

test("a report sent while the relay is stopped waits in the outbox", async () => {
  await settings(alone);
  const page = await openOn();
  await inOverlay(page, ".why").getByText("This page is served from").waitFor();
  await env.local.close();
  await sendFrom(page, "Sent while the relay is stopped.");
  await inOverlay(page, ".done-text").getByText("The report will be sent again from this browser.").waitFor();
  await inOverlay(page, ".done-text").getByText("The local relay isn't running").waitFor();
  await shot(page, "queued");
  const other = await openOn("/list.html");
  await inOverlay(other, ".sender").getByText("The local relay isn't running").waitFor();
  await shot(other, "relay-stopped");
  await other.close();
  await env.local.listen();
  await env.worker.evaluate(() => /** @type {any} */ (globalThis).revisionRetryNow());
  assert.equal(env.local.reports.length, 1);
  await page.close();
});

/** The address of the popup under the toolbar button, if one is open. */
async function popup() {
  const cdp = await /** @type {import("playwright").Browser} */ (env.context.browser()).newBrowserCDPSession();
  for (let i = 0; i < 40; i++) {
    const { targetInfos } = await cdp.send("Target.getTargets");
    const found = targetInfos.find((t) => t.url.includes("/src/notice.html"));
    if (found) return found.url;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return null;
}

test("a page Chrome keeps extensions out of is handed to the Mac app", async () => {
  await settings(alone);
  const page = await env.context.newPage();
  await page.goto("chrome://version/");
  await env.invoke(page);
  const address = await popup();
  assert.equal(new URL(address ?? "about:blank").searchParams.get("title"), "Revision for Mac isn't running");
  const title = await env.worker.evaluate(async () => chrome.action.getTitle({ tabId: (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id }));
  assert.match(title, /^Revision for Mac isn't running/);
  const post = env.local.log.find((r) => r.method === "POST" && r.path === "/local/v1/handoffs");
  const { from, ...body } = JSON.parse(post?.body ?? "{}");
  assert.equal(from.name, "revision-extension");
  // Chrome gives neither address nor title for a chrome:// page without the tabs permission.
  assert.deepEqual(body, { kind: "capture", reason: "restricted_page", context: { surface: { kind: "web" } } });
  const notice = await env.context.newPage();
  await notice.setViewportSize({ width: 320, height: 210 });
  await notice.goto(address ?? "");
  await shot(notice, "mac-not-running");
  await notice.close();

  env.local.macWaiting = true;
  await env.invoke(page);
  for (let i = 0; i < 50 && !env.local.handoffs.length; i++) await page.waitForTimeout(50);
  assert.equal(env.local.handoffs.length, 1);
  await page.close();
});

test("a click answers the Mac app's context request and opens no overlay", async () => {
  await settings(alone);
  const page = await env.context.newPage();
  await page.goto(`${PAGES}/form.html?draft=1`);
  const point = await page.evaluate(() => {
    const r = /** @type {Element} */ (document.querySelector("[data-testid=save-animal]")).getBoundingClientRect();
    return { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight };
  });
  const request = JSON.parse(readFileSync(new URL("../../../fixtures/local/handoff-context.json", import.meta.url), "utf8"));
  env.local.handoffs = [{ id: "h1", state: "queued", ...request, points: [point, { x: 0.99, y: 0.99 }] }];
  await env.invoke(page);
  for (let i = 0; i < 50 && env.local.handoffs[0].state === "queued"; i++) await page.waitForTimeout(50);
  const { answer } = env.local.handoffs[0];
  assert.deepEqual(answer.context.surface, { kind: "web", origin: PAGES });
  assert.deepEqual(answer.context.page, { url: `${PAGES}/form.html?draft=1`, route: "/form.html", title: "New animal", viewport: { width: 1280, height: 800, scale: 1 } });
  assert.equal(answer.context.app.sha, "5264906");
  assert.deepEqual(answer.targets, [{ selector: '[data-testid="save-animal"]', role: "button", name: "Save", identifier: "save-animal", text: "Save" }, null]);
  assert.deepEqual(answer.products, [{ product: "menagerie", relay: "local", evidence: ["port"] }]);
  assert.equal(await page.locator(OVERLAY).count(), 0);

  // The next click opens the overlay as usual.
  await env.invoke(page);
  await inOverlay(page, "canvas").waitFor();
  await page.close();
});
