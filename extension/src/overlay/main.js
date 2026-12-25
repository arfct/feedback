// The in-page overlay. Injected by the service worker on invocation, it draws the
// annotation UI in a closed shadow root over the page with the screenshot behind it:
// comment pins and regions (with the element picker), pen, box and redaction burned
// into the pixels, up to 5 screenshots, the page's context, and the send. It makes no
// requests itself: a content script's requests count as the page's.

import { ext } from "../lib/shim.js";
import { targetFor } from "../lib/selector.js";
import { collectContext, pageHints } from "../lib/context.js";
import { partner } from "../lib/detect.js";
import { originPattern } from "../lib/net.js";
import { MAX_ANNOTATIONS, MAX_ANNOTATION_CHARS, MAX_SCREENSHOTS, pageBlocks } from "../lib/envelope.js";
import { pageTheme } from "../../../client/page-theme.js";
import { INK, NOTE, NOTE_EDGE, STYLE } from "./style.js";

const TAP_SLOP = 8;
const MAX_IMAGE_BYTES = 9.5 * 1024 * 1024;
const FLAG = "__revisionExtensionOverlay";
const TAG = "revision-overlay";

/** @typedef {{ x: number, y: number }} Point */
/** @typedef {{ tool: "pen", points: Point[] } | { tool: "box" | "redact", from: Point, to: Point }} Shape */
/** @typedef {{ image: ImageBitmap, dataUrl: string, width: number, height: number, scale: number, route: string, capturedAt: string, shapes: Shape[], live: boolean }} Shot */
/** @typedef {{ shot: number, x: number, y: number, w?: number, h?: number, text: string, target?: Record<string, unknown> }} Note */

/** @param {string} type @param {Record<string, unknown>} [data] */
async function call(type, data = {}) {
  const answer = await ext.runtime.sendMessage({ type, ...data });
  if (!answer?.ok) throw new Error(answer?.error ?? "The extension did not answer.");
  return answer.value;
}

/** @param {string} tag @param {Record<string, string>} [attrs] @param {(Node | string)[]} [children] */
function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

const TEMPLATE = `
<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="fb-title">
  <header>
    <div>
      <h2 id="fb-title">Send feedback</h2>
      <div class="product"></div>
    </div>
    <button type="button" class="close" data-action="close" aria-label="Close">×</button>
  </header>
  <div class="stage">
    <div class="frame">
      <canvas tabindex="0" aria-label="Screenshot. Click to place a comment, drag to comment on an area."></canvas>
      <div class="marks"></div>
    </div>
  </div>
  <div class="panel compose">
    <p class="hint"></p>
    <div class="tools" role="toolbar" aria-label="Screenshot tools">
      <button type="button" data-tool="comment" aria-pressed="true">Comment</button>
      <span class="sep"></span>
      <button type="button" data-tool="pen" aria-pressed="false">Pen</button>
      <button type="button" data-tool="box" aria-pressed="false">Box</button>
      <button type="button" data-tool="redact" aria-pressed="false">Redact</button>
      <button type="button" data-action="undo" disabled>Undo</button>
    </div>
    <div class="tray" aria-label="Screenshots"></div>
    <div class="note-editor" hidden>
      <label for="fb-note"></label>
      <textarea id="fb-note" maxlength="3000" placeholder="What about this?"></textarea>
      <p class="target"></p>
      <div class="editor-actions">
        <button type="button" data-action="save-note">Save</button>
        <button type="button" data-action="remove-note">Remove</button>
      </div>
    </div>
    <ol class="note-list" aria-label="Comments" hidden></ol>
    <div class="row">
      <label for="fb-kind">Kind</label>
      <select id="fb-kind">
        <option value="bug">Bug</option><option value="idea">Idea</option><option value="question">Question</option><option value="praise">Praise</option><option value="other">Other</option>
      </select>
    </div>
    <label for="fb-message" class="visually-hidden">Message about the whole page</label>
    <textarea id="fb-message" placeholder="What happened?" maxlength="5000"></textarea>
    <label class="toggle"><input type="checkbox" id="fb-record"><span>Record errors on this site<small>Keeps the page's recent console errors and request lines in the page, and adds them to reports you send.</small></span></label>
    <details><summary>What is sent</summary><ul class="context-list"></ul></details>
    <p class="status" role="status"></p>
    <div class="to" hidden>
      <div class="row">
        <label for="fb-product">Send to</label>
        <select id="fb-product"></select>
      </div>
      <p class="hint why"></p>
      <label class="toggle also"><input type="checkbox" id="fb-also"><span></span></label>
      <div class="row adapter">
        <label for="fb-adapter">Files it in</label>
        <select id="fb-adapter"></select>
      </div>
    </div>
    <button type="button" class="primary" data-action="send">Send</button>
    <div class="row exports">
      <button type="button" data-action="copy">Copy image</button>
      <button type="button" data-action="save">Save to file</button>
    </div>
    <div class="sender"></div>
  </div>
  <div class="done" hidden>
    <div class="results" role="status"></div>
    <div class="row"><button type="button" data-action="close">Close</button><button type="button" data-action="edit" hidden>Back to the report</button></div>
  </div>
</div>
<div class="away" hidden>
  <p>Change the page, then capture it.</p>
  <button type="button" class="primary" data-action="capture-again">Capture</button>
  <button type="button" data-action="back">Back</button>
</div>
`;

