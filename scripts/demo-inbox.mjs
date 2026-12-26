// The inbox destination end to end on one machine, for trying it and taking
// screenshots. Local only: Miniflare D1 and R2, a loopback stand-in for GitHub's
// API, and a static server for demos/web. Nothing here deploys or touches a
// remote Cloudflare resource.
//
//   npm run demo:inbox
//   npm run demo:inbox -- --seed    also files fixtures/report-multi.json (three screenshots)
//
// It writes a dev Wrangler config under .wrangler/demo-inbox/ (gitignored) that adds
// product `demo` (repo arfct/revision, destination inbox) to the checked-in PRODUCTS
// and sets DEV_GITHUB_STUB. The production wrangler.jsonc is not changed. Because the
// config lives in its own directory, Wrangler reads no .dev.vars and no real secrets.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { deflateSync } from "node:zlib";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unstable_readConfig as readConfig } from "wrangler";

const root = fileURLToPath(new URL("..", import.meta.url));
const RELAY_PORT = 8787;
const STUB_PORT = 8786;
const WEB_PORT = 5173;
const REPO = "arfct/revision";
/** The one token the GitHub stand-in accepts: a maintainer with push access. */
const MAINTAINER = "demo-maintainer";

const dir = path.join(root, ".wrangler", "demo-inbox");
mkdirSync(dir, { recursive: true });
const template = readConfig({ config: path.join(root, "wrangler.jsonc") });
const products = typeof template.vars.PRODUCTS === "string" ? JSON.parse(template.vars.PRODUCTS) : template.vars.PRODUCTS;
const config = {
  name: "feedback-demo-inbox",
  main: path.relative(dir, template.main),
  compatibility_date: template.compatibility_date,
  compatibility_flags: template.compatibility_flags,
  durable_objects: template.durable_objects,
  migrations: template.migrations,
  d1_databases: template.d1_databases.map((db) => ({ ...db, migrations_dir: path.relative(dir, path.join(root, "migrations")) })),
  r2_buckets: template.r2_buckets,
  triggers: template.triggers,
  vars: {
    ...template.vars,
    PUBLIC_ORIGIN: `http://127.0.0.1:${RELAY_PORT}`,
    GITHUB_OAUTH_CLIENT_ID: "demo",
    GITHUB_OAUTH_CLIENT_SECRET: "demo",
    FEEDBACK_GITHUB_TOKEN: "",
    DEV_GITHUB_STUB: `http://127.0.0.1:${STUB_PORT}`,
    // webReview on, so an accepted pin report also opens in /review (arfct's default is off).
    PRODUCTS: { ...products, demo: { repo: REPO, origins: ["http://127.0.0.1:*", "http://localhost:*"], destination: "inbox", webReview: true, surfaces: { bundleIds: ["com.artifact.MinimalDemo"], packages: ["com.artifact.revision.minimal"] } } },
  },
};
const configPath = path.join(dir, "wrangler.json");
writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
const persist = path.join(dir, "state");

const require = createRequire(import.meta.url);
const wranglerPackage = require("wrangler/package.json");
const wrangler = path.resolve(path.dirname(require.resolve("wrangler/package.json")), wranglerPackage.bin.wrangler);
const migrate = spawnSync(process.execPath, [wrangler, "d1", "migrations", "apply", "DB", "--local", "--config", configPath, "--persist-to", persist], { stdio: "inherit", env: { ...process.env, CI: "1" } });
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

