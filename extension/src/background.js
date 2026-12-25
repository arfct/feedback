// Service worker. Opens the overlay on a user gesture (toolbar button, context menu,
// Alt+Shift+F), captures the visible tab, answers the overlay, builds the envelope and
// sends it, and retries reports that did not arrive.

import { ext } from "./lib/shim.js";
import { buildEnvelope, MAX_SCREENSHOTS } from "./lib/envelope.js";
import { dataUrlToBlob, flush, sendReport, sha256Hex } from "./lib/outbox.js";
import { originOf, originPattern } from "./lib/net.js";
import { RelayError, productsFor, rememberChoice } from "./lib/products.js";
import { account, read, relayOrigin, write } from "./lib/settings.js";

const MENU_ID = "send-feedback";
const COMMAND = "send-feedback";
const VERSION = ext.runtime.getManifest().version;
const RETRY_DELAYS_MIN = [0.5, 2, 10, 30];

ext.runtime.onInstalled.addListener(() => {
  ext.contextMenus.create({ id: MENU_ID, title: "Send feedback on this page", contexts: ["page", "selection", "link", "image", "frame"] }, () => void ext.runtime.lastError);
  void retrySoon();
});
ext.runtime.onStartup.addListener(() => void retrySoon());

ext.action.onClicked.addListener((tab) => void invoke(tab));
ext.contextMenus.onClicked.addListener((info, tab) => { if (info.menuItemId === MENU_ID && tab) void invoke(tab); });
ext.commands.onCommand.addListener((command, tab) => { if (command === COMMAND && tab) void invoke(tab); });

// Retries queued reports on an alarm, which wakes the worker after Chrome has stopped it.
// Back-off of 30 seconds, 2, 10 and then every 30 minutes; also on browser start and on
// every invocation. The step lives in session storage, which outlives the worker.
const RETRY_ALARM = "outbox-retry";
let flushing = false;
async function retrySoon() {
  if (flushing) return;
  flushing = true;
  try {
    const results = await flush().catch(() => ({}));
    const left = Object.values(results).filter((state) => state === "queued").length;
    if (left === 0) {
      await ext.alarms.clear(RETRY_ALARM);
      await ext.storage.session.set({ retryStep: 0 });
      return;
    }
    await scheduleRetry();
  } finally {
    flushing = false;
  }
}

async function scheduleRetry() {
  const { retryStep = 0 } = await ext.storage.session.get("retryStep");
  await ext.storage.session.set({ retryStep: retryStep + 1 });
  await ext.alarms.create(RETRY_ALARM, { delayInMinutes: RETRY_DELAYS_MIN[Math.min(retryStep, RETRY_DELAYS_MIN.length - 1)] });
}
ext.alarms.onAlarm.addListener((alarm) => { if (alarm.name === RETRY_ALARM) void retrySoon(); });

/** @param {number} tabId */
async function overlayOpen(tabId) {
  try {
    const answer = await ext.tabs.sendMessage(tabId, { type: "ping" });
    return answer?.open === true ? "open" : "loaded";
  } catch {
    return "absent";
  }
}

/**
 * The visible part of the window's active tab. Chrome sometimes fails right after a tab
 * switch, before the tab has painted ("image readback failed"), so it is tried 3 times.
 * @param {number} windowId
 */
async function capture(windowId) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ext.tabs.captureVisibleTab(windowId, { format: "png" });
    } catch (e) {
      // Chrome allows 2 captures per second; the waits also stay under that.
      if (attempt >= 3 || !/readback|MAX_CAPTURE|quota/i.test(String(/** @type {Error} */ (e).message))) throw e;
      await new Promise((r) => setTimeout(r, 300 * attempt));
    }
  }
}

/**
 * Opens the overlay on a tab, or closes it when it is already open.
 * @param {chrome.tabs.Tab} tab
 */
