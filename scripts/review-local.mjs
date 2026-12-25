import { randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLocalWorkspace } from "./workspace-local.mjs";
import { parseArgs } from "node:util";

const generated = new URL("../src/generated/", import.meta.url);
const imageLimit = 10 * 1024 * 1024;
const author = "Local reviewer";

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function text(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 5000) fail(400, "Write a message of 1 to 5000 characters.");
  return value.trim();
}

// A comment sits at a point or, with a size, on a region inside the screenshot.
function point(value) {
  if (![value?.x, value?.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) fail(400, "Choose a point on the screenshot.");
  const sized = value.w !== undefined || value.h !== undefined;
  if (sized && !([value.w, value.h].every((n) => Number.isFinite(n) && n > 0 && n <= 1) &&
    value.x + value.w <= 1 + 1e-9 && value.y + value.h <= 1 + 1e-9)) fail(400, "Choose a region inside the screenshot.");
  const region = sized ? { w: value.w, h: value.h } : {};
  return { id: randomUUID(), x: value.x, y: value.y, ...region, text: text(value.text), author, resolved: false, replies: [] };
}

function parseJSON(input) {
  try { return JSON.parse(input); } catch { fail(400, "Invalid JSON."); }
}

async function body(req, limit) {
  if (Number(req.headers["content-length"]) > limit) fail(413, "Request too large.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, "Request too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function reviewNumbers(root) {
  return (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && /^[1-9]\d*$/.test(entry.name))
    .map((entry) => Number(entry.name)).sort((a, b) => b - a);
}

async function newReview(req, root) {
  const type = req.headers["content-type"] ?? "";
  if (!type.startsWith("multipart/form-data;")) fail(415, "Send multipart/form-data.");
  const bytes = await body(req, imageLimit + 1024 * 1024);
  const form = await new Response(bytes, { headers: { "Content-Type": type } }).formData()
    .catch(() => fail(400, "Invalid multipart report."));
  const raw = form.get("message") ?? "";
  // A general message is optional when the report comments on the screenshot.
  const general = typeof raw === "string" ? raw.trim() : "";
  const image = form.get("image");
  let imageType = null;
  let data;
  if (image instanceof Blob && image.size) {
    if (image.size > imageLimit) fail(413, "Screenshots must be 10 MB or smaller.");
    data = Buffer.from(await image.arrayBuffer());
    if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) imageType = "image/png";
    else if (data[0] === 255 && data[1] === 216 && data[2] === 255) imageType = "image/jpeg";
    else fail(415, "Choose a PNG or JPEG screenshot.");
  }
  const values = parseJSON(form.get("pins") ?? "[]");
  if (!Array.isArray(values) || values.length > 20) fail(400, "Use up to 20 initial pins.");
  if (values.length && !imageType) fail(400, "Pins require a screenshot.");
  const pins = values.map(point);
  if (pins.reduce((sum, pin) => sum + pin.text.length, 0) > 3000) fail(400, "Initial pins exceed 3000 characters.");
  const message = (general || pins.length) ? general : text(raw);
  if (message.length > 5000) fail(400, "Write a message of 1 to 5000 characters.");
  const rawMeta = form.get("meta");
  const meta = typeof rawMeta === "string" && rawMeta.length <= 16000 ? parseJSON(rawMeta) : null;
  const product = form.get("product");
  const initial = { message, pins, comments: [], imageType,
    ...(meta && typeof meta === "object" && !Array.isArray(meta) ? { meta } : {}),
    ...(typeof product === "string" && product.length <= 200 ? { product } : {}),
  };
  // Publish the complete screenshot and its discussion atomically. A competing
  // server can take a number first; rename cannot replace a nonempty directory.
  const stage = await mkdtemp(path.join(root, ".new-"));
  try {
    if (data) await writeFile(path.join(stage, "image"), data, { mode: 0o600 });
    await writeFile(path.join(stage, "review.json"), JSON.stringify(initial), { mode: 0o600 });
    const numbers = await reviewNumbers(root);
    for (let number = (numbers[0] ?? 0) + 1; ; number++) {
      try {
        await rename(stage, path.join(root, String(number)));
        return { number, hasImage: Boolean(imageType) };
      } catch (e) {
        if (e.code !== "ENOTEMPTY" && e.code !== "EEXIST") throw e;
      }
    }
  } finally {
    await rm(stage, { force: true, recursive: true });
  }
}

function eventFrom(input) {
  switch (input?.kind) {
    case "pin": return { kind: "pin", point: point(input) };
    case "comment": return { kind: "comment", text: text(input.text) };
    case "reply": return { kind: "reply", pin: input.pin, text: text(input.text) };
    case "resolve":
    case "reopen": return { kind: input.kind, pin: input.pin };
    default: fail(400, "Unknown review action.");
  }
}

function applyEvent(review, event) {
  if (event.kind === "promotion-start") {
    review.claims[event.thread] = event.claim;
    return;
  }
  if (event.kind === "promotion-paused") {
    review.claims[event.thread].owner = null;
    return;
  }
  if (event.kind === "promoted") {
    review.promotions[event.thread] = event.destination;
    delete review.claims[event.thread];
    return;
  }
  const thread = event.kind === "comment" ? "general" : event.pin;
  if (thread && Object.hasOwn(review.promotions, thread)) fail(409, "Continue this discussion at " + review.promotions[thread].issue);
  if (thread && Object.hasOwn(review.claims, thread)) fail(409, "This thread is being transferred. Retry its GitHub promotion to continue.");
  if (event.kind === "pin" && !review.imageType) fail(400, "Pins require a screenshot.");
  if (event.kind === "pin") review.pins.push(event.point);
  else if (event.kind === "comment") review.comments.push({ text: event.text, author });
  else {
    const pin = review.pins.find((p) => p.id === event.pin);
    if (!pin) fail(404, "Pin not found.");
    if (event.kind === "reply") pin.replies.push({ text: event.text, author });
    else pin.resolved = event.kind === "resolve";
  }
}

async function readReview(dir) {
  const review = JSON.parse(await readFile(path.join(dir, "review.json"), "utf8"));
  review.promotions = Object.create(null);
  review.claims = Object.create(null);
  const events = (await readdir(dir)).filter((name) => /^\d+\.json$/.test(name))
    .sort((a, b) => parseInt(a) - parseInt(b));
  for (const name of events) applyEvent(review, JSON.parse(await readFile(path.join(dir, name), "utf8")));
  return { review, next: events.length + 1 };
}

// Each linked file is one committed change. Revalidate on a competing writer
// so replies and promotion snapshots have one order, including across servers.
async function append(dir, change) {
  for (;;) {
    const { review, next } = await readReview(dir);
    const event = change(review);
    if (!event) return review;
    applyEvent(review, event);
    const stage = path.join(dir, ".event-" + randomUUID());
    await writeFile(stage, JSON.stringify(event), { mode: 0o600, flag: "wx" });
    try {
      await link(stage, path.join(dir, next + ".json"));
      return review;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    } finally {
      await rm(stage, { force: true });
    }
  }
}

function processAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code !== "ESRCH"; }
}

