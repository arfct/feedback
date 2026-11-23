// <artifact-feedback product="…" relay="https://feedback.artifact.com">
//
// The feedback sheet for web pages (arfct/feedback, client/). Two ways in:
//
// - A site with no bundler loads the copy the relay serves, which has
//   `modern-screenshot` bundled in and points at that relay by default:
//     <script type="module" src="https://feedback.artifact.com/v1/feedback.js"></script>
// - An app with a bundler copies this file in unchanged except for paths and
//   sends fixes back here. The default capture loads `modern-screenshot` with
//   a dynamic import, so the app adds that package and the bundler splits it out.
//
//   const sheet = document.querySelector("artifact-feedback");
//   sheet.meta = () => ({ version, build });   // merged over the defaults
//   sheet.capture = async () => blob;          // optional: canvas apps
//   sheet.open();
//
// Events: `feedback-sent` (detail: { issue, number, as }).
//
// Types for TypeScript apps are in feedback.d.ts beside this file. The file
// itself passes `checkJs` with `strict`, so copying it into a TS app is clean.

/** @typedef {{ x: number, y: number }} Point */
/** @typedef {{ tool: "pen", points: Point[] } | { tool: "box" | "redact", from: Point, to: Point }} Shape */
/** @typedef {"pen" | "box" | "redact"} Tool */
/** @typedef {CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D} Context2D */

const TOKEN_KEY = "artifact-feedback:token";
const LOGIN_KEY = "artifact-feedback:login";
const DRAFT_KEY = "artifact-feedback:draft";
const POPUP_NAME = "artifact-feedback-signin";
const DEFAULT_RELAY = "https://feedback.artifact.com";
const MAX_IMAGE_BYTES = 9.5 * 1024 * 1024;
const INK = "#ff3b30";

// Storage can throw (private mode, blocked site data); the sheet works without it.
/** @param {() => Storage} area */
function store(area) {
  return {
    /** @param {string} key */
    get(key) {
      try { return area().getItem(key); } catch { return null; }
    },
    /** @param {string} key @param {string | null} value */
    set(key, value) {
      try {
        if (value === null) area().removeItem(key);
        else area().setItem(key, value);
      } catch { /* unavailable */ }
    },
  };
}
const storage = store(() => localStorage);
const session = store(() => sessionStorage);

// The relay's callback lands on the app with the token in the fragment. Store
// it, strip it from the address bar, and close the sign-in popup if this is one.
function absorbSignIn() {
  if (!location.hash.includes("feedback_")) return;
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get("feedback_token");
  if (!token && !params.has("feedback_error")) return;
  if (token) {
    storage.set(TOKEN_KEY, token);
    storage.set(LOGIN_KEY, params.get("feedback_login"));
  }
  history.replaceState(history.state, "", location.pathname + location.search);
  if (window.name === POPUP_NAME && window.opener) window.close();
}

