// What each MCP tool does. Every tool checks that the caller's GitHub login can push to
// the product's repository before it reads or writes anything, and acts as an agent
// (actor kind "agent"), so Open 7 applies: an agent may triage, mark duplicates, claim,
// reply, link and propose a fix, and may not set fixed or verified.

import { frontMatter, renderReportMarkdown, type AgentReport, type EnvelopeView } from "../agentformat";
import { repo as repoAs } from "../github";
import { findProduct, type Product } from "../products";
import {
  addEvent, claim, eventsSince, findSimilar, getAttachment, getReport, listDeliveries, listEvents, listReports, release, setStatus,
  type Actor, type ReportEvent, type ReportStatus, type StoredReport,
} from "../store";
import { mirrorEvent } from "./mirror";
import { AGENT_STATUSES, CLAIM_DEFAULT_MINUTES, LIST_DEFAULT_LIMIT } from "./tools";

/** A tool failure the caller should see as a JSON-RPC error, with no data. */
export class ToolDenied extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}
export const FORBIDDEN = -32003;
export const NOT_FOUND = -32004;
export const CONFLICT = -32009;

export type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface ToolResult {
  content: Content[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface Caller {
  token: string;
  login: string;
  /** The public origin, for attachment links. */
  base: string;
  /** How long watch_reports waits, in milliseconds. 25 seconds outside tests. */
  watchMs?: number;
  /** For tests: the clock. */
  now?: () => number;
}

const IMAGE_LIMIT = 5 * 1024 * 1024;
const TEXT_LIMIT = 1024 * 1024;
const WATCH_MS = 25_000;
const WATCH_POLL_MS = 2_000;

const agent = (caller: Caller): Actor => ({ name: caller.login, kind: "agent" });
const text = (t: string): Content => ({ type: "text", text: t });

/** The product, when it is configured and open to agents. */
function productFor(name: string): (env: Env) => Product {
  return (env) => {
    const product = findProduct(env, name);
    if (!product || (product as Product & { agents?: boolean }).agents === false) {
      throw new ToolDenied(NOT_FOUND, `No product ${name} that agents may read.`);
    }
    return product;
  };
}

/** Push access to the product's repository, checked as /v1/inbox checks it. */
async function requirePush(caller: Caller, product: Product): Promise<void> {
  const target = await repoAs(caller.token, product.repo);
  if (!target?.canPush) throw new ToolDenied(FORBIDDEN, `${caller.login} cannot push to the repository of ${product.id}, so its reports are not available.`);
}

/** The report, when its product is open to agents and the caller can push to its repo. */
async function reportFor(env: Env, caller: Caller, id: string): Promise<{ report: StoredReport; product: Product }> {
  const report = await getReport(env, id);
  const missing = new ToolDenied(NOT_FOUND, `No report ${id} that ${caller.login} can work on.`);
  if (!report) throw missing;
  const product = findProduct(env, report.product);
  if (!product || (product as Product & { agents?: boolean }).agents === false) throw missing;
  const target = await repoAs(caller.token, product.repo);
  if (!target?.canPush) throw missing;
  return { report, product };
}

async function agentView(env: Env, report: StoredReport, product: Product, withThread: boolean): Promise<AgentReport> {
  const [deliveries, thread] = withThread ? await Promise.all([listDeliveries(env, report.id), listEvents(env, report.id)]) : [[], []];
  return {
    envelope: report.envelope as unknown as EnvelopeView,
    number: report.number,
    status: report.status,
    repo: product.repo,
    title: report.title,
    reporterLogin: report.reporterLogin,
    claimedBy: report.claimedBy,
    claimExpiresAt: report.claimExpiresAt,
    duplicateOf: report.duplicateOf,
    fixedIn: report.fixedIn,
    deliveries: deliveries.map((d) => ({ adapter: d.adapter, state: d.state, url: d.url })),
    thread: thread.map((e) => ({ at: e.at, actor: e.actor, actorKind: e.actorKind, type: e.type, body: e.body })),
  };
}

const summary = (view: AgentReport) => Object.fromEntries(frontMatter(view));

function yamlBlock(view: AgentReport): string {
  return frontMatter(view).map(([k, v]) => `${k}: ${typeof v === "number" ? v : JSON.stringify(v)}`).join("\n");
}

function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Handler = (env: Env, caller: Caller, args: Record<string, unknown>) => Promise<ToolResult>;

export const HANDLERS: Record<string, Handler> = {
  async list_reports(env, caller, args) {
    const product = productFor(args.product as string)(env);
    await requirePush(caller, product);
    const { reports, cursor } = await listReports(env, {
      product: product.id,
      status: args.status as ReportStatus | undefined,
      iteration: args.iteration as string | undefined,
      since: args.since ? Date.parse(args.since as string) : undefined,
      limit: (args.limit as number | undefined) ?? LIST_DEFAULT_LIMIT,
    });
    const views = await Promise.all(reports.map((r) => agentView(env, r, product, false)));
    const body = views.length ? views.map((v) => `---\n${yamlBlock(v)}\n---`).join("\n") : `No reports in ${product.id} match.`;
    return { content: [text(body)], structuredContent: { reports: views.map(summary), more: cursor !== null } };
  },

  async get_report(env, caller, args) {
    const { report, product } = await reportFor(env, caller, args.id as string);
    const view = await agentView(env, report, product, true);
    if (args.format === "json") {
      const json = {
        id: report.id, product: report.product, number: report.number, status: report.status, title: report.title, repo: product.repo,
        reporterLogin: report.reporterLogin, claimedBy: report.claimedBy, claimExpiresAt: report.claimExpiresAt,
        duplicateOf: report.duplicateOf, fixedIn: report.fixedIn, createdAt: report.createdAt, updatedAt: report.updatedAt,
        envelope: report.envelope, deliveries: view.deliveries, thread: view.thread,
      };
      return { content: [text(JSON.stringify(json, null, 2))], structuredContent: json };
    }
    return { content: [text(renderReportMarkdown(view, { base: caller.base }))] };
  },

  async get_attachment(env, caller, args) {
    const { report } = await reportFor(env, caller, args.id as string);
    const found = await getAttachment(env, report.id, args.attachment as string);
    if (!found) throw new ToolDenied(NOT_FOUND, `Report ${report.id} has no attachment ${args.attachment}.`);
    const { attachment, body } = found;
    if (!body) return { content: [text(`The bytes of ${attachment.id} were deleted under the retention policy; the envelope still describes it.`)], isError: true };
    const bytes = new Uint8Array(await body.arrayBuffer());
    if (attachment.mediaType.startsWith("image/")) {
      if (bytes.byteLength > IMAGE_LIMIT) {
        return { content: [text(`${attachment.id} is ${bytes.byteLength} bytes, over the 5 MB this tool returns. Fetch ${caller.base}/v2/reports/${report.id}/attachments/${attachment.id} with the same token.`)], isError: true };
      }
      return { content: [{ type: "image", data: base64(bytes), mimeType: attachment.mediaType }] };
    }
    const textual = ["log", "har", "hierarchy"].includes(attachment.type) || /^text\/|json|xml/.test(attachment.mediaType);
    if (!textual) {
      return { content: [text(`${attachment.id} is ${attachment.type} (${attachment.mediaType}), which this tool does not return. Fetch ${caller.base}/v2/reports/${report.id}/attachments/${attachment.id} with the same token.`)], isError: true };
    }
    const decoded = new TextDecoder().decode(bytes.subarray(0, TEXT_LIMIT));
    return { content: [text(bytes.byteLength > TEXT_LIMIT ? `${decoded}\n[truncated at ${TEXT_LIMIT} bytes]` : decoded)] };
  },

  async find_similar(env, caller, args) {
    const { report, product } = await reportFor(env, caller, args.id as string);
    const similar = await findSimilar(env, report.id, 10);
    const rows = await Promise.all(similar.map(async (s) => ({ score: s.score, ...summary(await agentView(env, s.report, product, false)) })));
    const body = similar.length
      ? similar.map(({ score, report: r }) => `- ${score.toFixed(3)} #${r.number} ${r.id} ${r.status}${r.route ? ` ${r.route}` : ""}: ${r.title}`).join("\n")
      : "No similar reports.";
    return { content: [text(body)], structuredContent: { similar: rows } };
  },

  async claim_report(env, caller, args) {
    const { report } = await reportFor(env, caller, args.id as string);
    const minutes = (args.minutes as number | undefined) ?? CLAIM_DEFAULT_MINUTES;
    const result = await claim(env, report.id, agent(caller), minutes, caller.now?.() ?? Date.now());
    if (!result.ok) {
      if ("missing" in result) throw new ToolDenied(NOT_FOUND, `No report ${report.id}.`);
      throw new ToolDenied(CONFLICT, `${result.holder} holds report ${report.id} until ${new Date(result.expiresAt).toISOString()}.`);
    }
    const lease = { id: report.id, claimedBy: caller.login, expiresAt: new Date(result.expiresAt).toISOString(), status: result.report.status };
    return { content: [text(`Claimed ${report.id} until ${lease.expiresAt}.`)], structuredContent: lease };
  },

  async release_report(env, caller, args) {
    const { report } = await reportFor(env, caller, args.id as string);
    if (report.claimedBy && report.claimedBy !== caller.login && (report.claimExpiresAt ?? 0) > (caller.now?.() ?? Date.now())) {
      throw new ToolDenied(CONFLICT, `${report.claimedBy} holds report ${report.id}; only the holder may release it.`);
    }
    const released = await release(env, report.id, agent(caller), { now: caller.now?.() });
    return { content: [text(released ? `Released ${report.id}.` : `${report.id} was not claimed by ${caller.login}.`)], structuredContent: { id: report.id, released } };
  },

  async reply(env, caller, args) {
    const { report, product } = await reportFor(env, caller, args.id as string);
    const event = await addEvent(env, report.id, { actor: agent(caller), type: "reply", body: { text: args.text as string } });
    const mirrored = await mirrorEvent(env, product, report, event);
    return { content: [text(`Replied on ${report.id}. ${mirrored.note}`)], structuredContent: { id: report.id, event: event.id, mirrored } };
  },

  async link(env, caller, args) {
    const { report, product } = await reportFor(env, caller, args.id as string);
    const event = await addEvent(env, report.id, { actor: agent(caller), type: "link", body: { kind: args.kind as string, url: args.url as string } });
    const mirrored = await mirrorEvent(env, product, report, event);
    return { content: [text(`Linked ${args.kind} on ${report.id}. ${mirrored.note}`)], structuredContent: { id: report.id, event: event.id, mirrored } };
  },

  async set_status(env, caller, args) {
    const status = args.status as ReportStatus;
    if (!(AGENT_STATUSES as readonly string[]).includes(status)) {
      throw new ToolDenied(FORBIDDEN, `An agent may set ${AGENT_STATUSES.join(", ")}. ${status} is set by a person${status === "fixed" ? " or by an iteration registered from CI" : ""}.`);
    }
    if (args.fixedIn !== undefined) throw new ToolDenied(FORBIDDEN, "fixedIn goes with fixed, which an agent may not set.");
    const { report, product } = await reportFor(env, caller, args.id as string);
    const now = caller.now?.() ?? Date.now();
    if (report.claimedBy && report.claimedBy !== caller.login && (report.claimExpiresAt ?? 0) > now) {
      throw new ToolDenied(CONFLICT, `${report.claimedBy} holds report ${report.id} until ${new Date(report.claimExpiresAt!).toISOString()}.`);
    }
    let duplicateOf: string | null = null;
    if (status === "duplicate") {
      if (typeof args.duplicateOf !== "string") throw new ToolDenied(-32602, "duplicate needs duplicateOf.");
      const original = await getReport(env, args.duplicateOf);
      if (!original || original.product !== report.product || original.id === report.id) throw new ToolDenied(NOT_FOUND, `No other report ${args.duplicateOf} in ${report.product}.`);
      duplicateOf = original.id;
    } else if (args.duplicateOf !== undefined) throw new ToolDenied(-32602, "duplicateOf goes with duplicate.");
    const updated = await setStatus(env, report.id, status, agent(caller), { duplicateOf, note: (args.note as string | undefined) ?? null, at: now });
    if (!updated) throw new ToolDenied(NOT_FOUND, `No report ${report.id}.`);
    const [event] = (await listEvents(env, report.id)).filter((e) => e.type === "status").slice(-1);
    const mirrored = event ? await mirrorEvent(env, product, updated, event) : { mirrored: false, note: "" };
    return { content: [text(`${report.id} is now ${updated.status}. ${mirrored.note}`.trim())], structuredContent: { id: report.id, status: updated.status, duplicateOf: updated.duplicateOf, mirrored } };
  },

  async watch_reports(env, caller, args) {
    const product = productFor(args.product as string)(env);
    await requirePush(caller, product);
    const [eventCursor, reportCursor] = parseWatchCursor(args.after as string);
    const deadline = Date.now() + (caller.watchMs ?? WATCH_MS);
    for (;;) {
      const [events, reports] = await Promise.all([eventsSince(env, product.id, eventCursor, 100), newReports(env, product.id, reportCursor)]);
      if (events.length || reports.length || Date.now() >= deadline) {
        const views = await Promise.all(reports.map((r) => agentView(env, r, product, false)));
        const nextEvent = events.length ? events[events.length - 1].id : eventCursor;
        const nextReport = reports.length ? Math.max(...reports.map((r) => r.createdAt)) : reportCursor;
        const cursor = `${nextEvent}.${nextReport}`;
        const lines = [
          ...views.map((v) => `new report #${v.number} ${v.envelope.id}: ${v.title}`),
          ...events.map(describeEvent),
        ];
        return {
          content: [text(`${lines.length ? lines.join("\n") : "Nothing new."}\ncursor: ${cursor}`)],
          structuredContent: { reports: views.map(summary), events: events.map((e) => ({ ...e })), cursor },
        };
      }
      await sleep(Math.min(WATCH_POLL_MS, Math.max(0, deadline - Date.now())));
    }
  },
};

/**
 * The watch cursor is "<last event id>.<created_at of the newest report seen>". "0" starts
 * from the beginning. A bare event id from an older caller is read with no report cursor.
 */
export function parseWatchCursor(after: string): [number, number] {
  const [e, r] = after.split(".");
  return [Number(e) || 0, Number(r) || 0];
}

/** Reports created after `after`, oldest first, at most 50. */
async function newReports(env: Env, product: string, after: number): Promise<StoredReport[]> {
  const found: StoredReport[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 4; page += 1) {
    const result = await listReports(env, { product, since: after + 1, cursor, limit: 50 });
    found.push(...result.reports);
    cursor = result.cursor;
    if (!cursor) break;
  }
  return found.sort((a, b) => a.createdAt - b.createdAt).slice(0, 50);
}

function describeEvent(e: ReportEvent): string {
  const what = e.type === "status" ? `status ${e.body.to}` : e.type === "link" ? `link ${e.body.kind} ${e.body.url}` : e.type;
  return `event ${e.id} on ${e.reportId}: ${e.actor} (${e.actorKind}) ${what}`;
}
