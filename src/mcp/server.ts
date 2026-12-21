// POST /mcp: the Model Context Protocol over Streamable HTTP, stateless. Each POST carries
// one JSON-RPC message (or a batch) and gets one JSON answer; the Worker keeps no session
// and opens no event stream, so GET answers 405. The caller authenticates with
// `Authorization: Bearer <GitHub token>` and each tool checks push access to the
// product's repository. Also GET /v2/reports/<id>.md, the same rendering over plain HTTP.

import { renderReportMarkdown, type EnvelopeView } from "../agentformat";
import { InvalidToken, login, repo as repoAs } from "../github";
import { failure, senderToken } from "../http";
import { anyProductAllowsOrigin, findProduct } from "../products";
import { checkStatusToken, getReport, listDeliveries, listEvents } from "../store";
import { HANDLERS, ToolDenied, type Caller } from "./handlers";
import { checkArguments, findTool, InvalidArguments, TOOLS } from "./tools";

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export const SERVER_INFO = { name: "feedback-relay", title: "Feedback", version: "1.0.0" };
const INSTRUCTIONS =
  "Reports filed with Feedback: screenshots with numbered annotations, the element each annotation points at, console errors, failed requests and the build. " +
  "list_reports or watch_reports to find work, get_report to read one, find_similar before starting, claim_report while you work, reply and link to report back, " +
  "set_status fix_proposed when a pull request is up. A person or CI marks a report fixed.";

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;
const UNAUTHORIZED = -32001;

type Id = string | number | null;
interface Message { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }
type Answer = { jsonrpc: "2.0"; id: Id; result: unknown } | { jsonrpc: "2.0"; id: Id; error: { code: number; message: string; data?: unknown } };

const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", Vary: "Authorization" };
const rpcError = (id: Id, code: number, message: string): Answer => ({ jsonrpc: "2.0", id, error: { code, message } });
const reply = (body: unknown, status = 200, headers: HeadersInit = {}) => Response.json(body, { status, headers: { ...NO_STORE, ...headers } });

function publicBase(env: Env, request: Request): string {
  return (env.PUBLIC_ORIGIN ?? new URL(request.url).origin).replace(/\/$/, "");
}

export interface McpOptions {
  /** For tests: how long watch_reports waits. */
  watchMs?: number;
}

export async function handleMcp(request: Request, env: Env, options: McpOptions = {}): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST", ...NO_STORE } });
  // DNS rebinding: a browser page may only call from an origin the relay already trusts.
  const origin = request.headers.get("Origin");
  if (origin && !anyProductAllowsOrigin(env, origin)) return reply(rpcError(null, UNAUTHORIZED, "This origin may not call the MCP endpoint."), 403);

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return reply(rpcError(null, PARSE_ERROR, "The body is not JSON."), 400);
  }
  const batch = Array.isArray(parsed);
  const messages = (batch ? parsed : [parsed]) as Message[];
  if (!messages.length) return reply(rpcError(null, INVALID_REQUEST, "An empty batch."), 400);

  const token = senderToken(request);
  const challenge = { "WWW-Authenticate": 'Bearer realm="feedback", error="invalid_token"' };
  if (!token) return reply(rpcError(idOf(messages[0]), UNAUTHORIZED, "Send a GitHub token as Authorization: Bearer <token>."), 401, challenge);
  let who: string;
  try {
    who = await login(token);
  } catch (e) {
    if (e instanceof InvalidToken) return reply(rpcError(idOf(messages[0]), UNAUTHORIZED, "GitHub does not accept this token."), 401, challenge);
    throw e;
  }
  const caller: Caller = { token, login: who, base: publicBase(env, request), watchMs: options.watchMs };

  const answers: Answer[] = [];
  for (const message of messages) {
    const answer = await dispatch(env, caller, message);
    if (answer) answers.push(answer);
  }
  if (!answers.length) return new Response(null, { status: 202, headers: NO_STORE });
  const version = request.headers.get("MCP-Protocol-Version");
  return reply(batch ? answers : answers[0], 200, version ? { "MCP-Protocol-Version": version } : {});
}

function idOf(message: Message | undefined): Id {
  const id = message?.id;
  return typeof id === "string" || typeof id === "number" ? id : null;
}

