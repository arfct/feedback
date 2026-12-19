// Iterations: named builds of a product, the reports made against them, and the loop that
// tells a reporter a later build fixed their report. See "Iterations" in
// docs/plans/2026-12-19-platform.md.

import { api, InvalidToken, login, repo } from "../github";
import { json, senderToken } from "../http";
import { findProduct, type Product } from "../products";
import { addEvent, checkStatusToken, findKeyByHash, getReport, listDeliveries, listReports, ownerOf, setStatus, sha256Hex, type Actor, type StoredReport } from "../store";

/** context.app.iteration in the envelope schema. */
export const ITERATION_NAME = /^[A-Za-z0-9._-]{1,64}$/;
const SHA = /^[0-9a-f]{7,40}$/;
const CHANNELS = ["dev", "preview", "beta", "production"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Reports one registration may mark fixed. */
export const MAX_FIXES = 100;
/** Ids one status request may ask about. */
export const MAX_STATUS_IDS = 50;
const MAX_LINE = 300;
const MAX_URL = 2000;
const MAX_NOTES = 5000;
/** The reporter's note on a verdict. */
export const MAX_VERDICT_NOTE = 2000;

/** Statuses in which a report still waits for a fix. */
export const OPEN_STATUSES = ["new", "triaged", "claimed", "fix_proposed"] as const;
const FIXED_STATUSES = ["fixed", "verified"];

export interface Iteration {
  name: string;
  sha: string | null;
  branch: string | null;
  channel: string | null;
  previewUrl: string | null;
  notes: string | null;
  createdAt: number;
}

export interface NewIteration {
  product: string;
  name: string;
  sha: string | null;
  branch: string | null;
  channel: string | null;
  previewUrl: string | null;
  notes: string | null;
  fixes: string[];
}

/** What compare needs of a stored report. */
export interface ReportSummary {
  id: string;
  number: number;
  status: string;
  title: string;
  iteration: string | null;
  fixedIn: string | null;
}

export interface Comparison {
  /** Reported in `from`, and fixed in `to` or in an iteration registered between the two. */
  fixed: ReportSummary[];
  /** Reported in `from` and still waiting for a fix. */
  open: ReportSummary[];
  /** Reported in `to`. */
  new: ReportSummary[];
  /** Fixed in `to` and confirmed by the reporter. */
  verified: ReportSummary[];
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; path: string; message: string };

const bad = (path: string, message: string): Parsed<never> => ({ ok: false, path, message });

function optionalLine(body: Record<string, unknown>, key: string, max = MAX_LINE): Parsed<string | null> {
  const value = body[key];
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string" || value.length > max) return bad(`/${key}`, `${key} must be a string of at most ${max} characters.`);
  return { ok: true, value: value.trim() || null };
}

/** Validates the body of POST /v2/iterations. */
export function parseIteration(input: unknown): Parsed<NewIteration> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return bad("", "The body must be a JSON object.");
  const body = input as Record<string, unknown>;
  const allowed = new Set(["product", "name", "sha", "branch", "channel", "previewUrl", "notes", "fixes"]);
  for (const key of Object.keys(body)) if (!allowed.has(key)) return bad(`/${key}`, `Unknown field ${key}.`);
  if (typeof body.product !== "string" || !body.product) return bad("/product", "product is required.");
  if (typeof body.name !== "string" || !ITERATION_NAME.test(body.name)) return bad("/name", "name must be 1 to 64 of A-Z, a-z, 0-9, dot, underscore or hyphen.");
  const sha = optionalLine(body, "sha");
  if (!sha.ok) return sha;
  if (sha.value !== null && !SHA.test(sha.value)) return bad("/sha", "sha must be 7 to 40 lowercase hex digits.");
  const branch = optionalLine(body, "branch");
  if (!branch.ok) return branch;
  const channel = optionalLine(body, "channel");
  if (!channel.ok) return channel;
  if (channel.value !== null && !(CHANNELS as readonly string[]).includes(channel.value)) return bad("/channel", `channel must be one of ${CHANNELS.join(", ")}.`);
  const previewUrl = optionalLine(body, "previewUrl", MAX_URL);
  if (!previewUrl.ok) return previewUrl;
  if (previewUrl.value !== null && !/^https?:\/\//.test(previewUrl.value)) return bad("/previewUrl", "previewUrl must be an http or https URL.");
  if (previewUrl.value !== null && !URL.canParse(previewUrl.value)) return bad("/previewUrl", "previewUrl must be a URL.");
  const notes = optionalLine(body, "notes", MAX_NOTES);
  if (!notes.ok) return notes;
  const fixes = body.fixes ?? [];
  if (!Array.isArray(fixes) || fixes.length > MAX_FIXES) return bad("/fixes", `fixes must be a list of at most ${MAX_FIXES} report ids.`);
  for (const [index, id] of fixes.entries()) if (typeof id !== "string" || !UUID.test(id)) return bad(`/fixes/${index}`, "Each fix must be a report id.");
  return {
    ok: true,
    value: {
      product: body.product,
      name: body.name,
      sha: sha.value,
      branch: branch.value,
      channel: channel.value,
      previewUrl: previewUrl.value,
      notes: notes.value,
      fixes: [...new Set(fixes as string[])],
    },
  };
}

/**
 * The four lists of GET /v2/iterations/compare. `registered` maps every known iteration of
 * the product to its registration time; it decides whether a fix landed by `to`.
 */
export function compare(from: Iteration, to: Iteration, reports: ReportSummary[], registered: Map<string, number>): Comparison {
  const fixedBy = (report: ReportSummary) => {
    if (!report.fixedIn || !FIXED_STATUSES.includes(report.status)) return false;
    if (report.fixedIn === to.name) return true;
    const at = registered.get(report.fixedIn);
    return at !== undefined && at <= to.createdAt;
  };
  const byNumber = (a: ReportSummary, b: ReportSummary) => a.number - b.number;
  const fromReports = reports.filter((r) => r.iteration === from.name);
  return {
    fixed: fromReports.filter(fixedBy).sort(byNumber),
    open: fromReports.filter((r) => (OPEN_STATUSES as readonly string[]).includes(r.status)).sort(byNumber),
    new: reports.filter((r) => r.iteration === to.name).sort(byNumber),
    verified: reports.filter((r) => r.status === "verified" && r.fixedIn === to.name).sort(byNumber),
  };
}

export interface Verdict {
  works: boolean;
  note: string | null;
}

/** Validates the body of a reporter's verdict event: { type: "verdict", verdict: "works" | "broken", note? }. */
export function parseVerdict(input: unknown): Parsed<Verdict> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return bad("", "The body must be a JSON object.");
  const body = input as Record<string, unknown>;
  if (body.verdict !== "works" && body.verdict !== "broken") return bad("/verdict", "verdict must be works or broken.");
  const note = body.note ?? null;
  if (note !== null && (typeof note !== "string" || note.length > MAX_VERDICT_NOTE)) return bad("/note", `note must be a string of at most ${MAX_VERDICT_NOTE} characters.`);
  return { ok: true, value: { works: body.verdict === "works", note: (note as string | null)?.trim() || null } };
}

