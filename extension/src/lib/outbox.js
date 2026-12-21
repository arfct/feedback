// Sending reports. The envelope and its parts are written to storage.local before the
// first attempt, so a failed send (or a service worker that stops mid-send) is retried
// later with the same id. The relay treats the id as the idempotency key, so a retry of
// a report that did arrive returns the first receipt with replayed: true.

import { account, read, relayOrigin, write } from "./settings.js";

const OUTBOX = "outbox";
const MAX_TRIES = 20;

/** @typedef {{ id: string, mediaType: string, dataUrl: string }} Part */
/** @typedef {{ envelope: Record<string, any>, parts: Part[], tries: number, queuedAt: number, lastError?: string }} Pending */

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

/** @param {(box: Record<string, Pending>) => void} change */
async function update(change) {
  const box = await pending();
  change(box);
  await write({ [OUTBOX]: box });
}

/** Whether a failed attempt should be tried again later. @param {number} status */
const retryable = (status) => status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;

/**
 * One POST /v2/reports. Returns the receipt, or throws with `status` and `code`.
 * @param {Pending} item
 */
async function post(item) {
  const [relay, { token }] = await Promise.all([relayOrigin(), account()]);
  const form = new FormData();
  form.append("report", new Blob([JSON.stringify(item.envelope)], { type: "application/json" }), "report.json");
  for (const part of item.parts) {
    const ext = part.mediaType === "image/jpeg" ? "jpg" : "png";
    form.append(part.id, dataUrlToBlob(part.dataUrl), `${part.id}.${ext}`);
  }
  let res;
  try {
    res = await fetch(`${relay}/v2/reports`, { method: "POST", body: form, headers: token ? { Authorization: `token ${token}` } : {} });
  } catch (e) {
    throw Object.assign(new Error("The relay could not be reached."), { status: 0, code: "offline", cause: e });
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.message ?? `The relay answered ${res.status}.`), { status: res.status, code: body.error ?? `http_${res.status}` });
  return body;
}

/**
 * Queues a report and makes the first attempt.
 * @param {Record<string, any>} envelope
 * @param {Part[]} parts
 * @returns {Promise<{ state: "sent", receipt: any } | { state: "queued", error: string } | { state: "failed", error: string, code: string }>}
 */
export async function sendReport(envelope, parts) {
  const item = { envelope, parts, tries: 0, queuedAt: Date.now() };
  try {
    await update((box) => { box[envelope.id] = item; });
  } catch (e) {
    // storage.local holds 10 MB; five large screenshots can exceed it. Send without the safety net.
    console.warn("Could not keep the report for retry", e);
  }
  return attempt(item);
}

/** @param {Pending} item */
async function attempt(item) {
  const id = item.envelope.id;
  try {
    const receipt = await post(item);
    await update((box) => { delete box[id]; });
    return /** @type {const} */ ({ state: "sent", receipt });
  } catch (e) {
    const err = /** @type {{ status: number, code: string, message: string }} */ (e);
    if (retryable(err.status) && item.tries + 1 < MAX_TRIES) {
      await update((box) => {
        if (box[id]) Object.assign(box[id], { tries: item.tries + 1, lastError: err.message });
      });
      return /** @type {const} */ ({ state: "queued", error: err.message });
    }
    await update((box) => { delete box[id]; });
    return /** @type {const} */ ({ state: "failed", error: err.message, code: err.code });
  }
}

let flushing = false;
/** Tries every queued report once, oldest first. Returns the outcomes by id. */
export async function flush() {
  if (flushing) return {};
  flushing = true;
  /** @type {Record<string, string>} */
  const results = {};
  try {
    const box = await pending();
    for (const item of Object.values(box).sort((a, b) => a.queuedAt - b.queuedAt)) {
      const outcome = await attempt(item);
      results[item.envelope.id] = outcome.state;
    }
  } finally {
    flushing = false;
  }
  return results;
}
