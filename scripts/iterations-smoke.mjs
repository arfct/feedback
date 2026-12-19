// The iterations loop end to end against a local relay (Miniflare D1, no deploy):
// register iterations A and B with a secret key, file two reports against A, register B
// with one of them in `fixes`, then print compare?from=A&to=B, the reports' status by
// status token, and the effect of a "works" and a "broken" verdict.
//
//   node scripts/iterations-smoke.mjs prepare [--port 8787]
//       writes .wrangler/iterations-smoke/wrangler.json (gitignored), applies the D1
//       migrations and stores a secret key for product menagerie, then prints the
//       wrangler dev command to start in another terminal.
//   node scripts/iterations-smoke.mjs run [--port 8787]
//       runs the loop against that relay and exits 1 if any check fails.
//
// The config sets no GitHub token, so the relay makes no GitHub call. Reports are filed
// with POST /v2/reports when the relay has it; a relay without it (this branch before
// submission-api-v2 lands its handler) gets them inserted into D1 directly, with the
// columns src/store.ts putReport writes.
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unstable_readConfig as readConfig } from "wrangler";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const mode = args[0];
const portAt = args.indexOf("--port");
const PORT = portAt >= 0 ? Number(args[portAt + 1]) : 8787;
const RELAY = `http://127.0.0.1:${PORT}`;
const PRODUCT = "menagerie";
const dir = path.join(root, ".wrangler", "iterations-smoke");
const configPath = path.join(dir, "wrangler.json");
const persist = path.join(dir, "state");
const keyFile = path.join(dir, "secret-key");

const require = createRequire(import.meta.url);
const wranglerPackage = require("wrangler/package.json");
const wrangler = path.resolve(path.dirname(require.resolve("wrangler/package.json")), wranglerPackage.bin.wrangler);
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const sql = (value) => (value === null ? "NULL" : typeof value === "number" ? String(value) : `'${String(value).replaceAll("'", "''")}'`);

function d1(command) {
  const result = spawnSync(process.execPath, [wrangler, "d1", "execute", "DB", "--local", "--config", configPath, "--persist-to", persist, "--command", command], { encoding: "utf8", env: { ...process.env, CI: "1" } });
  if (result.status !== 0) throw new Error(`d1 execute failed: ${result.stderr || result.stdout}`);
}

if (mode === "prepare") {
  mkdirSync(dir, { recursive: true });
  const template = readConfig({ config: path.join(root, "wrangler.jsonc") });
  const config = {
    name: "feedback-iterations-smoke",
    main: path.relative(dir, template.main),
    compatibility_date: template.compatibility_date,
    compatibility_flags: template.compatibility_flags,
    durable_objects: template.durable_objects,
    migrations: template.migrations,
    d1_databases: template.d1_databases.map((db) => ({ ...db, migrations_dir: path.relative(dir, path.join(root, "migrations")) })),
    r2_buckets: template.r2_buckets,
    vars: { ...template.vars, PUBLIC_ORIGIN: RELAY, GITHUB_OAUTH_CLIENT_ID: "smoke", GITHUB_OAUTH_CLIENT_SECRET: "smoke", FEEDBACK_GITHUB_TOKEN: "" },
  };
  writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
  const migrate = spawnSync(process.execPath, [wrangler, "d1", "migrations", "apply", "DB", "--local", "--config", configPath, "--persist-to", persist], { stdio: "inherit", env: { ...process.env, CI: "1" } });
  if (migrate.status !== 0) process.exit(migrate.status ?? 1);
  // A secret key as POST /v2/keys would store it: only its SHA-256.
  const secret = `fbk_sec_smoke${randomUUID().replaceAll("-", "")}`;
  d1(`INSERT INTO keys (id, owner, product, kind, hash, created_by, created_at) VALUES (${sql(`key_smoke${Date.now()}`)}, 'arfct', ${sql(PRODUCT)}, 'sec', ${sql(sha256(secret))}, 'iterations-smoke', ${Date.now()})`);
  writeFileSync(keyFile, secret + "\n");
  console.log(`Prepared ${configPath}.\nStart the relay:\n  node ${path.relative(process.cwd(), wrangler)} dev --local --config ${path.relative(process.cwd(), configPath)} --persist-to ${path.relative(process.cwd(), persist)} --ip 127.0.0.1 --port ${PORT}\nThen: node scripts/iterations-smoke.mjs run --port ${PORT}`);
} else if (mode === "run") {
  if (!existsSync(keyFile)) throw new Error("Run `node scripts/iterations-smoke.mjs prepare` first.");
  await run(readFileSync(keyFile, "utf8").trim());
} else {
  console.error("Usage: node scripts/iterations-smoke.mjs prepare|run [--port N]");
  process.exit(2);
}

async function call(method, pathname, body, headers = {}) {
  const res = await fetch(`${RELAY}${pathname}`, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json };
}

