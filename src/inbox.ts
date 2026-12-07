// The inbox destination (docs/plans/2026-12-07-inbox.md): a report kept in D1 (record)
// and R2 (screenshot) until someone who can push to the product's repo accepts it.
import { store, type Image } from "./assets";
import { body, defuseMentions, title, type Meta } from "./body";
import { api, createIssue, ensureLabel, InvalidToken, login, repo, type Repo } from "./github";
import { failure, json, senderToken } from "./http";
import { findProduct, productSettings, type Product } from "./products";
import { existingIssue } from "./promotion";
import { commentList, postReviewLinks, readComments, reviewBody, reviewUrl, sha256Hex, type Point } from "./review";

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
  image: Image | null;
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
}

export const inboxMarker = (id: string) => `<!-- feedback-inbox:v1 ${id} -->`;

function entryTitle(message: string, pins: Point[], meta: Meta, product: string): string {
  // The same title a filed report gets: the message, else the first screenshot comment.
  return title(message || pins[0]?.text || "", meta, product);
}

/** Stores one report: the screenshot in R2, then the row, its number and its created event in one D1 batch. */
export async function storeEntry(env: Env, product: Product, entry: NewEntry): Promise<Response> {
  if (!env.DB || !env.CAPTURES) return failure(503, "inbox_unavailable", "This relay has no inbox storage. Try again later.");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const image = entry.image;
  const key = image ? `${product.id}/${now.slice(0, 10)}/${id}.${image.ext}` : null;
  const sha = image ? await sha256Hex(image.bytes) : null;
  if (image && key) {
    await env.CAPTURES.put(key, image.bytes, { httpMetadata: { contentType: image.type }, sha256: sha!, customMetadata: { entry: id } });
  }
  let seq: number;
  try {
    const results = await env.DB.batch<{ seq: number }>([
      env.DB.prepare("INSERT INTO counters (product, next_seq) VALUES (?1, 2) ON CONFLICT (product) DO UPDATE SET next_seq = next_seq + 1").bind(product.id),
      env.DB.prepare(
        `INSERT INTO entries (id, product, seq, created_at, status, message, pins, meta, sender, origin, image_key, image_type, image_sha256)
         VALUES (?1, ?2, (SELECT next_seq - 1 FROM counters WHERE product = ?2), ?3, 'new', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) RETURNING seq`,
      ).bind(id, product.id, now, entry.message, JSON.stringify(entry.pins), JSON.stringify(entry.meta), entry.sender, entry.origin, key, image?.type ?? null, sha),
      event(env, id, now, entry.sender, "created", {}),
    ]);
    seq = results[1].results[0].seq;
  } catch (e) {
    if (key) await env.CAPTURES.delete(key).catch(() => undefined);
    throw e;
  }
  const name = entryTitle(entry.message, entry.pins, entry.meta, product.id);
  console.log(JSON.stringify({ event: "report", product: product.id, outcome: "inbox", number: seq, screenshot: image ? "stored" : "none" }));
  await notify(env, product, seq, name);
  return json({ entry: id, number: seq, title: name, as: "inbox", screenshot: image ? "stored" : "none" }, 201);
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
    const owner = product.repo.split("/")[0].toLowerCase();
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

function view(row: Row) {
  const pins = JSON.parse(row.pins) as Point[];
  const meta = JSON.parse(row.meta) as Meta;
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
    hasImage: row.image_key !== null,
    image_type: row.image_type,
    image_sha256: row.image_sha256,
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
  const { id, number, product, title, status, created_at, sender, hasImage, issue_url, issue_number, decided_by, decided_at, note, duplicate_of } = view(row);
  return { id, number, product, title, status, created_at, sender, hasImage, issue_url, issue_number, decided_by, decided_at, note, duplicate_of, comments: (JSON.parse(row.pins) as unknown[]).length };
}

/** The triager's view of the product's repo; null with a response when they may not triage. */
async function pushAccess(token: string, product: Product): Promise<Repo | Response> {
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
  const token = senderToken(request);
  if (!token) return problem(401, "no_token", "Sign in with GitHub to open the inbox.");
  if (!env.DB || !env.CAPTURES) return problem(503, "inbox_unavailable", "This relay has no inbox storage.");

  if (id === undefined) {
    if (request.method !== "GET") return problem(405, "method_not_allowed", "Method not allowed.");
    const product = findProduct(env, url.searchParams.get("product"));
    if (!product) return problem(400, "unknown_product", "Choose a configured product.");
    const access = await pushAccess(token, product);
    if (access instanceof Response) return access;
    const status = url.searchParams.get("status") ?? "new";
    if (status !== "all" && !(STATUSES as readonly string[]).includes(status)) return problem(400, "bad_status", "Status is new, accepted, declined, duplicate or all.");
    const query = status === "all"
      ? env.DB.prepare("SELECT * FROM entries WHERE product = ?1 ORDER BY seq DESC LIMIT 500").bind(product.id)
      : env.DB.prepare("SELECT * FROM entries WHERE product = ?1 AND status = ?2 ORDER BY seq DESC LIMIT 500").bind(product.id, status);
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
  const access = await pushAccess(token, product);
  if (access instanceof Response) return access;

  if (extra === "image") {
    if (request.method !== "GET") return problem(405, "method_not_allowed", "Method not allowed.");
    const object = row.image_key ? await env.CAPTURES.get(row.image_key) : null;
    if (!object) return problem(404, "no_image", "This entry has no screenshot.");
    return new Response(object.body, {
      headers: { ...privateHeaders, "Content-Type": row.image_type ?? "application/octet-stream", "Content-Security-Policy": "default-src 'none'; sandbox" },
    });
  }
  if (request.method === "GET") return json({ entry: view(row) }, 200, privateHeaders);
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
  return json({ entry: view(row!) }, 200, privateHeaders);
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
  return updated(env, row.id);
}

async function reopen(env: Env, row: Row, actor: string): Promise<Response> {
  if (row.status === "accepted") return problem(409, "already_accepted", "An accepted entry stays accepted. Continue on its issue.");
  if (row.status === "new") return updated(env, row.id);
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE entries SET status = 'new', note = NULL, duplicate_of = NULL, decided_by = NULL, decided_at = NULL WHERE id = ?1 AND status IN ('declined', 'duplicate')").bind(row.id),
    event(env, row.id, now, actor, "reopened", { from: row.status }),
  ]);
  return updated(env, row.id);
}

