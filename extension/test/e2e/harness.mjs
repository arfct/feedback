// Shared setup for the end-to-end tests: the stub relay, a static server for the fixture
// pages, and Chromium with the unpacked extension loaded.

import { createServer } from "node:http";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { STUB_TOKEN, startStub } from "../stub-relay.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const EXTENSION = join(here, "../..");
export const ARTIFACTS = join(here, "../artifacts");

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
export const PAGES = `http://127.0.0.1:${PAGES_PORT}`;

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
 * Starts everything. The extension is signed in with the stub's token and pointed at the
 * stub relay, with its shadow root open so the test can reach the overlay's controls.
 * @param {{ signedIn?: boolean, products?: Record<string, any[]> }} [options]
 */
export async function setUp({ signedIn = true, products = { [PAGES]: [{ id: "menagerie", name: "Menagerie" }] } } = {}) {
  const stub = await startStub({ port: RELAY_PORT, products });
  const pages = await startPages();
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "revision-ext-")), {
    // The full Chromium build in new headless mode; the headless shell cannot load extensions.
    channel: "chromium",
    headless: process.env.HEADED ? false : true,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  await worker.evaluate(async ({ relay, token, signedIn }) => {
    await chrome.storage.local.set({ relay, debugOpenShadow: true, ...(signedIn ? { token, login: "ada-lovelace" } : {}) });
  }, { relay: stub.url, token: STUB_TOKEN, signedIn });
  return {
    stub, pages, context, worker, extensionId,
    async tearDown() {
      await context.close();
      await stub.close();
      await pages.close();
    },
  };
}