async function invoke(tab) {
  void retrySoon();
  if (tab.id === undefined) return;
  const origin = originOf(tab.url);
  if (!origin) {
    await badge(tab.id, "This page can't be reported on: only http and https pages.");
    return;
  }
  const state = await overlayOpen(tab.id);
  if (state === "open") {
    await ext.tabs.sendMessage(tab.id, { type: "close" });
    return;
  }
  // The screenshot is taken before the overlay is injected, so it never shows the overlay.
  let shot;
  try {
    shot = await capture(tab.windowId);
  } catch (e) {
    await badge(tab.id, "Chrome refused the screenshot: " + /** @type {Error} */ (e).message);
    return;
  }
  await ext.action.setBadgeText({ tabId: tab.id, text: "" });
  await ext.action.setTitle({ tabId: tab.id, title: "" });
  if (state === "absent") {
    await ext.scripting.executeScript({ target: { tabId: tab.id }, files: ["build/overlay.js"] });
  }
  const { debugOpenShadow } = await read("debugOpenShadow");
  await ext.tabs.sendMessage(tab.id, { type: "open", shot, capturedAt: new Date().toISOString(), openShadow: debugOpenShadow === true });
}

/** @param {number} tabId @param {string} message */
async function badge(tabId, message) {
  await ext.action.setBadgeText({ tabId, text: "!" });
  await ext.action.setTitle({ tabId, title: message });
}

/** The overlay's view of the account, the product choice and recording for an origin. @param {string} origin */
async function stateFor(origin) {
  const { token, login } = await account();
  const recording = await recordingOn(origin);
  if (!token) return { signedIn: false, login: null, products: null, recording };
  try {
    return { signedIn: true, login, products: await productsFor(origin), recording };
  } catch (e) {
    if (e instanceof RelayError && e.status === 401) return { signedIn: false, login: null, products: null, recording, error: "Your sign-in has expired. Sign in again." };
    return { signedIn: true, login, products: null, recording, error: /** @type {Error} */ (e).message };
  }
}

/** @param {string} origin */
const scriptId = (origin) => "recorder-" + origin.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");

/** @param {string} origin */
async function recordingOn(origin) {
  const { recording } = await read("recording");
  return Array.isArray(recording) && recording.includes(origin);
}

/**
 * Starts recording on an origin after its host permission was granted (from permit.html).
 * Registers the main-world recorder for future loads and injects it into open tabs now.
 * @param {string} origin
 */
async function startRecording(origin) {
  const granted = await ext.permissions.contains({ origins: [originPattern(origin)] });
  if (!granted) return { ok: false, error: "Permission was not granted." };
  const id = scriptId(origin);
  const existing = await ext.scripting.getRegisteredContentScripts({ ids: [id] });
  if (existing.length === 0) {
    await ext.scripting.registerContentScripts([{ id, matches: [originPattern(origin)], js: ["build/recorder.js"], runAt: "document_start", world: "MAIN", allFrames: false, persistAcrossSessions: true }]);
  }
  const { recording } = await read("recording");
  const list = Array.isArray(recording) ? recording : [];
  if (!list.includes(origin)) await write({ recording: [...list, origin] });
  for (const tab of await ext.tabs.query({})) {
    if (tab.id !== undefined && originOf(tab.url) === origin) {
      await ext.scripting.executeScript({ target: { tabId: tab.id }, files: ["build/recorder.js"], world: "MAIN" }).catch(() => {});
    }
  }
  return { ok: true };
}

/** @param {string} origin */
async function stopRecording(origin) {
  await ext.scripting.unregisterContentScripts({ ids: [scriptId(origin)] }).catch(() => {});
  const { recording } = await read("recording");
  const list = (Array.isArray(recording) ? recording : []).filter((o) => o !== origin);
  await write({ recording: list });
  // Keep the permission if another recorded origin shares the host pattern.
  if (!list.some((o) => originPattern(o) === originPattern(origin))) {
    await ext.permissions.remove({ origins: [originPattern(origin)] }).catch(() => false);
  }
  return { ok: true };
}

/**
 * Reads React's development fibre for the element the overlay marked, in the page's
 * main world (activeTab allows it). Best effort: null for anything else.
 * @param {string} nonce
 */
