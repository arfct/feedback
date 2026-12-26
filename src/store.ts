// The version 2 store (migrations/0003_reports.sql). This is the only module that touches
// the reports, report_attachments, report_events, deliveries and keys tables. Its exported
// functions are the interface agent-mcp and iterations build on: keep their names stable,
// and keep an alias when one must change.

import { findProduct, productOwner } from "./products";

export const STATUSES = ["new", "triaged", "claimed", "fix_proposed", "fixed", "verified", "declined", "duplicate"] as const;
export type ReportStatus = (typeof STATUSES)[number];
export const ACTOR_KINDS = ["person", "agent", "reporter", "relay"] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];
export const EVENT_TYPES = ["reply", "link", "status", "claim", "release", "verdict", "delivery"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export type DeliveryState = "pending" | "delivered" | "failed";

/** Who did something: a GitHub login for a person or agent, "reporter", or "relay". */
export interface Actor { name: string; kind: ActorKind }

/** The validated envelope, as JSON. src/v2/envelope.ts has the full type. */
export type EnvelopeJson = Record<string, unknown> & { id: string; product: string };

export interface StoredReport {
  id: string;
  owner: string;
  product: string;
  number: number;
  status: ReportStatus;
  kind: string;
  title: string;
  envelope: EnvelopeJson;
  contentHash: string;
  reporterLogin: string | null;
  iteration: string | null;
  sha: string | null;
  route: string | null;
  targetKey: string | null;
  duplicateOf: string | null;
  claimedBy: string | null;
  claimExpiresAt: number | null;
  fixedIn: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface StoredAttachment {
  reportId: string;
  id: string;
  type: string;
  mediaType: string;
  bytes: number;
  sha256: string;
  r2Key: string | null;
  deletedAt: number | null;
}

export interface ReportEvent {
  id: number;
  reportId: string;
  at: number;
  actor: string;
  actorKind: ActorKind;
  type: EventType;
  body: Record<string, unknown>;
}

export interface DeliveryRow {
  reportId: string;
  adapter: string;
  position: number;
  state: DeliveryState;
  attempts: number;
  nextAttemptAt: number | null;
  url: string | null;
  externalId: string | null;
  error: string | null;
}

export interface KeyRow {
  id: string;
  owner: string;
  product: string;
  kind: "pub" | "sec";
  appIds: string[] | null;
  createdBy: string;
  createdAt: number;
  revokedAt: number | null;
}

/** One attachment's bytes as received, already checked against its envelope entry. */
export interface NewAttachment {
  id: string;
  type: string;
  mediaType: string;
  bytes: ArrayBuffer;
  sha256: string;
  /** Bytes already in R2 under this key (an inbox entry's screenshot): not written again. */
  r2Key?: string;
}

export interface NewReport {
  envelope: EnvelopeJson;
  owner: string;
  title: string;
  attachments: NewAttachment[];
  reporterLogin: string | null;
  /** SHA-256 hex of the status token handed to the reporter. */
  statusTokenHash: string;
  /** One pending deliveries row each. `position` is the destination's place in the product's list. */
  destinations?: { adapter: string; position: number }[];
  /** A number already taken from the counters table (an inbox entry's seq). */
  number?: number;
  now?: number;
}

export type PutResult =
  | { outcome: "created"; report: StoredReport }
  | { outcome: "replayed"; report: StoredReport }
  | { outcome: "conflict"; report: StoredReport };

export interface ReportQuery {
  product: string;
  status?: ReportStatus | ReportStatus[];
  iteration?: string;
  /** Milliseconds since the epoch: only reports created at or after. */
  since?: number;
  /** Opaque, from a previous page. */
  cursor?: string | null;
  limit?: number;
}

export interface NewEvent {
  actor: Actor;
  type: EventType;
  body?: Record<string, unknown>;
  at?: number;
}

export type ClaimResult =
  | { ok: true; report: StoredReport; expiresAt: number }
  | { ok: false; holder: string; expiresAt: number }
  | { ok: false; holder: null; missing: true };

export interface Similar { report: StoredReport; score: number }

// ---------------------------------------------------------------------------------------
// Hashing helpers shared with the v2 handlers.

export async function sha256Hex(data: ArrayBuffer | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** JSON with sorted keys, so two equal envelopes hash the same whatever the key order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** sha256 of the canonical envelope and each attachment's id and hash, for id_conflict. */
export function contentHash(envelope: EnvelopeJson, attachments: { id: string; sha256: string }[]): Promise<string> {
  const parts = [...attachments].sort((a, b) => (a.id < b.id ? -1 : 1)).map((a) => `${a.id}:${a.sha256}`);
  return sha256Hex(canonicalJson(envelope) + "\n" + parts.join("\n"));
}

// ---------------------------------------------------------------------------------------
// Rows.

interface ReportRowRaw {
  id: string; owner: string; product: string; number: number; status: string; kind: string; title: string;
  envelope: string; content_hash: string; reporter_login: string | null; status_token_hash: string;
  iteration: string | null; sha: string | null; route: string | null; target_key: string | null;
  duplicate_of: string | null; claimed_by: string | null; claim_expires_at: number | null; fixed_in: string | null;
  created_at: number; updated_at: number;
}

function toReport(row: ReportRowRaw): StoredReport {
  return {
    id: row.id, owner: row.owner, product: row.product, number: row.number, status: row.status as ReportStatus,
    kind: row.kind, title: row.title, envelope: JSON.parse(row.envelope) as EnvelopeJson, contentHash: row.content_hash,
    reporterLogin: row.reporter_login, iteration: row.iteration, sha: row.sha, route: row.route, targetKey: row.target_key,
    duplicateOf: row.duplicate_of, claimedBy: row.claimed_by, claimExpiresAt: row.claim_expires_at, fixedIn: row.fixed_in,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

interface AttachmentRowRaw { report_id: string; id: string; type: string; media_type: string; bytes: number; sha256: string; r2_key: string | null; deleted_at: number | null }
const toAttachment = (r: AttachmentRowRaw): StoredAttachment => ({ reportId: r.report_id, id: r.id, type: r.type, mediaType: r.media_type, bytes: r.bytes, sha256: r.sha256, r2Key: r.r2_key, deletedAt: r.deleted_at });

interface EventRowRaw { id: number; report_id: string; at: number; actor: string; actor_kind: string; type: string; body: string }
const toEvent = (r: EventRowRaw): ReportEvent => ({ id: r.id, reportId: r.report_id, at: r.at, actor: r.actor, actorKind: r.actor_kind as ActorKind, type: r.type as EventType, body: JSON.parse(r.body) });

interface DeliveryRowRaw { report_id: string; adapter: string; position: number; state: string; attempts: number; next_attempt_at: number | null; url: string | null; external_id: string | null; error: string | null }
const toDelivery = (r: DeliveryRowRaw): DeliveryRow => ({ reportId: r.report_id, adapter: r.adapter, position: r.position, state: r.state as DeliveryState, attempts: r.attempts, nextAttemptAt: r.next_attempt_at, url: r.url, externalId: r.external_id, error: r.error });

interface KeyRowRaw { id: string; owner: string; product: string; kind: string; hash: string; app_ids: string | null; created_by: string; created_at: number; revoked_at: number | null }
const toKey = (r: KeyRowRaw): KeyRow => ({ id: r.id, owner: r.owner, product: r.product, kind: r.kind as "pub" | "sec", appIds: r.app_ids ? JSON.parse(r.app_ids) : null, createdBy: r.created_by, createdAt: r.created_at, revokedAt: r.revoked_at });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The lowercase organization of the product, or "" for an unconfigured product. */
export function ownerOf(env: Env, product: string): string {
  const found = findProduct(env, product);
  return found ? productOwner(found) : "";
}

/** Rows copied from the inbox by the migration carry owner ''; fill it on first read. */
async function fillOwner(env: Env, product: string): Promise<void> {
  const owner = ownerOf(env, product);
  if (owner) await env.DB.prepare("UPDATE reports SET owner = ?2 WHERE product = ?1 AND owner = ''").bind(product, owner).run();
}

/** The values copied out of the envelope for queries and find_similar. */
export function copiedColumns(envelope: EnvelopeJson): { kind: string; iteration: string | null; sha: string | null; route: string | null; targetKey: string | null } {
  const context = (envelope.context ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const app = context.app ?? {};
  const page = context.page ?? {};
  const annotations = (envelope.annotations ?? []) as { target?: Record<string, unknown> }[];
  const attachments = (envelope.attachments ?? []) as { route?: string }[];
  const target = annotations.find((a) => a.target)?.target;
  const targetKey = target ? String(target.identifier ?? target.selector ?? target.path ?? target.source ?? "") || null : null;
  let route = (page.route as string | undefined) ?? attachments.find((a) => a.route)?.route ?? null;
  if (!route && typeof page.url === "string" && URL.canParse(page.url)) route = new URL(page.url).pathname;
  return {
    kind: typeof envelope.kind === "string" ? envelope.kind : "other",
    iteration: (app.iteration as string | undefined) ?? null,
    sha: (app.sha as string | undefined) ?? null,
    route: route ?? null,
    targetKey,
  };
}

export function attachmentKey(product: string, reportId: string, attachmentId: string, at: number): string {
  return `reports/${product}/${new Date(at).toISOString().slice(0, 10)}/${reportId}/${attachmentId}`;
}

// ---------------------------------------------------------------------------------------
// Reports.

/**
 * Stores a validated envelope: attachment bytes in R2, then the row, its number from the
 * counters table, its attachments and one pending deliveries row per destination in one
 * D1 batch. The envelope id is the idempotency key: the same id with the same content
 * hash returns the stored report as "replayed"; a different hash returns "conflict".
 */
export async function putReport(env: Env, input: NewReport): Promise<PutResult> {
  const { envelope } = input;
  const hash = await contentHash(envelope, input.attachments);
  const existing = await getReport(env, envelope.id);
  if (existing) return { outcome: existing.contentHash === hash ? "replayed" : "conflict", report: existing };

  const now = input.now ?? Date.now();
  const written: string[] = [];
  const cols = copiedColumns(envelope);
  try {
    const keys: string[] = [];
    for (const a of input.attachments) {
      if (a.r2Key) { keys.push(a.r2Key); continue; }
      const key = attachmentKey(envelope.product, envelope.id, a.id, now);
      await env.CAPTURES.put(key, a.bytes, { httpMetadata: { contentType: a.mediaType }, sha256: a.sha256, customMetadata: { report: envelope.id, attachment: a.id } });
      written.push(key);
      keys.push(key);
    }
    const counter = input.number === undefined
      ? [env.DB.prepare("INSERT INTO counters (product, next_seq) VALUES (?1, 2) ON CONFLICT (product) DO UPDATE SET next_seq = next_seq + 1").bind(envelope.product)]
      : [];
    await env.DB.batch([
      ...counter,
      env.DB.prepare(
        `INSERT INTO reports (id, owner, product, number, status, kind, title, envelope, content_hash, reporter_login, status_token_hash,
           iteration, sha, route, target_key, created_at, updated_at)
         VALUES (?1, ?2, ?3, COALESCE(?15, (SELECT next_seq - 1 FROM counters WHERE product = ?3)), 'new', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)`,
      ).bind(envelope.id, input.owner, envelope.product, cols.kind, input.title, JSON.stringify(envelope), hash, input.reporterLogin, input.statusTokenHash,
        cols.iteration, cols.sha, cols.route, cols.targetKey, now, input.number ?? null),
      ...input.attachments.map((a, i) => env.DB.prepare("INSERT INTO report_attachments (report_id, id, type, media_type, bytes, sha256, r2_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
        .bind(envelope.id, a.id, a.type, a.mediaType, a.bytes.byteLength, a.sha256, keys[i])),
      ...(input.destinations ?? []).map(({ adapter, position }) => env.DB.prepare("INSERT INTO deliveries (report_id, adapter, position, state, attempts) VALUES (?1, ?2, ?3, 'pending', 0)")
        .bind(envelope.id, adapter, position)),
    ]);
  } catch (e) {
    // A concurrent request with the same id may have won the insert.
    const raced = await getReport(env, envelope.id);
    if (written.length && raced?.contentHash !== hash) await env.CAPTURES.delete(written).catch(() => undefined);
    if (raced) return { outcome: raced.contentHash === hash ? "replayed" : "conflict", report: raced };
    throw e;
  }
  return { outcome: "created", report: (await getReport(env, envelope.id))! };
}

export async function getReport(env: Env, id: string): Promise<StoredReport | null> {
  if (!UUID.test(id)) return null;
  const row = await env.DB.prepare("SELECT * FROM reports WHERE id = ?1").bind(id).first<ReportRowRaw>();
  return row ? toReport(row) : null;
}

/** A report by its per-product number. */
export async function getReportByNumber(env: Env, product: string, number: number): Promise<StoredReport | null> {
  const row = await env.DB.prepare("SELECT * FROM reports WHERE product = ?1 AND number = ?2").bind(product, number).first<ReportRowRaw>();
  return row ? toReport(row) : null;
}

/** Whether `token` is the status token handed out with this report. */
export async function checkStatusToken(env: Env, id: string, token: string): Promise<boolean> {
  if (!UUID.test(id) || !token) return false;
  const row = await env.DB.prepare("SELECT status_token_hash FROM reports WHERE id = ?1").bind(id).first<{ status_token_hash: string }>();
  return !!row && row.status_token_hash === await sha256Hex(token);
}

/** Newest first, 50 a page by default (200 at most). The cursor is opaque. */
export async function listReports(env: Env, query: ReportQuery): Promise<{ reports: StoredReport[]; cursor: string | null }> {
  await fillOwner(env, query.product);
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
  const where = ["product = ?"];
  const binds: unknown[] = [query.product];
  const statuses = query.status === undefined ? [] : Array.isArray(query.status) ? query.status : [query.status];
  if (statuses.length) { where.push(`status IN (${statuses.map(() => "?").join(",")})`); binds.push(...statuses); }
  if (query.iteration) { where.push("iteration = ?"); binds.push(query.iteration); }
  if (query.since !== undefined) { where.push("created_at >= ?"); binds.push(query.since); }
  const cursor = decodeCursor(query.cursor);
  if (cursor) { where.push("(created_at < ? OR (created_at = ? AND id < ?))"); binds.push(cursor.at, cursor.at, cursor.id); }
  const { results } = await env.DB.prepare(`SELECT * FROM reports WHERE ${where.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`)
    .bind(...binds, limit + 1).all<ReportRowRaw>();
  const page = results.slice(0, limit).map(toReport);
  const last = page[page.length - 1];
  return { reports: page, cursor: results.length > limit && last ? btoa(`${last.createdAt}:${last.id}`) : null };
}

function decodeCursor(cursor: string | null | undefined): { at: number; id: string } | null {
  if (!cursor) return null;
  try {
    const [at, id] = atob(cursor).split(":");
    return Number.isFinite(Number(at)) && UUID.test(id) ? { at: Number(at), id } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------
// The thread.

export async function addEvent(env: Env, reportId: string, event: NewEvent): Promise<ReportEvent> {
  const at = event.at ?? Date.now();
  const body = event.body ?? {};
  const [inserted] = await env.DB.batch<{ id: number }>([
    env.DB.prepare("INSERT INTO report_events (report_id, at, actor, actor_kind, type, body) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id")
      .bind(reportId, at, event.actor.name, event.actor.kind, event.type, JSON.stringify(body)),
    env.DB.prepare("UPDATE reports SET updated_at = ?2 WHERE id = ?1").bind(reportId, at),
  ]);
  return { id: inserted.results[0].id, reportId, at, actor: event.actor.name, actorKind: event.actor.kind, type: event.type, body };
}

/** The thread, oldest first. `after` is an event id cursor. */
export async function listEvents(env: Env, reportId: string, after = 0): Promise<ReportEvent[]> {
  const { results } = await env.DB.prepare("SELECT * FROM report_events WHERE report_id = ?1 AND id > ?2 ORDER BY id").bind(reportId, after).all<EventRowRaw>();
  return results.map(toEvent);
}

/** Events across a product after an event id, for watchers. */
export async function eventsSince(env: Env, product: string, after: number, limit = 100): Promise<ReportEvent[]> {
  const { results } = await env.DB.prepare(
    "SELECT e.* FROM report_events e JOIN reports r ON r.id = e.report_id WHERE r.product = ?1 AND e.id > ?2 ORDER BY e.id LIMIT ?3",
  ).bind(product, after, limit).all<EventRowRaw>();
  return results.map(toEvent);
}

/**
 * Moves a report to `status` and adds a status event with { from, to, note?, duplicateOf?, fixedIn? }.
 * Permission (who may set which status) is the caller's check. Returns null for an unknown id.
 */
export async function setStatus(
  env: Env, id: string, status: ReportStatus, actor: Actor,
  options: { duplicateOf?: string | null; fixedIn?: string | null; note?: string | null; at?: number } = {},
): Promise<StoredReport | null> {
  const report = await getReport(env, id);
  if (!report) return null;
  const at = options.at ?? Date.now();
  const duplicateOf = status === "duplicate" ? options.duplicateOf ?? report.duplicateOf : null;
  const fixedIn = options.fixedIn !== undefined ? options.fixedIn : report.fixedIn;
  const body = {
    from: report.status, to: status,
    ...(options.note ? { note: options.note } : {}),
    ...(duplicateOf ? { duplicateOf } : {}),
    ...(options.fixedIn ? { fixedIn: options.fixedIn } : {}),
  };
  await env.DB.batch([
    env.DB.prepare("UPDATE reports SET status = ?2, duplicate_of = ?3, fixed_in = ?4, updated_at = ?5 WHERE id = ?1").bind(id, status, duplicateOf, fixedIn, at),
    env.DB.prepare("INSERT INTO report_events (report_id, at, actor, actor_kind, type, body) VALUES (?1, ?2, ?3, ?4, 'status', ?5)")
      .bind(id, at, actor.name, actor.kind, JSON.stringify(body)),
  ]);
  return getReport(env, id);
}

/**
 * Takes the lease: claimed_by and claim_expires_at, and status claimed when the report was
 * new or triaged. The holder may renew. Anyone else fails while the lease holds.
 */
export async function claim(env: Env, id: string, actor: Actor, minutes = 30, now = Date.now()): Promise<ClaimResult> {
  const span = Math.min(Math.max(Math.round(minutes), 1), 120);
  const expiresAt = now + span * 60_000;
  const result = await env.DB.prepare(
    `UPDATE reports SET claimed_by = ?2, claim_expires_at = ?3, updated_at = ?4,
       status = CASE WHEN status IN ('new', 'triaged') THEN 'claimed' ELSE status END
     WHERE id = ?1 AND (claimed_by IS NULL OR claimed_by = ?2 OR claim_expires_at IS NULL OR claim_expires_at <= ?4)`,
  ).bind(id, actor.name, expiresAt, now).run();
  if (!result.meta.changes) {
    const report = await getReport(env, id);
    if (!report) return { ok: false, holder: null, missing: true };
    return { ok: false, holder: report.claimedBy ?? "", expiresAt: report.claimExpiresAt ?? 0 };
  }
  await addEvent(env, id, { actor, type: "claim", body: { expiresAt }, at: now });
  return { ok: true, report: (await getReport(env, id))!, expiresAt };
}

/**
 * Drops the lease. Only the holder may release unless `force` (the sweep, a person with push).
 * A report still claimed goes back to triaged. Returns false when nothing was released.
 */
export async function release(env: Env, id: string, actor: Actor, options: { force?: boolean; reason?: string; now?: number } = {}): Promise<boolean> {
  const now = options.now ?? Date.now();
  const result = await env.DB.prepare(
    `UPDATE reports SET claimed_by = NULL, claim_expires_at = NULL, updated_at = ?3,
       status = CASE WHEN status = 'claimed' THEN 'triaged' ELSE status END
     WHERE id = ?1 AND claimed_by IS NOT NULL AND (?2 = 1 OR claimed_by = ?4)`,
  ).bind(id, options.force ? 1 : 0, now, actor.name).run();
  if (!result.meta.changes) return false;
  await addEvent(env, id, { actor, type: "release", body: options.reason ? { reason: options.reason } : {}, at: now });
  return true;
}

/** Releases every lease that expired before `now`; returns the report ids. For the sweep. */
export async function releaseExpiredClaims(env: Env, now = Date.now()): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT id FROM reports WHERE claimed_by IS NOT NULL AND claim_expires_at <= ?1").bind(now).all<{ id: string }>();
  const released: string[] = [];
  for (const { id } of results) {
    if (await release(env, id, { name: "relay", kind: "relay" }, { force: true, reason: "expired", now })) released.push(id);
  }
  return released;
}

/**
 * Reports in the same product that look like this one: the same route and target score
 * highest, then the same route, then shared title words. Score 0 to 1, best first.
 */
export async function findSimilar(env: Env, id: string, limit = 10): Promise<Similar[]> {
  const report = await getReport(env, id);
  if (!report) return [];
  const { results } = await env.DB.prepare(
    "SELECT * FROM reports WHERE product = ?1 AND id != ?2 ORDER BY created_at DESC LIMIT 500",
  ).bind(report.product, id).all<ReportRowRaw>();
  const words = (text: string) => new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  const mine = words(`${report.title} ${String(report.envelope.message ?? "")}`);
  const scored: Similar[] = [];
  for (const row of results) {
    const other = toReport(row);
    let score = 0;
    if (report.route && other.route === report.route) score += 0.3;
    if (report.targetKey && other.targetKey === report.targetKey) score += 0.4;
    const theirs = words(`${other.title} ${String(other.envelope.message ?? "")}`);
    const shared = [...mine].filter((w) => theirs.has(w)).length;
    const union = new Set([...mine, ...theirs]).size;
    if (union) score += 0.3 * (shared / union);
    if (score >= 0.1) scored.push({ report: other, score: Math.round(score * 1000) / 1000 });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(limit, 50)));
}

// ---------------------------------------------------------------------------------------
// Attachments.

export async function listAttachments(env: Env, reportId: string): Promise<StoredAttachment[]> {
  const { results } = await env.DB.prepare("SELECT * FROM report_attachments WHERE report_id = ?1 ORDER BY rowid").bind(reportId).all<AttachmentRowRaw>();
  return results.map(toAttachment);
}

/** The attachment's record and its bytes, or bytes null when retention already deleted them. */
export async function getAttachment(env: Env, reportId: string, attachmentId: string): Promise<{ attachment: StoredAttachment; body: R2ObjectBody | null } | null> {
  const row = await env.DB.prepare("SELECT * FROM report_attachments WHERE report_id = ?1 AND id = ?2").bind(reportId, attachmentId).first<AttachmentRowRaw>();
  if (!row) return null;
  const attachment = toAttachment(row);
  const body = attachment.r2Key ? await env.CAPTURES.get(attachment.r2Key) : null;
  return { attachment, body };
}

// ---------------------------------------------------------------------------------------
// Deliveries.

export async function listDeliveries(env: Env, reportId: string): Promise<DeliveryRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM deliveries WHERE report_id = ?1 ORDER BY position").bind(reportId).all<DeliveryRowRaw>();
  return results.map(toDelivery);
}

/** Adds a pending row for a destination the report did not have yet (inbox accept). */
export async function addDelivery(env: Env, reportId: string, adapter: string, position: number): Promise<void> {
  await env.DB.prepare("INSERT INTO deliveries (report_id, adapter, position, state, attempts) VALUES (?1, ?2, ?3, 'pending', 0) ON CONFLICT DO NOTHING")
    .bind(reportId, adapter, position).run();
}

/** Records one attempt's outcome. `nextAttemptAt` null means no further retry. */
export async function recordDelivery(
  env: Env, reportId: string, adapter: string, position: number,
  outcome: { state: DeliveryState; url?: string | null; externalId?: string | null; error?: string | null; nextAttemptAt?: number | null },
): Promise<void> {
  await env.DB.prepare(
    `UPDATE deliveries SET state = ?4, attempts = attempts + 1, next_attempt_at = ?5, url = COALESCE(?6, url), external_id = COALESCE(?7, external_id), error = ?8
     WHERE report_id = ?1 AND adapter = ?2 AND position = ?3`,
  ).bind(reportId, adapter, position, outcome.state, outcome.nextAttemptAt ?? null, outcome.url ?? null, outcome.externalId ?? null, outcome.error ?? null).run();
}

/** Pending deliveries whose next attempt is due, oldest first. Position 0 is retried too when it was left pending. */
export async function dueDeliveries(env: Env, now = Date.now(), limit = 50): Promise<DeliveryRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM deliveries WHERE state = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?1) ORDER BY next_attempt_at LIMIT ?2",
  ).bind(now, limit).all<DeliveryRowRaw>();
  return results.map(toDelivery);
}

// ---------------------------------------------------------------------------------------
// Keys. The relay keeps only the SHA-256 of a key.

export async function createKey(env: Env, input: { owner: string; product: string; kind: "pub" | "sec"; hash: string; appIds?: string[] | null; createdBy: string; now?: number }): Promise<KeyRow> {
  const id = `key_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const now = input.now ?? Date.now();
  await env.DB.prepare("INSERT INTO keys (id, owner, product, kind, hash, app_ids, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
    .bind(id, input.owner, input.product, input.kind, input.hash, input.appIds?.length ? JSON.stringify(input.appIds) : null, input.createdBy, now).run();
  return { id, owner: input.owner, product: input.product, kind: input.kind, appIds: input.appIds?.length ? input.appIds : null, createdBy: input.createdBy, createdAt: now, revokedAt: null };
}

export async function findKeyByHash(env: Env, hash: string): Promise<KeyRow | null> {
  const row = await env.DB.prepare("SELECT * FROM keys WHERE hash = ?1").bind(hash).first<KeyRowRaw>();
  return row ? toKey(row) : null;
}

export async function getKey(env: Env, id: string): Promise<KeyRow | null> {
  const row = await env.DB.prepare("SELECT * FROM keys WHERE id = ?1").bind(id).first<KeyRowRaw>();
  return row ? toKey(row) : null;
}

export async function listKeys(env: Env, product: string): Promise<KeyRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM keys WHERE product = ?1 ORDER BY created_at DESC").bind(product).all<KeyRowRaw>();
  return results.map(toKey);
}

export async function revokeKey(env: Env, id: string, now = Date.now()): Promise<boolean> {
  const result = await env.DB.prepare("UPDATE keys SET revoked_at = ?2 WHERE id = ?1 AND revoked_at IS NULL").bind(id, now).run();
  return result.meta.changes > 0;
}

// ---------------------------------------------------------------------------------------
// The inbox, which keeps its 0001 tables for /v1/inbox and mirrors decisions here.

/** Mirrors a /v1/inbox decision onto the report row with the same id. A no-op for an id with no report. */
export async function mirrorInboxStatus(env: Env, id: string, inboxStatus: "new" | "accepted" | "declined" | "duplicate", actor: string, options: { duplicateOf?: string | null; note?: string | null } = {}): Promise<void> {
  const status: ReportStatus = inboxStatus === "accepted" ? "triaged" : inboxStatus;
  const report = await getReport(env, id);
  if (!report || report.status === status) return;
  await setStatus(env, id, status, { name: actor, kind: actor === "relay" ? "relay" : "person" }, options);
}

// ---------------------------------------------------------------------------------------
// Retention (Open 2): attachment bytes go 30 days after the primary delivery succeeded,
// the envelope stays. Inbox reports are left to the inbox sweep, which owns their keys.

export const REPORT_ATTACHMENT_DAYS = 30;

export async function sweepReportAttachments(env: Env, now = Date.now()): Promise<string[]> {
  const cutoff = now - REPORT_ATTACHMENT_DAYS * 86_400_000;
  const { results } = await env.DB.prepare(
    `SELECT a.report_id, a.id, a.r2_key FROM report_attachments a
       JOIN reports r ON r.id = a.report_id
       JOIN deliveries d ON d.report_id = a.report_id AND d.position = (SELECT MIN(position) FROM deliveries WHERE report_id = a.report_id)
     WHERE a.r2_key IS NOT NULL AND a.deleted_at IS NULL AND d.state = 'delivered' AND d.adapter != 'inbox' AND r.created_at < ?1
     LIMIT 500`,
  ).bind(cutoff).all<{ report_id: string; id: string; r2_key: string }>();
  if (!results.length) return [];
  await env.CAPTURES.delete(results.map((r) => r.r2_key));
  await env.DB.batch(results.map((r) => env.DB.prepare("UPDATE report_attachments SET r2_key = NULL, deleted_at = ?3 WHERE report_id = ?1 AND id = ?2").bind(r.report_id, r.id, now)));
  return results.map((r) => r.r2_key);
}
