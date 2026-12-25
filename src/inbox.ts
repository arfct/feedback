import { mirrorInboxStatus } from "./store";
// The inbox destination (docs/plans/2026-12-07-inbox.md): a report kept in D1 (record)
// and R2 (screenshot) until someone who can push to the product's repo accepts it.
import { store, type Image, type Stored } from "./assets";
import { body, defuseMentions, title, type Meta } from "./body";
import { api, createIssue, ensureLabel, InvalidToken, login, repo, type Repo } from "./github";
import { failure, json, senderToken, tokenScope } from "./http";
import { findProduct, productOwner, productSettings, type Product } from "./products";
import { existingIssue } from "./promotion";
import { imageIndex, postReviewLinks, readComments, reviewBody, reviewUrl, screenshotParts, sha256Hex, type Point, type Shot } from "./review";

const DAY = 86_400_000;
/** A declined or duplicate entry's screenshot is kept this long after the decision. */
export const DECIDED_IMAGE_DAYS = 30;
/** An accepted entry's R2 copy is kept this long after acceptance; GitHub holds the image. */
export const ACCEPTED_IMAGE_DAYS = 30;
/** An entry still new after this long is declined by the relay with the note "expired". */
export const EXPIRE_DAYS = 180;
const LABEL = { name: "feedback", color: "5319e7" };
const MAX_NOTE = 1000;
const STATUSES = ["new", "accepted", "declined", "duplicate"] as const;
type Status = (typeof STATUSES)[number];
const UUID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;

/** Every string this file sends to a person outside the API's error messages. */
const COPY = {
  webhook: (product: string, number: number, entryTitle: string) => `New report in the ${product} inbox: #${number} ${entryTitle}`,
  expired: "expired",
} as const;

const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", Vary: "Authorization" };
const problem = (status: number, error: string, message: string) => failure(status, error, message, privateHeaders);

export interface NewEntry {
  message: string;
  /** The report's screenshots in order, none to MAX_SCREENSHOTS. */
  images: Image[];
  /** Each screenshot's route and capture time, kept with the entry's meta. */
  shots?: Shot[];
  pins: Point[];
  meta: Meta;
  sender: string | null;
  origin: string | null;
}

interface Row {
  id: string;
  product: string;
  seq: number;
  created_at: string;
  status: Status;
  message: string;
  pins: string;
  meta: string;
  sender: string | null;
  origin: string | null;
  image_key: string | null;
  image_type: string | null;
  image_sha256: string | null;
  issue_url: string | null;
  issue_number: number | null;
  decided_by: string | null;
  decided_at: string | null;
  note: string | null;
  duplicate_of: string | null;
  /** Screenshots whose R2 object still exists; the list query adds it. */
  image_count?: number;
}

/** One screenshot of an entry (migrations/0002_entry_images.sql). key is null once swept. */
interface ImageRow { idx: number; key: string | null; type: string; sha256: string | null }

export const inboxMarker = (id: string) => `<!-- feedback-inbox:v1 ${id} -->`;

function entryTitle(message: string, pins: Point[], meta: Meta, product: string): string {
  // The same title a filed report gets: the message, else the first screenshot comment.
  return title(message || pins[0]?.text || "", meta, product);
}

/**
 * Stores one report: each screenshot in R2, then the row, its screenshots, its number and
 * its created event in one D1 batch. A failure removes the R2 objects already written.
 */