class Overlay {
  host = document.createElement(TAG);
  /** @type {ShadowRoot} */
  root;
  /** @type {Shot[]} */
  shots = [];
  current = 0;
  /** @type {Note[]} */
  notes = [];
  editing = -1;
  fresh = false;
  /** @type {"comment" | "pen" | "box" | "redact"} */
  tool = "comment";
  /** @type {Shape | null} */
  draft = null;
  /** @type {{ id: number, x: number, y: number, at: Point, region: Note | null } | null} */
  press = null;
  /** @type {Element | null} */
  hovered = null;
  /** @type {any} */
  context = null;
  /** The answer to "state", see stateFor in background.js. @type {any} */
  state = null;
  /** @type {import("../lib/detect.js").Choice} */
  choice = {};
  /** The row the picker shows when both are chosen. The other one is "Also send to". @type {"local" | "hosted"} */
  lead = "local";
  /** Set once the person picks a destination, so a refresh doesn't change it. */
  chosen = false;
  id = crypto.randomUUID();
  sending = false;
  origin = location.origin;

  /** @param {boolean} openShadow */
  constructor(openShadow) {
    // Closed, so the page's scripts cannot read the report while it is written.
    // The test build opens it so Playwright can reach the controls.
    this.root = this.host.attachShadow({ mode: openShadow ? "open" : "closed" });
    this.root.innerHTML = `<style>${STYLE}</style>${TEMPLATE}`;
    this.bind();
  }

  /** @param {string} selector */
  $(selector) {
    return /** @type {HTMLElement} */ (this.root.querySelector(selector));
  }

  get open() {
    return this.host.isConnected;
  }

  get canvas() {
    return /** @type {HTMLCanvasElement} */ (this.$("canvas"));
  }

  /** @param {string} dataUrl @param {string} capturedAt */
  async addShot(dataUrl, capturedAt) {
    const blob = await (await fetch(dataUrl)).blob();
    const image = await createImageBitmap(blob);
    for (const shot of this.shots) shot.live = false;
    this.shots.push({
      image, dataUrl, width: image.width, height: image.height,
      scale: Math.round((image.width / window.innerWidth) * 100) / 100 || window.devicePixelRatio,
      route: location.pathname, capturedAt, shapes: [], live: true,
    });
    this.current = this.shots.length - 1;
  }

  /** @param {string} dataUrl @param {string} capturedAt */
  async show(dataUrl, capturedAt) {
    if (!this.context) this.context = collectContext(window);
    await this.addShot(dataUrl, capturedAt);
    this.host.dataset.theme = pageTheme() === "light" ? "dark" : "light";
    this.host.dataset.mode = "sheet";
    document.documentElement.append(this.host);
    this.$(".compose").hidden = false;
    this.$(".done").hidden = true;
    this.renderAll();
    this.canvas.focus();
    await this.refreshState();
  }

  /** Closing discards the draft; the next invocation starts a new report. */
  close() {
    this.closeEditor(false);
    this.outline(null);
    this.host.remove();
    this.reset();
  }

  reset() {
    this.shots = [];
    this.notes = [];
    this.editing = -1;
    this.context = null;
    this.tool = "comment";
    for (const b of this.root.querySelectorAll("[data-tool]")) b.setAttribute("aria-pressed", String(b.getAttribute("data-tool") === "comment"));
    this.chosen = false;
    this.lead = "local";
    this.setStatus("");
    this.id = crypto.randomUUID();
    /** @type {HTMLTextAreaElement} */ (this.$("#fb-message")).value = "";
  }

  async refreshState() {
    try {
      this.state = await call("state", { origin: this.origin, hints: pageHints(document) });
    } catch (e) {
      this.state = { error: /** @type {Error} */ (e).message };
    }
    if (!this.chosen) this.choice = this.state.choice ?? {};
    this.renderState();
  }

  // ---- rendering

  renderAll() {
    const shot = this.shots[this.current];
    if (shot) {
      this.canvas.width = shot.width;
      this.canvas.height = shot.height;
      this.$(".frame").style.setProperty("--frame-ratio", String(shot.width / shot.height));
    }
    this.redraw();
    this.renderTray();
    this.renderNotes();
    this.renderHint();
    this.renderContext();
    /** @type {HTMLButtonElement} */ (this.$('[data-action="undo"]')).disabled = !shot?.shapes.length;
  }

  renderHint() {
    const shot = this.shots[this.current];
    const hint =
      this.tool === "comment"
        ? shot?.live
          ? "Click an element to pin a comment to it, or drag to comment on an area."
          : "Click to place a comment, or drag to comment on an area. Elements are picked only on the newest screenshot."
        : this.tool === "redact"
          ? "Drag to black out what should not be sent."
          : "Draw on the screenshot. It is sent as part of the image.";
    this.$(".hint").textContent = hint;
  }

  renderTray() {
    const tray = this.$(".tray");
    tray.replaceChildren();
    this.shots.forEach((shot, i) => {
      const thumb = h("button", { type: "button", class: "thumb", "aria-label": `Screenshot ${i + 1}`, "aria-current": String(i === this.current) }, [h("img", { src: shot.dataUrl, alt: "" }), h("b", {}, [String(i + 1)])]);
      thumb.addEventListener("click", () => { this.closeEditor(true); this.current = i; this.renderAll(); });
      tray.append(thumb);
    });
    const add = h("button", { type: "button", "data-action": "add" }, ["Add another"]);
    if (this.shots.length >= MAX_SCREENSHOTS) add.setAttribute("disabled", "");
    add.addEventListener("click", () => this.goAway());
    tray.append(add);
    if (this.shots.length > 1) {
      const remove = h("button", { type: "button", "data-action": "remove-shot" }, ["Remove this one"]);
      remove.addEventListener("click", () => this.removeShot(this.current));
      tray.append(remove);
    }
  }

