// Records the home page hero from a running site, frame by frame on the page's own clock.
//   npm run record [-- http://127.0.0.1:8804]
// Writes artifacts/hero-idle.{mp4,gif} (one 12 s loop of the pass) and artifacts/hero-pointer.{mp4,gif}
// (a real pointer crossing the word, then leaving). mp4: 1440 px wide, 60 frames a second, H.264.
// gif: 720 px wide, 25 frames a second. Needs ffmpeg on the PATH. ?rec turns on window.__rev in site.js.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = (process.argv[2] ?? "http://127.0.0.1:8804").replace(/\/$/, "");
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "artifacts");
const FPS = 60;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

async function open() {
  await page.goto(base + "/?rec=1&t=0", { waitUntil: "networkidle" });
  await page.waitForFunction(() => typeof window.__rev === "function" && document.querySelector(".extrude .w.live"));
  const line = await page.locator(".path").boundingBox();
  const top = (await page.locator(".bar").boundingBox()).height;
  const height = Math.round((line.y + line.height + 32 - top) / 2) * 2;
  return { clip: { x: 0, y: top, width: 1440, height }, word: await page.locator(".extrude .w").boundingBox() };
}
function encode(name, frames) {
  const dir = path.join(out, name + "-frames");
  const mp4 = path.join(out, name + ".mp4"), gif = path.join(out, name + ".gif");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", path.join(dir, "%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-movflags", "+faststart", mp4]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", mp4, "-vf", "fps=25,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none", "-loop", "0", gif]);
  rmSync(dir, { recursive: true });
  console.log(`${name}: ${frames} frames, ${mp4}, ${gif}`);
}
async function shoot(name, seconds, each) {
  const { clip, word } = await open();
  const dir = path.join(out, name + "-frames");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const n = Math.round(seconds * FPS);
  for (let f = 0; f < n; f++) {
    const t = f / FPS;
    if (each) await each(t, word);
    await page.evaluate((t) => window.__rev(t), t);
    await page.screenshot({ path: path.join(dir, String(f).padStart(4, "0") + ".png"), clip });
  }
  encode(name, n);
}

await shoot("hero-idle", 12);

// A drawn pointer, because a headless screenshot has none. It is not part of the site.
const cursor = () => page.evaluate(() => {
  const c = document.createElement("div");
  c.id = "rec-cursor";
  c.style.cssText = "position:fixed;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:2px solid #0B0D12;background:rgba(255,255,255,.85);z-index:99;pointer-events:none;transform:translate(-99px,-99px)";
  document.body.append(c);
});
let placed = false;
await shoot("hero-pointer", 10, async (t, word) => {
  if (!placed) { await cursor(); placed = true; }
  // 0 to 1.5 s: idle. Then the pointer enters at the left, crosses to the right and comes halfway back. At 6.5 s it leaves upward.
  const ease = (x) => x * x * (3 - 2 * x), k = (a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));
  let x, y = word.y + word.height * 0.55;
  if (t < 1.5) { x = word.x - 200; y -= 260; }
  else if (t < 2.2) { x = word.x - 200 + ease(k(1.5, 2.2)) * (200 + word.width * 0.08); y -= 260 * (1 - ease(k(1.5, 2.2))); }
  else if (t < 4.6) x = word.x + word.width * (0.08 + 0.86 * ease(k(2.2, 4.6)));
  else if (t < 6.5) x = word.x + word.width * (0.94 - 0.5 * ease(k(4.6, 6.5)));
  else { x = word.x + word.width * 0.44 + 120 * ease(k(6.5, 7.3)); y -= 320 * ease(k(6.5, 7.3)); }
  await page.mouse.move(x, y);
  await page.evaluate(([x, y]) => { document.getElementById("rec-cursor").style.transform = `translate(${x}px,${y}px)`; }, [x, y]);
});
await browser.close();
