// Mirrors an agent's thread event (reply, link, status) to the report's primary
// destination, the first in the product's list, through that adapter's mirror().
// A failure never fails the tool call: the event is already in the thread.

import { defuseMentions } from "../body";
import { api } from "../github";
import type { Product } from "../products";
import { listDeliveries, type DeliveryRow, type ReportEvent, type StoredReport } from "../store";

export interface MirrorOutcome {
  mirrored: boolean;
  adapter?: string;
  note: string;
}

/** The text a destination shows for an event, or null when the event is not mirrored. */
export function mirrorText(event: ReportEvent): string | null {
  const who = `**${defuseMentions(event.actor)}** (${event.actorKind})`;
  const b = event.body;
  switch (event.type) {
    case "reply":
      return `${who} replied:\n\n${defuseMentions(String(b.text ?? ""))}`;
    case "link": {
      const kind = String(b.kind ?? "link").replace(/_/g, " ");
      return `${who} linked a ${kind}: ${String(b.url ?? "")}`;
    }
    case "status": {
      const extra = b.duplicateOf ? ` (duplicate of ${String(b.duplicateOf)})` : "";
      const note = b.note ? `\n\n${defuseMentions(String(b.note))}` : "";
      return `${who} set the status to ${String(b.to)}${extra}.${note}`;
    }
    default:
      return null;
  }
}

/**
 * Local mirror for the github adapter: one issue comment with the relay's token on the
 * issue the primary delivery recorded. Used until src/destinations exports the adapters
 * with mirror().
 */
async function mirrorGitHub(env: Env, product: Product, delivery: DeliveryRow, body: string): Promise<void> {
  const number = delivery.externalId ?? delivery.url?.match(/\/issues\/(\d+)$/)?.[1];
  if (!number || !/^\d+$/.test(number)) throw new Error("the delivery has no issue number");
  const res = await api(env.FEEDBACK_GITHUB_TOKEN, `/repos/${product.repo}/issues/${number}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body }),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
}

type Mirror = (env: Env, product: Product, delivery: DeliveryRow, body: string, report: StoredReport, event: ReportEvent) => Promise<void>;
const MIRRORS: Record<string, Mirror> = { github: mirrorGitHub };

export async function mirrorEvent(env: Env, product: Product, report: StoredReport, event: ReportEvent): Promise<MirrorOutcome> {
  const body = mirrorText(event);
  if (!body) return { mirrored: false, note: "" };
  const primary = (await listDeliveries(env, report.id)).find((d) => d.position === 0);
  if (!primary) return { mirrored: false, note: "The report has no primary destination; the thread holds it." };
  const mirror = MIRRORS[primary.adapter];
  if (!mirror) return { mirrored: false, adapter: primary.adapter, note: `The ${primary.adapter} destination keeps no copy; the thread holds it.` };
  if (primary.state !== "delivered") return { mirrored: false, adapter: primary.adapter, note: `Not posted to ${primary.adapter}: the report is not delivered there yet.` };
  try {
    await mirror(env, product, primary, body, report, event);
    return { mirrored: true, adapter: primary.adapter, note: `Posted to ${primary.adapter}${primary.url ? ` (${primary.url})` : ""}.` };
  } catch (e) {
    console.log(JSON.stringify({ event: "mirror_failed", report: report.id, adapter: primary.adapter, message: e instanceof Error ? e.message : String(e) }));
    return { mirrored: false, adapter: primary.adapter, note: `Not posted to ${primary.adapter}: ${e instanceof Error ? e.message : "failed"}.` };
  }
}
