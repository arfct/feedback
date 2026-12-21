// The webhook adapter: POST { event, report } signed with the product's secret.
import { sha256Hex, type ReportEvent, type StoredReport } from "../store";
import { allowedEndpoint, publicOrigin, secretNamed, type Delivery, type DestinationAdapter, type DestinationConfig } from "./index";

export type WebhookEvent = "report.created" | "report.status" | "report.reply";

/** What a listener receives about a report: no status token hash, no reporter's token. */
export function reportView(report: StoredReport, env: Env) {
  return {
    id: report.id, product: report.product, number: report.number, status: report.status, kind: report.kind, title: report.title,
    reporter: report.reporterLogin, iteration: report.iteration, sha: report.sha, route: report.route,
    duplicateOf: report.duplicateOf, fixedIn: report.fixedIn,
    createdAt: new Date(report.createdAt).toISOString(), updatedAt: new Date(report.updatedAt).toISOString(),
    url: `${publicOrigin(env)}/v2/reports/${report.id}`,
    envelope: report.envelope,
  };
}

export async function signature(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `sha256=${[...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Stable per report, event and event row, so a listener can drop a retried delivery. */
export async function deliveryId(reportId: string, event: WebhookEvent, eventId = 0): Promise<string> {
  return (await sha256Hex(`${reportId}:${event}:${eventId}`)).slice(0, 32);
}

async function send(config: DestinationConfig, env: Env, event: WebhookEvent, report: StoredReport, extra: Record<string, unknown>, eventId?: number): Promise<Delivery> {
  const url = allowedEndpoint(config.url);
  if (!url) return { state: "failed", error: "The webhook needs an https url.", retryable: false };
  const secret = secretNamed(env, config.secret);
  if (!secret) return { state: "failed", error: "The webhook's signing secret is not set.", retryable: false };
  const payload = JSON.stringify({ event, report: reportView(report, env), ...extra });
  const id = await deliveryId(report.id, event, eventId);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "feedback-relay",
      "X-Feedback-Event": event,
      "X-Feedback-Delivery": id,
      "X-Feedback-Signature": await signature(secret, payload),
    },
    body: payload,
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return { state: "delivered", externalId: id };
  return { state: "failed", error: `The webhook answered ${res.status}.`, retryable: res.status >= 500 || res.status === 429 || res.status === 408 };
}

export const webhook: DestinationAdapter = {
  name: "webhook",
  deliver(report, config, env) {
    return send(config, env, "report.created", report, {});
  },
  async mirror(report: StoredReport, event: ReportEvent, _delivery, config, env) {
    if (event.type === "status") await send(config, env, "report.status", report, { change: event.body }, event.id);
    else if (event.type === "reply") await send(config, env, "report.reply", report, { reply: { actor: event.actor, actorKind: event.actorKind, text: event.body.text } }, event.id);
  },
};