async function entryImage(env: Env, row: Row): Promise<Image | null> {
  if (!row.image_key) return null;
  const object = await env.CAPTURES.get(row.image_key);
  if (!object) return null;
  const png = row.image_type === "image/png";
  return { bytes: await object.arrayBuffer(), type: png ? "image/png" : "image/jpeg", ext: png ? "png" : "jpg" };
}

/** The issue or comment text: the report as body() writes it for a filer who isn't the sender, then the marker. */
function entryBody(row: Row, imageUrl: string | null, imageFailed: boolean): string {
  const pins = JSON.parse(row.pins) as Point[];
  const meta = JSON.parse(row.meta) as Meta;
  const comments = pins.length ? commentList(pins, true) : undefined;
  return body({ message: defuseMentions(row.message), comments, imageUrl, imageFailed, from: row.sender, meta }) + "\n" + inboxMarker(row.id);
}

async function markAccepted(env: Env, row: Row, actor: string, issue: { url: string; number: number }, detail: Record<string, unknown>): Promise<Response> {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE entries SET status = 'accepted', issue_url = ?2, issue_number = ?3, decided_by = ?4, decided_at = ?5, note = NULL, duplicate_of = NULL WHERE id = ?1")
      .bind(row.id, issue.url, issue.number, actor, now),
    event(env, row.id, now, actor, "accepted", { issue: issue.number, ...detail }),
  ]);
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
  const image = await entryImage(env, row);
  const stored = image ? await store(token, target, image, web) : null;
  let description = entryBody(row, stored?.url ?? null, row.image_sha256 !== null && !stored?.url);
  if (web) description += "\n" + reviewBody({ image: stored?.ref ?? null, message: row.message, pins }, product.id, origin);
  await ensureLabel(token, target.fullName, LABEL.name, LABEL.color);
  const issue = await createIssue(token, target.fullName, entryTitle(row.message, pins, meta, product.id), description, [LABEL.name], assignee ? [assignee] : []);
  if (!issue) return problem(502, "github_failed", "GitHub didn't accept the issue. Try again.");
  if (web) await postReviewLinks(token, target.fullName, issue.number, product.id, reviewUrl(product.id, issue.number, origin)).catch(() => false);
  console.log(JSON.stringify({ event: "inbox", product: product.id, outcome: "accepted", number: row.seq, issue: issue.number, upload: stored?.upload ?? "skipped" }));
  return markAccepted(env, row, actor, issue, { upload: stored?.upload ?? "skipped", ...(assignee ? { assignee } : {}) });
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
    const image = await entryImage(env, row);
    const stored = image ? await store(token, target, image, false) : null;
    const posted = await api(token, `${issuePath}/comments`, { method: "POST", body: JSON.stringify({ body: entryBody(row, stored?.url ?? null, row.image_sha256 !== null && !stored?.url) }) });
    if (!posted.ok) return problem(502, "github_failed", "GitHub didn't accept the comment. Try again.");
  }
  return markAccepted(env, row, actor, { url: issue.html_url, number: issue.number }, { into: true });
}