export async function storeEntry(env: Env, product: Product, entry: NewEntry): Promise<Response> {
  if (!env.DB || !env.CAPTURES) return failure(503, "inbox_unavailable", "This relay has no inbox storage. Try again later.");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const images: (ImageRow & { type: Image["type"] })[] = [];
  let seq: number;
  try {
    for (const [idx, image] of entry.images.entries()) {
      const key = `${product.id}/${now.slice(0, 10)}/${id}-${idx}.${image.ext}`;
      const sha = await sha256Hex(image.bytes);
      await env.CAPTURES.put(key, image.bytes, { httpMetadata: { contentType: image.type }, sha256: sha, customMetadata: { entry: id, index: String(idx) } });
      images.push({ idx, key, type: image.type, sha256: sha });
    }
    // The shots ride in meta under a key parseMeta never keeps, so a report body never shows them as a field.
    const meta = entry.shots?.some((s) => Object.keys(s).length) ? { ...entry.meta, shots: entry.shots } : entry.meta;
    const results = await env.DB.batch<{ seq: number }>([
      env.DB.prepare("INSERT INTO counters (product, next_seq) VALUES (?1, 2) ON CONFLICT (product) DO UPDATE SET next_seq = next_seq + 1").bind(product.id),
      env.DB.prepare(
        `INSERT INTO entries (id, product, seq, created_at, status, message, pins, meta, sender, origin)
         VALUES (?1, ?2, (SELECT next_seq - 1 FROM counters WHERE product = ?2), ?3, 'new', ?4, ?5, ?6, ?7, ?8) RETURNING seq`,
      ).bind(id, product.id, now, entry.message, JSON.stringify(entry.pins), JSON.stringify(meta), entry.sender, entry.origin),
      ...images.map((image) => env.DB.prepare("INSERT INTO entry_images (entry_id, idx, key, type, sha256) VALUES (?1, ?2, ?3, ?4, ?5)")
        .bind(id, image.idx, image.key, image.type, image.sha256)),
      event(env, id, now, entry.sender, "created", {}),
    ]);
    seq = results[1].results[0].seq;
  } catch (e) {
    if (images.length) await env.CAPTURES.delete(images.map((i) => i.key!)).catch(() => undefined);
    throw e;
  }
  const name = entryTitle(entry.message, entry.pins, entry.meta, product.id);
  const screenshot = images.length ? "stored" : "none";
  console.log(JSON.stringify({ event: "report", product: product.id, outcome: "inbox", number: seq, screenshot, screenshots: images.length }));
  await notify(env, product, seq, name);
  return json({ entry: id, number: seq, title: name, as: "inbox", screenshot }, 201);
}

async function readImages(env: Env, id: string): Promise<ImageRow[]> {
  const { results } = await env.DB.prepare("SELECT idx, key, type, sha256 FROM entry_images WHERE entry_id = ?1 ORDER BY idx").bind(id).all<ImageRow>();
  return results;
}

function event(env: Env, entryId: string, at: string, actor: string | null, kind: string, detail: Record<string, unknown>): D1PreparedStatement {
  return env.DB.prepare("INSERT INTO events (entry_id, at, actor, kind, detail) VALUES (?1, ?2, ?3, ?4, ?5)").bind(entryId, at, actor, kind, JSON.stringify(detail));
}

/**
 * Optional INBOX_WEBHOOK secret: JSON mapping a lowercase GitHub owner to a Discord or
 * Slack incoming webhook URL. It receives the product, number and title, never the
 * message, sender or image. A failure never fails the report.
 */
