// The site's one module: the wordmark on the home page, copy buttons, the schema
// table on /docs, the setup flow on /setup and the author's page at /r/<id>.
// No dependencies. Prose says revision, draft and author. Requests and fields keep
// the relay's names: report, iteration, reporter.
//
// With ?mock=1 every relay call is answered from a recorded file in /mock/
// (see mock/README.md), so the pages work before version 2 is deployed.

const page = document.body.dataset.page;
const params = new URLSearchParams(location.search);
const MOCK = params.has("mock") && params.get("mock") !== "0";
/** The site's root. Also right when the folder is served under a sub-path. */
const BASE = new URL(".", import.meta.url);
const RELAY = MOCK || !/^https?:$/.test(location.protocol) ? "https://feedback.artifact.com" : location.origin;

const $ = (id) => document.getElementById(id);
const show = (el, on = true) => { el.hidden = !on; };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.filter((c) => c != null && c !== false));
  return el;
}

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

/** Recorded responses by request, for ?mock=1. `state.sent` flips when the test report is posted. */
const mock = { sent: false };
function mockFile(method, path) {
  const p = path.split("?")[0];
  if (method === "POST" && p === "/v1/auth/device") return "auth-device.json";
  if (method === "POST" && p === "/v1/auth/device/poll") return "auth-device-poll.json";
  if (method === "GET" && p === "/v2/products") return "products.json";
  if (method === "POST" && p === "/v2/keys") return "key.json";
  if (method === "POST" && p === "/v2/reports") { mock.sent = true; return "receipt.json"; }
  if (method === "GET" && p === "/v2/reports") return mock.sent ? "reports.json" : "reports-empty.json";
  if (method === "GET" && p === "/v2/schema/report.json") return "schema.json";
  if (method === "GET" && /^\/v2\/reports\/[^/]+\.md$/.test(p)) return "report.md";
  if (method === "GET" && /^\/v2\/reports\/[^/]+$/.test(p)) return "report.json";
  if (method === "POST" && /^\/v2\/reports\/[^/]+\/events$/.test(p)) return "event.json";
  throw new ApiError(404, "not_recorded", `No recorded response for ${method} ${p}.`);
}

/** One relay call. Returns parsed JSON, or text for a .md path. */
async function api(method, path, { token, headers = {}, body } = {}) {
  const init = { method, headers: { ...headers } };
  let url = new URL(path.slice(1), BASE);
  if (MOCK) {
    url = new URL("mock/" + mockFile(method, path), BASE);
    init.method = "GET";
  } else {
    if (token) init.headers.Authorization = "token " + token;
    if (body !== undefined) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body); }
  }
  let res;
  try { res = await fetch(url, init); } catch { throw new ApiError(0, "network", "The relay did not answer."); }
  const text = await res.text();
  if (path.split("?")[0].endsWith(".md") && res.ok) return text;
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON: an HTML 404 from a host with no relay */ }
  if (!res.ok || data === null) throw new ApiError(res.status, data?.error ?? "not_available", data?.message ?? `The relay answered ${res.status} for ${path.split("?")[0]}.`);
  return data;
}

// Copy buttons: each copies the text of the code block it sits on.
document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-copy]");
  if (!button) return;
  const text = button.closest(".code")?.querySelector("pre")?.textContent ?? "";
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Select and copy";
  }
  setTimeout(() => { button.textContent = "Copy"; }, 1600);
});

// Keep ?mock=1 on links between pages of this site.
if (MOCK) {
  for (const a of document.querySelectorAll("a[href]")) {
    const url = new URL(a.href);
    if (url.origin !== location.origin || !/\/(setup|r\/[^/]*)$/.test(url.pathname) && url.pathname !== location.pathname) continue;
    url.searchParams.set("mock", "1");
    a.href = url.href;
  }
  const banner = $("mock-banner");
  if (banner) show(banner);
}


// ---------------------------------------------------------------- / (home)

