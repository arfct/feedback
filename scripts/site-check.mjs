// Checks the site in site/ as a running relay serves it.
//   npm run dev -- --port 8804       # in one terminal
//   node scripts/site-check.mjs [http://127.0.0.1:8804]
// Exits 1 on the first group of failures. No dependencies.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = (process.argv[2] ?? "http://127.0.0.1:8804").replace(/\/$/, "");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PATHS = ["/", "/setup", "/docs", "/agents", "/download", "/privacy", "/support", "/llms.txt"];
const SUPPORT_ADDRESS = "support@artifact.com";
const failures = [];
let passed = 0;
const check = (ok, what) => { if (ok) passed++; else failures.push(what); };
const get = (p, init) => fetch(base + p, { headers: { Accept: "text/html" }, redirect: "manual", ...init });
const attrs = (html, tag, attr) => [...html.matchAll(new RegExp(`<${tag}\\b[^>]*\\s${attr}="([^"]*)"`, "g"))].map((m) => m[1]);

const pages = new Map();
for (const p of PATHS) {
  const res = await get(p);
  check(res.status === 200, `${p} returned ${res.status}, expected 200`);
  pages.set(p, await res.text());
}

// Internal links, with fragments checked against the target page's ids.
const linked = new Map();
for (const [p, html] of pages) {
  if (p === "/llms.txt") {
    for (const m of html.matchAll(/\]\(https:\/\/feedback\.artifact\.com(\/[^)#]*)/g)) linked.set(m[1], p);
    continue;
  }
  for (const href of [...attrs(html, "a", "href"), ...attrs(html, "link", "href"), ...attrs(html, "img", "src"), ...attrs(html, "script", "src")]) {
    if (!href.startsWith("/") && !href.startsWith("#")) continue;
    const url = new URL(href, base + p);
    linked.set(url.pathname + url.hash, p);
  }
}
for (const [target, from] of linked) {
  const [pathname, fragment] = target.split("#");
  // /v2/schema/report.json is served by submission-api-v2, not this branch.
  if (pathname === "/v2/schema/report.json") continue;
  let html = pages.get(pathname);
  if (html === undefined) {
    const res = await get(pathname);
    check(res.status === 200, `${from} links to ${pathname}, which returned ${res.status}`);
    html = res.status === 200 && (res.headers.get("Content-Type") ?? "").includes("html") ? await res.text() : "";
    pages.set(pathname, html);
  }
  if (fragment && !fragment.includes("=")) check(html.includes(`id="${fragment}"`), `${from} links to ${target}, and ${pathname} has no id="${fragment}"`);
}

// No third-party scripts, styles, images, fonts or frames.
for (const [p, html] of pages) {
  for (const src of [...attrs(html, "script", "src"), ...attrs(html, "link", "href"), ...attrs(html, "img", "src"), ...attrs(html, "iframe", "src")])
    check(!/^(https?:)?\/\//.test(src), `${p} loads ${src} from another host`);
  check(!/<script\b(?![^>]*\bsrc=)/.test(html), `${p} has an inline script`);
}
for (const file of ["site.css", "site.js"]) {
  const text = await (await get("/" + file)).text();
  check(!/@import|url\(\s*["']?(https?:)?\/\//.test(text), `/${file} loads from another host`);
  if (file === "site.js") check(!/\bimport\s*\(?["']https?:/.test(text), "/site.js imports from another host");
}

// The pages the product rules require.
const privacy = pages.get("/privacy") ?? "";
check(/<h1[^>]*>Privacy policy<\/h1>/.test(privacy), '/privacy has no heading "Privacy policy"');
check(/Last updated: <time datetime="\d{4}-\d{2}-\d{2}">[A-Z][a-z]+ \d{1,2}, \d{4}<\/time>/.test(privacy), '/privacy has no "Last updated" date');
check((pages.get("/support") ?? "").includes(`mailto:${SUPPORT_ADDRESS}`), `/support does not name ${SUPPORT_ADDRESS}`);

// The relay's routes still answer first.
const health = await get("/v1/health");
check(health.status === 200 && (await health.json()).ok === true, "/v1/health did not answer { ok: true }");
check(((await get("/review")).headers.get("Content-Security-Policy") ?? "").includes("default-src 'none'"), "/review is not the relay's review page");
check((await get("/v1/nope")).headers.get("Content-Type")?.includes("json") === true, "an API miss is not JSON");
const status = await get("/r/6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03");
check(status.status === 200 && (await status.text()).includes('data-page="status"'), "/r/<id> is not the status page");
check((await get("/test/package.json")).status === 404, "/test/ is served");

// The recorded copies match their sources.
for (const [copy, source] of [["site/mock/schema.json", "schema/report.v2.schema.json"], ["site/mock/report-minimal.json", "fixtures/v2/report-minimal.json"]])
  check(readFileSync(path.join(root, copy), "utf8") === readFileSync(path.join(root, source), "utf8"), `${copy} differs from ${source}`);

// The brand: every page carries the name, loads the wordmark font from this host, and none says "Feedback" as the product's name.
for (const [p, html] of pages) {
  if (p === "/llms.txt" || !html.includes("<html")) continue;
  check(/<title>[^<]*Revision[^<]*<\/title>/.test(html), `${p} has no "Revision" in its title`);
  check(html.includes('aria-label="Revision"'), `${p} has no wordmark`);
  check(html.includes('<link rel="preload" href="/fonts/archivo-wdth.woff2"'), `${p} does not preload the wordmark font`);
  check(!html.includes("quantum.css"), `${p} still loads quantum.css`);
  check(!/Feedback is made by|: Feedback<\/title>/.test(html), `${p} still names the product Feedback`);
}
check((pages.get("/") ?? "").includes('<span class="vh">Revision</span>'), "the home wordmark has no text for assistive tech");
for (const file of ["/fonts/archivo-wdth.woff2", "/fonts/martian-mono.woff2", "/favicon.svg", "/icon-180.png"]) check((await get(file)).status === 200, `${file} is not served`);

// Copy rules: no em or en dashes on any page.
for (const [p, html] of pages) check(!/[\u2013\u2014]/.test(html), `${p} has an em or en dash`);

for (const f of failures) console.log("FAIL " + f);
console.log(`${failures.length ? "FAILED" : "PASS"}: ${passed} checks passed, ${failures.length} failed, ${pages.size} paths fetched from ${base}`);
process.exit(failures.length ? 1 : 0);