export function webhookFor(env: Env, product: Product): string | null {
  if (!env.INBOX_WEBHOOK) return null;
  try {
    const map: unknown = JSON.parse(env.INBOX_WEBHOOK);
    if (!map || typeof map !== "object" || Array.isArray(map)) return null;
    const owner = productOwner(product);
    const url = Object.hasOwn(map, owner) ? (map as Record<string, unknown>)[owner] : null;
    return typeof url === "string" && URL.canParse(url) && new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function webhookPayload(url: string, product: string, number: number, entryTitle: string): Record<string, unknown> {
  const host = new URL(url).hostname;
  const text = COPY.webhook(product, number, entryTitle);
  if (host === "discord.com" || host === "discordapp.com" || host.endsWith(".discord.com")) {
    // No pings, whatever the title says.
    return { content: text, allowed_mentions: { parse: [] } };
  }
  // Slack reads <...> as links and mentions; escape them.
  return { text: text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") };
}

async function notify(env: Env, product: Product, number: number, entryTitle: string): Promise<void> {
  const url = webhookFor(env, product);
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(webhookPayload(url, product.id, number, entryTitle)),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    console.log(JSON.stringify({ event: "inbox_webhook", product: product.id, outcome: "failed" }));
  }
}

function view(row: Row, images: ImageRow[]) {
  const pins = JSON.parse(row.pins) as Point[];
  const { shots, ...meta } = JSON.parse(row.meta) as Meta & { shots?: Shot[] };
  const first = images.find((i) => i.idx === 0);
  return {
    id: row.id,
    number: row.seq,
    product: row.product,
    title: entryTitle(row.message, pins, meta, row.product),
    status: row.status,
    created_at: row.created_at,
    message: row.message,
    pins,
    meta,
    sender: row.sender,
    origin: row.origin,
    hasImage: images.some((i) => i.key !== null),
    image_type: first?.type ?? null,
    image_sha256: first?.sha256 ?? null,
    /** One per screenshot in report order; `stored` is false once the sweep deleted it. */
    images: images.map((i) => ({ index: i.idx, type: i.type, sha256: i.sha256, stored: i.key !== null, ...(shots?.[i.idx] ? shots[i.idx] : {}) })),
    issue_url: row.issue_url,
    issue_number: row.issue_number,
    decided_by: row.decided_by,
    decided_at: row.decided_at,
    note: row.note,
    duplicate_of: row.duplicate_of,
  };
}

/** A list row: no message body or pins, only what the list shows. */
function summary(row: Row) {
  const { id, number, product, title, status, created_at, sender, issue_url, issue_number, decided_by, decided_at, note, duplicate_of } = view(row, []);
  const screenshots = row.image_count ?? 0;
  return { id, number, product, title, status, created_at, sender, hasImage: screenshots > 0, screenshots, issue_url, issue_number, decided_by, decided_at, note, duplicate_of, comments: (JSON.parse(row.pins) as unknown[]).length };
}

/** The triager's view of the product's repo; null with a response when they may not triage. */
async function pushAccess(token: string, product: Product, scope: string | null): Promise<Repo | Response> {
  if (scope !== null && scope !== product.id) return problem(401, "invalid_token", "This sign-in is for another product. Sign in again.");
  try {
    const target = await repo(token, product.repo);
    if (!target?.canPush) return problem(403, "no_push", "Only someone who can push to the product's repository can open its inbox.");
    return target;
  } catch (e) {
    if (e instanceof InvalidToken) return problem(401, "invalid_token", "GitHub refused this token. Sign in again.");
    throw e;
  }
}

async function readRow(env: Env, id: string): Promise<Row | null> {
  return UUID.test(id) ? env.DB.prepare("SELECT * FROM entries WHERE id = ?1").bind(id).first<Row>() : null;
}

/**
 * GET /v1/inbox?product=&status=, GET /v1/inbox/<id>, GET /v1/inbox/<id>/image and
 * POST /v1/inbox/<id> { action }. Every call carries the triager's GitHub token and
 * passes the push check on the product's repo. The relay's own token never reads the inbox.
 */
export async function handleInbox(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const [, , , id, extra, ...more] = url.pathname.split("/");
  if (more.length || (extra !== undefined && extra !== "image") || id === "") return problem(404, "not_found", "No such endpoint.");
  const scope = tokenScope(request);
  const token = senderToken(request, scope);
  if (!token) return problem(401, "no_token", "Sign in with GitHub to open the inbox.");
  if (!env.DB || !env.CAPTURES) return problem(503, "inbox_unavailable", "This relay has no inbox storage.");

  if (id === undefined) {
    if (request.method !== "GET") return problem(405, "method_not_allowed", "Method not allowed.");
    const product = findProduct(env, url.searchParams.get("product"));
    if (!product) return problem(400, "unknown_product", "Choose a configured product.");
    const access = await pushAccess(token, product, scope);
    if (access instanceof Response) return access;
    const status = url.searchParams.get("status") ?? "new";
    if (status !== "all" && !(STATUSES as readonly string[]).includes(status)) return problem(400, "bad_status", "Status is new, accepted, declined, duplicate or all.");
    const count = "(SELECT COUNT(*) FROM entry_images i WHERE i.entry_id = entries.id AND i.key IS NOT NULL) AS image_count";
    const query = status === "all"
      ? env.DB.prepare(`SELECT *, ${count} FROM entries WHERE product = ?1 ORDER BY seq DESC LIMIT 500`).bind(product.id)
      : env.DB.prepare(`SELECT *, ${count} FROM entries WHERE product = ?1 AND status = ?2 ORDER BY seq DESC LIMIT 500`).bind(product.id, status);
    const { results } = await query.all<Row>();
    const counts = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM entries WHERE product = ?1 GROUP BY status").bind(product.id).all<{ status: Status; n: number }>();
    return json({
      product: product.id,
      repo: product.repo,
      status,
      counts: Object.fromEntries(STATUSES.map((s) => [s, counts.results.find((c) => c.status === s)?.n ?? 0])),
      entries: results.map(summary),
    }, 200, privateHeaders);
  }

  const row = await readRow(env, id);
  const product = row && findProduct(env, row.product);
  if (!row || !product) return problem(404, "no_entry", "No such inbox entry.");
  const access = await pushAccess(token, product, scope);
  if (access instanceof Response) return access;

  if (extra === "image") {
    if (request.method !== "GET") return problem(405, "method_not_allowed", "Method not allowed.");
    const index = imageIndex(url);
    if (index === null) return problem(400, "bad_index", "Name a screenshot by its 0-based index.");
    const image = (await readImages(env, row.id)).find((i) => i.idx === index);
    const object = image?.key ? await env.CAPTURES.get(image.key) : null;
    if (!image || !object) return problem(404, "no_image", "This entry has no such screenshot.");
    return new Response(object.body, {
      headers: { ...privateHeaders, "Content-Type": image.type, "Content-Security-Policy": "default-src 'none'; sandbox" },
    });
  }
  if (request.method === "GET") return json({ entry: view(row, await readImages(env, row.id)) }, 200, privateHeaders);
  if (request.method !== "POST") return problem(405, "method_not_allowed", "Method not allowed.");

  const input = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!input || typeof input !== "object" || Array.isArray(input)) return problem(400, "bad_action", "Send { action }.");
  const note = input.note === undefined || input.note === null ? null : String(input.note).trim().slice(0, MAX_NOTE) || null;
  let actor: string;
  try {
    actor = await login(token);
  } catch (e) {
    if (e instanceof InvalidToken) return problem(401, "invalid_token", "GitHub refused this token. Sign in again.");
    throw e;
  }
  const origin = env.PUBLIC_ORIGIN ?? url.origin;
  switch (input.action) {
    case "accept":
      return accept(env, token, access, product, row, actor, input.assign, origin);
    case "accept_into":
      return acceptInto(env, token, access, row, actor, input.issue);
    case "decline":
      return decide(env, row, actor, "declined", note, null);
    case "duplicate": {
      const of = await resolveEntry(env, product, input.of);
      if (!of || of.id === row.id) return problem(400, "bad_duplicate", "Name another entry in this inbox by its number or ID.");
      return decide(env, row, actor, "duplicate", note, of.id);
    }
    case "reopen":
      return reopen(env, row, actor);
    default:
      return problem(400, "bad_action", "The action is accept, accept_into, decline, duplicate or reopen.");
  }
}

async function resolveEntry(env: Env, product: Product, of: unknown): Promise<Row | null> {
  if (typeof of === "number" || (typeof of === "string" && /^#?[1-9]\d{0,9}$/.test(of))) {
    const seq = Number(String(of).replace(/^#/, ""));
    return env.DB.prepare("SELECT * FROM entries WHERE product = ?1 AND seq = ?2").bind(product.id, seq).first<Row>();
  }
  if (typeof of !== "string") return null;
  const row = await readRow(env, of);
  return row?.product === product.id ? row : null;
}

async function updated(env: Env, id: string): Promise<Response> {
  const row = await readRow(env, id);
  return json({ entry: view(row!, await readImages(env, id)) }, 200, privateHeaders);
}

async function decide(env: Env, row: Row, actor: string, status: "declined" | "duplicate", note: string | null, duplicateOf: string | null): Promise<Response> {
  if (row.status === "accepted") return problem(409, "already_accepted", "This entry is already a GitHub issue. Continue on the issue.");
  const now = new Date().toISOString();
  const [result] = await env.DB.batch([
    env.DB.prepare("UPDATE entries SET status = ?2, note = ?3, duplicate_of = ?4, decided_by = ?5, decided_at = ?6 WHERE id = ?1 AND status != 'accepted'")
      .bind(row.id, status, note, duplicateOf, actor, now),
    event(env, row.id, now, actor, status, { ...(note ? { note } : {}), ...(duplicateOf ? { of: duplicateOf } : {}) }),
  ]);
  if (!result.meta.changes) return problem(409, "already_accepted", "This entry is already a GitHub issue. Continue on the issue.");
  await mirror(env, row.id, status, actor, { duplicateOf, note });
  return updated(env, row.id);
}

/**
 * An entry and its version 2 report share an id: every decision here is mirrored onto the
 * report row (src/store.ts mirrorInboxStatus), so /v2/reports and agents read the same status.
 * A failure is logged and never fails the inbox action.
 */
async function mirror(env: Env, id: string, status: "new" | "accepted" | "declined" | "duplicate", actor: string, options: { duplicateOf?: string | null; note?: string | null } = {}): Promise<void> {
  try {
    await mirrorInboxStatus(env, id, status, actor, options);
  } catch (e) {
    console.log(JSON.stringify({ event: "inbox_mirror", outcome: "failed", message: e instanceof Error ? e.message : String(e) }));
  }
}

async function reopen(env: Env, row: Row, actor: string): Promise<Response> {
  if (row.status === "accepted") return problem(409, "already_accepted", "An accepted entry stays accepted. Continue on its issue.");
  if (row.status === "new") return updated(env, row.id);
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE entries SET status = 'new', note = NULL, duplicate_of = NULL, decided_by = NULL, decided_at = NULL WHERE id = ?1 AND status IN ('declined', 'duplicate')").bind(row.id),
    event(env, row.id, now, actor, "reopened", { from: row.status }),
  ]);
  await mirror(env, row.id, "new", actor);
  return updated(env, row.id);
}

async function entryImage(env: Env, image: ImageRow): Promise<Image | null> {
  const object = image.key ? await env.CAPTURES.get(image.key) : null;
  if (!object) return null;
  const png = image.type === "image/png";
  return { bytes: await object.arrayBuffer(), type: png ? "image/png" : "image/jpeg", ext: png ? "png" : "jpg" };
}

/**
 * Puts every screenshot the entry had on GitHub through store(), one after another, in
 * report order. A screenshot already swept from R2 has a slot with no URL, so the body
 * says it couldn't be stored.
 */
async function storeImages(env: Env, token: string, target: Repo, row: Row, forReview: boolean): Promise<(Stored | null)[]> {
  const stored: (Stored | null)[] = [];
  for (const image of await readImages(env, row.id)) {
    const bytes = await entryImage(env, image);
    stored[image.idx] = bytes ? await store(token, target, bytes, forReview) : null;
  }
  return Array.from(stored, (s) => s ?? null);
}

/** The issue or comment text: the report as body() writes it for a filer who isn't the sender, then the marker. */
function entryBody(row: Row, stored: (Stored | null)[]): string {
  const pins = JSON.parse(row.pins) as Point[];
  const { shots, ...meta } = JSON.parse(row.meta) as Meta & { shots?: Shot[] };
  const parts = screenshotParts(pins, stored.map((s) => ({ url: s?.url ?? null })), shots ?? [], true);
  return body({ message: defuseMentions(row.message), ...parts, from: row.sender, meta }) + "\n" + inboxMarker(row.id);
}

function uploads(stored: (Stored | null)[]): string | string[] {
  if (!stored.length) return "skipped";
  const each = stored.map((s) => s?.upload ?? "none");
  return each.length === 1 ? each[0] : each;
}

async function markAccepted(env: Env, row: Row, actor: string, issue: { url: string; number: number }, detail: Record<string, unknown>): Promise<Response> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE entries SET status = 'accepted', issue_url = ?2, issue_number = ?3, decided_by = ?4, decided_at = ?5, note = NULL, duplicate_of = NULL WHERE id = ?1")
      .bind(row.id, issue.url, issue.number, actor, now),
    event(env, row.id, now, actor, "accepted", { issue: issue.number, ...detail }),
  ]);
  await mirror(env, row.id, "accepted", actor);
  return updated(env, row.id);
}