// Pass on the hero wordmark. One number, the head position u in letters (0 is R, 7 is n),
// sets every letter's weight and the tick on the line under the word. Idle: u crosses the
// word once per 6 s cycle. Pointer or finger on the word: u follows it on a spring, and the
// pass picks up from there when it leaves. With reduced motion the word rests at full weight
// and only answers the pointer. Without script the CSS animation in site.css runs instead.
// For recording only, with ?rec in the address: ?t=seconds paints one frame and stops,
// ?cursor=x holds a pointer at client x, and window.__rev(t) steps the clock.
function hero() {
  const w = document.querySelector(".extrude .w"), line = document.querySelector(".path");
  if (!w || !line) return;
  const tick = line.querySelector(".tick");
  const REC = params.has("rec");
  let REST = 900, DIP = 600, WDTH = 122, PASS = true;
  const CYCLE = 6, LAG = 0.25, KLAG = 0.02, HALF = 2, SPRING = 9;
  const rows = [...w.querySelectorAll(".ly, .face, .top")].map((r) => ({ k: +r.style.getPropertyValue("--k") || 0, u: [...r.querySelectorAll("u")], last: [] }));
  const boxes = [...w.querySelectorAll(".face i")], N = boxes.length, END = N - 1 + HALF;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let cx = [], pitch = 1;
  const measure = () => {
    const o = line.getBoundingClientRect().left;
    cx = boxes.map((b) => { const r = b.getBoundingClientRect(); return r.left + r.width / 2 - o; });
    pitch = (cx[N - 1] - cx[0]) / (N - 1);
  };
  const xOf = (u) => {
    if (u <= 0) return cx[0] + u * pitch;
    if (u >= N - 1) return cx[N - 1] + (u - N + 1) * pitch;
    const i = Math.floor(u);
    return cx[i] + (u - i) * (cx[i + 1] - cx[i]);
  };
  const uOf = (x) => {
    if (x <= cx[0]) return (x - cx[0]) / pitch;
    if (x >= cx[N - 1]) return N - 1 + (x - cx[N - 1]) / pitch;
    let i = 0;
    while (x > cx[i + 1]) i++;
    return i + (x - cx[i]) / (cx[i + 1] - cx[i]);
  };
  const idle = (tau) => Math.min(-HALF + (((tau % CYCLE) + CYCLE) % CYCLE) / LAG, END);

  // T is the clock. tau is the idle clock, which runs at `rate` so the head can pick the pass back up from where the pointer left it.
  let T = 0, tau = 0, rate = 1, mode = "idle", u = -HALF, v = 0, a = 1, cu = 0, hist = [];
  const reset = (t) => {
    T = tau = t; rate = 1; mode = "idle"; v = 0; a = still.matches ? 0 : 1; hist = [];
    for (let s = 0.5; s >= 0; s -= 1 / 120) hist.push([t - s, idle(t - s), a]);
    u = idle(t);
  };
  const enter = (x) => {
    cu = Math.max(-0.5, Math.min(N - 0.5, uOf(x - line.getBoundingClientRect().left)));
    if (mode === "cursor") return;
    mode = "cursor";
    if (still.matches) { if (a < 0.02) { u = cu; v = 0; } return; }
    if (u <= -HALF || u >= END) { u = cu < (N - 1) / 2 ? -HALF : END; v = 0; } else v = rate / LAG;
  };
  const leave = () => {
    if (mode !== "cursor") return;
    mode = "idle"; tau = (u + HALF) * LAG; rate = Math.max(0, Math.min(1, v * LAG));
  };
  const step = (dt) => {
    T += dt;
    if (mode === "cursor") { v += (SPRING * SPRING * (cu - u) - 2 * SPRING * v) * dt; u += v * dt; }
    else if (!still.matches) { rate = rate > 0.999 ? 1 : rate + (1 - rate) * (1 - Math.exp(-dt / 0.2)); tau += dt * rate; u = idle(tau); v = rate / LAG; }
    if (still.matches) a += ((mode === "cursor" ? 1 : 0) - a) * (1 - Math.exp(-dt / 0.12)); else a = 1;
    hist.push([T, u, a]);
    while (hist.length > 2 && hist[1][0] < T - 0.5) hist.shift();
  };
  const at = (t) => {
    let i = hist.length - 1;
    while (i > 0 && hist[i - 1][0] >= t) i--;
    const B = hist[i], A = hist[i - 1] || B;
    const f = B[0] === A[0] ? 1 : Math.max(0, Math.min(1, (t - A[0]) / (B[0] - A[0])));
    return [A[1] + (B[1] - A[1]) * f, A[2] + (B[2] - A[2]) * f];
  };
  const paint = () => {
    for (const r of rows) {
      const [hu, ha] = at(T - r.k * KLAG);
      r.u.forEach((e, j) => {
        const d = Math.abs(hu - j), dip = d < HALF ? 0.5 * (1 + Math.cos(Math.PI * d / HALF)) : 0;
        const g = PASS ? (REST - (REST - DIP) * ha * dip).toFixed(1) : "";
        if (r.last[j] !== g) { r.last[j] = g; e.style.fontVariationSettings = g ? `"wght" ${g}, "wdth" ${WDTH}` : ""; }
      });
    }
    tick.style.transform = `translateX(${xOf(u).toFixed(2)}px)`;
    tick.style.opacity = still.matches ? Math.max(a, 0) : 1;
  };
  const advance = (to) => { while (T < to - 1e-9) step(Math.min(1 / 120, to - T)); };

  const near = (e) => {
    const r = w.getBoundingClientRect(), l = line.getBoundingClientRect();
    return e.clientX > r.left - 70 && e.clientX < r.right + 70 && e.clientY > r.top - 50 && e.clientY < l.bottom + 30;
  };
  let pressed = false;
  const point = (e) => { if (e.pointerType === "touch" && !pressed) return; if (near(e)) enter(e.clientX); else leave(); };
  addEventListener("pointermove", point);
  addEventListener("pointerdown", (e) => { if (e.pointerType === "touch") { pressed = true; point(e); } });
  for (const n of ["pointerup", "pointercancel"]) addEventListener(n, (e) => { if (e.pointerType === "touch") { pressed = false; leave(); } });
  document.documentElement.addEventListener("pointerleave", leave);
  addEventListener("resize", measure);
  // An earlier draft sets its own wordmark: its weights, or no pass at all. See drafts().
  addEventListener("revision:draft", (e) => {
    ({ rest: REST, dip: DIP, wdth: WDTH, pass: PASS } = e.detail);
    for (const r of rows) r.last = [];
    measure();
    if (hist.length) paint();
  });
  still.addEventListener("change", () => reset(T));

  let manual = false, lastT = null, running = false, then = 0;
  const frame = (now) => {
    if (manual || !running) return;
    advance(T + Math.min(0.1, (now - then) / 1000));
    then = now; paint(); requestAnimationFrame(frame);
  };
  const run = (on) => { if (on === running || manual) return; running = on; if (on) { then = performance.now(); requestAnimationFrame(frame); } };
  if (REC) {
    window.__revLoop = 2 * CYCLE;
    window.__rev = (t) => {
      manual = true;
      if (lastT === null || t < lastT) { measure(); reset(t); if (params.has("cursor")) { reset(0); enter(+params.get("cursor")); advance(t); } } else advance(t);
      lastT = t; paint();
    };
    window.__revHead = () => ({ u, x: xOf(u) + line.getBoundingClientRect().left, mode, weights: rows[rows.length - 2].last.map(Number) });
  }
  const start = () => {
    w.classList.add("live"); line.classList.add("live"); measure();
    if (REC && params.has("t")) return window.__rev(+params.get("t"));
    reset(performance.now() / 1000);
    if (REC && params.has("cursor")) enter(+params.get("cursor"));
    paint();
    // Run only while the word is on screen and the tab is visible.
    let seen = true;
    new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; run(seen && !document.hidden); }).observe(w);
    document.addEventListener("visibilitychange", () => run(seen && !document.hidden));
    run(true);
  };
  (document.fonts?.ready ?? Promise.resolve()).then(start);
}

