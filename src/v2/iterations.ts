// Iterations: named builds of a product, the reports made against them, and the loop that
// tells a reporter a later build fixed their report. See "Iterations" in
// docs/plans/2026-12-19-platform.md.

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