/** Files the entry as an issue with the triager's token. A retry finds the marker and files nothing. */
async function accept(env: Env, token: string, target: Repo, product: Product, row: Row, actor: string, assign: unknown, origin: string): Promise<Response> {
  if (row.status === "accepted") return updated(env, row.id);
  if (row.status !== "new") return problem(409, "not_new", "Reopen this entry before accepting it.");
  let assignee: string | null = null;
  if (assign === true) {
    assignee = productSettings(env, product).assignee ?? null;
    if (!assignee) return problem(400, "assign_unavailable", "This product has no assignee.");
  } else if (typeof assign === "string" && assign) {
    if (!/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(assign)) return problem(400, "bad_assignee", "Name a GitHub login to assign.");
    assignee = assign;
  }
  const marker = inboxMarker(row.id);
  const found = await existingIssue(token, target.fullName, marker, row.created_at);
  if (found) return markAccepted(env, row, actor, found, { found: true });

  const pins = JSON.parse(row.pins) as Point[];
  const meta = JSON.parse(row.meta) as Meta;
  const web = productSettings(env, product).webReview && pins.length > 0;
  const stored = await storeImages(env, token, target, row, web);
  let description = entryBody(row, stored);
  if (web) description += "\n" + reviewBody({ images: stored.map((s) => s?.ref ?? null), message: row.message, pins }, product.id, origin);
  await ensureLabel(token, target.fullName, LABEL.name, LABEL.color);
  const issue = await createIssue(token, target.fullName, entryTitle(row.message, pins, meta, product.id), description, [LABEL.name], assignee ? [assignee] : []);
  if (!issue) return problem(502, "github_failed", "GitHub didn't accept the issue. Try again.");
  if (web) await postReviewLinks(token, target.fullName, issue.number, product.id, reviewUrl(product.id, issue.number, origin)).catch(() => false);
  console.log(JSON.stringify({ event: "inbox", product: product.id, outcome: "accepted", number: row.seq, issue: issue.number, upload: uploads(stored) }));
  return markAccepted(env, row, actor, issue, { upload: uploads(stored), ...(assignee ? { assignee } : {}) });
}