// The home page keeps its 15 earlier drafts. Moving the pointer, or a pressed finger, along the
// hero word picks one by position: the left end is draft 1 and the right end is draft 16, the
// page as written. A draft is a data-draft attribute on <html> (styles: "Drafts" in site.css)
// and the copy below. On leaving, the page steps forward to draft 16 again. ?draft=n holds one.
function drafts() {
  const root = document.documentElement, w = document.querySelector(".extrude .w"), line = document.querySelector(".path");
  if (!w || !line) return;
  const FINAL = 16, STEP = 80;
  const q = (s) => document.querySelector(s);
  const slot = { tagline: q(".hero .tagline"), pos: q(".hero .pos"), what: q(".hero .what"), first: q(".hero .actions a"), second: q(".hero .actions a + a"), by: q(".hero .label span"), n: q(".hero .label .n") };
  const last = Object.fromEntries(Object.entries(slot).map(([k, e]) => [k, e.textContent]));
  const letters = [...document.querySelectorAll(".tol i")], strata = [...document.querySelectorAll(".strata div")];
  const filed = "Mark what should change on a running build of your app. Each revision is filed as a GitHub issue with its screenshot, route, build and device.";
  const copy = (n) => ({
    name: n < 4 ? "Feedback" : "Revision",
    by: n < 3 ? "arfct/feedback" : last.by,
    tagline: n === 1 ? "A feedback widget." : n < 4 ? "Feedback for every build." : n < 6 ? "Every build is a draft." : n < 9 ? "Software is always a draft." : last.tagline,
    pos: n < 10 ? "" : n < 13 ? `Point at what should change on draft ${n - 1}. See it changed in draft ${n}.` : `Mark up draft ${n - 1}. Get draft ${n}.`,
    what: n === 1 ? "Add one script tag. People send notes. Each note becomes a GitHub issue."
      : n < 4 ? "A widget for web, iOS, macOS and Android apps. Each report is filed as a GitHub issue with its screenshot."
      : n < 10 ? filed : n < 14 ? `${filed} A coding agent that ships the next draft is in development.` : last.what,
    first: n === 1 ? "Setup" : n < 4 ? "Get started" : last.first,
    second: n === 1 ? "Docs" : n < 14 ? "Documentation" : last.second,
    n: `Draft ${n} of ${FINAL}`,
  });
  // The wordmark as each draft set it. Before draft 12 it has no pass.
  const word = (n) => ({ pass: n >= 12, rest: n === 5 ? 700 : 900, dip: n === 5 ? 500 : 600, wdth: n === 5 ? 100 : 122 });
  let cur = FINAL, timer = 0;
  const apply = (n) => {
    if (n === cur) return;
    cur = n;
    if (n === FINAL) delete root.dataset.draft; else root.dataset.draft = n;
    const c = copy(n);
    for (const k of Object.keys(slot)) slot[k].textContent = c[k];
    slot.pos.hidden = !c.pos;
    for (const i of letters) { const ch = c.name[+i.style.getPropertyValue("--j")]; for (const e of i.children) e.textContent = ch; }
    strata.forEach((d, i) => { d.className = i + 1 > n ? "fut" : i + 1 === n ? "nxt" : i + 2 === n ? "cur" : ""; });
    root.style.setProperty("--noz", `"DRAFT ${n} · 63% LAID"`);
    dispatchEvent(new CustomEvent("revision:draft", { detail: word(n) }));
  };
  const hold = +params.get("draft");
  if (hold >= 1 && hold <= FINAL) return apply(Math.floor(hold));

  const pick = (x) => { const r = line.getBoundingClientRect(); return Math.max(1, Math.min(FINAL, 1 + Math.floor(((x - r.left) / r.width) * FINAL))); };
  const near = (e) => {
    const r = line.getBoundingClientRect(), top = w.getBoundingClientRect().top;
    return e.clientX > r.left - 24 && e.clientX < r.right + 24 && e.clientY > top - 50 && e.clientY < r.bottom + 30;
  };
  const leave = () => {
    if (cur === FINAL || timer) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return apply(FINAL);
    timer = setInterval(() => { apply(cur + 1); if (cur === FINAL) { clearInterval(timer); timer = 0; } }, STEP);
  };
  let pressed = false;
  const point = (e) => {
    if (e.pointerType === "touch" && !pressed) return;
    if (!near(e)) return leave();
    clearInterval(timer); timer = 0;
    apply(pick(e.clientX));
  };
  addEventListener("pointermove", point);
  addEventListener("pointerdown", (e) => { if (e.pointerType === "touch") { pressed = true; point(e); } });
  for (const n of ["pointerup", "pointercancel"]) addEventListener(n, (e) => { if (e.pointerType === "touch") { pressed = false; leave(); } });
  root.addEventListener("pointerleave", leave);
}