const STYLE = `
:host { --fb-bg: #fff; --fb-fg: #1d1d1f; --fb-muted: #6e6e73; --fb-line: #d2d2d7; --fb-accent: #1d1d1f; --fb-accent-fg: #fff; --fb-radius: 14px; }
@media (prefers-color-scheme: dark) {
  :host { --fb-bg: #1c1c1e; --fb-fg: #f5f5f7; --fb-muted: #98989d; --fb-line: #3a3a3c; --fb-accent: #f5f5f7; --fb-accent-fg: #1c1c1e; }
}
dialog { box-sizing: border-box; width: min(560px, 100vw - 32px); max-height: calc(100svh - 32px); padding: 0; border: none; border-radius: var(--fb-radius);
  background: var(--fb-bg); color: var(--fb-fg); font: 15px/1.4 system-ui, -apple-system, sans-serif; overflow: hidden; }
dialog::backdrop { background: rgb(0 0 0 / 0.45); }
@media (max-width: 600px) {
  dialog { width: 100vw; max-width: 100vw; margin: auto 0 0; border-radius: var(--fb-radius) var(--fb-radius) 0 0; max-height: 100svh; }
}
form { display: flex; flex-direction: column; gap: 12px; padding: 16px; max-height: inherit; box-sizing: border-box; overflow-y: auto; }
.compose, .done { display: flex; flex-direction: column; gap: 12px; }
header { display: flex; align-items: center; justify-content: space-between; }
h2 { margin: 0; font-size: 17px; font-weight: 600; }
button { font: inherit; color: inherit; background: none; border: 1px solid var(--fb-line); border-radius: 8px; padding: 6px 10px; cursor: pointer; }
button:focus-visible, textarea:focus-visible { outline: 2px solid var(--fb-fg); outline-offset: 2px; }
button[aria-pressed="true"] { background: var(--fb-fg); color: var(--fb-bg); border-color: var(--fb-fg); }
button:disabled { opacity: 0.4; cursor: default; }
.close { border: none; font-size: 20px; line-height: 1; padding: 4px 8px; }
.shot { position: relative; border: 1px solid var(--fb-line); border-radius: 8px; overflow: hidden; background: var(--fb-line); }
.shot canvas { display: block; width: 100%; height: auto; max-height: 40svh; object-fit: contain; touch-action: none; cursor: crosshair; }
.shot .empty { display: grid; place-items: center; gap: 8px; padding: 24px; color: var(--fb-muted); }
.tools { display: flex; gap: 6px; flex-wrap: wrap; }
textarea { box-sizing: border-box; width: 100%; height: 96px; resize: none; font: inherit; color: inherit; background: transparent;
  border: 1px solid var(--fb-line); border-radius: 8px; padding: 8px 10px; }
.sender { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--fb-muted); font-size: 13px; }
.sender button { font-size: 13px; }
.primary { background: var(--fb-accent); color: var(--fb-accent-fg); border-color: var(--fb-accent); padding: 10px; font-weight: 600; }
.status { margin: 0; font-size: 13px; color: var(--fb-muted); min-height: 1.4em; }
.done p { margin: 0; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
[hidden] { display: none !important; }
`;

const TEMPLATE = `
<dialog aria-labelledby="fb-title">
  <form method="dialog" novalidate>
    <header>
      <h2 id="fb-title">Send feedback</h2>
      <button type="button" class="close" data-action="close" aria-label="Close">×</button>
    </header>
    <div class="compose">
      <div class="shot">
        <canvas aria-label="Screenshot; draw on it to mark it up"></canvas>
        <div class="empty" hidden>
          <span>No screenshot</span>
          <button type="button" data-action="capture-screen">Capture screen</button>
        </div>
      </div>
      <div class="tools" role="toolbar" aria-label="Markup">
        <button type="button" data-tool="pen" aria-pressed="true">Pen</button>
        <button type="button" data-tool="box" aria-pressed="false">Box</button>
        <button type="button" data-tool="redact" aria-pressed="false">Redact</button>
        <button type="button" data-action="undo" disabled>Undo</button>
      </div>
      <label class="visually-hidden" for="fb-message">Message</label>
      <textarea id="fb-message" placeholder="What happened?" maxlength="5000"></textarea>
      <div class="sender"></div>
      <p class="status" role="status"></p>
      <button type="submit" class="primary">Send</button>
    </div>
    <div class="done" hidden>
      <p class="done-text">Sent.</p>
      <a class="issue-link" target="_blank" rel="noopener" hidden></a>
      <button type="button" class="primary" data-action="close">Done</button>
    </div>
  </form>
</dialog>
`;

class ArtifactFeedback extends HTMLElement {
  /** Optional: returns a Blob of the app's current screen. @type {(() => Promise<Blob | null>) | null} */
  capture = null;
  /** Optional: an object or a function returning one, merged over the default meta. @type {Record<string, unknown> | (() => Record<string, unknown>) | null} */
  meta = null;

  #shadow = this.attachShadow({ mode: "open" });
  /** @type {ImageBitmap | null} */
  #image = null;
  /** @type {Shape[]} */
  #shapes = [];
  /** @type {Shape | null} */
  #draft = null;
  /** @type {Tool} */
  #tool = "pen";
  #sending = false;

