// Shared setup for the end-to-end tests: the stub relay, a static server for the fixture
// pages, and Chromium with the unpacked extension loaded.

import { createServer } from "node:http";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startLocal } from "../stub-local.mjs";
import { STUB_TOKEN, startStub } from "../stub-relay.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const EXTENSION = join(here, "../..");
/** `SCREENSHOTS=1 npm test` renews the pictures in the repo. Other runs leave them alone. */
export const ARTIFACTS = join(EXTENSION, process.env.SCREENSHOTS ? "screenshots" : "test/artifacts");
mkdirSync(ARTIFACTS, { recursive: true });

/** A port nothing listens on, so runs don't collide with other servers on this computer. */
export function freePort() {
  return new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
      server.close(() => resolve(port));
    });
  });
}
export const RELAY_PORT = await freePort();
export const PAGES_PORT = await freePort();
/** The hosted stub under a name, as a real relay has one. Chrome is told where it is. */
export const RELAY = "http://feedback.example.com";
export const LOCAL_PORT = await freePort();
// localhost, not 127.0.0.1: the extension has no permission for it, so what works on these
// pages works with activeTab alone.
export const PAGES = `http://localhost:${PAGES_PORT}`;
/** An origin whose permission is granted, as after "Record errors on this site". */
export const RECORDED = `http://recorded.localhost:${PAGES_PORT}`;
export const OVERLAY = "revision-overlay";

/**
 * A copy of the extension with the permissions a person would have granted. Chrome's
 * permission prompt can't be clicked from a test.
 */
function grantedCopy() {
  const dir = mkdtempSync(join(tmpdir(), "revision-ext-"));
  for (const path of ["build", "icons", "src"]) cpSync(join(EXTENSION, path), join(dir, path), { recursive: true });
  const manifest = JSON.parse(readFileSync(join(EXTENSION, "manifest.json"), "utf8"));
  manifest.host_permissions = [`${RELAY}/*`, `http://127.0.0.1:${LOCAL_PORT}/*`, `${RECORDED}/*`];
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  return dir;
}

/** Serves test/fixtures/pages. */
export function startPages() {
  const root = join(here, "../fixtures/pages");
  const types = /** @type {Record<string, string>} */ ({ ".html": "text/html; charset=utf-8", ".js": "text/javascript" });
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", PAGES).pathname;
    if (path.startsWith("/api/")) {
      res.writeHead(path === "/api/validate" ? 422 : 200, { "Content-Type": "application/json" });
      res.end("{}");
      return;
    }
    const file = normalize(join(root, path === "/" ? "form.html" : path));
    if (!file.startsWith(root) || !existsSync(file)) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(PAGES_PORT, "127.0.0.1", () => resolve({ close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) })));
}

/**
 * Starts everything. The extension is pointed at the hosted stub, and signed in to it when
 * asked. The local relay runs, but is off in the extension. The overlay's shadow root is
 * open so the test can reach its controls.
 * @param {{ signedIn?: boolean, hosted?: boolean, products?: Record<string, any[]> }} [options]
 */
export async function setUp({ signedIn = true, hosted = true, products = { [PAGES]: [{ id: "menagerie", name: "Menagerie" }] } } = {}) {
  const stub = await startStub({ port: RELAY_PORT, products });
  const local = await startLocal({ port: LOCAL_PORT });
  const pages = await startPages();
  const extension = grantedCopy();
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "revision-ext-")), {
    // The full Chromium build in new headless mode; the headless shell cannot load extensions.
    channel: "chromium",
    headless: process.env.HEADED ? false : true,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, `--host-resolver-rules=MAP feedback.example.com:80 127.0.0.1:${RELAY_PORT}`],
  });
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  await worker.evaluate(async ({ relay, token, signedIn }) => {
    await chrome.storage.local.set({ ...(relay && { relay }), debugOpenShadow: true, ...(signedIn ? { token, login: "ada-lovelace" } : {}) });
  }, { relay: hosted ? RELAY : "", token: STUB_TOKEN, signedIn });
  context.setDefaultTimeout(8000);
  return {
    stub, local, pages, context, worker, extensionId,
    /** Clicks the extension's toolbar button for a page, as a person would. @param {import("playwright").Page} page */
    async invoke(page) {
      const cdp = await /** @type {import("playwright").Browser} */ (context.browser()).newBrowserCDPSession();
      const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
      const tab = targetInfos.find((t) => t.url === page.url());
      assert.ok(tab, "the page's tab target");
      await page.bringToFront();
      await cdp.send(/** @type {any} */ ("Extensions.triggerAction"), { id: extensionId, targetId: tab.targetId });
      await cdp.detach();
    },
    async tearDown() {
      await context.close();
      await stub.close();
      await local.close();
      await pages.close();
    },
  };
}

/** @param {import("playwright").Page} page @param {string} selector */
export const inOverlay = (page, selector) => page.locator(`${OVERLAY} ${selector}`);