// ---------------------------------------------------------------- /docs

async function docs() {
  const box = $("schema");
  let schema;
  let source = "";
  try {
    schema = await api("GET", "/v2/schema/report.json");
    source = MOCK ? "Mock mode: showing the recorded copy." : "";
  } catch {
    // Version 2 is not deployed on this host: show the copy recorded from the repo.
    try {
      schema = await (await fetch(new URL("mock/schema.json", BASE))).json();
      source = "This relay does not serve the schema yet, so the table shows the copy recorded in this site from schema/report.v2.schema.json.";
    } catch {
      box.replaceChildren(h("p", { class: "error-text" }, "The schema could not be loaded."));
      return;
    }
  }
  $("schema-source").textContent = source;
  box.replaceChildren(schemaTable(schema));
}

function schemaTable(schema) {
  const defs = schema.$defs ?? {};
  const deref = (node) => (node.$ref ? defs[node.$ref.split("/").pop()] ?? node : node);
  const refName = (node) => node.$ref?.split("/").pop();
  const body = h("tbody");

  function typeOf(node) {
    const name = refName(node);
    const n = deref(node);
    if (n.const !== undefined) return JSON.stringify(n.const);
    if (n.enum) return n.enum.join(" | ");
    if (n.type === "array") return (refName(n.items ?? {}) ?? deref(n.items ?? {}).type ?? "value") + "[]";
    if (n.type === "object" && name) return name;
    return [n.type ?? "value", n.format].filter(Boolean).join(", ");
  }
  function notes(node, required) {
    const n = deref(node);
    const out = [];
    if (required) out.push("Required.");
    if (n.description) out.push(n.description);
    if (n.maxLength) out.push(`Up to ${n.maxLength} characters.`);
    if (n.maxItems) out.push(`Up to ${n.maxItems}.`);
    if (n.maxProperties) out.push(`Up to ${n.maxProperties} keys.`);
    if (n.minimum !== undefined && n.maximum !== undefined) out.push(`${n.minimum} to ${n.maximum}.`);
    if (n.default !== undefined) out.push(`Default ${JSON.stringify(n.default)}.`);
    if (n.pattern && !n.description && n.pattern.length < 60) out.push(`Matches ${n.pattern}`);
    return out.join(" ");
  }
  function rows(node, depth) {
    const n = deref(node);
    const required = new Set(n.required ?? []);
    for (const [key, child] of Object.entries(n.properties ?? {})) {
      body.append(h("tr", { class: "depth-" + Math.min(depth, 3) },
        h("td", {}, h("code", {}, key)),
        h("td", {}, typeOf(child)),
        h("td", {}, notes(child, required.has(key)))));
      const c = deref(child);
      // Named definitions get their own group below; inline objects are expanded here.
      if (c.type === "object" && !refName(child)) rows(child, depth + 1);
    }
  }
  const group = (title, note = "") => body.append(h("tr", { class: "group" }, h("td", { colspan: "3" }, title, note ? h("span", { class: "muted" }, "  " + note) : null)));

  group("report", schema.title ?? "");
  rows(schema, 0);
  for (const [name, def] of Object.entries(defs)) {
    if (def.type !== "object") continue;
    group(name, def.description ?? "");
    rows(def, 0);
  }
  return h("table", { class: "table stack" },
    h("thead", {}, h("tr", {}, h("th", {}, "Field"), h("th", {}, "Type"), h("th", {}, "Notes"))),
    body);
}