  connectedCallback() {
    if (this.#shadow.childElementCount) return;
    this.#shadow.innerHTML = `<style>${STYLE}</style>${TEMPLATE}`;
    this.#bind();
    window.addEventListener("storage", this.#onStorage);
    if (session.get(DRAFT_KEY) !== null) this.open();
  }

  disconnectedCallback() {
    window.removeEventListener("storage", this.#onStorage);
  }

  get #relay() {
    return (this.getAttribute("relay") || DEFAULT_RELAY).replace(/\/$/, "");
  }

  /** Elements in this sheet's own shadow root. @param {string} selector @returns {any} */
  #$(selector) {
    return this.#shadow.querySelector(selector);
  }

  /** Captures the screen first, so the sheet itself isn't in the screenshot, then shows the sheet. */
  async open() {
    const dialog = this.#$("dialog");
    if (dialog.open) return;
    this.#reset();
    const blob = await this.#captureDefault().catch(() => null);
    await this.#setImage(blob);
    const draft = session.get(DRAFT_KEY);
    if (draft !== null) {
      this.#$("textarea").value = draft;
      session.set(DRAFT_KEY, null);
    }
    this.#renderSender();
    dialog.showModal();
    // On touch screens, focusing the field would raise the keyboard before the tester has looked at the screenshot.
    if (matchMedia("(pointer: fine)").matches) this.#$("textarea").focus({ preventScroll: true });
    else this.#$(".close").focus({ preventScroll: true });
    this.#verifySender();
  }

  close() {
    this.#$("dialog").close();
  }

  async #captureDefault() {
    if (this.capture) return await this.capture();
    const { domToBlob } = await import("modern-screenshot");
    // A viewport-sized render with the page shifted up by the scroll offset:
    // content lands where the tester saw it, and fixed elements (a rail, a
    // header) stay at their viewport positions instead of the page's top.
    return domToBlob(document.documentElement, {
      scale: Math.min(window.devicePixelRatio || 1, 2),
      width: window.innerWidth,
      height: window.innerHeight,
      style: { marginTop: `-${window.scrollY}px`, marginLeft: `-${window.scrollX}px` },
      filter: (node) => node !== this,
    });
  }