// A small stand-in for api.github.com and uploads.github.com: enough for the push
// check, acceptance, Add to issue and /review. Issues and images live in memory.
// Uploads answer with a URL on this stub rather than github.com, so the issue's images
// load locally and a review's screenshots go through the assets-branch path, which
// the stub also serves.
const issues = [];
const comments = new Map();
const assets = new Map();
const contentType = (name) => name.endsWith(".png") ? "image/png" : "image/jpeg";
const send = (res, status, body) => res.writeHead(status, { "Content-Type": "application/json" }).end(body === undefined ? "" : JSON.stringify(body));
const stub = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${STUB_PORT}`);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const authorized = req.headers.authorization === `Bearer ${MAINTAINER}` || req.headers.authorization === `token ${MAINTAINER}`;
  console.log(`[github stub] ${req.method} ${url.pathname}`);
  const asset = url.pathname.match(/^\/assets\/([\w.-]+)$/);
  if (req.method === "GET" && asset && assets.has(asset[1])) return res.writeHead(200, { "Content-Type": contentType(asset[1]) }).end(assets.get(asset[1]));
  if (!authorized) return send(res, 401, { message: "Bad credentials" });
  const issuesPath = `/repos/${REPO}/issues`;
  if (req.method === "GET" && url.pathname === "/user") return send(res, 200, { login: MAINTAINER });
  if (req.method === "GET" && url.pathname === `/repos/${REPO}`) return send(res, 200, { id: 1, full_name: REPO, default_branch: "main", permissions: { push: true, pull: true } });
  if (req.method === "POST" && url.pathname === `/repos/${REPO}/labels`) return send(res, 201, {});
  if (req.method === "POST" && url.pathname === "/user-attachments/assets") {
    // The relay posts the image's bytes with its type in the query.
    const name = `${crypto.randomUUID()}.${url.searchParams.get("content_type") === "image/png" ? "png" : "jpg"}`;
    assets.set(name, body);
    return send(res, 201, { url: `http://127.0.0.1:${STUB_PORT}/assets/${name}` });
  }
  if (req.method === "GET" && url.pathname === `/repos/${REPO}/git/ref/heads/feedback-assets`) return send(res, 200, { object: { sha: "0".repeat(40) } });
  const content = url.pathname.match(new RegExp(`^/repos/${REPO}/contents/(.+)$`));
  if (content && req.method === "PUT") {
    const sha = crypto.randomUUID().replaceAll("-", "").padEnd(40, "0");
    assets.set(`${content[1]}@${sha}`, Buffer.from(JSON.parse(body.toString("utf8")).content, "base64"));
    return send(res, 201, { commit: { sha } });
  }
  if (content && req.method === "GET") {
    const bytes = assets.get(`${content[1]}@${url.searchParams.get("ref")}`);
    if (!bytes) return send(res, 404, { message: "Not Found" });
    return res.writeHead(200, { "Content-Type": contentType(content[1]) }).end(bytes);
  }
  if (req.method === "GET" && url.pathname === issuesPath) return send(res, 200, issues);
  if (req.method === "POST" && url.pathname === issuesPath) {
    const input = JSON.parse(body.toString("utf8"));
    const number = 100 + issues.length + 1;
    const issue = { number, title: input.title, body: input.body, html_url: `https://github.com/${REPO}/issues/${number}`, assignees: [] };
    issues.push(issue);
    return send(res, 201, issue);
  }
  const one = url.pathname.match(new RegExp(`^${issuesPath}/(\\d+)(/comments)?$`));
  if (one) {
    const issue = issues.find((i) => i.number === Number(one[1]));
    if (!issue) return send(res, 404, { message: "Not Found" });
    if (!one[2]) return send(res, 200, issue);
    const list = comments.get(issue.number) ?? [];
    if (req.method === "GET") return send(res, 200, list);
    const comment = { id: list.length + 1, body: JSON.parse(body.toString("utf8")).body, user: { login: MAINTAINER } };
    comments.set(issue.number, [...list, comment]);
    return send(res, 201, comment);
  }
  return send(res, 404, { message: "Not Found" });
});
await new Promise((resolve, reject) => stub.once("error", reject).listen(STUB_PORT, "127.0.0.1", resolve));

const page = readFileSync(path.join(root, "demos", "web", "index.html"));
const web = createServer((req, res) => {
  if (req.method !== "GET" || !["/", "/index.html"].includes(new URL(req.url, "http://127.0.0.1").pathname)) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(page);
});
await new Promise((resolve, reject) => web.once("error", reject).listen(WEB_PORT, "127.0.0.1", resolve));