/** The status a verdict moves a fixed report to: verified when it works, back to triaged when not. */
export const verdictStatus = (verdict: Verdict) => (verdict.works ? "verified" : "triaged");

/** The ids in ?ids= paired with the tokens in X-Feedback-Status-Tokens, in the same order. */
export function statusPairs(ids: string | null, tokens: string | null): Parsed<{ id: string; token: string }[]> {
  const idList = (ids ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const tokenList = (tokens ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (idList.length === 0) return bad("/ids", "ids is required.");
  if (idList.length > MAX_STATUS_IDS) return bad("/ids", `At most ${MAX_STATUS_IDS} ids per request.`);
  if (tokenList.length !== idList.length) return bad("/X-Feedback-Status-Tokens", "Send one status token per id, in the same order.");
  for (const [index, id] of idList.entries()) if (!UUID.test(id)) return bad(`/ids/${index}`, "Each id must be a report id.");
  return { ok: true, value: idList.map((id, i) => ({ id, token: tokenList[i] })) };
}

/** The issue comment a signed-in reporter gets when their report is fixed. */
export function fixedComment(reporter: string, iteration: Iteration): string {
  const preview = iteration.previewUrl ? ` Try it: ${iteration.previewUrl}` : "";
  return `@${reporter} this is fixed in ${iteration.name}.${preview}`;
}

// ---------------------------------------------------------------------------------------
// The endpoints. Everything below reads and writes reports through src/store.ts only.

const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", Vary: "Authorization, X-Feedback-Key, X-Feedback-Status-Tokens" };
const problem = (status: number, error: string, message: string, extra: Record<string, unknown> = {}) =>
  json({ error, message, ...extra }, status, privateHeaders);
const ok = (body: unknown, status = 200) => json(body, status, privateHeaders);

interface IterationRowRaw { owner: string; product: string; name: string; sha: string | null; branch: string | null; channel: string | null; preview_url: string | null; notes: string | null; created_at: number }
const toIteration = (r: IterationRowRaw): Iteration => ({ name: r.name, sha: r.sha, branch: r.branch, channel: r.channel, previewUrl: r.preview_url, notes: r.notes, createdAt: r.created_at });

async function getIteration(env: Env, owner: string, product: string, name: string): Promise<Iteration | null> {
  const row = await env.DB.prepare("SELECT * FROM iterations WHERE owner = ?1 AND product = ?2 AND name = ?3").bind(owner, product, name).first<IterationRowRaw>();
  return row ? toIteration(row) : null;
}

async function listIterations(env: Env, owner: string, product: string): Promise<Iteration[]> {
  const { results } = await env.DB.prepare("SELECT * FROM iterations WHERE owner = ?1 AND product = ?2 ORDER BY created_at DESC, name DESC").bind(owner, product).all<IterationRowRaw>();
  return results.map(toIteration);
}

/** The secret key in X-Feedback-Key or `Authorization: Bearer fbk_sec_...`, if any. */
function secretKeyOf(request: Request): string | null {
  const header = request.headers.get("X-Feedback-Key") ?? request.headers.get("Authorization")?.replace(/^(?:bearer|token)\s+/i, "") ?? "";
  return header.startsWith("fbk_sec_") ? header : null;
}

type Access = { ok: true; actor: Actor } | { ok: false; response: Response };

/**
 * Who may register and read iterations: a live secret key of the product, or (for reading
 * and for people) a GitHub token with push access to the product's repo.
 */
async function authorize(request: Request, env: Env, product: Product, owner: string, keyOnly: boolean): Promise<Access> {
  const secret = secretKeyOf(request);
  if (secret) {
    const key = await findKeyByHash(env, await sha256Hex(secret));
    if (!key || key.kind !== "sec" || key.product !== product.id || key.owner !== owner) return { ok: false, response: problem(403, "not_permitted", "This key is not a secret key of this product.") };
    if (key.revokedAt !== null) return { ok: false, response: problem(403, "key_revoked", "This key was revoked.") };
    return { ok: true, actor: { name: `key:${key.id}`, kind: "relay" } };
  }
  const token = senderToken(request);
  if (!token || token.startsWith("fbk_")) return { ok: false, response: problem(401, "no_credential", keyOnly ? "Send a secret key in X-Feedback-Key." : "Send a secret key or a GitHub token with push access.") };
  if (keyOnly) return { ok: false, response: problem(403, "not_permitted", "Registering an iteration needs a secret key.") };
  try {
    const target = await repo(token, product.repo);
    if (!target?.canPush) return { ok: false, response: problem(403, "not_permitted", "Your GitHub account can't push to this product's repository.") };
    return { ok: true, actor: { name: await login(token), kind: "person" } };
  } catch (e) {
    if (e instanceof InvalidToken) return { ok: false, response: problem(401, "invalid_token", "GitHub refused the token. Sign in again.") };
    throw e;
  }
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** The repo path and number of the report's delivered GitHub issue, if it has one. */
async function issueOf(env: Env, reportId: string): Promise<string | null> {
  for (const delivery of await listDeliveries(env, reportId)) {
    if (delivery.adapter !== "github" || delivery.state !== "delivered" || !delivery.url) continue;
    const match = delivery.url.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)$/);
    if (match) return `/repos/${match[1]}/${match[2]}/issues/${match[3]}`;
  }
  return null;
}

/**
 * Tells a signed-in reporter their report is fixed: a comment on its GitHub issue that
 * mentions them, as the relay's other issue comments do. Reporters with no login hear
 * through GET /v2/reports/status and /r/<id> instead. Returns whether a comment went out.
 */
export async function notifyFixed(env: Env, report: StoredReport, iteration: Iteration): Promise<boolean> {
  if (!report.reporterLogin || !env.FEEDBACK_GITHUB_TOKEN) return false;
  const notify = (report.envelope.reporter as { notify?: string } | undefined)?.notify;
  if (notify === "none") return false;
  const issuePath = await issueOf(env, report.id);
  if (!issuePath) return false;
  const res = await api(env.FEEDBACK_GITHUB_TOKEN, `${issuePath}/comments`, { method: "POST", body: JSON.stringify({ body: fixedComment(report.reporterLogin, iteration) }) });
  if (!res.ok) {
    console.log(JSON.stringify({ event: "fixed_comment_failed", report: report.id, status: res.status }));
    return false;
  }
  return true;
}

/** Moves one report to fixed in `iteration`, with the thread event and the reporter's comment. */
async function markFixed(env: Env, report: StoredReport, iteration: Iteration, actor: Actor): Promise<StoredReport | null> {
  const updated = await setStatus(env, report.id, "fixed", actor, { fixedIn: iteration.name });
  if (updated && await notifyFixed(env, updated, iteration)) {
    await addEvent(env, report.id, { actor: { name: "relay", kind: "relay" }, type: "reply", body: { text: fixedComment(updated.reporterLogin!, iteration), to: "reporter", via: "github" } });
  }
  return updated;
}

const publicIteration = (i: Iteration) => ({ name: i.name, sha: i.sha, branch: i.branch, channel: i.channel, previewUrl: i.previewUrl, notes: i.notes, createdAt: new Date(i.createdAt).toISOString() });
const summaryOf = (r: StoredReport): ReportSummary => ({ id: r.id, number: r.number, status: r.status, title: r.title, iteration: r.iteration, fixedIn: r.fixedIn });

/** POST /v2/iterations */
async function register(request: Request, env: Env): Promise<Response> {
  const parsed = parseIteration(await readJson(request));
  if (!parsed.ok) return problem(400, "invalid_iteration", parsed.message, { path: parsed.path });
  const input = parsed.value;
  const product = findProduct(env, input.product);
  if (!product) return problem(404, "unknown_product", "Unknown product.");
  const owner = ownerOf(env, product.id);
  const access = await authorize(request, env, product, owner, true);
  if (!access.ok) return access.response;

  const now = Date.now();
  const inserted = await env.DB.prepare(
    "INSERT INTO iterations (owner, product, name, sha, branch, channel, preview_url, notes, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) ON CONFLICT DO NOTHING",
  ).bind(owner, product.id, input.name, input.sha, input.branch, input.channel, input.previewUrl, input.notes, now).run();
  const iteration = (await getIteration(env, owner, product.id, input.name))!;
  const replayed = !inserted.meta.changes;
  // A retry from CI registers the same build again; a different build under a used name is refused.
  if (replayed && iteration.sha !== input.sha) return problem(409, "iteration_exists", "An iteration with this name and a different sha is already registered.");

  const fixed: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const id of input.fixes) {
    const report = await getReport(env, id);
    if (!report || report.product !== product.id) skipped.push({ id, reason: "unknown_report" });
    else if (report.status === "fixed" || report.status === "verified") skipped.push({ id, reason: report.fixedIn === iteration.name ? "already_fixed_here" : "already_fixed" });
    else if (await markFixed(env, report, iteration, access.actor)) fixed.push(id);
  }
  return ok({ product: product.id, iteration: publicIteration(iteration), fixed, skipped, replayed }, replayed ? 200 : 201);
}

