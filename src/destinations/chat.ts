// The slack and discord adapters: a short message to an incoming webhook. The URL comes
// from the Worker secret the destination names, or from `url`. They replace INBOX_WEBHOOK,
// which keeps working for products that still use it.
import type { StoredReport } from "../store";
import { allowedEndpoint, publicOrigin, secretNamed, type Delivery, type DestinationAdapter, type DestinationConfig } from "./index";

/** Title, reporter, first screenshot link and status link. Never the message body. */
export function chatLines(report: StoredReport, env: Env): { title: string; reporter: string; screenshot: string | null; status: string } {
  const origin = publicOrigin(env);
  const shot = ((report.envelope.attachments ?? []) as { id: string; type: string }[]).find((a) => a.type === "screenshot" || a.type === "image");
  return {
    title: `New report in ${report.product}: #${report.number} ${report.title}`,
    reporter: report.reporterLogin ? `From ${report.reporterLogin}` : "From an anonymous sender",
    screenshot: shot ? `${origin}/v2/reports/${report.id}/attachments/${shot.id}` : null,
    status: `${origin}/v2/reports/${report.id}`,
  };
}

const slackEscape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function slackPayload(report: StoredReport, env: Env): Record<string, unknown> {
  const m = chatLines(report, env);
  const lines = [slackEscape(m.title), slackEscape(m.reporter), ...(m.screenshot ? [`<${m.screenshot}|Screenshot>`] : []), `<${m.status}|Report>`];
  return { text: lines.join("\n") };
}

export function discordPayload(report: StoredReport, env: Env): Record<string, unknown> {
  const m = chatLines(report, env);
  const lines = [m.title, m.reporter, ...(m.screenshot ? [`Screenshot: <${m.screenshot}>`] : []), `Report: <${m.status}>`];
  // No pings, whatever the title says.
  return { content: lines.join("\n"), allowed_mentions: { parse: [] } };
}

function endpoint(config: DestinationConfig, env: Env): URL | null {
  return allowedEndpoint(secretNamed(env, config.secret) ?? config.url);
}

async function post(url: URL, payload: Record<string, unknown>): Promise<Delivery> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10_000) });
  if (res.ok) return { state: "delivered" };
  return { state: "failed", error: `The incoming webhook answered ${res.status}.`, retryable: res.status >= 500 || res.status === 429 };
}

export const slack: DestinationAdapter = {
  name: "slack",
  async deliver(report, config, env) {
    const url = endpoint(config, env);
    if (!url) return { state: "failed", error: "The Slack incoming webhook is not set.", retryable: false };
    return post(url, slackPayload(report, env));
  },
};

export const discord: DestinationAdapter = {
  name: "discord",
  async deliver(report, config, env) {
    const url = endpoint(config, env);
    if (!url) return { state: "failed", error: "The Discord incoming webhook is not set.", retryable: false };
    return post(url, discordPayload(report, env));
  },
};
