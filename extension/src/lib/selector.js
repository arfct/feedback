// What a pin points at, in terms a coding agent can search a repository for.
// Runs in the overlay's content script; also loaded by the unit tests under jsdom.

const MAX_TEXT = 500;
const MAX_LINE = 300;

/** CSS.escape where the environment has it; the same rules otherwise (jsdom has no CSS.escape). @param {string} value */
export function cssEscape(value) {
  if (globalThis.CSS?.escape) return globalThis.CSS.escape(value);
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    const code = value.charCodeAt(i);
    if (code === 0) out += "\uFFFD";
    else if ((code >= 1 && code <= 31) || code === 127 || (i === 0 && code >= 48 && code <= 57) || (i === 1 && code >= 48 && code <= 57 && value[0] === "-"))
      out += "\\" + code.toString(16) + " ";
    else if (i === 0 && ch === "-" && value.length === 1) out += "\\-";
    else if (code >= 128 || ch === "-" || ch === "_" || /[0-9A-Za-z]/.test(ch)) out += ch;
    else out += "\\" + ch;
  }
  return out;
}

/** A quoted attribute value for a selector. @param {string} value */
function quoted(value) {
  return '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\a ") + '"';
}

/** @param {Element} el @param {string} selector */
function uniqueIn(el, selector) {
  try {
    const found = el.ownerDocument.querySelectorAll(selector);
    return found.length === 1 && found[0] === el;
  } catch {
    return false;
  }
}

/** The element's own segment: tag, plus :nth-of-type when a sibling has the same tag. @param {Element} el @param {boolean} [forceIndex] */
function segment(el, forceIndex = false) {
  const tag = el.localName;
  const parent = el.parentElement;
  if (!parent) return tag;
  const same = Array.from(parent.children).filter((child) => child.localName === tag);
  if (same.length === 1 && !forceIndex) return tag;
  return `${tag}:nth-of-type(${same.indexOf(el) + 1})`;
}

/** An anchor for this element if its id or data-testid is unique in the document. @param {Element} el */
function anchor(el) {
  const id = el.getAttribute("id");
  if (id) {
    const selector = "#" + cssEscape(id);
    if (uniqueIn(el, selector)) return selector;
  }
  const testId = el.getAttribute("data-testid");
  if (testId) {
    const selector = `[data-testid=${quoted(testId)}]`;
    if (uniqueIn(el, selector)) return selector;
  }
  return null;
}

/**
 * A CSS selector unique in the element's document at the time of the call:
 * the element's id, then its data-testid, then the shortest path of tag and
 * :nth-of-type segments from the element up to the nearest anchored ancestor
 * (unique id or data-testid) or the root.
 * @param {Element} el
 */
export function buildSelector(el) {
  const own = anchor(el);
  if (own) return own;
  /** @type {string[]} */
  const plain = [];
  /** @type {string[]} */
  const indexed = [];
  /** @type {Element | null} */
  let node = el;
  while (node) {
    const parent = /** @type {Element | null} */ (node.parentElement);
    plain.unshift(segment(node));
    indexed.unshift(segment(node, true));
    const above = parent ? anchor(parent) : null;
    const prefix = above ? above + " > " : "";
    // Shortest first: the path with plain tags, then the same path with every level indexed.
    for (const parts of [plain, indexed]) {
      const selector = prefix + parts.join(" > ");
      if (uniqueIn(el, selector)) return selector;
    }
    // An anchored path that is still not unique (duplicate ids in a broken document) keeps climbing.
    node = parent;
  }
  // The full indexed path from the root is unique by construction.
  return ":root > " + indexed.slice(1).join(" > ");
}

const IMPLICIT_ROLES = /** @type {Record<string, string>} */ ({
  button: "button", nav: "navigation", main: "main", header: "banner", footer: "contentinfo",
  aside: "complementary", form: "form", dialog: "dialog", ul: "list", ol: "list", li: "listitem",
  table: "table", tr: "row", td: "cell", th: "columnheader", select: "combobox", textarea: "textbox",
  img: "img", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
  progress: "progressbar", option: "option", summary: "button", article: "article", section: "region",
});

/** @param {Element} el */
export function roleOf(el) {
  const explicit = el.getAttribute("role")?.trim().split(/\s+/)[0];
  if (explicit) return explicit;
  const tag = el.localName;
  if (tag === "a" || tag === "area") return el.hasAttribute("href") ? "link" : undefined;
  if (tag === "input") {
    const type = (el.getAttribute("type") || "text").toLowerCase();
    if (["button", "submit", "reset", "image"].includes(type)) return "button";
    if (type === "checkbox") return "checkbox";
    if (type === "radio") return "radio";
    if (type === "range") return "slider";
    if (type === "number") return "spinbutton";
    if (type === "search") return "searchbox";
    if (type === "hidden") return undefined;
    return "textbox";
  }
  return IMPLICIT_ROLES[tag];
}

/** @param {string | null | undefined} text */
function squash(text) {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** @param {Element} el */
function visibleText(el) {
  const inner = /** @type {HTMLElement} */ (el).innerText;
  return squash(typeof inner === "string" ? inner : el.textContent);
}

/** The accessible name, by the common steps of the accessible-name algorithm. @param {Element} el */
export function nameOf(el) {
  const doc = el.ownerDocument;
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const text = squash(labelledBy.split(/\s+/).map((id) => doc.getElementById(id)?.textContent ?? "").join(" "));
    if (text) return text;
  }
  const label = squash(el.getAttribute("aria-label"));
  if (label) return label;
  const tag = el.localName;
  if (["input", "select", "textarea"].includes(tag)) {
    const id = el.getAttribute("id");
    const forLabel = id ? doc.querySelector(`label[for=${quoted(id)}]`) : null;
    const wrapping = el.closest("label");
    const text = squash((forLabel ?? wrapping)?.textContent);
    if (text) return text;
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (["submit", "button", "reset"].includes(type)) {
      const value = squash(el.getAttribute("value"));
      if (value) return value;
    }
    const placeholder = squash(el.getAttribute("placeholder"));
    if (placeholder) return placeholder;
  }
  if (tag === "img" || tag === "area" || (tag === "input" && el.getAttribute("type") === "image")) {
    const alt = squash(el.getAttribute("alt"));
    if (alt) return alt;
  }
  const role = roleOf(el);
  if (role && ["button", "link", "heading", "option", "tab", "menuitem", "checkbox", "radio", "cell", "columnheader", "listitem"].includes(role)) {
    const text = visibleText(el);
    if (text) return text;
  }
  return squash(el.getAttribute("title")) || undefined;
}

/**
 * The annotation target for an element: selector, role, name, identifier, text and rect
 * in CSS pixels of the viewport. Empty fields are left out.
 * @param {Element} el
 */
export function targetFor(el) {
  /** @type {Record<string, unknown>} */
  const target = { selector: buildSelector(el).slice(0, 1000) };
  const role = roleOf(el);
  if (role) target.role = role;
  const name = nameOf(el);
  if (name) target.name = name.slice(0, MAX_LINE);
  const identifier = el.getAttribute("data-testid") || el.getAttribute("id");
  if (identifier) target.identifier = identifier.slice(0, MAX_LINE);
  const text = visibleText(el);
  if (text) target.text = text.slice(0, MAX_TEXT);
  const box = el.getBoundingClientRect();
  target.rect = { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) };
  return target;
}