  /** @param {number} index */
  removeShot(index) {
    this.closeEditor(true);
    this.shots.splice(index, 1);
    this.notes = this.notes.filter((n) => n.shot !== index).map((n) => (n.shot > index ? { ...n, shot: n.shot - 1 } : n));
    this.current = Math.min(this.current, this.shots.length - 1);
    this.renderAll();
  }

  renderNotes() {
    const marks = this.$(".marks");
    marks.replaceChildren();
    this.notes.forEach((note, i) => {
      if (note.shot !== this.current) return;
      const area = note.w !== undefined;
      if (area) {
        const region = h("div", { class: "region" + (i === this.editing ? " active" : "") });
        Object.assign(region.style, { left: `${note.x * 100}%`, top: `${note.y * 100}%`, width: `${(note.w ?? 0) * 100}%`, height: `${(note.h ?? 0) * 100}%` });
        marks.append(region);
      }
      const mark = h("button", { type: "button", class: "mark" + (area ? " area" : "") + (i === this.editing ? " active" : ""), "aria-label": `Comment ${i + 1}` }, [h("span", {}, [String(i + 1)])]);
      Object.assign(mark.style, { left: `${note.x * 100}%`, top: `${note.y * 100}%` });
      mark.addEventListener("click", () => this.openEditor(i, false));
      marks.append(mark);
    });
    if (this.pickBox) marks.append(this.pickBox);
    const list = this.$(".note-list");
    list.replaceChildren();
    this.notes.forEach((note, i) => {
      const where = note.target?.selector ? ` (${note.target.name ?? note.target.selector})` : "";
      const item = h("li", {}, [
        h("span", { class: "num" + (note.w !== undefined ? " area" : "") }, [String(i + 1)]),
        h("span", { class: "note-text" }, [(note.text || "No text") + where]),
      ]);
      const edit = h("button", { type: "button" }, ["Edit"]);
      edit.addEventListener("click", () => { this.current = note.shot; this.renderAll(); this.openEditor(i, false); });
      item.append(edit);
      list.append(item);
    });
    list.hidden = this.notes.length === 0;
  }