function reactTarget(nonce) {
  const el = document.querySelector(`[data-revision-pick="${nonce}"]`);
  if (!el) return null;
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
  if (!key) return null;
  /** @type {any} */
  const fiber = /** @type {any} */ (el)[key];
  // Production builds have no _debugOwner field and minified names.
  if (!fiber || !("_debugOwner" in fiber)) return null;
  let component = null;
  let source = null;
  for (let f = fiber; f && (!component || !source); f = f.return) {
    if (!source && f._debugSource?.fileName) {
      const file = String(f._debugSource.fileName);
      const at = file.search(/\/(src|app|components|pages)\//);
      source = `${at >= 0 ? file.slice(at + 1) : file.split("/").pop()}:${f._debugSource.lineNumber}`;
    }
    const type = f.type;
    if (!component && type && typeof type !== "string") {
      const name = type.displayName || type.name || type.render?.displayName || type.render?.name || type.type?.displayName || type.type?.name;
      if (name) component = name;
    }
  }
  return component || source ? { component, source } : null;
}

/**
 * Builds the envelope from the overlay's draft and sends it.
 * @param {any} draft
 */
async function send(draft) {
  const shots = draft.shots.slice(0, MAX_SCREENSHOTS);
  const blobs = shots.map((/** @type {{ dataUrl: string }} */ s) => dataUrlToBlob(s.dataUrl));
  const hashes = await Promise.all(blobs.map(sha256Hex));
  const { login } = await account();
  const envelope = buildEnvelope({
    id: draft.id,
    product: draft.product,
    createdAt: new Date(),
    kind: draft.kind,
    message: draft.message,
    version: VERSION,
    notify: "status",
    shots: shots.map((/** @type {any} */ s, /** @type {number} */ i) => ({
      bytes: blobs[i].size,
      sha256: hashes[i],
      mediaType: blobs[i].type,
      width: s.width,
      height: s.height,
      scale: s.scale,
      route: s.route,
      capturedAt: s.capturedAt,
    })),
    notes: draft.notes,
    context: draft.context,
    keepQuery: draft.keepQuery === true,
  });
  const parts = shots.map((/** @type {any} */ s, /** @type {number} */ i) => ({ id: `shot-${i + 1}`, mediaType: blobs[i].type, dataUrl: s.dataUrl }));
  const outcome = await sendReport(envelope, parts);
  if (outcome.state === "queued") void scheduleRetry();
  return { ...outcome, login };
}

/** @type {Record<string, (msg: any, sender: chrome.runtime.MessageSender) => Promise<unknown>>} */
const handlers = {
  async state(msg) { return stateFor(msg.origin); },
  async capture(_msg, sender) {
    if (!sender.tab?.windowId) throw new Error("No tab");
    return { shot: await capture(sender.tab.windowId), capturedAt: new Date().toISOString() };
  },
  async choose(msg) { await rememberChoice(msg.origin, msg.product); return { ok: true }; },
  async send(msg) { return send(msg.draft); },
  async react(msg, sender) {
    if (sender.tab?.id === undefined) return null;
    const [result] = await ext.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] }, world: "MAIN", func: reactTarget, args: [msg.nonce] });
    return result?.result ?? null;
  },
  async options() { await ext.runtime.openOptionsPage(); return { ok: true }; },
  async permit(msg) {
    const url = ext.runtime.getURL(`src/permit.html?origin=${encodeURIComponent(msg.origin)}`);
    await ext.windows.create({ url, type: "popup", width: 420, height: 360 });
    return { ok: true };
  },
  async startRecording(msg) { return startRecording(msg.origin); },
  async stopRecording(msg) { return stopRecording(msg.origin); },
  async relay() { return { relay: await relayOrigin() }; },
  async retry() { await retrySoon(); return { ok: true }; },
};

ext.runtime.onMessage.addListener((msg, sender, reply) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler(msg, sender).then(
    (value) => reply({ ok: true, value }),
    (e) => reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
  return true;
});

// The Playwright test reaches the same entry point the command uses, for runs where the
// browser does not deliver the shortcut to the extension.
/** @type {any} */ (globalThis).revisionInvoke = invoke;
/** @type {any} */ (globalThis).revisionRetryNow = retrySoon;