function destination(saved, repo, product, origin) {
  if (saved.repo.toLowerCase() !== repo?.toLowerCase() || saved.product !== product || !saved.review) {
    return { ...saved, review: saved.issue };
  }
  const original = new URL(saved.review);
  if (original.pathname !== "/review") return { ...saved, review: saved.issue };
  const current = new URL(original.pathname + original.search + original.hash, origin);
  current.searchParams.set("cli", "1");
  return { ...saved, review: current.href };
}

async function promote(dir, thread, adapter, repo, product, origin) {
  const review = await append(dir, (review) => {
    if (review.promotions[thread]) return null;
    if (thread !== "general" && !review.pins.some(pin => pin.id === thread)) fail(404, "Pin not found.");
    const previous = review.claims[thread];
    if (previous && (previous.repo.toLowerCase() !== repo.toLowerCase() || previous.product !== product)) {
      fail(409, "Resume this promotion with --github " + previous.repo + " --product " + previous.product + ".");
    }
    if (processAlive(previous?.owner)) fail(409, "Another server is promoting this thread. Refresh to see the issue.");
    const claim = { key: previous?.key ?? randomUUID(), startedAt: previous?.startedAt ?? new Date().toISOString(), owner: process.pid, repo, product };
    return { kind: "promotion-start", thread, claim };
  });
  if (review.promotions[thread]) return review.promotions[thread];
  const pin = review.pins.find(pin => pin.id === thread);
  const key = review.claims[thread].key;
  try {
    const result = await adapter.promote({
      key, startedAt: review.claims[thread].startedAt, meta: review.meta, origin, message: review.message, type: review.imageType ?? undefined,
      image: review.imageType ? await readFile(path.join(dir, "image")) : undefined,
      pin, comments: pin ? [] : review.comments,
    });
    const target = { issue: result.issue, review: result.review, repo, product };
    await append(dir, () => ({ kind: "promoted", thread, destination: target }));
    return target;
  } catch (err) {
    // A remote write may have succeeded. A retry reuses the same key, original
    // destination and frozen input so the adapter can recover the existing issue.
    await append(dir, () => ({ kind: "promotion-paused", thread }));
    fail(err.status ?? 502, err.message || "GitHub promotion failed; retry the same thread.");
  }
}

