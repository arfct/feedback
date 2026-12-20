// Saves every page at 390 px and 1440 px under artifacts/, and reports any page wider than its viewport.
// The site has one scheme, light. The run asks for dark to show that nothing changes.
//   npm run shots [-- http://127.0.0.1:8804]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = (process.argv[2] ?? "http://127.0.0.1:8804").replace(/\/$/, "");
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "artifacts");
mkdirSync(out, { recursive: true });
const PAGES = [
  ["home", "/"], ["setup", "/setup"], ["setup-mock", "/setup?mock=1#step=3&platform=web"], ["docs", "/docs"], ["agents", "/agents"], ["download", "/download"],
  ["privacy", "/privacy"], ["support", "/support"], ["status", "/r/6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03?mock=1#st_mock"], ["404", "/nope"],
];
const browser = await chromium.launch({ channel: "chrome", headless: true });
let saved = 0;
for (const width of [390, 1440]) {
  for (const colorScheme of ["dark"]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 }, deviceScaleFactor: width === 390 ? 2 : 1, colorScheme });
    for (const [name, url] of PAGES) {
      await page.goto(base + url, { waitUntil: "networkidle" });
      await page.evaluate(() => Promise.all([...document.images].map((img) => { img.loading = "eager"; return img.decode().catch(() => {}); })));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) console.log(`OVERFLOW ${name} at ${width}: ${overflow}px wider than the viewport`);
      await page.screenshot({ path: path.join(out, `${name}-${width}.png`), fullPage: true });
      saved++;
    }
    await page.close();
  }
}
await browser.close();
console.log(`saved ${saved} screenshots to ${out}`);
