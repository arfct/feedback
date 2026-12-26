// POST /v2/reports and the read endpoints, and the /v1/reports shim's way into the store.
import type { Image } from "../assets";
import type { Meta } from "../body";
import { attempt, deliverPrimary, deliverSecondaries, mirrorEvent, publicOrigin, routesFor, type Route } from "../destinations";
import { failure, json } from "../http";
import { findProduct, productSettings, type Product } from "../products";
import { limitReports } from "../ratelimit";
import type { Point, Shot } from "../review";
import {
  addEvent, claim, getAttachment, getReport, listAttachments, listDeliveries, listEvents, listReports, ownerOf, putReport, recordDelivery,
  release, setStatus, sha256Hex, STATUSES, type ReportStatus, type StoredReport, type NewAttachment, type EnvelopeJson,
} from "../store";
import { authorizeReport, pushAccess, reportAccess, statusToken, type Sender } from "./credentials";
import { envelopeTitle, LIMITS, maxBytes, parseEnvelope, schema, type Envelope } from "./envelope";

const NO_STORE = { "Cache-Control": "private, no-store", Vary: "Authorization, X-Feedback-Status-Token" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const invalid = (path: string, message: string) => json({ error: "invalid_envelope", message, path }, 400);

// ---------------------------------------------------------------------------------------
// POST /v2/reports

interface Parsed { raw: unknown; parts: Map<string, File> }

async function readBody(request: Request): Promise<Parsed | Response> {
  if (Number(request.headers.get("Content-Length") ?? 0) > LIMITS.requestBytes + 1024 * 1024) return failure(413, "too_large", "A report is limited to 25 MB.");
  const type = request.headers.get("Content-Type") ?? "";
  if (type.startsWith("application/json")) {
    try { return { raw: await request.json(), parts: new Map() }; } catch { return invalid("", "The body is not JSON."); }
  }
  if (!type.startsWith("multipart/form-data")) return failure(415, "unsupported_media_type", "Send multipart/form-data with a report part, or application/json.");
  let form: FormData;
  try { form = await request.formData(); } catch { return failure(400, "bad_form", "The multipart body could not be read."); }
  const report = form.get("report");
  if (report === null) return invalid("", "The multipart body has no report part.");
  let raw: unknown;
  try { raw = JSON.parse(typeof report === "string" ? report : await report.text()); } catch { return invalid("", "The report part is not JSON."); }
  const parts = new Map<string, File>();
  for (const [name, value] of form.entries()) if (name !== "report" && typeof value !== "string") parts.set(name, value);
  return { raw, parts };
}

function sniffImage(bytes: ArrayBuffer): "image/png" | "image/jpeg" | "image/webp" | null {
  const h = new Uint8Array(bytes.slice(0, 12));
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => h[i] === b)) return "image/png";
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return "image/jpeg";
  if (String.fromCharCode(...h.slice(0, 4)) === "RIFF" && String.fromCharCode(...h.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/** Each listed attachment's bytes, checked against its entry. */
async function readAttachments(envelope: Envelope, parts: Map<string, File>): Promise<NewAttachment[] | Response> {
  const out: NewAttachment[] = [];
  let total = 0;
  for (const [i, a] of (envelope.attachments ?? []).entries()) {
    if (a.type === "video") return failure(415, "unsupported_attachment", "Video attachments are not accepted yet.");
    const part = parts.get(a.id);
    if (!part) return failure(422, "missing_part", `The attachment ${a.id} has no part of that name.`);
    if (part.size > maxBytes(a.type)) return failure(413, "too_large", `The attachment ${a.id} is larger than this type allows.`);
    total += part.size;
    if (total > LIMITS.requestBytes) return failure(413, "too_large", "A report's attachments must be 25 MB or smaller together.");
    const bytes = await part.arrayBuffer();
    if (a.bytes !== undefined && a.bytes !== bytes.byteLength) return invalid(`/attachments/${i}/bytes`, `The part is ${bytes.byteLength} bytes.`);
    const sha256 = await sha256Hex(bytes);
    if (a.sha256 !== undefined && a.sha256 !== sha256) return invalid(`/attachments/${i}/sha256`, "The part's SHA-256 differs.");
    if (a.type === "screenshot" || a.type === "image") {
      const sniffed = sniffImage(bytes);
      if (!sniffed || sniffed !== a.mediaType) return failure(415, "unsupported_attachment", `The attachment ${a.id} must be a PNG, JPEG or WebP matching its mediaType.`);
    }
    out.push({ id: a.id, type: a.type, mediaType: a.mediaType, bytes, sha256 });
  }
  return out;
}

export interface Receipt {
  id: string;
  number: number;
  status: ReportStatus;
  statusUrl: string;
  deliveries: { adapter: string; state: string; url?: string }[];
  replayed: boolean;
}

export async function receipt(env: Env, report: StoredReport, replayed: boolean): Promise<Receipt> {
  const deliveries = (await listDeliveries(env, report.id)).map((d) => ({ adapter: d.adapter, state: d.state, ...(d.url ? { url: d.url } : {}) }));
  return {
    id: report.id, number: report.number, status: report.status,
    statusUrl: `${publicOrigin(env)}/r/${report.id}#${await statusToken(env, report.id)}`,
    deliveries, replayed,
  };
}

function reporterOf(sender: Sender): string | null {
  return sender.kind === "github" ? sender.login : null;
}

export async function handlePostReport(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const product = findProduct(env, (body.raw as { product?: unknown } | null)?.product as string | undefined);
  const parsed = parseEnvelope(body.raw, { keepQuery: product?.keepQuery === true });
  if ("invalid" in parsed) return invalid(parsed.invalid.path, parsed.invalid.message);
  const envelope = parsed.envelope;
  if (!product) return failure(400, "unknown_product", "Unknown product.");

  const sender = await authorizeReport(request, env, product, envelope);
  if (sender instanceof Response) return sender;
  // A chosen destination must be one the product lists for this sender.
  const chosen = envelope.routing?.destination;
  const destinations = routesFor(env, product, sender.kind === "github" && sender.repo.canPush ? "developer" : "user")
    .filter((d) => chosen === undefined || d.adapter === chosen);
  if (chosen !== undefined && !destinations.length) return invalid("/routing/destination", "This product has no such destination.");
  // A person who can push is not held to the per-address limit; everyone else is.
  if (!(sender.kind === "github" && sender.repo.canPush)) {
    const limit = await limitReports(env, address);
    if (!limit.allowed) {
      const seconds = Math.ceil(limit.retryAfterMs / 1000);
      return failure(429, "rate_limited", `Too many reports from this address; try again in ${seconds} seconds.`, { "Retry-After": String(seconds) });
    }
  }

  const attachments = await readAttachments(envelope, body.parts);
  if (attachments instanceof Response) return attachments;

  const put = await putReport(env, {
    envelope: envelope as unknown as EnvelopeJson,
    owner: ownerOf(env, product.id),
    title: envelopeTitle(envelope),
    attachments,
    reporterLogin: reporterOf(sender),
    statusTokenHash: await sha256Hex(await statusToken(env, envelope.id)),
    destinations,
  });
  if (put.outcome === "conflict") return failure(409, "id_conflict", "A different report was already sent with this id.");
  if (put.outcome === "created") {
    await deliverPrimary(env, put.report);
    ctx.waitUntil(deliverSecondaries(env, put.report.id));
  }
  const report = (await getReport(env, put.report.id))!;
  console.log(JSON.stringify({ event: "report", version: 2, product: product.id, outcome: put.outcome, number: report.number, as: sender.kind, attachments: attachments.length }));
  return json(await receipt(env, report, put.outcome === "replayed"), put.outcome === "replayed" ? 200 : 201);
}

// ---------------------------------------------------------------------------------------
// Reads and events

function view(report: StoredReport) {
  return {
    id: report.id, product: report.product, number: report.number, status: report.status, kind: report.kind, title: report.title,
    reporter: report.reporterLogin, iteration: report.iteration, sha: report.sha, route: report.route,
    duplicateOf: report.duplicateOf, claimedBy: report.claimedBy,
    claimExpiresAt: report.claimExpiresAt ? new Date(report.claimExpiresAt).toISOString() : null,
    fixedIn: report.fixedIn,
    createdAt: new Date(report.createdAt).toISOString(), updatedAt: new Date(report.updatedAt).toISOString(),
  };
}

async function fullView(env: Env, report: StoredReport) {
  const deliveries = (await listDeliveries(env, report.id)).map((d) => ({
    adapter: d.adapter, position: d.position, state: d.state, attempts: d.attempts, url: d.url, error: d.error,
    nextAttemptAt: d.nextAttemptAt ? new Date(d.nextAttemptAt).toISOString() : null,
  }));
  const thread = (await listEvents(env, report.id)).map((e) => ({ id: e.id, at: new Date(e.at).toISOString(), actor: e.actor, actorKind: e.actorKind, type: e.type, body: e.body }));
  const attachments = (await listAttachments(env, report.id)).map((a) => ({ id: a.id, type: a.type, mediaType: a.mediaType, bytes: a.bytes, sha256: a.sha256, available: !!a.r2Key }));
  return { ...view(report), envelope: report.envelope, deliveries, thread, attachments };
}

async function loadReport(env: Env, id: string): Promise<{ report: StoredReport; product: Product } | Response> {
  const report = UUID.test(id) ? await getReport(env, id) : null;
  const product = report ? findProduct(env, report.product) : undefined;
  if (!report || !product) return failure(404, "not_found", "No such report.");
  return { report, product };
}

const EVENT_LIMITS = { text: 5000, url: 2000 };
const LINK_KINDS = ["pull_request", "commit", "preview", "issue"];
const VERDICTS = ["works", "still_broken"];

async function postEvent(request: Request, env: Env, ctx: ExecutionContext, report: StoredReport, product: Product): Promise<Response> {
  let input: Record<string, unknown>;
  try { input = await request.json(); } catch { return failure(400, "bad_json", "Send a JSON object."); }
  if (!input || typeof input !== "object" || Array.isArray(input)) return failure(400, "bad_json", "Send a JSON object.");
  const access = await reportAccess(request, env, product, report.id);
  if (access instanceof Response) return access;
  const type = input.type;

  if (access.as === "reporter") {
    if (type !== "verdict") return failure(403, "not_permitted", "The status token may only add a verdict.");
    if (!VERDICTS.includes(input.verdict as string)) return failure(400, "bad_event", "verdict is works or still_broken.");
    const text = typeof input.text === "string" ? input.text.slice(0, EVENT_LIMITS.text) : undefined;
    const event = await addEvent(env, report.id, { actor: { name: "reporter", kind: "reporter" }, type: "verdict", body: { verdict: input.verdict, ...(text ? { text } : {}) } });
    return json({ event }, 201, NO_STORE);
  }

  const actor = { name: access.login, kind: (input.actorKind === "agent" ? "agent" : "person") as "agent" | "person" };
  switch (type) {
    case "reply": {
      if (typeof input.text !== "string" || !input.text.trim() || input.text.length > EVENT_LIMITS.text) return failure(400, "bad_event", "A reply needs text of 1 to 5000 characters.");
      const event = await addEvent(env, report.id, { actor, type: "reply", body: { text: input.text } });
      ctx.waitUntil(mirrorEvent(env, report, event));
      return json({ event }, 201, NO_STORE);
    }
    case "link": {
      const url = typeof input.url === "string" && input.url.length <= EVENT_LIMITS.url && URL.canParse(input.url) ? new URL(input.url) : null;
      if (!LINK_KINDS.includes(input.kind as string) || !url || url.protocol !== "https:") return failure(400, "bad_event", "A link needs a kind (pull_request, commit, preview, issue) and an https url.");
      const event = await addEvent(env, report.id, { actor, type: "link", body: { kind: input.kind, url: url.href } });
      return json({ event }, 201, NO_STORE);
    }
    case "status": {
      const status = input.status as ReportStatus;
      if (!STATUSES.includes(status)) return failure(400, "bad_event", `status is one of ${STATUSES.join(", ")}.`);
      // Open 7: an agent may not set fixed or verified.
      if (actor.kind === "agent" && (status === "fixed" || status === "verified")) return failure(403, "not_permitted", "An agent may not set this status.");
      let duplicateOf: string | null = null;
      if (status === "duplicate") {
        const other = typeof input.duplicateOf === "string" ? await getReport(env, input.duplicateOf) : null;
        if (!other || other.product !== report.product || other.id === report.id) return failure(400, "bad_event", "duplicateOf names another report of this product.");
        duplicateOf = other.id;
      }
      const fixedIn = typeof input.fixedIn === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(input.fixedIn) ? input.fixedIn : undefined;
      const note = typeof input.note === "string" ? input.note.slice(0, 1000) : null;
      const updated = (await setStatus(env, report.id, status, actor, { duplicateOf, fixedIn, note }))!;
      const event = (await listEvents(env, report.id)).filter((e) => e.type === "status").pop()!;
      ctx.waitUntil(mirrorEvent(env, updated, event));
      return json({ event, report: view(updated) }, 201, NO_STORE);
    }
    case "claim": {
      const minutes = typeof input.minutes === "number" ? input.minutes : 30;
      const result = await claim(env, report.id, actor, minutes);
      if (!result.ok) return failure(409, "claimed", `${"holder" in result && result.holder ? result.holder : "Someone"} holds this report.`);
      return json({ report: view(result.report), expiresAt: new Date(result.expiresAt).toISOString() }, 201, NO_STORE);
    }
    case "release": {
      const released = await release(env, report.id, actor, { force: input.force === true });
      if (!released) return failure(409, "not_claimed", "You don't hold this report.");
      return json({ report: view((await getReport(env, report.id))!) }, 201, NO_STORE);
    }
    default:
      return failure(400, "bad_event", "type is reply, link, status, claim or release.");
  }
}

/** GET /v2/reports, GET /v2/reports/<id>, GET .../attachments/<id>, POST .../events. */
export async function handleReadReports(request: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const [, , , id, sub, attachmentId, ...more] = url.pathname.split("/");
  if (more.length || id === "") return failure(404, "not_found", "No such endpoint.");

  if (id === undefined) {
    if (request.method !== "GET") return failure(405, "method_not_allowed", "Method not allowed.");
    const product = findProduct(env, url.searchParams.get("product"));
    if (!product) return failure(400, "unknown_product", "Unknown product.");
    const access = await pushAccess(request, product);
    if (access instanceof Response) return access;
    const statuses = url.searchParams.get("status")?.split(",").filter(Boolean) as ReportStatus[] | undefined;
    if (statuses?.some((s) => !STATUSES.includes(s))) return failure(400, "bad_query", `status is one of ${STATUSES.join(", ")}.`);
    const sinceRaw = url.searchParams.get("since");
    const since = sinceRaw ? Date.parse(sinceRaw) : undefined;
    if (sinceRaw && Number.isNaN(since)) return failure(400, "bad_query", "since is an RFC 3339 time.");
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const page = await listReports(env, {
      product: product.id, status: statuses, iteration: url.searchParams.get("iteration") ?? undefined, since,
      cursor: url.searchParams.get("cursor"), limit: Number.isFinite(limit) ? limit : 50,
    });
    return json({ reports: page.reports.map(view), cursor: page.cursor }, 200, NO_STORE);
  }

  const loaded = await loadReport(env, id);
  if (loaded instanceof Response) return loaded;
  const { report, product } = loaded;

  if (sub === "events" && attachmentId === undefined) {
    if (request.method !== "POST") return failure(405, "method_not_allowed", "Method not allowed.");
    return postEvent(request, env, ctx, report, product);
  }
  if (request.method !== "GET") return failure(405, "method_not_allowed", "Method not allowed.");
  const access = await reportAccess(request, env, product, report.id);
  if (access instanceof Response) return access;

  if (sub === undefined) return json(await fullView(env, report), 200, NO_STORE);
  if (sub === "attachments" && attachmentId) {
    const found = await getAttachment(env, report.id, attachmentId);
    if (!found) return failure(404, "not_found", "No such attachment.");
    if (!found.body) return failure(410, "attachment_deleted", "This attachment's bytes were deleted after the retention period.");
    return new Response(found.body.body, {
      headers: {
        "Content-Type": found.attachment.mediaType,
        "Content-Disposition": "attachment",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
        ...NO_STORE,
      },
    });
  }
  return failure(404, "not_found", "No such endpoint.");
}

export function serveSchema(): Response {
  return json(schema, 200, { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300", "Content-Type": "application/schema+json" });
}

// ---------------------------------------------------------------------------------------
// The /v1/reports shim: the form becomes an envelope and goes into the same store.

export interface V1Report {
  id?: string;
  product: Product;
  message: string;
  images: Image[];
  shots: Shot[];
  pins: Point[];
  meta: Meta;
  origin: string | null;
  assign: boolean;
  createdAt?: string;
}

const PLATFORMS: Record<string, string> = { ios: "ios", ipados: "ios", android: "android", macos: "macos", "mac os": "macos", windows: "windows", linux: "linux", web: "web" };

/** The version 2 envelope for a version 1 report. Values the schema refuses are dropped, never sent on. */
export async function fromV1(input: V1Report): Promise<Envelope> {
  const { meta } = input;
  const line = (v: string | undefined) => (v ? v.slice(0, 300) : undefined);
  const attachments = await Promise.all(input.images.map(async (image, i) => {
    const shot = input.shots[i] ?? {};
    return {
      id: `shot-${i + 1}`, type: "screenshot" as const, mediaType: image.type, bytes: image.bytes.byteLength, sha256: await sha256Hex(image.bytes),
      ...(shot.route ? { route: shot.route } : {}), ...(shot.capturedAt ? { capturedAt: shot.capturedAt } : {}),
      markup: "burned" as const,
    };
  }));
  const annotations = input.images.length ? input.pins.map((p) => ({
    attachment: `shot-${(p.image ?? 0) + 1}`, x: p.x, y: p.y,
    ...(p.w !== undefined ? { w: p.w } : {}), ...(p.h !== undefined ? { h: p.h } : {}),
    ...(p.text ? { text: p.text } : {}),
  })) : [];
  const platform = meta.platform ? PLATFORMS[meta.platform.toLowerCase()] ?? "other" : input.origin ? "web" : undefined;
  const app = { ...(meta.version ? { version: line(meta.version) } : {}), ...(meta.build ? { build: line(meta.build) } : {}) };
  const device = {
    ...(platform ? { platform } : {}), ...(meta.osVersion ? { osVersion: line(meta.osVersion) } : {}), ...(meta.device ? { model: line(meta.device) } : {}),
    ...(meta.userAgent ? { userAgent: line(meta.userAgent) } : {}), ...(meta.locale ? { locale: line(meta.locale) } : {}),
  };
  const uptime = meta.uptime && /^\d+(\.\d+)?$/.test(meta.uptime) ? Number(meta.uptime) : undefined;
  const custom = meta.platform && platform === "other" ? { "v1.platform": line(meta.platform)! } : undefined;
  const context = {
    ...(Object.keys(app).length ? { app } : {}),
    ...(input.origin ? { surface: { kind: "web" as const, origin: input.origin.slice(0, 300) } } : {}),
    ...(meta.route ? { page: { route: line(meta.route) } } : {}),
    ...(Object.keys(device).length ? { device } : {}),
    ...(uptime !== undefined ? { session: { uptime } } : {}),
    ...(custom ? { custom } : {}),
  };
  return {
    schema: "feedback.report/2",
    id: input.id ?? crypto.randomUUID(),
    product: input.product.id,
    createdAt: input.createdAt ?? new Date().toISOString(),
    kind: "other",
    ...(input.message ? { message: input.message } : {}),
    client: { name: "feedback-v1", version: "1", kind: input.origin ? "widget" : "sdk" },
    ...(input.assign ? { routing: { assign: true } } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(annotations.length ? { annotations } : {}),
    ...(Object.keys(context).length ? { context } : {}),
  } as Envelope;
}

/**
 * Stores a version 1 report before it is filed or kept, with one pending deliveries row for
 * each destination. Never fails the version 1 request: an error is logged and null returned.
 */
export async function storeV1(env: Env, input: V1Report, reporterLogin: string | null, destinations: Route[], existing?: { number: number; keys: string[] }): Promise<StoredReport | null> {
  try {
    if (!env.DB || !env.CAPTURES) return null;
    const envelope = await fromV1(input);
    const parsed = parseEnvelope(envelope);
    if ("invalid" in parsed) throw new Error(`v1 envelope invalid at ${parsed.invalid.path}: ${parsed.invalid.message}`);
    const attachments: NewAttachment[] = await Promise.all(input.images.map(async (image, i) => ({
      id: `shot-${i + 1}`, type: "screenshot", mediaType: image.type, bytes: image.bytes, sha256: await sha256Hex(image.bytes),
      ...(existing?.keys[i] ? { r2Key: existing.keys[i] } : {}),
    })));
    const put = await putReport(env, {
      envelope: parsed.envelope as unknown as EnvelopeJson,
      owner: ownerOf(env, input.product.id),
      title: envelopeTitle(parsed.envelope),
      attachments,
      reporterLogin,
      statusTokenHash: await sha256Hex(await statusToken(env, envelope.id)),
      destinations,
      ...(existing ? { number: existing.number } : {}),
    });
    return put.report;
  } catch (e) {
    console.log(JSON.stringify({ event: "store", version: 1, product: input.product.id, outcome: "failed", message: e instanceof Error ? e.message : String(e) }));
    return null;
  }
}

/** Records the outcome of a github or inbox primary on its delivery row. Never retried: a v1 client resends on its own. */
export async function finishV1(env: Env, report: StoredReport | null, primary: Route, response: Response): Promise<void> {
  if (!report) return;
  try {
    if (primary.adapter === "inbox") {
      await attempt(env, report, { ...primary, attempts: 0 }, { retry: false });
      return;
    }
    const ok = response.status === 201;
    const filed = ok ? await response.clone().json() as { issue?: string; number?: number } : {};
    await recordDelivery(env, report.id, "github", primary.position, ok
      ? { state: "delivered", url: filed.issue ?? null, externalId: filed.number !== undefined ? String(filed.number) : null }
      : { state: "failed", error: `The version 1 filing answered ${response.status}.` });
    // The sender saw the failure and will send again: the other destinations wait for that report.
    if (!ok) for (const row of await listDeliveries(env, report.id)) {
      if (row.state === "pending") await recordDelivery(env, report.id, row.adapter, row.position, { state: "failed", error: "The first destination failed." });
    }
  } catch (e) {
    console.log(JSON.stringify({ event: "store", version: 1, outcome: "delivery_not_recorded", message: e instanceof Error ? e.message : String(e) }));
  }
}

/** The settings a v1 report's destination is chosen from, re-exported for the shim. */
export { productSettings };