/** GET /v2/iterations?product= */
async function list(request: Request, env: Env, url: URL): Promise<Response> {
  const product = findProduct(env, url.searchParams.get("product"));
  if (!product) return problem(404, "unknown_product", "Unknown product.");
  const owner = ownerOf(env, product.id);
  const access = await authorize(request, env, product, owner, false);
  if (!access.ok) return access.response;
  return ok({ product: product.id, iterations: (await listIterations(env, owner, product.id)).map(publicIteration) });
}

/** Every report of the product made against or fixed in one of `names`. */
async function reportsFor(env: Env, product: string, names: string[]): Promise<StoredReport[]> {
  const seen = new Map<string, StoredReport>();
  for (const name of names) {
    for (let cursor: string | null = null, first = true; first || cursor; first = false) {
      const page: { reports: StoredReport[]; cursor: string | null } = await listReports(env, { product, iteration: name, cursor, limit: 200 });
      for (const r of page.reports) seen.set(r.id, r);
      cursor = page.cursor;
    }
  }
  // Fixed and verified reports may have been made against another iteration or none.
  for (let cursor: string | null = null, first = true; first || cursor; first = false) {
    const page: { reports: StoredReport[]; cursor: string | null } = await listReports(env, { product, status: ["fixed", "verified"], cursor, limit: 200 });
    for (const r of page.reports) if (r.fixedIn && names.includes(r.fixedIn)) seen.set(r.id, r);
    cursor = page.cursor;
  }
  return [...seen.values()];
}

