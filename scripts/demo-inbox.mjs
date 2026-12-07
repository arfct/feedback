// The inbox destination end to end on one machine, for trying it and taking
// screenshots. Local only: Miniflare D1 and R2, a loopback stand-in for GitHub's
// API, and a static server for demos/web. Nothing here deploys or touches a
// remote Cloudflare resource.
//
//   npm run demo:inbox
//
// It writes a dev Wrangler config under .wrangler/demo-inbox/ (gitignored) that adds
// product `demo` (repo arfct/feedback, destination inbox) to the checked-in PRODUCTS
// and sets DEV_GITHUB_STUB. The production wrangler.jsonc is not changed. Because the
// config lives in its own directory, Wrangler reads no .dev.vars and no real secrets.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unstable_readConfig as readConfig } from "wrangler";

const root = fileURLToPath(new URL("..", import.meta.url));
const RELAY_PORT = 8787;
const STUB_PORT = 8786;
const WEB_PORT = 5173;
const REPO = "arfct/feedback";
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
    PRODUCTS: { ...products, demo: { repo: REPO, origins: ["http://127.0.0.1:*", "http://localhost:*"], destination: "inbox" } },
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
// check, acceptance and Add to issue. Issues live in memory.
const issues = [];
const comments = new Map();
const send = (res, status, body) => res.writeHead(status, { "Content-Type": "application/json" }).end(body === undefined ? "" : JSON.stringify(body));
const stub = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${STUB_PORT}`);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const authorized = req.headers.authorization === `Bearer ${MAINTAINER}` || req.headers.authorization === `token ${MAINTAINER}`;
  console.log(`[github stub] ${req.method} ${url.pathname}`);
  if (!authorized) return send(res, 401, { message: "Bad credentials" });
  const issuesPath = `/repos/${REPO}/issues`;
  if (req.method === "GET" && url.pathname === "/user") return send(res, 200, { login: MAINTAINER });
  if (req.method === "GET" && url.pathname === `/repos/${REPO}`) return send(res, 200, { id: 1, full_name: REPO, default_branch: "main", permissions: { push: true, pull: true } });
  if (req.method === "POST" && url.pathname === `/repos/${REPO}/labels`) return send(res, 201, {});
  if (req.method === "POST" && url.pathname === "/user-attachments/assets") return send(res, 201, { url: `https://github.com/user-attachments/assets/${crypto.randomUUID()}` });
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

console.log(`
Demo page:      http://127.0.0.1:${WEB_PORT}/
Relay:          http://127.0.0.1:${RELAY_PORT}/v1/health
Inbox page:     http://127.0.0.1:${RELAY_PORT}/inbox?product=demo#feedback_token=${MAINTAINER}
                (the token is checked against the local GitHub stand-in, which answers only to it)
Run the sweep:  curl "http://127.0.0.1:${RELAY_PORT}/__scheduled?cron=17+4+*+*+*"
Local state:    ${persist}
`);