/** Adds the entry as a comment on an existing issue, for a second report of a known bug. */
async function acceptInto(env: Env, token: string, target: Repo, row: Row, actor: string, number: unknown): Promise<Response> {
  if (row.status === "accepted") return updated(env, row.id);
  if (row.status !== "new") return problem(409, "not_new", "Reopen this entry before accepting it.");
  const n = typeof number === "string" ? Number(number.replace(/^#/, "")) : number;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) return problem(400, "bad_issue", "Name an issue number in the product's repository.");
  const issuePath = `/repos/${target.fullName}/issues/${n}`;
  const res = await api(token, issuePath);
  if (!res.ok) return problem(res.status === 404 ? 404 : 502, "no_issue", `GitHub could not find issue #${n} in ${target.fullName}.`);
  const issue = (await res.json()) as { html_url: string; number: number; pull_request?: unknown };
  if (issue.pull_request) return problem(400, "bad_issue", `#${n} is a pull request. Name an issue.`);
  const comments = await readComments(token, issuePath);
  if (comments instanceof Response) return comments;
  const marker = inboxMarker(row.id);
  if (!comments.some((c) => c.body.split("\n").includes(marker))) {
    const stored = await storeImages(env, token, target, row, false);
    const posted = await api(token, `${issuePath}/comments`, { method: "POST", body: JSON.stringify({ body: entryBody(row, stored) }) });
    if (!posted.ok) return problem(502, "github_failed", "GitHub didn't accept the comment. Try again.");
  }
  return markAccepted(env, row, actor, { url: issue.html_url, number: issue.number }, { into: true });
}

/**
 * The daily sweep. Deletes every R2 screenshot of entries declined or marked duplicate
 * more than 30 days ago and of entries accepted more than 30 days ago (the rows stay,
 * with key null, and one image_deleted event lists the indexes), and declines entries
 * still new after 180 days with the note "expired". Returns the deleted keys.
 */
export async function sweep(env: Env, now = new Date()): Promise<{ deleted: string[]; expired: number }> {
  if (!env.DB || !env.CAPTURES) return { deleted: [], expired: 0 };
  const at = now.toISOString();
  const decidedBefore = new Date(now.getTime() - DECIDED_IMAGE_DAYS * DAY).toISOString();
  const acceptedBefore = new Date(now.getTime() - ACCEPTED_IMAGE_DAYS * DAY).toISOString();
  const expireBefore = new Date(now.getTime() - EXPIRE_DAYS * DAY).toISOString();

  const { results: rows } = await env.DB.prepare(
    `SELECT i.entry_id AS id, i.idx, i.key FROM entry_images i JOIN entries e ON e.id = i.entry_id
     WHERE i.key IS NOT NULL AND e.decided_at IS NOT NULL AND (
       (e.status IN ('declined', 'duplicate') AND e.decided_at < ?1) OR (e.status = 'accepted' AND e.decided_at < ?2))
     ORDER BY i.entry_id, i.idx`,
  ).bind(decidedBefore, acceptedBefore).all<{ id: string; idx: number; key: string }>();
  // One group per entry, so its screenshots go together and one event lists them.
  const stale = new Map<string, { idx: number; key: string }[]>();
  for (const r of rows) stale.set(r.id, [...(stale.get(r.id) ?? []), { idx: r.idx, key: r.key }]);
  const entries = [...stale.entries()];
  const deleted: string[] = [];
  // R2 deletes up to 1,000 keys at once; five screenshots each keeps a batch of 100 entries under it.
  for (let i = 0; i < entries.length; i += 100) {
    const batch = entries.slice(i, i + 100);
    const keys = batch.flatMap(([, images]) => images.map((m) => m.key));
    await env.CAPTURES.delete(keys);
    await env.DB.batch(batch.flatMap(([id, images]) => [
      ...images.map((m) => env.DB.prepare("UPDATE entry_images SET key = NULL WHERE entry_id = ?1 AND idx = ?2 AND key = ?3").bind(id, m.idx, m.key)),
      event(env, id, at, "relay", "image_deleted", { indexes: images.map((m) => m.idx), keys: images.map((m) => m.key) }),
    ]));
    deleted.push(...keys);
  }

  const { results: old } = await env.DB.prepare("SELECT id FROM entries WHERE status = 'new' AND created_at < ?1").bind(expireBefore).all<{ id: string }>();
  for (let i = 0; i < old.length; i += 500) {
    await env.DB.batch(old.slice(i, i + 500).flatMap((r) => [
      env.DB.prepare("UPDATE entries SET status = 'declined', note = ?2, decided_by = 'relay', decided_at = ?3 WHERE id = ?1 AND status = 'new'").bind(r.id, COPY.expired, at),
      event(env, r.id, at, "relay", "declined", { note: COPY.expired }),
    ]));
  }
  for (const r of old) await mirror(env, r.id, "declined", "relay", { note: COPY.expired });
  console.log(JSON.stringify({ event: "inbox_sweep", deleted: deleted.length, expired: old.length }));
  return { deleted, expired: old.length };
}
