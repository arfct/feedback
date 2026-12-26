// One line adds feedback to a page:
//
//   <script async src="https://feedback.example.com/v1/embed.js"></script>
//
// It draws a Feedback button and loads the sheet (feedback.js and its screenshot library)
// the first time someone asks for it. The relay knows the product from the page's origin;
// name it with data-product when several products share one, as on localhost.
//
//   data-product="web"        the product ID
//   data-trigger="#feedback"  open from the page's own element or elements, and draw no button
//                             ("none" leaves only the shortcut and window.Revision)
//   data-position="left"      the button's corner; right by default
//   data-version, data-build  sent with each report
//   data-local                a `npm run review:local` server on this computer
//
// Command-Shift-2 opens the sheet too, or Control-Shift-2 off Apple devices.
//
// window.Revision: open(), signIn(), and meta, an object or a function returning one.

/** @typedef {import("./feedback.js").FeedbackWidget} Sheet */

const script = /** @type {HTMLScriptElement} */ (document.currentScript);
const relay = new URL(script.src).origin;
const { product, trigger, position, version, build, local } = script.dataset;
const page = /** @type {any} */ (window);
/** @type {Promise<Sheet> | null} */
let loading = null;

function sheet() {
  // The sheet captures as it opens. Fetch the screenshot library beside it, not after it.
  if (!loading && local === undefined) document.head.append(Object.assign(document.createElement("link"), { rel: "modulepreload", href: `${relay}/v1/screenshot.js` }));
  loading ??= import(`${relay}/v1/feedback.js`).then(() => {
    const widget = /** @type {Sheet} */ (document.createElement("feedback-widget"));
    widget.setAttribute("relay", relay);
    if (product) widget.setAttribute("product", product);
    if (local !== undefined) widget.setAttribute("local", "");
    widget.meta = () => {
      const { meta } = page.Revision;
      return { ...(version && { version }), ...(build && { build }), ...(typeof meta === "function" ? meta() : meta) };
    };
    document.body.append(widget);
    return widget;
  }).catch((e) => {
    // Let the next click try again.
    loading = null;
    throw e;
  });
  return loading;
}

const show = () => sheet().then((widget) => widget.open());

function drawButton() {
  const host = document.createElement("revision-button");
  // The sheet leaves marked elements out of its screenshot.
  host.setAttribute("data-revision-ignore", "");
  const root = host.attachShadow({ mode: "open" });
  // A constructed stylesheet works under a Content-Security-Policy that refuses inline styles.
  const style = new CSSStyleSheet();
  const side = position === "left" ? "left" : "right";
  style.replaceSync(`
    button { position: fixed; ${side}: max(16px, env(safe-area-inset-${side})); bottom: max(16px, env(safe-area-inset-bottom)); z-index: 2147483000;
      min-height: 44px; padding: 0 18px; border: 1.5px solid var(--revision-on-accent, #0b0d12); border-radius: 22px; cursor: pointer;
      background: var(--revision-accent, #c6ff00); color: var(--revision-on-accent, #0b0d12); font: 600 15px/1 system-ui, -apple-system, sans-serif; }
    button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    button:disabled { cursor: progress; }
    @media print { button { display: none; } }`);
  root.adoptedStyleSheets = [style];
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Feedback";
  button.onclick = () => {
    button.disabled = true;
    show().finally(() => { button.disabled = false; });
  };
  root.append(button);
  document.body.append(host);
}

const apple = /Mac|iPhone|iPad/.test(navigator.platform);

/** Command-Shift-2, the Mac app's shortcut. By key position: Shift changes the character. @param {KeyboardEvent} e */
function onShortcut(e) {
  if (e.code !== "Digit2" || !e.shiftKey || e.altKey || e.metaKey !== apple || e.ctrlKey === apple) return;
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat) show();
}

function start() {
  // Capturing, so a page with its own keys, such as a game, doesn't act on it as well.
  window.addEventListener("keydown", onShortcut, true);
  if (trigger) {
    document.addEventListener("click", (e) => {
      if (e.target instanceof Element && e.target.closest(trigger)) show();
    });
  } else drawButton();
  // Back from signing in, or a draft kept across it: the sheet has work to finish.
  let draft = null;
  try { draft = sessionStorage.getItem(`feedback:${relay}:draft`); } catch { /* Storage is blocked. */ }
  if (draft !== null || /[#&]feedback_(token|error)=/.test(location.hash)) sheet();
}

if (!page.Revision?.open) {
  page.Revision = { ...page.Revision, open: show, signIn: () => sheet().then((widget) => widget.signIn()) };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
}
