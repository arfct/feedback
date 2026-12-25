// Builds a feedback.report/2 envelope (schema/report.v2.schema.json) from what the
// overlay collected. Pure: no browser APIs, so the unit tests run it under Node and
// compare its output with fixtures/v2/report-extension.json.

import { LIMITS, boundBlock, clip, consoleEntry, networkEntry } from "./ring.js";
import { stripQuery } from "./net.js";

export const CLIENT_NAME = "revision-extension";
export const MAX_SCREENSHOTS = 5;
export const MAX_ANNOTATIONS = 20;
export const MAX_ANNOTATION_CHARS = 3000;
export const MAX_MESSAGE = 5000;
const KINDS = new Set(["bug", "idea", "question", "praise", "other"]);
const CHANNELS = new Set(["dev", "preview", "beta", "production"]);

/** An ISO 8601 time with whole seconds, as the fixtures write it. @param {Date | string | number} value */
export function isoSeconds(value) {
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** A fraction of the image, 0 to 1, four places, as version 1 pins. @param {number} value */
export function fraction(value) {
  return Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;
}

/** @param {Record<string, unknown>} obj */
function compact(obj) {
  for (const key of Object.keys(obj)) if (obj[key] === undefined || obj[key] === "") delete obj[key];
  return obj;
}

/** @param {unknown} value */
const line = (value) => (typeof value === "string" && value ? clip(value, 300) : undefined);

/** @param {{ width?: number, height?: number, scale?: number } | undefined} size */
function sizeOf(size) {
  if (!size || !(size.width > 0) || !(size.height > 0)) return undefined;
  return compact({ width: size.width, height: size.height, scale: size.scale && size.scale > 0 ? size.scale : undefined });
}

/** The build fields a page declares, with values the schema would refuse left out. @param {Record<string, unknown> | undefined} app */
function appBlock(app) {
  if (!app) return undefined;
  const out = compact({
    id: line(app.id),
    version: line(app.version),
    build: line(app.build),
    sha: typeof app.sha === "string" && /^[0-9a-f]{7,40}$/.test(app.sha) ? app.sha : undefined,
    branch: line(app.branch),
    channel: typeof app.channel === "string" && CHANNELS.has(app.channel) ? app.channel : undefined,
    iteration: typeof app.iteration === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(app.iteration) ? app.iteration : undefined,
    previewUrl: typeof app.previewUrl === "string" && /^https?:\/\//.test(app.previewUrl) ? app.previewUrl.slice(0, 2000) : undefined,
  });
  return Object.keys(out).length ? out : undefined;
}

/** Up to 20 scalar values with names the schema accepts. @param {Record<string, unknown> | undefined} custom */
function customBlock(custom) {
  if (!custom) return undefined;
  /** @type {Record<string, string | number | boolean>} */
  const out = {};
  for (const [key, value] of Object.entries(custom)) {
    if (Object.keys(out).length >= 20) break;
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,39}$/.test(key)) continue;
    if (typeof value === "string") out[key] = clip(value, 300);
    else if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * @typedef {{ bytes: number, width: number, height: number, scale?: number, mediaType?: string,
 *   route?: string, capturedAt?: Date | string, sha256?: string, label?: string }} Shot
 * @typedef {{ shot: number, x: number, y: number, w?: number, h?: number, text?: string,
 *   target?: Record<string, unknown> }} Note
 * @typedef {{ app?: Record<string, unknown>, origin?: string,
 *   page?: { url?: string, route?: string, title?: string, viewport?: { width: number, height: number, scale?: number } },
 *   device?: Record<string, unknown>, uptime?: number,
 *   console?: { entries: any[], truncated?: boolean }, network?: { entries: any[], truncated?: boolean },
 *   custom?: Record<string, unknown> }} Context
 * @typedef {{ id: string, product?: string, createdAt: Date | string, kind?: string, message?: string,
 *   version: string, notify?: "none" | "status" | "github" | null, reporterName?: string,
 *   shots?: Shot[], notes?: Note[], context?: Context, keepQuery?: boolean }} Inputs
 */

/** @param {Context["device"]} device */
function deviceBlock(device) {
  if (!device) return undefined;
  const out = compact({
    platform: "web",
    osVersion: line(device.osVersion),
    model: line(device.model),
    userAgent: line(device.userAgent),
    locale: line(device.locale),
    timezone: line(device.timezone),
    screen: sizeOf(/** @type {any} */ (device.screen)),
    appearance: device.appearance === "dark" || device.appearance === "light" ? device.appearance : undefined,
  });
  return out;
}

/** What a report says about the page. The Mac app gets the same blocks when it asks. @param {Context} ctx */
export function pageBlocks(ctx) {
  const page = compact({
    url: ctx.page?.url ? clip(ctx.page.url, 2000) : undefined,
    route: line(ctx.page?.route),
    title: line(ctx.page?.title),
    viewport: sizeOf(ctx.page?.viewport),
  });
  return compact({
    app: appBlock(ctx.app),
    surface: ctx.origin ? { kind: "web", origin: clip(ctx.origin, 300) } : undefined,
    page: Object.keys(page).length ? page : undefined,
  });
}

/**
 * One report's envelope for one relay. Local facts are added only here, and removed from
 * anything that goes to a hosted relay.
 * @param {Record<string, any>} envelope
 * @param {{ relay: "local" | "hosted", product: string, destination?: string, local?: { root: string, signal?: string, relay?: string } }} to
 */
export function addressed(envelope, { relay, product, destination, local }) {
  const context = { ...envelope.context };
  delete context["x-local"];
  if (relay === "local" && local) context["x-local"] = compact({ ...local });
  return compact({
    ...envelope,
    product,
    routing: relay === "local" ? { destination: "agent" } : destination ? { destination } : undefined,
    context: Object.keys(context).length ? context : undefined,
  });
}

/**
 * The envelope for one report. Keys are written in the schema's order.
 * @param {Inputs} input
 */
export function buildEnvelope(input) {
  const shots = (input.shots ?? []).slice(0, MAX_SCREENSHOTS);
  const keepQuery = input.keepQuery === true;
  const ctx = input.context ?? {};

  const attachments = shots.map((shot, i) =>
    compact({
      id: `shot-${i + 1}`,
      type: "screenshot",
      mediaType: shot.mediaType ?? "image/png",
      bytes: shot.bytes,
      sha256: shot.sha256,
      size: sizeOf(shot),
      route: line(shot.route),
      capturedAt: shot.capturedAt ? isoSeconds(shot.capturedAt) : undefined,
      label: line(shot.label),
      markup: "burned",
    }),
  );

  let textBudget = MAX_ANNOTATION_CHARS;
  const annotations = (input.notes ?? [])
    .filter((note) => note.shot >= 0 && note.shot < shots.length)
    .slice(0, MAX_ANNOTATIONS)
    .map((note) => {
      const text = (note.text ?? "").trim().slice(0, Math.max(0, textBudget));
      textBudget -= text.length;
      const w = note.w ? fraction(note.w) : 0;
      const h = note.h ? fraction(note.h) : 0;
      return compact({
        attachment: `shot-${note.shot + 1}`,
        x: fraction(note.x),
        y: fraction(note.y),
        w: w > 0 ? w : undefined,
        h: h > 0 ? h : undefined,
        text: text || undefined,
        target: note.target && Object.keys(note.target).length ? note.target : undefined,
      });
    });

  const context = compact({
    ...pageBlocks(ctx),
    device: deviceBlock(ctx.device),
    session: typeof ctx.uptime === "number" && ctx.uptime >= 0 ? { uptime: Math.round(ctx.uptime) } : undefined,
    console: boundBlock(ctx.console, LIMITS.consoleEntries, consoleEntry),
    network: boundBlock(ctx.network, LIMITS.networkEntries, (entry) =>
      networkEntry({ ...entry, url: stripQuery(entry.url, { keepQuery }) }),
    ),
    custom: customBlock(ctx.custom),
  });

  const message = (input.message ?? "").trim().slice(0, MAX_MESSAGE);
  const reporter = input.notify === null ? undefined : compact({ name: line(input.reporterName), notify: input.notify ?? "status" });

  return compact({
    schema: "feedback.report/2",
    id: input.id,
    product: input.product,
    createdAt: isoSeconds(input.createdAt),
    kind: input.kind && KINDS.has(input.kind) ? input.kind : "other",
    message: message || undefined,
    client: { name: CLIENT_NAME, version: input.version, kind: "extension" },
    reporter,
    attachments: attachments.length ? attachments : undefined,
    annotations: annotations.length ? annotations : undefined,
    context: Object.keys(context).length ? context : undefined,
  });
}
