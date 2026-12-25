// Draws icons/ from the Mac app's icon: the R in lime on the dark tile. The two small
// sizes use the menu bar's R, which has no stripes to blur. Run by hand when the logo changes.

import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const app = new URL("../../apple/FeedbackCapture/", import.meta.url);
const svg = (/** @type {string} */ path) => readFileSync(new URL(path, app), "utf8").replace(/ width="\d+" height="\d+"/, "");
const striped = svg("AppIcon.icon/Assets/R.svg");
const solid = svg("Assets.xcassets/MenuBarIcon.imageset/R.svg").replace("<path ", '<path fill="#C6FF00" ');

const browser = await chromium.launch();
for (const size of [16, 32, 48, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const small = size < 48;
  await page.setContent(`<style>body { margin: 0 } div { width: ${size}px; height: ${size}px; box-sizing: border-box; padding: ${small ? size / 8 : 0}px; border-radius: 22%; background: #0b0d12 } svg { display: block; width: 100%; height: 100% }</style><div>${small ? solid : striped}</div>`);
  await page.screenshot({ path: new URL(`../icons/${size}.png`, import.meta.url).pathname, omitBackground: true });
}
await browser.close();