/** One report against `iteration`: through POST /v2/reports if the relay has it, else into D1. */
async function file(iteration, message) {
  const id = randomUUID();
  const envelope = { schema: "feedback.report/2", id, product: PRODUCT, createdAt: new Date().toISOString(), kind: "bug", message, client: { name: "iterations-smoke", version: "1", kind: "api" }, context: { app: { iteration } } };
  const posted = await call("POST", "/v2/reports", envelope, { Origin: "http://localhost:5173" });
  if (posted.status === 201 && typeof posted.json.statusUrl === "string") {
    return { id, token: new URL(posted.json.statusUrl).hash.slice(1), via: "POST /v2/reports" };
  }
  if (posted.status !== 404) throw new Error(`POST /v2/reports answered ${posted.status}: ${JSON.stringify(posted.json)}`);
  const token = `st_${randomUUID().replaceAll("-", "")}`;
  const now = Date.now();
  d1(`INSERT INTO counters (product, next_seq) VALUES (${sql(PRODUCT)}, 2) ON CONFLICT (product) DO UPDATE SET next_seq = next_seq + 1;
      INSERT INTO reports (id, owner, product, number, status, kind, title, envelope, content_hash, reporter_login, status_token_hash, iteration, created_at, updated_at)
      VALUES (${sql(id)}, 'arfct', ${sql(PRODUCT)}, (SELECT next_seq - 1 FROM counters WHERE product = ${sql(PRODUCT)}), 'new', 'bug', ${sql(message)}, ${sql(JSON.stringify(envelope))}, ${sql(sha256(JSON.stringify(envelope)))}, NULL, ${sql(sha256(token))}, ${sql(iteration)}, ${now}, ${now});`);
  return { id, token, via: "D1 insert (no POST /v2/reports on this relay)" };
}

async function run(secret) {
  const key = { "X-Feedback-Key": secret };
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const A = `${stamp}.A`;
  const B = `${stamp}.B`;
  let failed = 0;
  const check = (label, pass, detail = "") => {
    console.log(`${pass ? "PASS" : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`);
    if (!pass) failed += 1;
  };

  const a = await call("POST", "/v2/iterations", { product: PRODUCT, name: A, sha: "a1a1a1a", channel: "preview" }, key);
  check(`register ${A}`, a.status === 201, `${a.status}`);
  const one = await file(A, "The Save button stays disabled after I fix the name field.");
  const two = await file(A, "The sort menu does not open.");
  console.log(`filed ${one.id} and ${two.id} against ${A} via ${one.via}`);

  const b = await call("POST", "/v2/iterations", { product: PRODUCT, name: B, sha: "b2b2b2b", channel: "preview", previewUrl: "https://preview.menagerie.example.test/b", fixes: [one.id] }, key);
  check(`register ${B} with fixes [${one.id}]`, b.status === 201 && b.json.fixed?.length === 1 && b.json.fixed[0] === one.id, JSON.stringify(b.json));

  const cmp = await call("GET", `/v2/iterations/compare?product=${PRODUCT}&from=${A}&to=${B}`, null, key);
  console.log(`GET /v2/iterations/compare?product=${PRODUCT}&from=${A}&to=${B} -> ${cmp.status}`);
  console.log(JSON.stringify(cmp.json, null, 2));
  check("compare: exactly one fixed", cmp.json.fixed?.length === 1 && cmp.json.fixed[0].id === one.id);
  check("compare: exactly one open", cmp.json.open?.length === 1 && cmp.json.open[0].id === two.id);

  const st = await call("GET", `/v2/reports/status?ids=${one.id},${two.id}`, null, { "X-Feedback-Status-Tokens": `${one.token},${two.token}` });
  console.log(`GET /v2/reports/status -> ${st.status} ${JSON.stringify(st.json)}`);
  const fixedStatus = st.json.reports?.find((r) => r.id === one.id);
  check(`status of the fixed report shows fixed_in ${B}`, fixedStatus?.status === "fixed" && fixedStatus.fixed_in === B, JSON.stringify(fixedStatus));

  const works = await call("POST", `/v2/reports/${one.id}/events`, { type: "verdict", verdict: "works" }, { "X-Feedback-Status-Token": one.token });
  console.log(`verdict works on ${one.id} -> ${works.status} ${JSON.stringify(works.json)}`);
  check("verdict works moves it to verified", works.status === 201 && works.json.status === "verified");

  // "Still broken" on the report B did not fix: it stays in triage, with the note in the thread.
  const note = "Still does not open on the second click.";
  const broken = await call("POST", `/v2/reports/${two.id}/events`, { type: "verdict", verdict: "broken", note }, { "X-Feedback-Status-Token": two.token });
  console.log(`verdict broken on ${two.id} -> ${broken.status} ${JSON.stringify(broken.json)}`);
  check("verdict broken leaves it triaged", broken.status === 201 && broken.json.status === "triaged");
  const thread = await threadOf(two.id);
  console.log(`thread of ${two.id}: ${JSON.stringify(thread)}`);
  check("the note is in the thread", thread.some((e) => e.type === "verdict" && e.body.note === note) && thread.some((e) => e.type === "status" && e.body.to === "triaged" && e.body.note === note));

  const after = await call("GET", `/v2/reports/status?ids=${one.id},${two.id}`, null, { "X-Feedback-Status-Tokens": `${one.token},${two.token}` });
  console.log(`GET /v2/reports/status -> ${after.status} ${JSON.stringify(after.json)}`);
  console.log(failed ? `${failed} check(s) failed` : "all checks passed");
  process.exitCode = failed ? 1 : 0;
}

/** The thread as stored, read from local D1 (GET /v2/reports/<id> needs push access through GitHub). */
function threadOf(id) {
  const result = spawnSync(process.execPath, [wrangler, "d1", "execute", "DB", "--local", "--config", configPath, "--persist-to", persist, "--json", "--command", `SELECT type, actor_kind, body FROM report_events WHERE report_id = ${sql(id)} ORDER BY id`], { encoding: "utf8", env: { ...process.env, CI: "1" } });
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout)[0].results.map((r) => ({ type: r.type, actor: r.actor_kind, body: JSON.parse(r.body) }));
}
