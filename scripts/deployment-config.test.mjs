import assert from "node:assert/strict";
import path from "node:path";
import { tmpdir } from "node:os";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { unstable_readConfig as readConfig } from "wrangler";
import { healthEndpoint, selectConfig } from "./deployment-config.mjs";
import { generateConfig } from "./generate-config.mjs";

const manifest = JSON.parse(readFileSync(new URL("../deploy/example.json", import.meta.url), "utf8"));
const templatePath = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
const targetPath = path.join(tmpdir(), "relay-deployment", "wrangler.json");

test("deploy, dev and health share config precedence and retain Wrangler options", () => {
  assert.throws(() => selectConfig([], ""), /Name the deployment/);
  assert.deepEqual(selectConfig([], "", "wrangler.jsonc"), { config: "wrangler.jsonc", forwarded: [] });
  assert.deepEqual(selectConfig(["--dry-run"], "tenant.json"), { config: "tenant.json", forwarded: ["--dry-run"] });
  for (const option of [["--config", "override.json"], ["--config=override.json"], ["-c", "override.json"]]) {
    assert.deepEqual(selectConfig(["--local", ...option, "--port", "8788"], "tenant.json"), {
      config: "override.json", forwarded: ["--local", "--port", "8788"],
    });
  }
  assert.throws(() => selectConfig(["--config", "--dry-run"]), /path after/);
  assert.throws(() => selectConfig(["--config="]), /path after/);
  assert.throws(() => selectConfig(["-c", "a.json", "--config=b.json"]), /exactly one/);
});

test("manifest keeps release bindings and file paths while using only its own deployment settings", () => {
  const template = readConfig({ config: templatePath });
  const output = generateConfig(manifest, targetPath);
  assert.equal(path.resolve(path.dirname(targetPath), output.main), template.main);
  for (const key of ["compatibility_date", "compatibility_flags", "durable_objects", "migrations", "version_metadata"]) {
    assert.deepEqual(output[key], template[key]);
  }
  assert.deepEqual(output.triggers, template.triggers);
  assert.deepEqual(output.r2_buckets, [{ binding: "CAPTURES", bucket_name: "revision-captures" }]);
  assert.equal(output.d1_databases[0].binding, "DB");
  assert.equal(output.d1_databases[0].database_name, "revision");
  assert.equal(output.d1_databases[0].database_id, undefined);
  assert.equal(path.resolve(path.dirname(targetPath), output.d1_databases[0].migrations_dir), path.resolve(path.dirname(templatePath), "migrations"));
  const withId = generateConfig({ ...manifest, d1DatabaseId: "00000000-0000-4000-8000-000000000000" }, targetPath);
  assert.equal(withId.d1_databases[0].database_id, "00000000-0000-4000-8000-000000000000");
  assert.throws(() => generateConfig({ ...manifest, d1DatabaseId: "feedback" }, targetPath), /d1DatabaseId/);
  assert.deepEqual(output.vars, { PUBLIC_ORIGIN: `https://${manifest.hostname}`, ...manifest.vars });
  assert.equal(output.name, manifest.worker);
  assert.equal(output.workers_dev, false);
  assert.equal(output.preview_urls, false);
  assert.deepEqual(output.routes, [{ pattern: manifest.hostname, custom_domain: true }]);
  assert.equal(healthEndpoint(output).href, `https://${manifest.hostname}/v1/health`);
});

test("health honors a canonical public origin and fails if neither domain nor origin is configured", () => {
  assert.equal(healthEndpoint({ routes: [{ pattern: "fallback.example.com", custom_domain: true }],
    vars: { PUBLIC_ORIGIN: "http://localhost:8787" } }).href, "http://localhost:8787/v1/health");
  assert.throws(() => healthEndpoint({ routes: ["app.example.com/*"] }), /custom domain or PUBLIC_ORIGIN/);
});

test("generator rejects malformed deployments and credentials in public vars", () => {
  assert.throws(() => generateConfig({ ...manifest, worker: "" }, targetPath), /Worker name/);
  assert.throws(() => generateConfig({ ...manifest, hostname: "https://review.example.com" }, targetPath), /hostname/);
  assert.throws(() => generateConfig({ ...manifest, vars: { PRODUCTS: {} } }, targetPath), /registered products/);
  assert.throws(() => generateConfig({ ...manifest, vars: { PRODUCTS: { web: { repo: "bad", origins: [] } } } }, targetPath), /browser origins/);
  for (const key of ["GITHUB_OAUTH_CLIENT_SECRET", "FEEDBACK_GITHUB_TOKEN"]) {
    assert.throws(() => generateConfig({ ...manifest, vars: { ...manifest.vars, [key]: "secret" } }, targetPath), /Worker secrets/);
  }
});

test("generator checks destinations, and that a product without a repo has somewhere to send reports", () => {
  const make = (product, ORG_DEFAULTS) => () => generateConfig({ ...manifest, vars: { ...manifest.vars, PRODUCTS: { web: { origins: ["https://app.example.com"], ...product } }, ...(ORG_DEFAULTS && { ORG_DEFAULTS }) } }, targetPath);
  const discord = { adapter: "discord", secret: "FEEDBACK_DISCORD" };
  assert.doesNotThrow(make({ org: "acme", destinations: [discord] }));
  assert.doesNotThrow(make({ org: "acme" }, { acme: { destinations: [discord] } }));
  assert.doesNotThrow(make({ repo: "acme/web", destinations: [{ adapter: "github", audience: "developer" }, { ...discord, audience: "user" }] }));
  assert.throws(make({ org: "acme" }), /GitHub repo/);
  assert.throws(make({ org: "acme", destinations: [{ adapter: "github" }] }), /GitHub repo/);
  assert.throws(make({ repo: "acme/web", destinations: [{ adapter: "email" }] }), /Unknown destination/);
  assert.throws(make({ repo: "acme/web", destinations: [{ ...discord, audience: "user" }] }), /developer audience/);
  assert.throws(make({ repo: "acme/web", destinations: [{ adapter: "discord", url: "https://discord.com/api/webhooks/1/x" }] }), /Worker secret/);
  assert.throws(make({ repo: "acme/web", destinations: [{ adapter: "agent", url: "http://agent.example" , secret: "S" }] }), /https url/);
});
