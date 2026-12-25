// Sending reports. A report is written to storage.local before the first attempt, so a
// failed send (or a service worker that stops mid-send) is retried later with the same id.
// A relay treats the id as the idempotency key, so a retry of a report that did arrive
// returns the first receipt with replayed: true.
//
// One report can go to the local relay, the hosted relay or both. Each send has its own
// state, and neither waits for the other.

import { addressed } from "./envelope.js";
import { connect } from "./local.js";
import { account, read, relayOrigin, write } from "./settings.js";

const OUTBOX = "outbox";
const MAX_TRIES = 20;

/** @typedef {{ id: string, mediaType: string, dataUrl: string }} Part */
/** @typedef {"local" | "hosted"} Where */
/**
 * @typedef {{ product: string, state: "queued" | "failed" | "sent", tries: number, error?: string, receipt?: any,
 *   root?: string, signal?: string, register?: boolean, relay?: string, destination?: string }} Target
 *   local: root, signal, register. hosted: relay, destination.
 */
/** @typedef {{ envelope: Record<string, any>, parts: Part[], queuedAt: number, to: Partial<Record<Where, Target>> }} Pending */

/** @param {string} dataUrl */
export function dataUrlToBlob(dataUrl) {
  const [head, data] = dataUrl.split(",", 2);
  const mediaType = /^data:([^;,]+)/.exec(head)?.[1] ?? "application/octet-stream";
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mediaType });
}

/** @param {Blob} blob */
export async function sha256Hex(blob) {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** @returns {Promise<Record<string, Pending>>} */
export async function pending() {
  const { [OUTBOX]: box } = await read(OUTBOX);
  return box && typeof box === "object" ? box : {};
}

/** @type {Promise<unknown>} */
let last = Promise.resolve();
/** Changes the outbox, one change at a time. @template T @param {(box: Record<string, Pending>) => T} change @returns {Promise<T>} */
function update(change) {
  const next = last.then(async () => {
    const box = await pending();
    const result = change(box);
    await write({ [OUTBOX]: box });
    return result;
  });
  last = next.catch(() => {});
  return next;
}

/** Whether a failed attempt should be tried again later. @param {number} status */
const retryable = (status) => status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;

const failure = (/** @type {number} */ status, /** @type {string} */ message) => Object.assign(new Error(message), { status });

/** @param {Record<string, any>} envelope @param {Part[]} parts */
function formOf(envelope, parts) {
  const form = new FormData();
  form.append("report", new Blob([JSON.stringify(envelope)], { type: "application/json" }), "report.json");
  for (const part of parts) form.append(part.id, dataUrlToBlob(part.dataUrl), `${part.id}.${part.mediaType === "image/jpeg" ? "jpg" : "png"}`);
  return form;
}

/** One POST /v2/reports for each relay. Returns the receipt, or throws with `status`. @type {Record<Where, (item: Pending, target: Target) => Promise<any>>} */
const post = {
  async local({ envelope, parts }, { product, root = "", signal, register }) {
    const relay = await connect();
    if (register) product = (await relay.call("/local/v1/projects", { method: "POST", body: { root } })).project.id;
    const local = { root, signal, relay: relay.instance };
    return relay.call("/v2/reports", { method: "POST", body: formOf(addressed(envelope, { relay: "local", product, local }), parts), timeout: 20_000 });
  },
  async hosted({ envelope, parts }, { product, destination, relay }) {
    const [current, { token }] = await Promise.all([relayOrigin(), account()]);
    if (!current || current !== relay) throw failure(400, `This report was for ${relay}, which is no longer your hosted relay.`);
    const body = formOf(addressed(envelope, { relay: "hosted", product, destination }), parts);
    const res = await fetch(`${relay}/v2/reports`, { method: "POST", body, headers: token ? { Authorization: `token ${token}` } : {} })
      .catch(() => { throw failure(0, "The relay could not be reached."); });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) throw failure(res.status, answer.message ?? `The relay answered ${res.status}.`);
    return answer;
  },
};

/** Reports too large for storage.local, which holds 10 MB. They are lost when the worker stops. @type {Map<string, Pending>} */
const unsaved = new Map();

/** Keeps a report until every send has arrived. @param {Record<string, any>} envelope @param {Part[]} parts @param {Pending["to"]} to */
export async function queue(envelope, parts, to) {
  const item = { envelope, parts, to, queuedAt: Date.now() };
  unsaved.delete(envelope.id);
  try {
    await update((box) => { box[envelope.id] = item; });
  } catch (e) {
    console.warn("Could not keep the report for retry", e);
    unsaved.set(envelope.id, item);
  }
}

/** @type {Map<string, Promise<Target>>} */
const running = new Map();
/** Sends one report to one relay, once. A second call during a send gets the same answer. @param {string} id @param {Where} where */
export function deliver(id, where) {
  const key = `${id} ${where}`;
  const attempt = running.get(key) ?? send(id, where).finally(() => running.delete(key));
  running.set(key, attempt);
  return attempt;
}

/** @param {string} id @param {Where} where @returns {Promise<Target>} */
async function send(id, where) {
  const item = unsaved.get(id) ?? (await pending())[id];
  const target = item?.to[where];
  if (!target) throw new Error("This report is no longer waiting.");
  if (target.state === "sent") return target;
  /** @type {Partial<Target>} */
  let result;
  try {
    result = { state: "sent", receipt: await post[where](item, target), error: undefined };
  } catch (e) {
    const { status = 400, message } = /** @type {any} */ (e);
    // Being offline is not counted: a report waits as long as it has to.
    const tries = target.tries + (status === 0 ? 0 : 1);
    const again = retryable(status) && tries < MAX_TRIES && !unsaved.has(id);
    result = { state: again ? "queued" : "failed", tries, error: message };
  }
  Object.assign(target, result);
  const settled = (/** @type {Pending} */ p) => Object.values(p.to).every((t) => t.state === "sent");
  if (unsaved.has(id)) {
    if (settled(item)) {
      unsaved.delete(id);
      await linkIssue(item);
    }
    return target;
  }
  const done = await update((box) => {
    const kept = box[id];
    if (!kept?.to[where]) return null;
    Object.assign(kept.to[where], result);
    if (!settled(kept)) return null;
    delete box[id];
    return kept;
  });
  if (done) await linkIssue(done);
  return target;
}

/** Tells the local relay where the hosted relay filed the same report, so an agent finds the issue. @param {Pending} item */
async function linkIssue({ envelope, to }) {
  const url = to.hosted?.receipt?.deliveries?.find((/** @type {any} */ d) => d.url)?.url;
  if (!to.local || !url?.startsWith("https://")) return;
  const relay = await connect();
  await relay.call(`/v2/reports/${envelope.id}/events`, { method: "POST", body: { type: "link", kind: "issue", url } }).catch(() => {});
}

/** Drops a report that has not arrived. @param {string} id */
export const discard = (id) => update((box) => { delete box[id]; });

/**
 * Tries every send that waits once, oldest first. Returns how many still wait.
 * @param {{ failed?: boolean }} [options] also try the ones a relay refused
 */
export async function flush({ failed = false } = {}) {
  let left = 0;
  for (const [id, item] of Object.entries(await pending()).sort(([, a], [, b]) => a.queuedAt - b.queuedAt)) {
    for (const where of /** @type {Where[]} */ (Object.keys(item.to))) {
      const { state } = /** @type {Target} */ (item.to[where]);
      if (state !== "queued" && !(failed && state === "failed")) continue;
      // The person may discard a report while this runs.
      const result = await deliver(id, where).catch(() => null);
      if (result?.state === "queued") left++;
    }
  }
  return left;
}