// ---------------------------------------------------------------- /setup

const PLATFORMS = [
  { id: "web", name: "Web widget", state: "Available", key: false },
  { id: "ios", name: "iOS", state: "Available", key: true },
  { id: "macos", name: "macOS", state: "Available", key: true },
  { id: "android", name: "Android", state: "Available", key: true },
  { id: "extension", name: "Browser extension", state: "In development", key: false },
  { id: "macos-capture", name: "macOS capture app", state: "In development", key: false },
  { id: "android-capture", name: "Android capture app", state: "In development", key: false },
  { id: "api", name: "API", state: "In development", key: true },
];

function snippetFor(platform, product, key) {
  const swift = (extra) => ({
    label: "Package.swift, then the app's entry point",
    note: `FeedbackKit is a Swift package in the relay's repo. ${extra} The key line is for version 2 of the kit, which is not released. Today the kit sends without a key.`,
    code: `// Package.swift
.package(url: "https://github.com/arfct/feedback", branch: "main"),
// in the target:
.product(name: "FeedbackKit", package: "feedback"),

// At launch:
import FeedbackKit

Feedback.configure(product: "${product}"${RELAY === "https://feedback.artifact.com" ? "" : `, relay: URL(string: "${RELAY}")!`})
// Version 2 of the kit: Feedback.configure(product: "${product}", key: "${key}")

// In Settings:
Section { FeedbackButton() }`,
  });
  switch (platform) {
    case "web": return {
      label: "HTML",
      note: "Add these two lines to the page. The page's origin has to be one of the product's origins on the relay.",
      code: `<script type="module" src="${RELAY}/v1/feedback.js"></script>\n<feedback-widget product="${product}"></feedback-widget>`,
    };
    case "ios": return swift("On iOS the sheet opens after a screenshot. It needs no permissions and no Info.plist keys.");
    case "macos": return swift("On macOS nothing opens the sheet by itself: call Feedback.present() from a menu item, or add the FeedbackButton row.");
    case "android": return {
      label: "app/build.gradle.kts, then the Application class",
      note: "The library adds INTERNET and DETECT_SCREEN_CAPTURE, both granted at install. The key line is for version 2 of the kit, which is not released. Today the kit sends without a key.",
      code: `// app/build.gradle.kts
dependencies {
    implementation("com.artifact.feedbackkit:feedbackkit")
}

// Application.onCreate:
import com.artifact.feedbackkit.Feedback

Feedback.configure(this, product = "${product}"${RELAY === "https://feedback.artifact.com" ? "" : `, relay = "${RELAY}"`})
// Version 2 of the kit: Feedback.configure(this, product = "${product}", key = "${key}")

// In Settings, in Compose:
FeedbackButton()`,
    };
    case "extension": return {
      label: "Steps",
      note: "The extension has no build yet. It needs no snippet: it maps a tab to a product by the tab's origin.",
      code: `1. Install the extension (no build yet, see /download).
2. Open its options page and sign in with GitHub.
3. Add the site's origin to "${product}" on the relay, under origins.
4. On the site, press Alt+Shift+F, pin a comment and send.`,
    };
    case "macos-capture": return {
      label: "Steps",
      note: "The macOS capture app has no build yet. It maps the front app to a product by bundle id.",
      code: `1. Install the app (no build yet, see /download).
2. Choose Sign in from its menu bar item.
3. Add the app's bundle id to "${product}" on the relay, under surfaces.bundleIds.
4. Press Control-Option-Command-F, choose a window, pin a comment and send.`,
    };
    case "android-capture": return {
      label: "Steps",
      note: "The Android capture app has no build yet.",
      code: `1. Install the app (no build yet, see /download).
2. Open it and sign in with GitHub.
3. Take a screenshot, tap Share and choose the capture app.
4. Pick "${product}", pin a comment and send.`,
    };
    default: return {
      label: "curl",
      note: "POST /v2/reports is not deployed. The id is a UUID you generate. Sending it again with the same content returns the first receipt.",
      code: `curl ${RELAY}/v2/reports \\
  -H "X-Feedback-Key: ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "schema": "feedback.report/2",
    "id": "'$(uuidgen | tr A-Z a-z)'",
    "product": "${product}",
    "createdAt": "'$(date -u +%Y-%m-%dT%H:%M:%SZ)'",
    "client": { "name": "curl", "version": "1", "kind": "api" },
    "message": "A revision with only a message."
  }'`,
    };
  }
}

