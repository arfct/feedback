// Runs /setup?mock=1 from sign-in through "First report received", then the
// reporter status page's verdict, against a running relay.
//   npm run dev -- --port 8804        # in the repo root
//   npm test [-- http://127.0.0.1:8804]   # here
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = (process.argv[2] ?? "http://127.0.0.1:8804").replace(/\/$/, "");
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "artifacts");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const SIZES = [["390", { width: 390, height: 844 }], ["1440", { width: 1440, height: 900 }]];

try {
  for (const [name, viewport] of SIZES) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
    const outside = [];
    page.on("request", (r) => { if (!r.url().startsWith(base) && !r.url().startsWith("data:")) outside.push(r.url()); });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = async (step) => { await page.evaluate(() => scrollTo(0, 0)); return page.screenshot({ path: path.join(out, `setup-${step}-${name}-light.png`), fullPage: true }); };
    const active = () => page.locator('.step[data-state="active"]').getAttribute("data-step");

    await page.goto(`${base}/setup?mock=1`);
    await page.locator("#mock-banner").waitFor({ state: "visible" });
    assert.equal(await active(), "1");
    await shot("step1");

    await page.getByRole("button", { name: "Sign in with GitHub" }).click();
    await page.locator("#products .choice").first().waitFor();
    assert.equal(await active(), "2");
    assert.deepEqual(await page.locator("#products .choice").evaluateAll((els) => els.map((e) => e.firstChild.textContent)), ["orbit", "difference-engine"], "only products the login can push to");
    assert.match(page.url(), /#step=2$/);
    await shot("step2");

    await page.locator("#products .choice", { hasText: "orbit" }).click();
    assert.equal(await active(), "3");
    await page.locator('[data-platform="web"]').click();
    assert.match(await page.locator("#snippet-code").textContent(), /<feedback-widget product="orbit"><\/feedback-widget>/);
    await page.locator('[data-platform="ios"]').click();
    await page.locator("#key-box").waitFor({ state: "visible" });
    assert.match(await page.locator("#snippet-code").textContent(), /key: "fbk_pub_mock/);
    assert.match(page.url(), /#step=3&product=orbit&platform=ios$/);
    await shot("step3");

    await page.getByRole("button", { name: "Continue" }).click();
    assert.equal(await active(), "4");
    await page.getByText("Waiting for the first revision.").waitFor();
    await page.waitForTimeout(900);
    assert.equal(await page.locator("#received").isVisible(), false, "nothing received before a report is sent");
    await shot("step4-waiting");
    await page.getByRole("button", { name: "Send a test revision" }).click();
    await page.locator("#received").waitFor({ state: "visible" });
    assert.equal((await page.locator("#received-title").textContent()).toLowerCase(), "first revision received");
    assert.equal(await page.locator("#r-number").textContent(), "#144");
    assert.match(await page.locator("#r-md").textContent(), /^---\nid: 11111111-/);
    await shot("step4-received");

    // A linked step with no sign-in falls back to step 1.
    const fresh = await browser.newPage({ viewport });
    await fresh.goto(`${base}/setup?mock=1#step=3&product=orbit&platform=web`);
    assert.equal(await fresh.locator('.step[data-state="active"]').getAttribute("data-step"), "1");
    await fresh.close();

    await page.goto(`${base}/r/6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03?mock=1#st_mock`);
    await page.locator("#status-body").waitFor({ state: "visible" });
    assert.equal(await page.locator("#s-fixed-h").textContent(), "Draft 2026-12-19.3 is ready. Keep or revise again?");
    await page.screenshot({ path: path.join(out, `status-fixed-${name}-light.png`), fullPage: true });
    await page.getByRole("button", { name: "Keep", exact: true }).click();
    await page.getByText("You answered: keep.").waitFor();
    assert.equal(await page.locator("#s-status").textContent(), "kept");
    await page.screenshot({ path: path.join(out, `status-verified-${name}-light.png`), fullPage: true });

    await page.goto(`${base}/r/6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03`);
    await page.locator("#status-error").waitFor({ state: "visible" });
    assert.equal(await page.locator("#status-error-title").textContent(), "This link is missing its key");

    assert.deepEqual(outside, [], "no request left the relay's origin");
    assert.deepEqual(errors, [], "no page errors");
    await page.close();
    console.log(`PASS setup flow and status page at ${name} px`);
  }
} finally {
  await browser.close();
}
