// Builds .build/beta/beta/ from site/ for the review copy at revision.fyi/beta
// (beta/wrangler.jsonc). The pages link from the root ("/docs", "/site.css"), so
// each root-absolute href, src and action gains the /beta prefix. site.js and
// site.css resolve their own paths relative to themselves and are copied as they are.

import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "/beta";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const from = path.join(root, "site");
const out = path.join(root, ".build", "beta");
const to = path.join(out, BASE.slice(1));
const SKIP = new Set(["test", "README.md"]);

/** Prefix root-absolute URLs in HTML attributes; "//host" and "/beta/..." are left alone. */
export function prefix(html, base = BASE) {
  return html.replace(/\b(href|src|action)="\/(?!\/)/g, (_, attr) => `${attr}="${base}/`);
}

async function htmlFiles(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await htmlFiles(file));
    else if (entry.name.endsWith(".html")) found.push(file);
  }
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await rm(out, { recursive: true, force: true });
  await mkdir(to, { recursive: true });
  await cp(from, to, { recursive: true, filter: (src) => !SKIP.has(path.relative(from, src).split(path.sep)[0]) });
  const pages = await htmlFiles(to);
  for (const file of pages) await writeFile(file, prefix(await readFile(file, "utf8")));
  console.log(`Built ${path.relative(root, to)}: ${pages.length} pages prefixed with ${BASE}.`);
}