/** One message's answer, or null for a notification or a response sent to us. */
async function dispatch(env: Env, caller: Caller, message: Message): Promise<Answer | null> {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") return rpcError(idOf(message), INVALID_REQUEST, "Not a JSON-RPC 2.0 message.");
  const isRequest = "id" in message && message.id !== undefined;
  if (typeof message.method !== "string") return isRequest ? rpcError(idOf(message), INVALID_REQUEST, "No method.") : null;
  if (!isRequest) return null; // notifications/initialized, notifications/cancelled: nothing to keep.
  const id = idOf(message);
  const params = (message.params && typeof message.params === "object" ? message.params : {}) as Record<string, unknown>;
  try {
    switch (message.method) {
      case "initialize": {
        const asked = params.protocolVersion;
        const protocolVersion = (PROTOCOL_VERSIONS as readonly unknown[]).includes(asked) ? asked : PROTOCOL_VERSIONS[0];
        return { jsonrpc: "2.0", id, result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS } };
      }
      case "ping":
        return { jsonrpc: "2.0", id, result: {} };
      case "tools/list":
        return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
      case "tools/call": {
        const tool = findTool(params.name);
        if (!tool) return rpcError(id, INVALID_PARAMS, `No tool ${String(params.name)}.`);
        let args: Record<string, unknown>;
        try {
          args = checkArguments(tool, params.arguments);
        } catch (e) {
          if (e instanceof InvalidArguments) return rpcError(id, INVALID_PARAMS, `${tool.name}: ${e.message}.`);
          throw e;
        }
        const result = await HANDLERS[tool.name](env, caller, args);
        console.log(JSON.stringify({ event: "mcp_tool", tool: tool.name, login: caller.login, isError: !!result.isError }));
        return { jsonrpc: "2.0", id, result };
      }
      default:
        return rpcError(id, METHOD_NOT_FOUND, `No method ${message.method}.`);
    }
  } catch (e) {
    if (e instanceof ToolDenied) return rpcError(id, e.code, e.message);
    if (e instanceof InvalidToken) return rpcError(id, UNAUTHORIZED, "GitHub does not accept this token.");
    console.log(JSON.stringify({ event: "mcp_error", method: message.method, message: e instanceof Error ? e.message : String(e) }));
    return rpcError(id, INTERNAL_ERROR, "Something upstream failed. Try again later.");
  }
}

/**
 * GET /v2/reports/<id>.md: the report as Markdown. Push access to the product's repo with a
 * GitHub token, or the reporter's status token in X-Feedback-Status-Token.
 */
export async function handleReportMarkdown(request: Request, env: Env, id: string): Promise<Response> {
  const headers = { ...NO_STORE, "Content-Type": "text/markdown; charset=utf-8" };
  const missing = () => failure(404, "not_found", "No such report.", NO_STORE);
  const report = await getReport(env, id);
  if (!report) return missing();
  const product = findProduct(env, report.product);
  if (!product) return missing();
  const statusToken = request.headers.get("X-Feedback-Status-Token");
  const token = senderToken(request);
  let allowed = false;
  if (statusToken) allowed = await checkStatusToken(env, id, statusToken);
  if (!allowed && token) {
    try {
      allowed = (await repoAs(token, product.repo))?.canPush === true;
    } catch (e) {
      if (!(e instanceof InvalidToken)) throw e;
      return failure(401, "invalid_token", "GitHub does not accept this token.", NO_STORE);
    }
  }
  if (!allowed) {
    if (!token && !statusToken) return failure(401, "no_credential", "Send a GitHub token with push access, or the report's status token.", NO_STORE);
    return missing();
  }
  const [deliveries, thread] = await Promise.all([listDeliveries(env, id), listEvents(env, id)]);
  const markdown = renderReportMarkdown(
    {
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
    },
    { base: publicBase(env, request) },
  );
  return new Response(markdown, { headers });
}

/** The route block index.ts calls first: POST /mcp and GET /v2/reports/<id>.md. Null when neither matches. */
export function routeAgent(request: Request, env: Env): Promise<Response> | null {
  const { pathname } = new URL(request.url);
  if (pathname === "/mcp") return handleMcp(request, env);
  const md = pathname.match(/^\/v2\/reports\/([0-9a-f-]{36})\.md$/);
  if (md && request.method === "GET") return handleReportMarkdown(request, env, md[1]);
  return null;
}