/** GET /v2/iterations/compare?product=&from=&to= */
async function compareRoute(request: Request, env: Env, url: URL): Promise<Response> {
  const product = findProduct(env, url.searchParams.get("product"));
  if (!product) return problem(404, "unknown_product", "Unknown product.");
  const owner = ownerOf(env, product.id);
  const access = await authorize(request, env, product, owner, false);
  if (!access.ok) return access.response;
  const fromName = url.searchParams.get("from") ?? "";
  const toName = url.searchParams.get("to") ?? "";
  const from = await getIteration(env, owner, product.id, fromName);
  if (!from) return problem(404, "unknown_iteration", "No iteration named from.", { path: "/from" });
  const to = await getIteration(env, owner, product.id, toName);
  if (!to) return problem(404, "unknown_iteration", "No iteration named to.", { path: "/to" });
  const all = await listIterations(env, owner, product.id);
  const registered = new Map(all.map((i) => [i.name, i.createdAt]));
  // Fixes count when made in an iteration registered by `to`, so those are fetched too.
  const between = all.filter((i) => i.createdAt <= to.createdAt).map((i) => i.name);
  const reports = await reportsFor(env, product.id, [...new Set([from.name, to.name, ...between])]);
  const result = compare(from, to, reports.map(summaryOf), registered);
  return ok({ product: product.id, from: publicIteration(from), to: publicIteration(to), ...result });
}