function setup() {
  const TOKEN_KEY = "feedback.setup.token";
  const POLL_MS = 3000;
  const POLL_FOR_MS = 10 * 60_000;
  const state = { step: 1, product: null, platform: null, since: null, token: null, key: null, run: 0 };
  try { state.token = sessionStorage.getItem(TOKEN_KEY); } catch { /* storage blocked */ }

  const fragment = new URLSearchParams(location.hash.slice(1));
  state.product = fragment.get("product");
  state.platform = PLATFORMS.some((p) => p.id === fragment.get("platform")) ? fragment.get("platform") : null;
  const wanted = Number(fragment.get("step")) || 1;

  const steps = [...document.querySelectorAll(".step")];
  const error = (id, e) => { const el = $(id); el.textContent = e ? (e.message + (MOCK || e.status !== 404 && e.status !== 0 && e.code !== "not_available" ? "" : " This relay may not have version 2 yet. Add ?mock=1 to the address to run setup against recorded responses.")) : ""; show(el, !!e); };

  /** The furthest step the collected state allows. */
  function reachable(step) {
    if (!state.token) return 1;
    if (!state.product) return Math.min(step, 2);
    if (!state.platform) return Math.min(step, 3);
    return Math.min(step, 4);
  }

  function go(step) {
    state.step = reachable(step);
    state.run++;
    const f = new URLSearchParams({ step: String(state.step) });
    if (state.product) f.set("product", state.product);
    if (state.platform) f.set("platform", state.platform);
    history.replaceState(null, "", location.pathname + location.search + "#" + f);
    const summaries = {
      1: state.token ? "Signed in" : "",
      2: state.product ?? "",
      3: PLATFORMS.find((p) => p.id === state.platform)?.name ?? "",
      4: "",
    };
    for (const el of steps) {
      const n = Number(el.dataset.step);
      el.dataset.state = n === state.step ? "active" : n < state.step ? "done" : "todo";
      el.querySelector("[data-summary]").textContent = n < state.step ? summaries[n] : "";
      show(el.querySelector("[data-edit]"), n < state.step);
    }
    if (state.step === 2) loadProducts();
    if (state.step === 3) renderPlatforms();
    if (state.step === 4) verify();
  }

  for (const el of steps) el.querySelector("[data-edit]").addEventListener("click", () => {
    const n = Number(el.dataset.step);
    if (n === 1) { state.token = null; try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* */ } }
    if (n <= 2) state.key = null;
    go(n);
  });

  // Step 1: GitHub's device flow through the relay. It needs no product, which
  // the web flow (/v1/auth/start) does.
  $("sign-in").addEventListener("click", async () => {
    error("sign-in-error", null);
    $("sign-in").disabled = true;
    try {
      const device = await api("POST", "/v1/auth/device");
      if (!device.device_code) throw new ApiError(502, "no_code", device.error_description ?? "GitHub did not return a code.");
      $("device-code").textContent = device.user_code;
      $("device-link").href = device.verification_uri ?? "https://github.com/login/device";
      show($("device"));
      let wait = (device.interval ?? 5) * 1000;
      const until = Date.now() + (device.expires_in ?? 900) * 1000;
      while (Date.now() < until) {
        await sleep(MOCK ? 300 : wait);
        const grant = await api("POST", "/v1/auth/device/poll", { body: { device_code: device.device_code } });
        if (grant.access_token) {
          state.token = grant.access_token;
          try { sessionStorage.setItem(TOKEN_KEY, state.token); } catch { /* kept in memory */ }
          show($("device"), false);
          go(wanted > 1 ? wanted : 2);
          return;
        }
        if (grant.error === "slow_down") wait += 5000;
        else if (grant.error !== "authorization_pending") throw new ApiError(400, grant.error, grant.error_description ?? "GitHub refused the sign-in.");
      }
      throw new ApiError(408, "expired", "The code expired. Start again.");
    } catch (e) {
      show($("device"), false);
      error("sign-in-error", e);
    } finally {
      $("sign-in").disabled = false;
    }
  });

  // Step 2.
  async function loadProducts() {
    const box = $("products");
    error("products-error", null);
    box.replaceChildren(h("p", { class: "wait" }, h("span", { class: "spinner", "aria-hidden": "true" }), "Loading products."));
    try {
      const { products = [] } = await api("GET", "/v2/products", { token: state.token });
      const mine = products.filter((p) => p.canPush);
      box.replaceChildren(...mine.map((p) => h("button", {
        class: "choice", type: "button", "aria-pressed": String(p.id === state.product),
        onclick: () => { state.product = p.id; state.key = null; go(3); },
      }, p.id, h("small", {}, p.repo ?? ""))));
      if (!mine.length) box.replaceChildren(h("p", { class: "body2 muted" }, "No product on this relay has a repo you can push to. Add one below."));
    } catch (e) {
      box.replaceChildren();
      error("products-error", e);
    }
  }

  function stanza() {
    const id = $("new-id").value.trim() || "orbit";
    const repo = $("new-repo").value.trim() || "example/orbit";
    const origin = $("new-origin").value.trim();
    const text = `"${id}": {\n  "repo": "${repo}",\n  "origins": [${origin ? `"${origin}"` : ""}],\n  "destinations": [{ "adapter": "github" }]\n}`;
    $("stanza").textContent = text;
    const issue = new URL("https://github.com/arfct/feedback/issues/new");
    issue.searchParams.set("title", `Add product ${id}`);
    issue.searchParams.set("body", `Add this product to \`vars.PRODUCTS\` in \`wrangler.jsonc\`.\n\n\`\`\`jsonc\n${text}\n\`\`\`\n\nThe relay's filing token needs Issues read and write on \`${repo}\`.\n`);
    $("open-issue").href = issue.href;
  }
  for (const id of ["new-id", "new-repo", "new-origin"]) $(id).addEventListener("input", stanza);
  stanza();

  // Step 3.
  function renderPlatforms() {
    $("platforms").replaceChildren(...PLATFORMS.map((p) => h("button", {
      class: "choice", type: "button", "data-platform": p.id, "aria-pressed": String(p.id === state.platform),
      onclick: () => { state.platform = p.id; go(3); },
    }, p.name, h("small", {}, p.state))));
    show($("snippet"), !!state.platform);
    if (state.platform) renderSnippet();
  }

  async function renderSnippet() {
    const platform = PLATFORMS.find((p) => p.id === state.platform);
    const run = state.run;
    error("snippet-error", null);
    show($("key-box"), false);
    let key = "fbk_pub_...";
    const draw = () => {
      const s = snippetFor(platform.id, state.product, key);
      $("snippet-label").textContent = s.label;
      $("snippet-note").textContent = s.note;
      $("snippet-code").textContent = s.code;
    };
    draw();
    if (!platform.key) return;
    try {
      state.key ??= (await api("POST", "/v2/keys", { token: state.token, body: { product: state.product, kind: "pub" } })).key;
      if (run !== state.run) return;
      key = state.key;
      $("key-value").textContent = key;
      show($("key-box"));
      draw();
    } catch (e) {
      if (run === state.run) error("snippet-error", e);
    }
  }
  $("to-verify").addEventListener("click", () => {
    state.since = new Date().toISOString();
    go(4);
  });

  // Step 4.
  async function verify() {
    const run = state.run;
    state.since ??= new Date().toISOString();
    show($("waiting"));
    show($("received"), false);
    error("verify-error", null);
    const started = Date.now();
    const q = new URLSearchParams({ product: state.product, since: state.since });
    while (run === state.run && Date.now() - started < POLL_FOR_MS) {
      try {
        const { reports = [] } = await api("GET", "/v2/reports?" + q, { token: state.token });
        if (run !== state.run) return;
        if (reports.length) return received(reports[reports.length - 1]);
        error("verify-error", null);
      } catch (e) {
        if (run !== state.run) return;
        error("verify-error", e);
        if (e.status === 401 || e.status === 403 || e.status === 404) return;
      }
      await sleep(MOCK ? 400 : POLL_MS);
    }
    if (run === state.run) $("wait-text").textContent = "No revision arrived in 10 minutes. Reload the page to wait again.";
  }

  $("send-test").addEventListener("click", async () => {
    $("send-test").disabled = true;
    error("verify-error", null);
    try {
      const envelope = await (await fetch(new URL("mock/report-minimal.json", BASE))).json();
      envelope.id = crypto.randomUUID();
      envelope.product = state.product;
      envelope.createdAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
      envelope.client = { name: "setup", version: "1", kind: "api" };
      await api("POST", "/v2/reports", { token: state.token, body: envelope });
    } catch (e) {
      error("verify-error", e);
    } finally {
      $("send-test").disabled = false;
    }
  });

  async function received(report) {
    $("r-number").textContent = "#" + report.number;
    $("r-title").textContent = report.title ?? "";
    $("r-status").textContent = report.status ?? "new";
    const primary = (report.deliveries ?? [])[0];
    $("r-delivery").replaceChildren(primary?.url ? h("a", { href: primary.url, target: "_blank", rel: "noopener" }, primary.url) : (primary ? `${primary.adapter}: ${primary.state}` : "No destination yet"));
    const path = `/v2/reports/${report.id}.md`;
    $("r-md-path").textContent = path;
    try { $("r-md").textContent = await api("GET", path, { token: state.token }); } catch (e) { $("r-md").textContent = e.message; }
    show($("waiting"), false);
    show($("received"));
    $("received").scrollIntoView({ block: "nearest" });
  }

  go(wanted);
}