/**
 * The daily sweep. Deletes the R2 screenshot of entries declined or marked duplicate
 * more than 30 days ago and of entries accepted more than 30 days ago (the row stays,
 * with image_key null and an image_deleted event), and declines entries still new
 * after 180 days with the note "expired". Returns the deleted keys.
 */
export async function sweep(env: Env, now = new Date()): Promise<{ deleted: string[]; expired: number }> {
  if (!env.DB || !env.CAPTURES) return { deleted: [], expired: 0 };
  const at = now.toISOString();
  const decidedBefore = new Date(now.getTime() - DECIDED_IMAGE_DAYS * DAY).toISOString();
  const acceptedBefore = new Date(now.getTime() - ACCEPTED_IMAGE_DAYS * DAY).toISOString();
  const expireBefore = new Date(now.getTime() - EXPIRE_DAYS * DAY).toISOString();

  const { results: stale } = await env.DB.prepare(
    `SELECT id, image_key FROM entries WHERE image_key IS NOT NULL AND decided_at IS NOT NULL AND (
       (status IN ('declined', 'duplicate') AND decided_at < ?1) OR (status = 'accepted' AND decided_at < ?2))`,
  ).bind(decidedBefore, acceptedBefore).all<{ id: string; image_key: string }>();
  const deleted: string[] = [];
  for (let i = 0; i < stale.length; i += 500) {
    const batch = stale.slice(i, i + 500);
    await env.CAPTURES.delete(batch.map((r) => r.image_key));
    await env.DB.batch(batch.flatMap((r) => [
      env.DB.prepare("UPDATE entries SET image_key = NULL WHERE id = ?1 AND image_key = ?2").bind(r.id, r.image_key),
      event(env, r.id, at, "relay", "image_deleted", { key: r.image_key }),
    ]));
    deleted.push(...batch.map((r) => r.image_key));
  }

  const { results: old } = await env.DB.prepare("SELECT id FROM entries WHERE status = 'new' AND created_at < ?1").bind(expireBefore).all<{ id: string }>();
  for (let i = 0; i < old.length; i += 500) {
    await env.DB.batch(old.slice(i, i + 500).flatMap((r) => [
      env.DB.prepare("UPDATE entries SET status = 'declined', note = ?2, decided_by = 'relay', decided_at = ?3 WHERE id = ?1 AND status = 'new'").bind(r.id, COPY.expired, at),
      event(env, r.id, at, "relay", "declined", { note: COPY.expired }),
    ]));
  }
  console.log(JSON.stringify({ event: "inbox_sweep", deleted: deleted.length, expired: old.length }));
  return { deleted, expired: old.length };
}