/** GET /v2/reports/status?ids= with X-Feedback-Status-Tokens, one token per id in the same order. */
async function statuses(request: Request, env: Env, url: URL): Promise<Response> {
  const pairs = statusPairs(url.searchParams.get("ids"), request.headers.get("X-Feedback-Status-Tokens"));
  if (!pairs.ok) return problem(400, "invalid_request", pairs.message, { path: pairs.path });
  const reports = [];
  const unknown: string[] = [];
  for (const { id, token } of pairs.value) {
    const report = await checkStatusToken(env, id, token) ? await getReport(env, id) : null;
    if (!report) {
      unknown.push(id);
      continue;
    }
    const iteration = report.fixedIn ? await getIteration(env, report.owner || ownerOf(env, report.product), report.product, report.fixedIn) : null;
    reports.push({
      id: report.id,
      product: report.product,
      number: report.number,
      status: report.status,
      fixed_in: report.fixedIn,
      previewUrl: iteration?.previewUrl ?? null,
      updatedAt: new Date(report.updatedAt).toISOString(),
    });
  }
  // An id whose token does not match is reported the same as an id that does not exist.
  return ok({ reports, unknown });
}

/**
 * A reporter's verdict on a fixed report, POST /v2/reports/<id>/events with
 * { type: "verdict", verdict: "works" | "broken", note? } and X-Feedback-Status-Token.
 * "works" moves it to verified; "broken" moves it back to triaged with the note in the thread.
 */
