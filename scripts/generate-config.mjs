import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unstable_readConfig as readConfig } from "wrangler";

const templatePath = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));

const ADAPTERS = ["github", "inbox", "webhook", "slack", "discord", "agent"];

/**
 * Ordered destinations (src/destinations). A chat adapter's incoming webhook URL is a
 * credential: name the Worker secret that holds it.
 */
function checkDestinations(list, id) {
  if (!Array.isArray(list) || !list.length) throw new Error(`destinations for '${id}' must be a non-empty list.`);
  for (const d of list) {
    if (!ADAPTERS.includes(d?.adapter)) throw new Error(`Unknown destination adapter for '${id}'.`);
    if (d.audience !== undefined && d.audience !== "developer" && d.audience !== "user") throw new Error(`A destination's audience for '${id}' is developer or user.`);
    if (d.secret !== undefined && !/^[A-Z][A-Z0-9_]{0,63}$/.test(d.secret)) throw new Error("A destination's secret is the name of a Worker secret.");
    if ((d.adapter === "webhook" || d.adapter === "agent") && (typeof d.url !== "string" || !d.url.startsWith("https://") || !d.secret)) throw new Error(`The ${d.adapter} destination for '${id}' needs an https url and a secret.`);
    if ((d.adapter === "slack" || d.adapter === "discord") && (d.url !== undefined || !d.secret)) throw new Error(`Put the ${d.adapter} webhook URL for '${id}' in a Worker secret and name it in secret.`);
    if (d.thread !== undefined && !/^\d{1,20}$/.test(d.thread)) throw new Error(`A Discord thread for '${id}' is its numeric ID, as a string.`);
  }
  for (const audience of ["developer", "user"])
    if (!list.some((d) => d.audience === undefined || d.audience === audience)) throw new Error(`No destination for '${id}' takes reports from the ${audience} audience.`);
}

export function generateConfig(manifest, outputPath) {
  const { worker, hostname, vars, d1DatabaseId } = manifest;
  if (typeof worker !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(worker) || worker.length > 63)
    throw new Error("Set worker to a lowercase Worker name of up to 63 characters.");
  const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (typeof hostname !== "string" || hostname.length > 253 || !hostname.includes(".") ||
      !hostname.split(".").every((label) => dnsLabel.test(label)))
    throw new Error("Set hostname to an exact lowercase DNS hostname.");
  if (!vars?.PRODUCTS || typeof vars.PRODUCTS !== "object" || Array.isArray(vars.PRODUCTS) || !Object.keys(vars.PRODUCTS).length)
    throw new Error("Set vars.PRODUCTS to the deployment's registered products.");
  for (const [id, product] of Object.entries(vars.PRODUCTS)) {
    if (product?.workspaceIteration !== undefined && (typeof product.workspaceIteration !== "string" || !/^[\w.-]{1,80}$/.test(product.workspaceIteration)))
      throw new Error("Use a short release ID for workspaceIteration.");
    if (product?.autoCreateIssues !== undefined && typeof product.autoCreateIssues !== "boolean") throw new Error("autoCreateIssues must be a boolean.");
    if (!id || !Array.isArray(product?.origins) || !product.origins.every(origin => typeof origin === "string" && /^https?:\/\//.test(origin)))
      throw new Error(`Configure browser origins for product '${id}'.`);
    if (product.org !== undefined && !/^[a-z\d][a-z\d-]{0,38}$/.test(product.org)) throw new Error(`org for '${id}' is a lowercase name of letters, digits and hyphens.`);
    if (product.destinations !== undefined) checkDestinations(product.destinations, id);
    // Without a repo nobody is a developer and nothing can be filed, so the list has to say where reports go.
    if (product.repo === undefined) {
      const list = product.destinations ?? vars.ORG_DEFAULTS?.[product.org]?.destinations;
      if (!product.org || !Array.isArray(list) || list.some((d) => d.adapter === "github" || d.adapter === "inbox"))
        throw new Error(`Configure a GitHub repo for product '${id}', or an org and destinations other than github and inbox.`);
    } else if (!/^[\w.-]+\/[\w.-]+$/.test(product.repo)) throw new Error(`Configure a GitHub repo (owner/name) and browser origins for product '${id}'.`);
  }
  for (const [owner, defaults] of Object.entries(vars.ORG_DEFAULTS ?? {}))
    if (defaults?.destinations !== undefined) checkDestinations(defaults.destinations, owner);
  if (d1DatabaseId !== undefined && (typeof d1DatabaseId !== "string" || !/^[0-9a-f-]{36}$/.test(d1DatabaseId)))
    throw new Error("Set d1DatabaseId to the ID `wrangler d1 create` printed, or leave it out.");
  if ("DEV_GITHUB_STUB" in vars) throw new Error("DEV_GITHUB_STUB is for `npm run demo:inbox` only.");
  if ("FEEDBACK_GITHUB_TOKEN" in vars || "GITHUB_OAUTH_CLIENT_SECRET" in vars || "INBOX_WEBHOOK" in vars)
    throw new Error("Supply GitHub credentials as Worker secrets.");
  const template = readConfig({ config: templatePath });
  const outputDir = path.dirname(path.resolve(outputPath));
  const relative = (file) => path.relative(outputDir, file).split(path.sep).join("/");
  const templateDir = path.dirname(templatePath);
  // The inbox destination's storage. Without d1DatabaseId, Wrangler provisions or asks on first deploy.
  const d1 = template.d1_databases.map((db) => ({
    ...db,
    ...(d1DatabaseId ? { database_id: d1DatabaseId } : {}),
    migrations_dir: relative(path.resolve(templateDir, db.migrations_dir ?? "migrations")),
  }));
  return {
    name: worker,
    main: path.relative(outputDir, template.main).split(path.sep).join("/"),
    compatibility_date: template.compatibility_date,
    compatibility_flags: template.compatibility_flags,
    routes: [{ pattern: hostname, custom_domain: true }],
    workers_dev: false,
    preview_urls: false,
    observability: template.observability,
    version_metadata: template.version_metadata,
    durable_objects: template.durable_objects,
    migrations: template.migrations,
    d1_databases: d1,
    r2_buckets: template.r2_buckets,
    triggers: template.triggers,
    // Links in issues, chats and Cron deliveries name this relay.
    vars: { PUBLIC_ORIGIN: `https://${hostname}`, ...vars },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [manifestPath, outputPath] = process.argv.slice(2);
  if (!manifestPath || !outputPath || process.argv.length !== 4)
    throw new Error("Usage: npm run config:generate -- <manifest.json | -> <output.json>");
  if (path.resolve(outputPath) === templatePath || path.resolve(outputPath) === path.resolve(manifestPath))
    throw new Error("Use a separate path for the generated Wrangler config.");
  const manifest = JSON.parse(readFileSync(manifestPath === "-" ? 0 : manifestPath, "utf8"));
  const config = generateConfig(manifest, outputPath);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(config, null, 2) + "\n");
  console.log(`Generated ${outputPath} for ${config.name} at ${config.routes[0].pattern}`);
}