  async #captureScreen() {
    // preferCurrentTab is Chrome's; other browsers ignore it.
    /** @type {DisplayMediaStreamOptions & { preferCurrentTab?: boolean }} */
    const options = { video: { displaySurface: "browser" }, preferCurrentTab: true };
    const stream = await navigator.mediaDevices.getDisplayMedia(options);
    try {
      const video = document.createElement("video");
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      context2d(canvas).drawImage(video, 0, 0);
      return await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    } finally {
      stream.getTracks().forEach((t) => t.stop());
    }
  }

  /** @param {Blob | null} blob */
  async #setImage(blob) {
    this.#image = blob ? await createImageBitmap(blob).catch(() => null) : null;
    this.#shapes = [];
    const canvas = this.#$("canvas");
    this.#$(".empty").hidden = Boolean(this.#image);
    canvas.hidden = !this.#image;
    this.#$(".tools").hidden = !this.#image;
    if (this.#image) {
      canvas.width = this.#image.width;
      canvas.height = this.#image.height;
    }
    this.#redraw();
  }

  #reset() {
    this.#$(".compose").hidden = false;
    this.#$(".done").hidden = true;
    this.#$("textarea").value = "";
    this.#status("");
    this.#sending = false;
    this.#selectTool("pen");
  }

  #bind() {
    const root = this.#shadow;
    root.addEventListener("click", (e) => {
      const target = /** @type {HTMLElement} */ (e.target).closest("button");
      if (!target) return;
      if (target.dataset.tool) this.#selectTool(/** @type {Tool} */ (target.dataset.tool));
      const action = target.dataset.action;
      if (action === "close") this.close();
      if (action === "undo") this.#undo();
      if (action === "sign-in") this.#signIn();
      if (action === "sign-out") this.#signOut();
      if (action === "capture-screen") this.#captureScreen().then((b) => this.#setImage(b)).catch(() => this.#status("The screen wasn't captured."));
    });
    this.#$("form").addEventListener("submit", /** @param {SubmitEvent} e */ (e) => {
      e.preventDefault();
      this.#send();
    });
    const canvas = this.#$("canvas");
    canvas.addEventListener("pointerdown", /** @param {PointerEvent} e */ (e) => this.#startShape(e));
    canvas.addEventListener("pointermove", /** @param {PointerEvent} e */ (e) => this.#moveShape(e));
    canvas.addEventListener("pointerup", () => this.#endShape());
    canvas.addEventListener("pointercancel", () => this.#endShape());
  }

  /** @param {Tool} tool */
  #selectTool(tool) {
    this.#tool = tool;
    for (const b of this.#shadow.querySelectorAll("[data-tool]")) b.setAttribute("aria-pressed", String(b.getAttribute("data-tool") === tool));
  }

  // Shapes are kept in image pixels, so the flattened PNG matches what was drawn at any display size.
  /** @param {PointerEvent} e @returns {Point} */
  #point(e) {
    const canvas = this.#$("canvas");
    const rect = canvas.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * canvas.width, y: ((e.clientY - rect.top) / rect.height) * canvas.height };
  }

  /** @param {PointerEvent} e */
  #startShape(e) {
    if (!this.#image) return;
    /** @type {HTMLElement} */ (e.target).setPointerCapture(e.pointerId);
    const p = this.#point(e);
    const tool = this.#tool;
    this.#draft = tool === "pen" ? { tool, points: [p] } : { tool, from: p, to: p };
  }

  /** @param {PointerEvent} e */
  #moveShape(e) {
    const draft = this.#draft;
    if (!draft) return;
    const p = this.#point(e);
    if (draft.tool === "pen") draft.points.push(p);
    else draft.to = p;
    this.#redraw();
  }

  #endShape() {
    if (!this.#draft) return;
    this.#shapes.push(this.#draft);
    this.#draft = null;
    this.#$('[data-action="undo"]').disabled = false;
    this.#redraw();
  }

  #undo() {
    this.#shapes.pop();
    this.#$('[data-action="undo"]').disabled = this.#shapes.length === 0;
    this.#redraw();
  }

  /** @param {Context2D} [ctx] */
  #redraw(ctx = context2d(this.#$("canvas"))) {
    const image = this.#image;
    if (!image) return;
    ctx.drawImage(image, 0, 0);
    const weight = Math.max(4, Math.round(image.width / 150));
    for (const shape of this.#draft ? [...this.#shapes, this.#draft] : this.#shapes) drawShape(ctx, shape, weight);
  }

  /** The screenshot with its markup, as one image under the relay's 10 MB limit. */
  async #flatten() {
    const image = this.#image;
    if (!image) return null;
    let scale = 1;
    for (let attempt = 0; attempt < 4; attempt++) {
      const canvas = new OffscreenCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
      const ctx = context2d(canvas);
      ctx.scale(scale, scale);
      this.#redraw(ctx);
      const png = await canvas.convertToBlob({ type: "image/png" });
      if (png.size <= MAX_IMAGE_BYTES) return png;
      const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
      if (jpeg.size <= MAX_IMAGE_BYTES) return jpeg;
      scale *= 0.7;
    }
    return null;
  }

  #defaultMeta() {
    const extra = typeof this.meta === "function" ? this.meta() : this.meta;
    return {
      platform: "web",
      userAgent: navigator.userAgent,
      locale: navigator.language,
      route: location.pathname,
      uptime: Math.round(performance.now() / 1000),
      ...(extra || {}),
    };
  }

  async #send() {
    if (this.#sending) return;
    const message = this.#$("textarea").value.trim();
    if (!message) {
      this.#status("Write a message first.");
      this.#$("textarea").focus();
      return;
    }
    this.#sending = true;
    this.#$(".primary").disabled = true;
    this.#status("Sending…");
    try {
      const form = new FormData();
      form.set("product", this.getAttribute("product") || "");
      form.set("message", message);
      form.set("meta", JSON.stringify(this.#defaultMeta()));
      const image = await this.#flatten();
      if (image) form.set("image", image, image.type === "image/png" ? "screenshot.png" : "screenshot.jpg");
      const token = storage.get(TOKEN_KEY);
      const res = await fetch(`${this.#relay}/v1/reports`, {
        method: "POST",
        body: form,
        headers: token ? { Authorization: `token ${token}` } : {},
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 401) {
        this.#signOut();
        this.#status("Your GitHub sign-in expired. Sign in again, or send without it.");
        return;
      }
      if (!res.ok) {
        this.#status(body.message || "The feedback wasn't sent. Try again.");
        return;
      }
      this.#showDone(body);
      this.dispatchEvent(new CustomEvent("feedback-sent", { detail: body, bubbles: true }));
    } catch {
      this.#status("The feedback wasn't sent. Check the connection and try again.");
    } finally {
      this.#sending = false;
      this.#$(".primary").disabled = false;
    }
  }

  /** @param {{ issue: string, number: number, as: string }} result */
  #showDone({ issue, number, as }) {
    this.#$(".compose").hidden = true;
    this.#$(".done").hidden = false;
    const link = this.#$(".issue-link");
    // Only a sender who can read the repo can open the issue; anonymous senders on a private repo would get a 404.
    const canOpen = as === "sender" || this.dataset.canWrite === "true";
    link.hidden = !canOpen;
    if (canOpen) {
      link.href = issue;
      link.textContent = `View issue #${number}`;
    }
    this.#$(".done .primary").focus();
  }

  /** @param {string} text */
  #status(text) {
    this.#$(".status").textContent = text;
  }

  #renderSender() {
    const row = this.#$(".sender");
    const login = storage.get(LOGIN_KEY);
    if (storage.get(TOKEN_KEY)) {
      row.innerHTML = `<span></span><button type="button" data-action="sign-out">Sign out</button>`;
      row.querySelector("span").textContent = login ? `Sending as @${login}` : "Signed in with GitHub";
    } else {
      row.innerHTML = `<span>Replies reach you through GitHub only when you're signed in.</span><button type="button" data-action="sign-in">Sign in with GitHub</button>`;
    }
  }

  /** Checks the stored token still works and whether this sender can open the issue afterwards. */
  async #verifySender() {
    const token = storage.get(TOKEN_KEY);
    if (!token) return;
    const product = encodeURIComponent(this.getAttribute("product") || "");
    const res = await fetch(`${this.#relay}/v1/whoami?product=${product}`, { headers: { Authorization: `token ${token}` } }).catch(() => null);
    if (!res) return;
    if (res.status === 401) {
      this.#signOut();
      return;
    }
    if (!res.ok) return;
    const { login, canWrite } = await res.json();
    storage.set(LOGIN_KEY, login);
    this.dataset.canWrite = String(canWrite);
    this.#renderSender();
  }

  #signIn() {
    const back = location.origin + location.pathname + location.search;
    const url = `${this.#relay}/v1/auth/start?product=${encodeURIComponent(this.getAttribute("product") || "")}&return=${encodeURIComponent(back)}`;
    const popup = window.open(url, POPUP_NAME, "popup,width=520,height=720");
    if (popup) return;
    // Popup blocked: sign in in this tab, and reopen the sheet with the message when it comes back.
    session.set(DRAFT_KEY, this.#$("textarea").value);
    location.assign(url);
  }

  #signOut() {
    storage.set(TOKEN_KEY, null);
    storage.set(LOGIN_KEY, null);
    delete this.dataset.canWrite;
    this.#renderSender();
  }

  // The popup stores the token; the opener hears about it through the storage event.
  /** @param {StorageEvent} e */
  #onStorage = (e) => {
    if (e.key !== TOKEN_KEY) return;
    this.#renderSender();
    this.#verifySender();
  };
}

/** @param {Context2D} ctx @param {Shape} shape @param {number} weight */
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
    const h = Math.abs(shape.to.y - shape.from.y);
    if (shape.tool === "redact") {
      ctx.fillStyle = "#000";
      ctx.fillRect(x, y, w, h);
    } else {
      ctx.strokeRect(x, y, w, h);
    }
  }
  ctx.restore();
}

/**
 * A 2D context; only fails when the browser is out of canvas memory, which the sheet can't recover from.
 * @overload @param {HTMLCanvasElement} canvas @returns {CanvasRenderingContext2D}
 * @overload @param {OffscreenCanvas} canvas @returns {OffscreenCanvasRenderingContext2D}
 * @param {HTMLCanvasElement | OffscreenCanvas} canvas
 */
function context2d(canvas) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas context");
  return ctx;
}

absorbSignIn();
if (!customElements.get("artifact-feedback")) customElements.define("artifact-feedback", ArtifactFeedback);

export { ArtifactFeedback };