export async function applyVerdict(env: Env, report: StoredReport, verdict: Verdict): Promise<StoredReport> {
  const actor: Actor = { name: "reporter", kind: "reporter" };
  await addEvent(env, report.id, { actor, type: "verdict", body: { verdict: verdict.works ? "works" : "broken", iteration: report.fixedIn, ...(verdict.note ? { note: verdict.note } : {}) } });
  const next = verdictStatus(verdict);
  // A report that is still broken is no longer fixed anywhere; the verdict event keeps the name.
  // A broken verdict on a report someone already triaged or is working on only adds the
  // verdict, note included; from new, fixed or verified it goes back to triaged.
  if (!verdict.works && !["new", "fixed", "verified"].includes(report.status)) return (await getReport(env, report.id))!;
  return (await setStatus(env, report.id, next, actor, { note: verdict.note, ...(verdict.works ? {} : { fixedIn: null }) }))!;
}

async function verdictRoute(request: Request, env: Env, id: string, body: Record<string, unknown>): Promise<Response> {
  const token = request.headers.get("X-Feedback-Status-Token") ?? "";
  if (!token) return problem(401, "no_credential", "Send the report's status token in X-Feedback-Status-Token.");
  if (!await checkStatusToken(env, id, token)) return problem(403, "not_permitted", "This status token does not belong to this report.");
  const parsed = parseVerdict(body);
  if (!parsed.ok) return problem(400, "invalid_event", parsed.message, { path: parsed.path });
  const report = (await getReport(env, id))!;
  // "Works now" answers a fix. "Still broken" may come on any report not closed, and puts it back to triage.
  if (parsed.value.works && report.status !== "fixed") return problem(409, "not_fixed", "Works now answers a fixed report; this one is not fixed.", { status: report.status });
  if (!parsed.value.works && (report.status === "declined" || report.status === "duplicate")) return problem(409, "closed", "This report was closed without a fix.", { status: report.status });
  const updated = await applyVerdict(env, report, parsed.value);
  return ok({ id: updated.id, status: updated.status, fixed_in: updated.fixedIn }, 201);
}

const EVENTS_PATH = /^\/v2\/reports\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/events$/;

/**
 * The iterations routes, or null for a request they do not handle. A POST of events is
 * handled here only when its type is verdict; any other event falls through to the
 * report routes of submission-api-v2.
 */
export async function handleIterations(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const key = `${request.method} ${url.pathname}`;
  switch (key) {
    case "POST /v2/iterations": return register(request, env);
    case "GET /v2/iterations": return list(request, env, url);
    case "GET /v2/iterations/compare": return compareRoute(request, env, url);
    case "GET /v2/reports/status": return statuses(request, env, url);
  }
  const events = request.method === "POST" ? url.pathname.match(EVENTS_PATH) : null;
  if (events) {
    const body = await readJson(request.clone());
    if (body && typeof body === "object" && (body as { type?: unknown }).type === "verdict") return verdictRoute(request, env, events[1], body as Record<string, unknown>);
  }
  return null;
}