const dev = spawn(process.execPath, [wrangler, "dev", "--local", "--config", configPath, "--persist-to", persist, "--ip", "127.0.0.1", "--port", String(RELAY_PORT), "--test-scheduled"], { stdio: "inherit" });
const stop = () => { dev.kill("SIGTERM"); stub.close(); web.close(); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
dev.on("exit", (code) => { stub.close(); web.close(); process.exitCode = code ?? 0; });

if (process.argv.includes("--seed")) await seed();

console.log(`
Demo page:      http://127.0.0.1:${WEB_PORT}/
Relay:          http://127.0.0.1:${RELAY_PORT}/v1/health
Inbox page:     http://127.0.0.1:${RELAY_PORT}/inbox?product=demo#feedback_token=${MAINTAINER}
                (the token is checked against the local GitHub stand-in, which answers only to it)
Run the sweep:  curl "http://127.0.0.1:${RELAY_PORT}/__scheduled?cron=17+4+*+*+*"
Local state:    ${persist}
`);

/**
 * Files fixtures/report-multi.json to the demo product: three drawn screens with the
 * fixture's comments and routes, so /inbox and, once accepted, /review show the strip.
 */
async function seed() {
  const relay = `http://127.0.0.1:${RELAY_PORT}`;
  for (let i = 0; ; i++) {
    if (await fetch(`${relay}/v1/health`).then((r) => r.ok, () => false)) break;
    if (i > 120) throw new Error("The relay didn't start.");
    await new Promise((r) => setTimeout(r, 500));
  }
  const fixture = JSON.parse(readFileSync(path.join(root, "fixtures", "report-multi.json"), "utf8"));
  const values = { product: "demo", message: fixture.message, meta: JSON.stringify(fixture.meta), review: "1", pins: JSON.stringify(fixture.pins), shots: JSON.stringify(fixture.shots) };
  const form = new FormData();
  let index = 0;
  for (const field of fixture.expect.fields) {
    if (field !== "image") form.append(field, values[field]);
    else form.append("image", new File([screen(index)], `screen-${index++}.png`, { type: "image/png" }));
  }
  const res = await fetch(`${relay}/v1/reports`, { method: "POST", body: form, headers: { Origin: `http://127.0.0.1:${WEB_PORT}` } });
  const receipt = await res.json();
  if (!res.ok) throw new Error(`Seeding failed: ${res.status} ${JSON.stringify(receipt)}`);
  console.log(`Seeded report ${receipt.number} with ${index} screenshots: ${relay}/inbox?product=demo#entry=${receipt.entry}`);
  console.log(`Accept it, then open ${relay}/review?product=demo&issue=<issue number>#feedback_token=${MAINTAINER}`);
}

/** A 390 × 844 drawing of a phone screen, different for each index, as a PNG. */
function screen(index) {
  const width = 390, height = 844;
  const accents = [[41, 63, 166], [22, 128, 96], [176, 74, 40]];
  const [ar, ag, ab] = accents[index % accents.length];
  const pixels = Buffer.alloc(width * height * 3, 0xf4);
  const fill = (x, y, w, h, [r, g, b]) => {
    for (let row = y; row < Math.min(y + h, height); row++) for (let col = x; col < Math.min(x + w, width); col++) pixels.set([r, g, b], (row * width + col) * 3);
  };
  fill(0, 0, width, 120, [ar, ag, ab]);
  fill(24, 64, 160 + index * 30, 22, [255, 255, 255]);
  for (let row = 0; row < 6; row++) {
    const y = 150 + row * 105;
    fill(16, y, width - 32, 88, [255, 255, 255]);
    fill(32, y + 20, 48, 48, [ar, ag, ab].map((c) => Math.min(255, c + 90)));
    fill(96, y + 24, 180 - ((row + index) % 3) * 40, 14, [60, 66, 80]);
    fill(96, y + 50, 120, 10, [170, 176, 188]);
    if (index === 2) fill(width - 84, y + 30, 44, 26, row % 2 ? [200, 204, 212] : [ar, ag, ab]);
  }
  fill(0, height - 70, width, 70, [255, 255, 255]);
  for (let tab = 0; tab < 4; tab++) fill(36 + tab * 92, height - 50, 30, 30, tab === index ? [ar, ag, ab] : [190, 194, 204]);
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let row = 0; row < height; row++) pixels.copy(raw, row * (width * 3 + 1) + 1, row * width * 3, (row + 1) * width * 3);
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