  renderContext() {
    const ctx = this.context;
    if (!ctx) return;
    const list = this.$(".context-list");
    const items = [
      `Page: ${ctx.page.url}`,
      `Viewport ${ctx.page.viewport.width} × ${ctx.page.viewport.height} at ${ctx.page.viewport.scale}x, ${ctx.device.locale}, ${ctx.device.timezone}, ${ctx.device.appearance}`,
      `Browser: ${ctx.device.userAgent}`,
      `${ctx.network?.entries.length ?? 0} request lines (address without query, status, duration)`,
      ctx.console ? `${ctx.console.entries.length} console entries` : "No console entries: recording is off on this site",
      `${this.shots.length} screenshot${this.shots.length === 1 ? "" : "s"}, with comments and the elements they point at`,
    ];
    if (ctx.app) items.push(`Build: ${Object.entries(ctx.app).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    list.replaceChildren(...items.map((text) => h("li", {}, [text])));
  }

  /** The chosen rows: a local project, a hosted product, or both. */
  target() {
    const { projects = [], products = [] } = this.state ?? {};
    return {
      project: projects.find((/** @type {any} */ p) => p.root === this.choice.local),
      product: products.find((/** @type {any} */ p) => p.id === this.choice.hosted),
    };
  }

  /** Names a folder and a product apart, since they often share one. @param {{ project?: any, product?: any }} target @returns {string[]} */
  names({ project, product }) {
    return [project && `the local agent for ${project.product}`, product && `${product.name ?? product.id} on ${new URL(this.state.hosted.relay).host}`].filter(Boolean);
  }

  renderState() {
    const state = this.state ?? {};
    const { local = {}, hosted = {}, projects = [], products = [] } = state;
    /** @type {HTMLInputElement} */ (this.$("#fb-record")).checked = state.recording === true;

    // What stands between the person and each relay, with the page that fixes it.
    const sender = this.$(".sender");
    sender.replaceChildren();
    const line = (/** @type {string} */ text, /** @type {string} */ action) => {
      const button = h("button", { type: "button" }, [action]);
      button.addEventListener("click", () => void call("options"));
      sender.append(h("div", {}, [h("span", {}, [text]), ...(action ? [button] : [])]));
    };
    if (hosted.signedIn) line(hosted.login ? `Signed in as ${hosted.login}` : "Signed in", "");
    else if (hosted.relay) line(`Sign in with GitHub to send to ${new URL(hosted.relay).host}.`, "Sign in");
    if (local.state && !["off", "ready"].includes(local.state)) line(local.text, "Options");
    if (local.state === "off" && !hosted.relay) line("To send reports, set up a local agent or a hosted relay.", "Set up");

    const select = /** @type {HTMLSelectElement} */ (this.$("#fb-product"));
    const option = (/** @type {string} */ value, /** @type {string} */ text) => h("option", { value }, [text]);
    const groups = [];
    if (projects.length) groups.push(h("optgroup", { label: "On this computer" }, projects.map((/** @type {any} */ p) => option(`local:${p.root}`, `Local agent, ${p.product} (${p.listening || "none"} listening)`))));
    if (products.length) groups.push(h("optgroup", { label: new URL(hosted.relay).host }, products.map((/** @type {any} */ p) => option(`hosted:${p.id}`, p.name ?? p.id))));
    select.replaceChildren(option("", "Choose…"), ...groups, option("none", "Nowhere, only copy or save"));
    this.$(".to").hidden = !groups.length;
    this.renderChoice();
    const error = state.error ?? hosted.error ?? local.error ?? "";
    this.setStatus(error, Boolean(error));
  }

  renderChoice() {
    const { project, product } = this.target();
    const first = project && !(product && this.lead === "hosted") ? { local: project.root } : product ? { hosted: product.id } : {};
    const { why, detected = {} } = this.state ?? {};
    const nowhere = !project && !product && (this.chosen || why === "remembered");
    /** @type {HTMLSelectElement} */ (this.$("#fb-product")).value = first.local ? `local:${first.local}` : first.hosted ? `hosted:${first.hosted}` : nowhere ? "none" : "";

    const parts = [];
    if (project) parts.push(whereabouts(project));
    if (project && !project.registered) parts.push("Sending registers this folder.");
    if (project && !project.listening) parts.push("No agent is listening, so the report will wait.");
    if (!project && product?.matched) parts.push("This site is one of its addresses.");
    if (!this.chosen && why === "remembered") parts.unshift("Your last choice for this site.");
    if (!this.chosen && why === "last") parts.unshift("Nothing matches this site. This is where your last report went.");
    if (!this.chosen && why === "several") parts.push("Several projects match this site.");
    if (project && detected.local && detected.local !== project.root) parts.push(`This page belongs to ${home(detected.local)}.`);
    this.$(".why").textContent = parts.join(" ");

    // "Also send to" offers the other half of the pair.
    const other = this.state?.projects && (project || product) ? partner(this.state, first) : {};
    const label = other.hosted ? this.state.products.find((/** @type {any} */ p) => p.id === other.hosted) : null;
    const folder = other.local ? this.state.projects.find((/** @type {any} */ p) => p.root === other.local) : null;
    this.$(".also").hidden = !label && !folder;
    this.$(".also span").textContent = label ? `Also send to ${this.names({ product: label })}` : folder ? `Also send to ${this.names({ project: folder })}` : "";
    /** @type {HTMLInputElement} */ (this.$("#fb-also")).checked = Boolean(project && product);

    const adapters = product?.destinations ?? [];
    const adapter = /** @type {HTMLSelectElement} */ (this.$("#fb-adapter"));
    adapter.replaceChildren(h("option", { value: "" }, ["All its destinations"]), ...adapters.map((/** @type {string} */ name) => h("option", { value: name }, [name])));
    adapter.value = this.choice.adapter ?? "";
    this.$(".adapter").hidden = adapters.length < 2;

    const names = this.names({ project, product });
    this.$(".product").textContent = names.length ? `To ${names.join(" and ")}` : "";
    this.updateSend();
  }

  /** Reads the choice from the controls and keeps it for this site. @param {boolean} another whether the picker's row changed, which starts with that row alone */
  choose(another) {
    const value = /** @type {HTMLSelectElement} */ (this.$("#fb-product")).value;
    const root = value.startsWith("local:") ? value.slice(6) : undefined;
    const id = value.startsWith("hosted:") ? value.slice(7) : undefined;
    /** @type {import("../lib/detect.js").Choice} */
    const choice = root ? { local: root } : id ? { hosted: id } : {};
    if (another) this.lead = id ? "hosted" : "local";
    else if (/** @type {HTMLInputElement} */ (this.$("#fb-also")).checked) Object.assign(choice, partner(this.state, choice));
    const adapter = /** @type {HTMLSelectElement} */ (this.$("#fb-adapter")).value;
    const { product } = Object.assign(this, { choice }).target();
    if (adapter && product?.destinations?.includes(adapter)) choice.adapter = adapter;
    this.chosen = true;
    if (value) void call("choose", { origin: this.origin, choice });
    this.renderChoice();
  }

  updateSend() {
    const message = /** @type {HTMLTextAreaElement} */ (this.$("#fb-message")).value.trim();
    const { project, product } = this.target();
    const ready = (project || product) && (message || this.notes.length || this.shots.length) && !this.sending;
    /** @type {HTMLButtonElement} */ (this.$('[data-action="send"]')).disabled = !ready;
  }

  /** @param {string} text @param {boolean} [error] */
  setStatus(text, error = false) {
    const status = this.$(".status");
    status.textContent = text;
    status.classList.toggle("error", error);
  }

  // ---- drawing

  /** @param {CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D} [ctx] @param {Shot} [shot] */
  redraw(ctx, shot = this.shots[this.current]) {
    if (!shot) return;
    const target = ctx ?? /** @type {CanvasRenderingContext2D} */ (this.canvas.getContext("2d"));
    target.drawImage(shot.image, 0, 0);
    const weight = Math.max(4, Math.round(shot.width / 150));
    const shapes = this.draft && !ctx ? [...shot.shapes, this.draft] : shot.shapes;
    for (const shape of shapes) drawShape(target, shape, weight);
    if (ctx) return;
    const region = this.press?.region;
    if (region) {
      target.save();
      const scale = this.scale();
      target.setLineDash([6 * scale, 4 * scale]);
      target.lineWidth = 2 * scale;
      target.strokeStyle = NOTE_EDGE;
      target.fillStyle = NOTE + "40";
      const rect = /** @type {const} */ ([region.x * shot.width, region.y * shot.height, (region.w ?? 0) * shot.width, (region.h ?? 0) * shot.height]);
      target.fillRect(...rect);
      target.strokeRect(...rect);
      target.restore();
    }
  }

  scale() {
    const width = this.canvas.getBoundingClientRect().width;
    return width ? this.canvas.width / width : 1;
  }

  /** @param {PointerEvent} e @returns {Point} image pixels */
  point(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * this.canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * this.canvas.height;
    return { x: Math.min(this.canvas.width, Math.max(0, x)), y: Math.min(this.canvas.height, Math.max(0, y)) };
  }

  /** @param {PointerEvent} e @returns {Point} fractions */
  normal(e) {
    const p = this.point(e);
    return { x: p.x / this.canvas.width, y: p.y / this.canvas.height };
  }

  // ---- element picker

  /** @type {HTMLElement | null} */
  pickBox = null;

  /** The page element under a point of the live screenshot, or null. @param {Point} at fractions */
  elementAt(at) {
    const shot = this.shots[this.current];
    if (!shot?.live) return null;
    const vx = at.x * (shot.width / shot.scale);
    const vy = at.y * (shot.height / shot.scale);
    const found = document.elementsFromPoint(vx, vy).find((el) => el !== this.host && el !== document.documentElement && el !== document.body);
    return found ?? null;
  }

  /** @param {Element | null} el */
  outline(el) {
    this.hovered = el;
    const shot = this.shots[this.current];
    if (!el || !shot) {
      this.pickBox?.remove();
      this.pickBox = null;
      return;
    }
    const box = el.getBoundingClientRect();
    const vw = shot.width / shot.scale;
    const vh = shot.height / shot.scale;
    if (!this.pickBox) this.pickBox = h("div", { class: "pick" });
    Object.assign(this.pickBox.style, { left: `${(box.left / vw) * 100}%`, top: `${(box.top / vh) * 100}%`, width: `${(box.width / vw) * 100}%`, height: `${(box.height / vh) * 100}%` });
    if (!this.pickBox.isConnected) this.$(".marks").append(this.pickBox);
  }

  /** The target for an element, with React's component and source when a development build exposes them. @param {Element} el */
  async targetOf(el) {
    const target = targetFor(el);
    const nonce = crypto.randomUUID();
    el.setAttribute("data-revision-pick", nonce);
    try {
      const react = await call("react", { nonce });
      if (react?.component) target.component = String(react.component).slice(0, 300);
      if (react?.source) target.source = String(react.source).slice(0, 300);
    } catch { /* best effort */ }
    finally {
      el.removeAttribute("data-revision-pick");
    }
    return target;
  }

  // ---- pointer

  /** @param {PointerEvent} e */
  pointerDown(e) {
    if (!this.shots.length || e.button > 0 || this.press || this.draft) return;
    this.canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
    if (this.tool === "comment") {
      this.press = { id: e.pointerId, x: e.clientX, y: e.clientY, at: this.normal(e), region: null };
      return;
    }
    const p = this.point(e);
    this.draft = this.tool === "pen" ? { tool: "pen", points: [p] } : { tool: this.tool, from: p, to: p };
  }

  /** @param {PointerEvent} e */
  pointerMove(e) {
    const press = this.press;
    if (press) {
      if (press.id !== e.pointerId) return;
      if (!press.region && Math.hypot(e.clientX - press.x, e.clientY - press.y) < TAP_SLOP) return;
      const to = this.normal(e);
      const x = Math.min(press.at.x, to.x);
      const y = Math.min(press.at.y, to.y);
      press.region = { shot: this.current, x, y, w: Math.max(press.at.x, to.x) - x, h: Math.max(press.at.y, to.y) - y, text: "" };
      this.outline(null);
      this.redraw();
      return;
    }
    const draft = this.draft;
    if (draft) {
      const p = this.point(e);
      if (draft.tool === "pen") draft.points.push(p);
      else draft.to = p;
      this.redraw();
      return;
    }
    if (this.tool === "comment") {
      const el = this.elementAt(this.normal(e));
      if (el !== this.hovered) this.outline(el);
    }
  }

  /** @param {PointerEvent} e */
  async pointerUp(e) {
    const press = this.press;
    if (press) {
      if (press.id !== e.pointerId) return;
      this.press = null;
      const region = press.region;
      const rect = this.canvas.getBoundingClientRect();
      const visible = region && (region.w ?? 0) * rect.width >= TAP_SLOP && (region.h ?? 0) * rect.height >= TAP_SLOP;
      this.redraw();
      if (region && visible) {
        const el = this.elementAt({ x: region.x + (region.w ?? 0) / 2, y: region.y + (region.h ?? 0) / 2 });
        await this.addNote({ ...region, target: el ? await this.targetOf(el) : undefined });
      } else {
        const el = this.elementAt(press.at);
        await this.addNote({ shot: this.current, x: press.at.x, y: press.at.y, text: "", target: el ? await this.targetOf(el) : undefined });
      }
      return;
    }
    const draft = this.draft;
    if (!draft) return;
    this.draft = null;
    const size = draft.tool === "pen" ? draft.points.length > 1 : draft.from.x !== draft.to.x && draft.from.y !== draft.to.y;
    if (size) this.shots[this.current].shapes.push(draft);
    this.renderAll();
  }

  // ---- notes

  /** @param {Note} note */
  async addNote(note) {
    // Placing a pin while a fresh one is still empty moves it, as in the widget.
    if (this.editing >= 0 && this.fresh && !/** @type {HTMLTextAreaElement} */ (this.$("#fb-note")).value.trim()) {
      this.notes[this.editing] = note;
      this.openEditor(this.editing, true);
      return;
    }
    this.closeEditor(true);
    if (this.notes.length >= MAX_ANNOTATIONS) {
      this.setStatus(`A report holds up to ${MAX_ANNOTATIONS} comments.`, true);
      return;
    }
    this.notes.push(note);
    this.openEditor(this.notes.length - 1, true);
  }

  /** @param {number} index @param {boolean} fresh */
  openEditor(index, fresh) {
    this.editing = index;
    this.fresh = fresh;
    const note = this.notes[index];
    const editor = this.$(".note-editor");
    editor.hidden = false;
    this.$(".note-editor label").textContent = `Comment ${index + 1}${note.w !== undefined ? " (area)" : ""}`;
    const field = /** @type {HTMLTextAreaElement} */ (this.$("#fb-note"));
    field.value = note.text;
    const t = note.target;
    this.$(".note-editor .target").textContent = t ? [t.selector, t.component && `<${t.component}>`, t.source].filter(Boolean).join("  ") : "No element: placed on an earlier screenshot.";
    this.renderNotes();
    this.updateSend();
    field.focus();
  }

  /** @param {boolean} save */
  closeEditor(save) {
    if (this.editing < 0) return;
    const text = /** @type {HTMLTextAreaElement} */ (this.$("#fb-note")).value.trim();
    if (save) {
      const others = this.notes.reduce((sum, n, i) => sum + (i === this.editing ? 0 : n.text.length), 0);
      this.notes[this.editing].text = text.slice(0, Math.max(0, MAX_ANNOTATION_CHARS - others));
    }
    this.editing = -1;
    this.fresh = false;
    this.$(".note-editor").hidden = true;
    this.renderNotes();
    this.updateSend();
  }

  removeEditing() {
    if (this.editing < 0) return;
    this.notes.splice(this.editing, 1);
    this.editing = -1;
    this.$(".note-editor").hidden = true;
    this.renderNotes();
    this.updateSend();
  }

  // ---- another screenshot

  goAway() {
    this.closeEditor(true);
    this.outline(null);
    this.host.dataset.mode = "away";
    this.$(".sheet").hidden = true;
    this.$(".away").hidden = false;
  }

  comeBack() {
    this.host.dataset.mode = "sheet";
    this.$(".sheet").hidden = false;
    this.$(".away").hidden = true;
    this.renderAll();
  }

  async captureAgain() {
    this.host.dataset.mode = "hidden";
    // Two frames so the hidden overlay is off the screen before Chrome reads it.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    try {
      const { shot, capturedAt } = await call("capture");
      await this.addShot(shot, capturedAt);
    } catch (e) {
      this.setStatus("Could not capture: " + /** @type {Error} */ (e).message, true);
    }
    this.comeBack();
  }

  // ---- recording

  async toggleRecording() {
    const record = /** @type {HTMLInputElement} */ (this.$("#fb-record"));
    if (record.checked) {
      // Permission requests need an extension page; this opens a small window with the button.
      record.checked = false;
      await call("permit", { origin: this.origin });
      this.setStatus(`Allow recording on ${new URL(this.origin).host} in the window that opened (${originPattern(this.origin)}).`);
    } else {
      await call("stopRecording", { origin: this.origin });
      this.setStatus("Recording is off on this site.");
    }
  }

  /** The recorder's buffers, when it runs on this page. */
  recorderSnapshot() {
    let snapshot = null;
    const listener = (/** @type {Event} */ e) => {
      try { snapshot = JSON.parse(/** @type {CustomEvent} */ (e).detail); } catch { /* ignore */ }
    };
    document.addEventListener("revision-extension:snapshot", listener, { once: true });
    document.dispatchEvent(new CustomEvent("revision-extension:collect"));
    document.removeEventListener("revision-extension:snapshot", listener);
    return /** @type {{ console?: { entries: any[] }, network?: { entries: any[] } } | null} */ (snapshot);
  }

  // ---- send

  /** @param {Shot} shot */
  async flatten(shot) {
    let scale = 1;
    for (let attempt = 0; attempt < 4; attempt++) {
      const canvas = new OffscreenCanvas(Math.round(shot.width * scale), Math.round(shot.height * scale));
      const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext("2d"));
      ctx.scale(scale, scale);
      this.redraw(ctx, shot);
      for (const [type, quality] of /** @type {const} */ ([["image/png", undefined], ["image/jpeg", 0.85]])) {
        const blob = await canvas.convertToBlob({ type, quality });
        if (blob.size <= MAX_IMAGE_BYTES) return { blob, width: canvas.width, height: canvas.height, scale: shot.scale * scale };
      }
      scale *= 0.7;
    }
    throw new Error("A screenshot is too large to send.");
  }

  /** The current screenshot as a PNG with its numbered comments on it and their text below. */
  async exportImage() {
    this.closeEditor(true);
    const shot = this.shots[this.current];
    const notes = this.notes.map((note, i) => ({ ...note, number: i + 1 })).filter((note) => note.shot === this.current);
    const canvas = new OffscreenCanvas(shot.width, shot.height);
    const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext("2d"));
    const unit = shot.scale;
    const font = `${15 * unit}px system-ui, sans-serif`;
    ctx.font = font;
    const message = /** @type {HTMLTextAreaElement} */ (this.$("#fb-message")).value.trim();
    const left = 48 * unit;
    const lines = [
      ...wrap(ctx, message, shot.width - 32 * unit).map((text) => ({ text, x: 16 * unit, number: 0 })),
      ...notes.flatMap((note) => wrap(ctx, note.text || "No text", shot.width - left - 16 * unit).map((text, i) => ({ text, x: left, number: i ? 0 : note.number }))),
    ];
    const row = 30 * unit;
    canvas.height = shot.height + (lines.length ? lines.length * row + 24 * unit : 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    this.redraw(ctx, shot);
    for (const note of notes) {
      const x = note.x * shot.width;
      const y = note.y * shot.height;
      if (note.w && note.h) {
        for (const [color, width] of /** @type {const} */ ([[NOTE_EDGE, 6], [NOTE, 3]])) {
          ctx.strokeStyle = color;
          ctx.lineWidth = width * unit;
          ctx.strokeRect(x, y, note.w * shot.width, note.h * shot.height);
        }
      }
      drawNumber(ctx, x, y, note.number, unit);
    }
    lines.forEach(({ text, x, number }, i) => {
      const y = shot.height + 12 * unit + (i + 0.5) * row;
      if (number) drawNumber(ctx, 28 * unit, y, number, unit);
      ctx.font = font;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = NOTE_EDGE;
      ctx.fillText(text, x, y);
    });
    return canvas.convertToBlob({ type: "image/png" });
  }

  async copy() {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": this.exportImage() })]);
      this.setStatus("Copied.");
    } catch {
      // Chrome has no clipboard on http pages, and a site's policy can refuse it.
      this.setStatus("This page doesn't allow copying an image. Use Save to file.", true);
    }
  }

  async save() {
    const url = URL.createObjectURL(await this.exportImage());
    const time = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    h("a", { href: url, download: `revision-${location.hostname}-${time}.png` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    this.setStatus("Saved to your downloads.");
  }

  async send() {
    if (this.sending) return;
    this.closeEditor(true);
    const to = this.target();
    if (!to.project && !to.product) return;
    this.sending = true;
    this.updateSend();
    this.setStatus("Sending…");
    try {
      const shots = [];
      for (const shot of this.shots) {
        const flat = await this.flatten(shot);
        shots.push({ dataUrl: await blobToDataUrl(flat.blob), width: flat.width, height: flat.height, scale: Math.round(flat.scale * 100) / 100, route: shot.route, capturedAt: shot.capturedAt });
      }
      const context = { ...this.context };
      const recorded = this.recorderSnapshot();
      if (recorded?.console?.entries.length) context.console = recorded.console;
      if (recorded?.network?.entries.length) context.network = recorded.network;
      const draft = {
        id: this.id,
        to: { ...to, adapter: this.choice.adapter },
        keepQuery: to.product?.keepQuery === true,
        kind: /** @type {HTMLSelectElement} */ (this.$("#fb-kind")).value,
        message: /** @type {HTMLTextAreaElement} */ (this.$("#fb-message")).value,
        shots,
        notes: this.notes.map((n) => ({ shot: n.shot, x: n.x, y: n.y, w: n.w, h: n.h, text: n.text, target: n.target })),
        context,
      };
      await call("prepare", { draft });
      this.setStatus("");
      this.showDone(to);
    } catch (e) {
      this.setStatus(/** @type {Error} */ (e).message, true);
    } finally {
      this.sending = false;
      this.updateSend();
    }
  }

  /** One line for each send. They run side by side, and each shows its own result. @param {ReturnType<Overlay["target"]>} to */
  showDone({ project, product }) {
    this.$(".compose").hidden = true;
    this.$(".done").hidden = false;
    const back = this.$('[data-action="edit"]');
    back.hidden = true;
    const { id } = this;
    const sends = [project && { where: "local", name: this.names({ project })[0] }, product && { where: "hosted", name: this.names({ product })[0] }].filter(Boolean);
    /** @type {Record<string, string>} */
    const states = {};
    const rows = sends.map(({ where, name }) => {
      const text = h("p", { class: "done-text" });
      const more = h("div", { class: "row" });
      const deliver = async () => {
        text.textContent = `Sending to ${name}…`;
        more.replaceChildren();
        const { state, receipt, error } = await call("deliver", { id, where }).catch((e) => ({ state: "failed", error: e.message }));
        states[where] = state;
        if (state === "sent") {
          text.textContent = `Sent to ${name}.${receipt?.number ? ` Report ${receipt.number}.` : ""}${where === "local" && !project.listening ? " No agent is listening, so it waits." : ""}`;
          const issue = receipt?.deliveries?.find((/** @type {any} */ d) => d.url)?.url;
          // The local relay may not serve a status page.
          const url = issue ?? (where === "hosted" ? receipt?.statusUrl : null);
          if (url) more.append(h("a", { class: "done-link", href: url, target: "_blank", rel: "noopener" }, [issue ? "Open the issue" : "Follow this report"]));
        } else {
          text.textContent = state === "queued" ? `Not sent to ${name} yet. ${error} The report will be sent again from this browser.` : `Not sent to ${name}. ${error}`;
          const again = h("button", { type: "button" }, ["Try again"]);
          again.addEventListener("click", () => void deliver());
          more.append(again);
        }
        // A report that reached no relay can still be changed.
        back.hidden = !sends.every((s) => states[s.where] === "failed");
      };
      void deliver();
      return h("div", { class: "result" }, [text, more]);
    });
    this.$(".results").replaceChildren(...rows);
    /** @type {HTMLElement} */ (this.root.querySelector('.done [data-action="close"]')).focus();
  }

  // ---- events

  bind() {
    const canvas = this.canvas;
    canvas.addEventListener("pointerdown", (e) => this.pointerDown(e));
    canvas.addEventListener("pointermove", (e) => this.pointerMove(e));
    canvas.addEventListener("pointerup", (e) => void this.pointerUp(e));
    canvas.addEventListener("pointerleave", () => { if (!this.press) this.outline(null); });
    canvas.addEventListener("pointercancel", () => { this.press = null; this.draft = null; this.redraw(); });

    this.root.addEventListener("click", (e) => {
      const target = /** @type {HTMLElement} */ (e.target).closest("[data-action], [data-tool]");
      if (!target) return;
      const tool = target.getAttribute("data-tool");
      if (tool) {
        this.tool = /** @type {any} */ (tool);
        for (const b of this.root.querySelectorAll("[data-tool]")) b.setAttribute("aria-pressed", String(b === target));
        this.outline(null);
        this.renderHint();
        return;
      }
      switch (target.getAttribute("data-action")) {
        case "close": this.close(); break;
        case "undo": this.shots[this.current]?.shapes.pop(); this.renderAll(); break;
        case "save-note": this.closeEditor(true); break;
        case "remove-note": this.removeEditing(); break;
        case "send": void this.send(); break;
        case "copy": void this.copy(); break;
        case "save": void this.save(); break;
        case "edit": this.$(".done").hidden = true; this.$(".compose").hidden = false; break;
        case "capture-again": void this.captureAgain(); break;
        case "back": this.comeBack(); break;
      }
    });
    this.$("#fb-message").addEventListener("input", () => this.updateSend());
    for (const id of ["#fb-product", "#fb-also", "#fb-adapter"]) this.$(id).addEventListener("change", () => this.choose(id === "#fb-product"));
    this.$("#fb-record").addEventListener("change", () => void this.toggleRecording());
    this.root.addEventListener("keydown", (e) => {
      const key = /** @type {KeyboardEvent} */ (e);
      if (key.key === "Escape") {
        if (this.editing >= 0) this.closeEditor(!this.fresh || Boolean(/** @type {HTMLTextAreaElement} */ (this.$("#fb-note")).value.trim()));
        else this.close();
      } else if ((key.metaKey || key.ctrlKey) && key.key === "Enter") {
        if (this.editing >= 0) this.closeEditor(true);
        else void this.send();
      }
    });
    // Keys and wheel turns stay in the overlay, so page shortcuts and scrolling do not fire under it.
    for (const type of ["keydown", "keyup", "keypress"]) this.host.addEventListener(type, (e) => e.stopPropagation());
    this.host.addEventListener("wheel", (e) => {
      if (this.host.dataset.mode !== "sheet") return;
      const panel = this.$(".panel");
      if (!e.composedPath().includes(panel) || panel.scrollHeight <= panel.clientHeight) e.preventDefault();
    }, { passive: false });
    // Back from options, sign-in or the permission window.
    window.addEventListener("focus", () => { if (this.open && !this.sending) void this.refreshState(); });
  }
}

/** @param {CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D} ctx @param {Shape} shape @param {number} weight */
function drawShape(ctx, shape, weight) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = weight;
  ctx.strokeStyle = INK;
  if (shape.tool === "pen") {
    ctx.beginPath();
    shape.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  } else {
    const x = Math.min(shape.from.x, shape.to.x);
    const y = Math.min(shape.from.y, shape.to.y);
    const w = Math.abs(shape.to.x - shape.from.x);
    const hgt = Math.abs(shape.to.y - shape.from.y);
    if (shape.tool === "redact") {
      ctx.fillStyle = "#000";
      ctx.fillRect(x, y, w, hgt);
    } else ctx.strokeRect(x, y, w, hgt);
  }
  ctx.restore();
}

/** @param {OffscreenCanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} number @param {number} unit */
function drawNumber(ctx, x, y, number, unit) {
  ctx.beginPath();
  ctx.arc(x, y, 13 * unit, 0, 2 * Math.PI);
  ctx.fillStyle = NOTE;
  ctx.fill();
  ctx.lineWidth = 2 * unit;
  ctx.strokeStyle = NOTE_EDGE;
  ctx.stroke();
  ctx.fillStyle = NOTE_EDGE;
  ctx.font = `700 ${14 * unit}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(number), x, y);
}

/** Text as lines that fit a width. @param {OffscreenCanvasRenderingContext2D} ctx @param {string} text @param {number} width */
function wrap(ctx, text, width) {
  /** @type {string[]} */
  const lines = [];
  for (const paragraph of text.split("\n").filter(Boolean)) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      if (line && ctx.measureText(`${line} ${word}`).width > width) {
        lines.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines;
}

/** A path with the home folder as ~. @param {string} path */
const home = (path) => path.replace(/^\/Users\/[^/]+/, "~");

/** Why a folder is listed. @param {import("../lib/detect.js").Project} project */
function whereabouts({ root, signals }) {
  if (signals.includes("port")) return `This page is served from ${home(root)}.`;
  if (signals.includes("origin")) return `${home(root)} lists this address.`;
  return `The folder is ${home(root)}.`;
}

/** What the Mac app asked for: this page's address, and the element under each of its points. @param {{ x: number, y: number }[]} points */
function contextFor(points) {
  const targets = points.map(({ x, y }) => {
    const el = document.elementsFromPoint(x * innerWidth, y * innerHeight).find((found) => found.localName !== TAG && found !== document.documentElement && found !== document.body);
    if (!el) return null;
    // The rectangle is in this page's pixels, which mean nothing in the Mac app's image.
    const target = targetFor(el);
    delete target.rect;
    return target;
  });
  return { context: pageBlocks(collectContext(window)), targets };
}

/** @param {Blob} blob @returns {Promise<string>} */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(/** @type {string} */ (reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// One overlay per document; the service worker injects this file once per page load.
const win = /** @type {any} */ (window);
if (!win[FLAG]) {
  win[FLAG] = true;
  /** @type {Overlay | null} */
  let overlay = null;
  ext.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === "ping") {
      reply({ open: overlay?.open === true });
      return false;
    }
    if (msg?.type === "close") {
      overlay?.close();
      reply({ ok: true });
      return false;
    }
    if (msg?.type === "context") {
      reply(contextFor(msg.points));
      return false;
    }
    if (msg?.type === "open") {
      if (!overlay) overlay = new Overlay(msg.openShadow === true);
      overlay.show(msg.shot, msg.capturedAt).then(() => reply({ ok: true }), (e) => reply({ ok: false, error: String(e) }));
      return true;
    }
    return false;
  });
}
