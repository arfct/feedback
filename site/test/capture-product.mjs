// Captures the product imagery in site/img/ from the local demo (`npm run demo`,
// http://127.0.0.1:5185). Run again when the sheet's look changes.
//   npm run demo            # in one terminal
//   node site/test/capture-product.mjs [http://127.0.0.1:5185]
import { chromium } from "playwright-core";
import path from "node:path";
import { fileURLToPath } from "node:url";

const demo = process.argv[2] ?? "http://127.0.0.1:5185";
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "img");
const browser = await chromium.launch({ channel: "chrome", headless: true });

async function sheet(name, viewport, pins, { dark = false, stopAfter = false } = {}) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, colorScheme: dark ? "dark" : "light" });
  await page.goto(`${demo}/?open`);
  const canvas = page.locator("feedback-widget canvas");
  await canvas.waitFor({ state: "visible" });
  await page.waitForTimeout(800);
  for (const [fx, fy, text] of pins) {
    const box = await canvas.boundingBox();
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(300);
    await page.keyboard.type(text);
    if (pins.at(-1)[2] === text && stopAfter) break;
    await page.locator("feedback-widget").getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForTimeout(300);
  }
  await page.screenshot({ path: path.join(out, name) });
  console.log("saved", name);
  return page;
}

const desktopPins = [
  [0.842, 0.222, "Nothing happens when I click this."],
  [0.672, 0.4, "Blocked since when? Show the date."],
];
const page = await sheet("sheet-desktop.png", { width: 1280, height: 800 }, desktopPins);
await page.locator("feedback-widget").getByRole("button", { name: "Save review" }).click();
await page.waitForTimeout(2500);
await page.screenshot({ path: path.join(out, "sheet-desktop-sent.png") });
console.log("after send:", page.url());
await page.close();
await (await sheet("sheet-phone.png", { width: 390, height: 844 }, [[0.5, 0.36, "The bar stops short of the edge."]])).close();
await browser.close();
