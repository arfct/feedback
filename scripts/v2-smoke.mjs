// Posts fixtures/v2/report-minimal.json (as product menagerie, from an allowed local
// origin) to a running relay twice, prints both receipts, then counts the report rows in
// the local D1 with Wrangler. Usage, with `wrangler dev --port 8801` running in this checkout:
//   node scripts/v2-smoke.mjs [relay origin, default http://127.0.0.1:8801]
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const relay = process.argv[2] ?? "http://127.0.0.1:8801";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const fixture = JSON.parse(readFileSync(path.join(root, "fixtures/v2/report-minimal.json"), "utf8"));
const envelope = { ...fixture, id: crypto.randomUUID(), product: "menagerie", createdAt: new Date().toISOString(), client: { name: "v2-smoke", version: "1", kind: "widget" } };

async function send() {
  const res = await fetch(`${relay}/v2/reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:8801" },
    body: JSON.stringify(envelope),
  });
  const receipt = await res.json();
  // The status token rides in the URL fragment; it is a credential, so it is not printed.
  if (receipt.statusUrl) receipt.statusUrl = receipt.statusUrl.replace(/#.*$/, "#<status token>");
  console.log(`POST /v2/reports ${res.status}`, JSON.stringify(receipt));
  return receipt;
}

const first = await send();
await send();

const require = createRequire(import.meta.url);
const manifest = require("wrangler/package.json");
const wrangler = path.resolve(path.dirname(require.resolve("wrangler/package.json")), manifest.bin.wrangler);
const query = spawnSync(process.execPath, [wrangler, "d1", "execute", "DB", "--local", "--json", "--config", path.join(root, "wrangler.jsonc"),
  "--command", `SELECT (SELECT COUNT(*) FROM reports WHERE id = '${envelope.id}') AS this_report, (SELECT COUNT(*) FROM reports) AS all_reports, (SELECT COUNT(*) FROM deliveries WHERE report_id = '${envelope.id}') AS deliveries`],
{ cwd: root, encoding: "utf8", env: { ...process.env, CI: "1" } });
if (query.status !== 0) {
  console.error(query.stderr);
  process.exit(1);
}
const [{ results: [counts] }] = JSON.parse(query.stdout);
console.log(`rows for ${first.id}:`, JSON.stringify(counts));
process.exitCode = counts.this_report === 1 ? 0 : 1;
