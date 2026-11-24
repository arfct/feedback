// A sample app page with the feedback sheet, for trying the capture sheet and
// taking screenshots of it. Local only: nothing here is part of the Worker.
//
//   npm run demo                # http://127.0.0.1:5185/?open
//   npm run demo -- --port 5285 # the sample on 5285, the local relay on 5284
//
// The sample page loads the widget from a local review server (port - 1) that
// keeps reports in a temporary directory, so a submission opens in the viewer.
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { startLocal } from "./review-local.mjs";

const { values } = parseArgs({ options: { port: { type: "string", default: "5185" } } });
const port = Number(values.port);
if (!Number.isInteger(port) || port < 2 || port > 65535) throw new Error("Choose a port between 2 and 65535.");
const app = `http://127.0.0.1:${port}`;
const directory = await mkdtemp(path.join(os.tmpdir(), "feedback-demo-"));
const relay = await startLocal({ directory, port: port - 1, origins: [app], product: "demo", iteration: "demo-1" });
const relayOrigin = `http://127.0.0.1:${relay.address().port}`;

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Orbit · Projects</title>
<style>
:root { color-scheme: light; font: 16px/1.5 system-ui, -apple-system, sans-serif; color: #1d1d1f; background: #f5f5f7 }
body { margin: 0 }
nav { display: flex; align-items: center; gap: 1.25rem; padding: .9rem 1.5rem; background: #111827; color: #fff }
nav b { font-size: 1.1rem; margin-right: auto } nav a { color: #cbd5e1; text-decoration: none }
main { max-width: 1100px; margin: 0 auto; padding: 1.5rem }
h1 { margin: 0 0 .25rem; font-size: 1.8rem; letter-spacing: -.02em } .sub { margin: 0 0 1.5rem; color: #6e6e73 }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 1rem }
.card { background: #fff; border-radius: 14px; padding: 1.1rem; box-shadow: 0 1px 3px #0001 }
.card h2 { margin: 0 0 .35rem; font-size: 1.05rem } .card p { margin: 0 0 .8rem; color: #555 }
.bar { height: 8px; border-radius: 4px; background: #e5e7eb; overflow: hidden } .bar i { display: block; height: 100%; background: #4f46e5 }
.tag { display: inline-block; margin-top: .8rem; padding: .1rem .55rem; border-radius: 99px; background: #eef2ff; color: #4338ca; font-size: .8rem }
.row { display: flex; gap: .6rem; margin: 1.5rem 0 } input { flex: 1; min-width: 0; padding: .6rem .8rem; border: 1px solid #ccc; border-radius: 8px; font: inherit }
.cta { padding: .6rem 1rem; border: 0; border-radius: 8px; background: #4f46e5; color: #fff; font: inherit; font-weight: 600 }
.feedback { position: fixed; right: 1rem; bottom: 1rem; padding: .7rem 1rem; border: 0; border-radius: 99px; background: #111827; color: #fff; font: inherit; box-shadow: 0 4px 16px #0003 }
@media (max-width: 600px) { nav a { display: none } main { padding: 1rem } }
html[data-theme="dark"] { color-scheme: dark; background:#191a1d; color:#eee }
html[data-theme="dark"] .card { background:#282a30 } html[data-theme="dark"] .card p,html[data-theme="dark"] .sub {color:#bbb}
html[data-device="phone"] main {max-width:390px}
</style></head><body>
<nav><b>Orbit</b><a href="#">Projects</a><a href="#">Team</a><a href="#">Settings</a></nav>
<main>
<h1>Projects</h1><p class="sub">Three active projects · updated 2 minutes ago</p>
<div class="row"><input placeholder="Search projects"><button class="cta">New project</button></div>
<div class="grid">
<section class="card"><h2>Website refresh</h2><p>Landing page, pricing and docs navigation.</p><div class="bar"><i style="width:72%"></i></div><span class="tag">Due Friday</span></section>
<section class="card"><h2>Mobile onboarding</h2><p>Sign-up flow and the first-run checklist.</p><div class="bar"><i style="width:38%"></i></div><span class="tag">In review</span></section>
<section class="card"><h2>Billing migration</h2><p>Move invoices to the new provider.</p><div class="bar"><i style="width:91%"></i></div><span class="tag">Blocked</span></section>
</div>
</main>
<button class="feedback" type="button">Feedback</button>
<feedback-widget local relay="${relayOrigin}"></feedback-widget>
<script type="module">
import "${relayOrigin}/v1/feedback.js";
let sheet = document.querySelector("feedback-widget");
document.querySelector(".feedback").onclick = () => sheet.open();
const params = new URLSearchParams(location.search);
if (params.has("workspace") || params.has("feedback-note")) {
  sheet.remove();
  await import("${relayOrigin}/v1/studio.js");
  sheet = document.createElement("feedback-studio");
  sheet.setAttribute("relay", "${relayOrigin}");
  sheet.setAttribute("product", "demo");
  sheet.setAttribute("local", "");
  sheet.getView = () => ({ route: location.pathname, device: document.documentElement.dataset.device || "desktop", theme: document.documentElement.dataset.theme || "light" });
  sheet.setView = ({ device, theme }) => {
    if (device) document.documentElement.dataset.device = device;
    if (theme) document.documentElement.dataset.theme = theme;
  };
  document.body.append(sheet);
}
if (params.has("markup")) sheet.setAttribute("mode", "markup");
if (params.has("open")) await sheet.open();
</script></body></html>`;

const server = createServer((req, res) => {
  if (req.method !== "GET" || new URL(req.url, app).pathname !== "/") return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(page);
});
await new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
console.log(`Sample app with the sheet open: ${app}/?open\nThe same, opening on the drawing tools: ${app}/?open&markup\nPersistent workspace on the same app: ${app}/?workspace&open\nLocal relay and saved reviews: ${relayOrigin}/reviews\nStorage (temporary): ${directory}`);