// ---------------------------------------------------------------- /r/<id>

const TRACK = [["new", "Received"], ["triaged", "Accepted"], ["claimed", "In progress"], ["fix_proposed", "Change proposed"], ["fixed", "In a draft"], ["verified", "Kept"]];
const EXPLAIN = {
  new: "Your revision is stored. Nobody has looked at it yet.",
  triaged: "The team accepted it as work to do.",
  claimed: "Someone is working on it.",
  fix_proposed: "A change is linked. It is not in a draft yet.",
  fixed: "A draft contains the change. Open it and answer below.",
  verified: "You kept the change.",
  declined: "The team decided not to do this.",
  duplicate: "Someone already made this revision. It is tracked there.",
};

async function status() {
  const id = (location.pathname.match(/\/r\/([0-9a-f-]{36})\/?$/i) ?? [])[1] ?? (MOCK ? "6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03" : null);
  const token = location.hash.slice(1);
  const fail = (title, text) => {
    show($("status-loading"), false);
    $("status-error-title").textContent = title;
    $("status-error-text").textContent = text;
    show($("status-error"));
  };
  if (!id) return fail("This link does not open a revision", "The address has no id. Open the whole link you were given.");
  if (!token && !MOCK) return fail("This link is missing its key", "The part after # is the key to this revision. Open the whole link you were given, including that part.");
  const headers = { "X-Feedback-Status-Tokens": token };
  let report;
  try {
    report = await api("GET", `/v2/reports/${id}`, { headers });
  } catch (e) {
    return fail("This revision could not be loaded", e.status === 401 || e.status === 403 ? "The key in this link is not the key for this revision." : e.message);
  }
  render(report);

  function render(r) {
    const envelope = r.envelope ?? {};
    document.title = `#${r.number} ${(TRACK.find(([s]) => s === r.status)?.[1] ?? r.status).toLowerCase()}: Revision`;
    $("s-product").textContent = `${r.product} #${r.number}`;
    $("s-title").textContent = r.title ?? envelope.message ?? "Revision";
    $("s-meta").textContent = "Sent " + new Date(r.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    $("s-status").textContent = (TRACK.find(([s]) => s === r.status)?.[1] ?? r.status).toLowerCase();
    const at = TRACK.findIndex(([s]) => s === r.status);
    show($("s-track"), at >= 0);
    $("s-track").replaceChildren(...TRACK.map(([, label], i) => h("li", { class: i <= at ? "on" : "", "aria-current": i === at ? "step" : false }, label)));
    $("s-explain").textContent = EXPLAIN[r.status] ?? "";
    const fixed = r.status === "fixed" || r.status === "verified";
    show($("s-fixed"), fixed && !!r.fixedIn);
    if (fixed && r.fixedIn) {
      $("s-fixed-h").textContent = r.status === "verified" ? `Changed in draft ${r.fixedIn}` : `Draft ${r.fixedIn} is ready. Keep or revise again?`;
      $("s-fixed-text").textContent = r.status === "verified" ? "You answered: keep." : "It contains a change for your revision. Open it, then answer.";
      const preview = r.previewUrl ?? (r.thread ?? []).findLast?.((e) => e.type === "link" && e.body?.kind === "preview")?.body?.url;
      if (preview && /^https?:\/\//.test(preview)) { $("s-preview").href = preview; show($("s-preview")); }
      show($("works"), r.status === "fixed");
      show($("broken"), r.status === "fixed");
    }
    const thread = (r.thread ?? []).filter((e) => ["reply", "link", "status", "verdict"].includes(e.type));
    $("s-thread").replaceChildren(...(thread.length ? thread.map(eventRow) : [h("li", { class: "muted" }, "Nothing yet.")]));
    show($("status-loading"), false);
    show($("status-body"));
  }

  function eventRow(e) {
    const b = e.body ?? {};
    const who = `${e.actor}${e.actorKind === "agent" ? " (agent)" : ""}, ${new Date(e.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
    let text;
    if (e.type === "reply") text = b.text ?? "";
    else if (e.type === "link") text = /^https?:\/\//.test(b.url ?? "") ? h("a", { href: b.url, target: "_blank", rel: "noopener" }, `${String(b.kind ?? "link").replace("_", " ")}: ${b.url}`) : "";
    else if (e.type === "verdict") text = b.verdict === "works" ? "Keep." : "Revise again. " + (b.note ?? "");
    else text = `Status: ${(TRACK.find(([s]) => s === b.status)?.[1] ?? b.status ?? "").toLowerCase()}${b.fixedIn ? " in " + b.fixedIn : ""}`;
    return h("li", {}, h("span", { class: "who" }, who), text);
  }

  async function verdict(verdict, note) {
    const el = $("s-error");
    show(el, false);
    try {
      await api("POST", `/v2/reports/${id}/events`, { headers, body: { type: "verdict", verdict, ...(note ? { note } : {}) } });
      const event = { at: Date.now(), actor: "you", actorKind: "reporter", type: "verdict", body: { verdict, note } };
      report = { ...report, status: verdict === "works" ? "verified" : "triaged", thread: [...(report.thread ?? []), event] };
      show($("s-note"), false);
      render(report);
    } catch (e) {
      el.textContent = e.message;
      show(el);
    }
  }
  $("works").addEventListener("click", () => verdict("works"));
  $("broken").addEventListener("click", () => { show($("s-note")); $("s-note-text").focus(); });
  $("broken-send").addEventListener("click", () => verdict("broken", $("s-note-text").value.trim()));
}

if (page === "home") { hero(); drafts(); }
if (page === "docs") docs();
if (page === "setup") setup();
if (page === "status") status();