const escapeHTML = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function landing(root, origin, resume) {
  const links = [];
  for (const id of await reviewNumbers(root)) {
    const { message, pins, imageType } = JSON.parse(await readFile(path.join(root, String(id), "review.json"), "utf8"));
    if (resume && imageType) return { redirect: "/review?local=" + id };
    const label = message || pins?.[0]?.text || "Review " + id;
    links.push(`<li><a href="/review?local=${id}">${escapeHTML(label.slice(0, 120))}</a></li>`);
  }

  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Pin reviews</title><style>
  :root{color-scheme:light dark;font:1rem/1.55 system-ui}body{max-width:46rem;margin:clamp(2rem,8vh,6rem) auto;padding:0 1.25rem}
  h1{font-size:2.2rem;letter-spacing:-.035em}h2{font-size:1.2rem;margin-top:2.5rem}.actions{display:flex;gap:.6rem;flex-wrap:wrap}
  button{font:inherit;padding:.55rem .9rem;border:1px solid GrayText;border-radius:.45rem;cursor:pointer}
  #start{background:CanvasText;color:Canvas}li{margin:.5rem 0}pre{overflow:auto}summary{cursor:pointer}
  </style><main><h1>Pin reviews</h1><p>Pick a spot on the page and leave a comment there.</p>
  <div class="actions"><button id="start">Pin this page</button><button id="choose">Review an image…</button><button id="classic">Try classic markup</button></div>
  <input id="file" type="file" accept="image/png,image/jpeg" hidden>
  <p id="error" role="alert" hidden></p>
  <h2>Saved reviews</h2>${links.length ? `<ul>${links.join("")}</ul>` : "<p>No saved reviews yet.</p>"}
  <details><summary>Review another local app</summary><p>Start the server with <code>--origin</code> followed by the app’s origin. Add the widget to that app and open it where you want to leave pins.</p>
  <pre><code>&lt;script type="module" src="${origin}/v1/feedback.js"&gt;&lt;/script&gt;
&lt;feedback-widget local relay="${origin}"&gt;&lt;/feedback-widget&gt;
&lt;button onclick="document.querySelector('feedback-widget').open()"&gt;Review this page&lt;/button&gt;</code></pre></details>
  <feedback-widget local></feedback-widget></main>
  <script type="module">
    import "/v1/feedback.js";
    const sheet = document.querySelector("feedback-widget");
    const file = document.querySelector("#file");
    const error = document.querySelector("#error");
    async function openReview(image, mode = "pins") {
      error.hidden = true;
      sheet.setAttribute("mode", mode);
      sheet.capture = image ? async () => image : null;
      try { await sheet.open(); }
      catch { error.textContent = "The review could not open. Try again or choose another image."; error.hidden = false; }
    }
    document.querySelector("#start").onclick = () => openReview(null);
    document.querySelector("#classic").onclick = () => openReview(null, "markup");
    document.querySelector("#choose").onclick = () => file.click();
    file.onchange = () => { const [image] = file.files; file.value = ""; if (image) openReview(image); };
    sheet.addEventListener("feedback-sent", ({detail}) => {
      const url = new URL(detail.review, location.href);
      if (url.origin === location.origin && url.pathname === "/review") location.assign(url);
    });
  </script></html>`;
  return { html };
}

function send(res, status, type, value) {
  res.writeHead(status, { "Content-Type": type });
  res.end(value);
}

function json(res, status, value) {
  send(res, status, "application/json; charset=utf-8", JSON.stringify(value));
}

export async function startLocal({ directory = ".feedback/reviews", port = 5184, origins = [], github, product = github?.split("/")[1] ?? "local", iteration = "current", adapter } = {}) {
  const root = path.resolve(directory);
  const githubRequest = github ? adapter ?? (await import("./github-local.mjs")).createGitHubLocal(github, product) : null;
  if (!/^[a-z0-9_.-]{1,128}$/i.test(iteration) || !/^[a-z0-9_.-]{1,128}$/i.test(product))
    throw new Error("Choose a product and iteration using letters, numbers, periods, underscores or hyphens.");
  const workspace = createLocalWorkspace({ directory: root, iteration, product, repository: github, publish: githubRequest?.publishWorkspace });
  const inFlight = new Map();
  const allowed = new Set(origins.map((value) => {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== value ||
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      throw new Error("--origin must be an exact loopback HTTP(S) origin, e.g. http://localhost:5173");
    }
    return value;
  }));
  await mkdir(root, { recursive: true, mode: 0o700 });
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    try {
      const host = req.headers.host;
      const port = server.address().port;
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) fail(403, "Use the loopback review address.");
      const origin = `http://${host}`;
      const url = new URL(req.url, origin);
      if (url.origin !== origin) fail(403, "Invalid request target.");
      const pathname = url.pathname;
      const originHeader = req.headers.origin;
      const workspaceRoute = pathname === "/v1/studio" || pathname.startsWith("/v1/studio/");
      const script = pathname === "/v1/embed.js" || pathname === "/v1/feedback.js" || pathname === "/v1/studio.js";
      const sheetRoute = script || workspaceRoute || pathname === "/v1/reports";
      if (originHeader && originHeader !== origin && !(sheetRoute && allowed.has(originHeader))) fail(403, "Origin is not allowed.");
      // Browsers send Origin with every POST, so a report without one comes from a
      // native app (apple/RevisionKit), which the Worker accepts the same way.
      const nativeReport = req.method === "POST" && pathname === "/v1/reports" && !originHeader;
      if ((req.method === "POST" || req.method === "PUT") && !originHeader && !nativeReport) fail(403, "An allowed Origin header is required.");
      if (!sheetRoute || (workspaceRoute && !originHeader)) res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      if (sheetRoute && originHeader) {
        res.setHeader("Access-Control-Allow-Origin", originHeader);
        res.setHeader("Vary", "Origin");
      }
      if (req.method === "OPTIONS" && sheetRoute && originHeader) {
        res.setHeader("Access-Control-Allow-Methods", workspaceRoute ? "GET, POST, PUT, OPTIONS" : "GET, POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", workspaceRoute ? "Content-Type, X-Feedback-Session" : "Content-Type");
        res.writeHead(204).end();
        return;
      }
      if (req.method === "GET" && (pathname === "/" || pathname === "/reviews")) {
        const page = await landing(root, origin, pathname === "/");
        if (page.redirect) return res.writeHead(302, { Location: page.redirect }).end();
        return send(res, 200, "text/html; charset=utf-8", page.html);
      }
      if (req.method === "GET" && pathname === "/review") return send(res, 200, "text/html; charset=utf-8", await readFile(new URL("review.html", generated)));
      if (req.method === "GET" && script) {
        const code = await readFile(new URL(pathname.slice(4), generated), "utf8");
        return send(res, 200, "text/javascript; charset=utf-8", code);
      }
      if (workspaceRoute) {
        const response = await workspace.route({ method: req.method, pathname, origin: originHeader ?? origin,
          requestedProduct: url.searchParams.get("product"), session: req.headers["x-feedback-session"],
          contentType: req.headers["content-type"]?.split(";")[0], readBody: limit => body(req, limit) });
        return send(res, response.status, response.headers.get("Content-Type"), Buffer.from(await response.arrayBuffer()));
      }
      if (req.method === "POST" && (pathname === "/new" || pathname === "/v1/reports")) {
        const { number, hasImage } = await newReview(req, root);
        const review = `${origin}/review?local=${number}`;
        if (pathname === "/new") { res.writeHead(303, { Location: review }).end(); return; }
        return json(res, 201, { number, issue: review, review, as: "local", screenshot: hasImage ? "local" : "none" });
      }
      const gitRead = req.method === "GET" && (pathname === "/v1/review" || pathname === "/v1/review/image");
      const gitWrite = req.method === "POST" && pathname === "/v1/review/events";
      if (gitRead || gitWrite) {
        if (!githubRequest) fail(404, "Restart with --github OWNER/REPO to open a GitHub review.");
        if (gitWrite && req.headers["content-type"]?.split(";")[0] !== "application/json") fail(415, "Send JSON.");
        const request = new Request(url, {
          method: req.method,
          ...(gitWrite ? { headers: { "Content-Type": "application/json" }, body: await body(req, 32 * 1024) } : {}),
        });
        const response = await githubRequest(request);
        // Only representation headers cross the adapter boundary.
        return send(res, response.status, response.headers.get("Content-Type") ?? "application/json", Buffer.from(await response.arrayBuffer()));
      }
      const match = /^\/local\/reviews\/([1-9]\d*)(?:\/(image|events|promote))?$/.exec(pathname);
      if (!match) fail(404, "Page not found.");
      const dir = path.join(root, match[1]);
      if (req.method === "GET" && match[2] === "image") {
        const { imageType } = JSON.parse(await readFile(path.join(dir, "review.json"), "utf8"));
        if (!imageType) fail(404, "This review has no screenshot.");
        return send(res, 200, imageType, await readFile(path.join(dir, "image")));
      }
      if (req.method === "GET" && !match[2]) {
        const { review } = await readReview(dir);
        const { claims, ...publicReview } = review;
        const promotions = Object.fromEntries(Object.entries(review.promotions).map(([thread, saved]) =>
          [thread, destination(saved, github, product, origin)]));
        return json(res, 200, { ...publicReview, promotions, pendingPromotions: Object.keys(claims), hasImage: Boolean(review.imageType), canPromote: Boolean(githubRequest) });
      }
      if (req.method === "POST" && (match[2] === "events" || match[2] === "promote")) {
        if (req.headers["content-type"]?.split(";")[0] !== "application/json") fail(415, "Send JSON.");
        const input = parseJSON((await body(req, 32 * 1024)).toString("utf8"));
        if (match[2] === "promote") {
          if (!githubRequest) fail(409, "Restart with --github OWNER/REPO to create a GitHub issue.");
          const thread = input?.pin;
          if (typeof thread !== "string" || !/^(?:general|[0-9a-f-]{36})$/.test(thread)) fail(400, "Choose a review thread.");
          const key = dir + "/" + thread;
          if (!inFlight.has(key)) {
            const task = promote(dir, thread, githubRequest, github, product, origin).finally(() => inFlight.delete(key));
            inFlight.set(key, task);
          }
          return json(res, 200, destination(await inFlight.get(key), github, product, origin));
        }
        const event = eventFrom(input);
        await append(dir, () => event);
        return json(res, 201, { saved: true });
      }
      fail(405, "Method not allowed.");
    } catch (e) {
      const status = e.status ?? (e.code === "ENOENT" ? 404 : 500);
      const message = e.status ? e.message : status === 404 ? "Review or resource not found." : "Local review storage is unavailable.";
      json(res, status, { message });
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  server.once("close", workspace.close);
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { values } = parseArgs({ options: {
    port: { type: "string", default: "5184" }, "data-dir": { type: "string", default: ".feedback/reviews" },
    origin: { type: "string", multiple: true, default: [] }, github: { type: "string" }, product: { type: "string" }, iteration: { type: "string" },
  } });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Choose a port between 1 and 65535.");
  if (values.github && !/^[\w.-]+\/[\w.-]+$/.test(values.github)) throw new Error("--github expects OWNER/REPO.");
  const server = await startLocal({ port, directory: values["data-dir"], origins: values.origin, github: values.github, product: values.product, iteration: values.iteration });
  console.log(`Local screenshot reviews: http://127.0.0.1:${server.address().port}/\nStorage: ${path.resolve(values["data-dir"])}`);
}
