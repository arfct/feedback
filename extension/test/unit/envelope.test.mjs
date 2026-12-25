import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addressed, buildEnvelope, MAX_SCREENSHOTS } from "../../src/lib/envelope.js";
import { productList } from "../../src/lib/products.js";
import { validator } from "../stub-relay.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, "../../../fixtures/v2/report-extension.json"), "utf8"));
// The fixture was written before the rename. The relay's tests own it, so only the name is changed here.
fixture.client.name = "revision-extension";
const validate = validator();

/** The inputs the overlay and service worker would hold for the fixture's report. */
function fixedInputs() {
  return {
    id: "6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03",
    product: "menagerie",
    createdAt: new Date("2026-12-19T17:04:11.482Z"),
    kind: "bug",
    message: "  The Save button stays disabled after I fix the name field.\n",
    version: "0.1.0",
    notify: /** @type {const} */ ("status"),
    shots: [{ bytes: 482113, width: 2880, height: 1634, scale: 2, mediaType: "image/png", route: "/animals/new", capturedAt: "2026-12-19T17:03:58.120Z" }],
    notes: [{
      shot: 0, x: 0.81244, y: 0.903149, text: "Still grey after the error clears.",
      target: { selector: "form#new-animal button[type=submit]", role: "button", name: "Save", identifier: "save-animal", text: "Save", rect: { x: 1120, y: 724, w: 96, h: 36 } },
    }],
    context: {
      app: { version: "1.8.0", sha: "5264906", channel: "preview", iteration: "2026-12-19.2" },
      custom: { "featureFlag.newForm": true },
      origin: "https://menagerie.fyi",
      page: { url: "https://menagerie.fyi/animals/new", route: "/animals/new", title: "New animal", viewport: { width: 1440, height: 817, scale: 2 } },
      device: { platform: "web", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", locale: "en-US", timezone: "America/Los_Angeles", appearance: "light" },
      uptime: 94.4,
      console: { entries: [{ at: "2026-12-19T17:03:41Z", level: "error", text: "TypeError: Cannot read properties of undefined (reading 'valid')", source: "form.js:88" }] },
      network: { entries: [{ at: "2026-12-19T17:03:40Z", method: "POST", url: "https://menagerie.fyi/api/validate?name=Ada", status: 422, durationMs: 131 }] },
    },
  };
}

test("the encoder reproduces fixtures/v2/report-extension.json from fixed inputs", () => {
  assert.deepEqual(buildEnvelope(fixedInputs()), fixture);
});

test("the encoder reproduces fixtures/local/report-extension.json, as the local relay gets it", () => {
  const local = JSON.parse(readFileSync(join(here, "../../../fixtures/local/report-extension.json"), "utf8"));
  const built = buildEnvelope({
    id: local.id, createdAt: "2026-12-25T18:11:02.300Z", kind: "bug", message: local.message, version: "0.2.0", notify: null,
    shots: [{ bytes: /** @type {any} */ (undefined), width: 2880, height: 1634, scale: 2, route: "/animals/new", capturedAt: "2026-12-25T18:10:44Z" }],
    notes: [{ shot: 0, x: 0.81244, y: 0.90312, text: "Still grey after the error clears.", target: fixedInputs().notes[0].target }],
    context: {
      app: { sha: "5264906", branch: "main", channel: "dev" },
      origin: "http://localhost:5173",
      page: { url: "http://localhost:5173/animals/new", route: "/animals/new", title: "New animal", viewport: { width: 1440, height: 817, scale: 2 } },
      device: { platform: "web", locale: "en-US", timezone: "America/Los_Angeles", appearance: "light" },
      console: { entries: [{ at: "2026-12-25T18:10:31Z", level: "error", text: "TypeError: Cannot read properties of undefined (reading 'valid')", source: "form.js:88" }] },
    },
  });
  const report = addressed(built, { relay: "local", product: "menagerie", local: { root: "/Users/ada/Code/menagerie", signal: "port", relay: "b3f1c2d4-0a6e-4c1b-9f57-2d8e4a6b1c90" } });
  assert.deepEqual(report, local);
  assert.ok(validate(report), JSON.stringify(validate.errors));
});

test("the fixture and the encoder's output validate against the schema", () => {
  assert.ok(validate(fixture), JSON.stringify(validate.errors));
  assert.ok(validate(buildEnvelope(fixedInputs())), JSON.stringify(validate.errors));
});

test("keepQuery keeps network query strings", () => {
  const env = buildEnvelope({ ...fixedInputs(), keepQuery: true });
  assert.equal(env.context.network.entries[0].url, "https://menagerie.fyi/api/validate?name=Ada");
});

test("limits: 5 screenshots, 20 annotations, 3000 characters of annotation text", () => {
  const input = fixedInputs();
  input.shots = Array.from({ length: 7 }, () => ({ ...input.shots[0] }));
  input.notes = Array.from({ length: 25 }, (_, i) => ({ shot: i % 7, x: 0.5, y: 0.5, text: "y".repeat(200), target: undefined }));
  const env = buildEnvelope(input);
  assert.equal(env.attachments.length, MAX_SCREENSHOTS);
  assert.ok(env.annotations.length <= 20);
  assert.ok(env.annotations.every((/** @type {any} */ a) => /^shot-[1-5]$/.test(a.attachment)));
  assert.ok(env.annotations.reduce((n, /** @type {any} */ a) => n + (a.text?.length ?? 0), 0) <= 3000);
  assert.ok(validate(env), JSON.stringify(validate.errors));
});

test("a region note keeps its size; values outside the schema are left out", () => {
  const input = fixedInputs();
  input.notes = [{ shot: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.25, text: "", target: undefined }];
  input.context.app = /** @type {any} */ ({ sha: "not-a-sha", channel: "nightly", version: "2" });
  input.context.custom = /** @type {any} */ ({ "9bad": 1, ok: "yes", nested: { no: true } });
  const env = buildEnvelope(input);
  assert.deepEqual(env.annotations, [{ attachment: "shot-1", x: 0.1, y: 0.2, w: 0.3, h: 0.25 }]);
  assert.deepEqual(env.context.app, { version: "2" });
  assert.deepEqual(env.context.custom, { ok: "yes" });
  assert.ok(validate(env), JSON.stringify(validate.errors));
});

test("a report with only a message validates", () => {
  const env = buildEnvelope({ id: "0b6a4a52-5d0e-4f8e-9d55-1c2b0f6b1a11", product: "menagerie", createdAt: "2026-12-19T17:04:11Z", message: "Hello", version: "0.1.0" });
  assert.deepEqual(env, {
    schema: "feedback.report/2", id: "0b6a4a52-5d0e-4f8e-9d55-1c2b0f6b1a11", product: "menagerie", createdAt: "2026-12-19T17:04:11Z",
    kind: "other", message: "Hello", client: { name: "revision-extension", version: "0.1.0", kind: "extension" }, reporter: { notify: "status" },
  });
  assert.ok(validate(env), JSON.stringify(validate.errors));
});

test("product lists in the shapes the relay may answer with", () => {
  assert.deepEqual(productList({ products: [{ id: "menagerie", name: "Menagerie" }] }), [{ id: "menagerie", name: "Menagerie" }]);
  assert.deepEqual(productList({ matches: ["menagerie", "difference-engine"] }), [{ id: "menagerie" }, { id: "difference-engine" }]);
  assert.deepEqual(productList([{ product: "menagerie", keepQuery: true }]), [{ id: "menagerie", keepQuery: true }]);
  assert.deepEqual(productList({}), []);
});
