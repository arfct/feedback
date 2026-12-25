// Destinations: where a stored report goes. A product lists them in order; the first is
// the primary and runs before the response, the rest run after it and are retried.
import { findProduct, productDestinations, type Audience, type DestinationConfig, type Product } from "../products";
import {
  getReport, listDeliveries, recordDelivery, dueDeliveries,
  type DeliveryRow, type ReportEvent, type StoredReport,
} from "../store";
import { github } from "./github";
import { inbox } from "./inbox";
import { webhook } from "./webhook";
import { discord, slack } from "./chat";
import { agent } from "./agent";

export type { DestinationConfig } from "../products";

export interface Delivery { state: "delivered" | "failed"; url?: string; externalId?: string; error?: string; retryable?: boolean }

export interface DestinationAdapter {
  name: string;
  /** Create the external record. Must be safe to call twice for one report. */
  deliver(report: StoredReport, config: DestinationConfig, env: Env): Promise<Delivery>;
  /** Mirror a later thread event (status change, reply) to the external record. Optional. */
  mirror?(report: StoredReport, event: ReportEvent, delivery: Delivery, config: DestinationConfig, env: Env): Promise<void>;
}

export const ADAPTERS: Record<string, DestinationAdapter> = { github, inbox, webhook, slack, discord, agent };

/** Attempts in total, the first included, before a delivery is left failed. */
export const MAX_ATTEMPTS = 6;
/** The delay after the first failed attempt; it doubles after each one. */
export const RETRY_BASE_MS = 5 * 60_000;

export function retryDelay(attempts: number): number {
  return RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1);
}

/** The product's destinations whose adapter this relay knows, in order. */
export function destinationsFor(env: Env, product: Product): DestinationConfig[] {
  return productDestinations(env, product).filter((d) => Object.hasOwn(ADAPTERS, d.adapter));
}

/** A destination that takes a report, with its place in the product's full list: how a delivery finds its configuration again. */
export interface Route { adapter: string; position: number }

/** The destinations for a report from this audience, in order. Empty means the report is only stored. */
export function routesFor(env: Env, product: Product, audience: Audience): Route[] {
  return destinationsFor(env, product).flatMap((d, position) => (d.audience === undefined || d.audience === audience ? [{ adapter: d.adapter, position }] : []));
}

/** The relay's public origin for links in messages. src/index.ts fills it from the request; the Cron needs the variable set. */
export function publicOrigin(env: Env): string {
  return env.PUBLIC_ORIGIN ?? "";
}

/** A Worker secret or var by name, for adapter configuration that names one. */
export function secretNamed(env: Env, name: string | undefined): string | null {
  if (!name || !/^[A-Z][A-Z0-9_]{0,63}$/.test(name)) return null;
  const value = (env as unknown as Record<string, unknown>)[name];
  return typeof value === "string" && value ? value : null;
}

/** https anywhere, or http on loopback for local listeners. */
export function allowedEndpoint(raw: string | null | undefined): URL | null {
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.protocol === "https:") return url;
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  return url.protocol === "http:" && loopback ? url : null;
}

/** Runs one delivery row once and records the outcome, with the next attempt when it may be retried. */
export async function attempt(env: Env, report: StoredReport, row: Pick<DeliveryRow, "adapter" | "position" | "attempts">, options: { retry?: boolean; now?: number } = {}): Promise<Delivery> {
  const product = findProduct(env, report.product);
  const config = product ? destinationsFor(env, product)[row.position] : undefined;
  const adapter = ADAPTERS[row.adapter];
  let outcome: Delivery;
  if (!adapter || !config || config.adapter !== row.adapter) {
    outcome = { state: "failed", error: "This destination is no longer configured.", retryable: false };
  } else {
    try {
      outcome = await adapter.deliver(report, config, env);
    } catch (e) {
      outcome = { state: "failed", error: e instanceof Error ? e.message.slice(0, 300) : "failed", retryable: true };
    }
  }
  const now = options.now ?? Date.now();
  const attempts = row.attempts + 1;
  const retry = outcome.state === "failed" && outcome.retryable !== false && options.retry !== false && attempts < MAX_ATTEMPTS;
  await recordDelivery(env, report.id, row.adapter, row.position, {
    state: outcome.state === "delivered" ? "delivered" : retry ? "pending" : "failed",
    url: outcome.url ?? null,
    externalId: outcome.externalId ?? null,
    error: outcome.state === "failed" ? outcome.error ?? "failed" : null,
    nextAttemptAt: retry ? now + retryDelay(attempts) : null,
  });
  console.log(JSON.stringify({ event: "delivery", product: report.product, adapter: row.adapter, position: row.position, outcome: outcome.state, attempts, ...(retry ? { retry: true } : {}) }));
  return outcome;
}

/** The first of the report's destinations, before the response. */
export async function deliverPrimary(env: Env, report: StoredReport): Promise<void> {
  const rows = await listDeliveries(env, report.id);
  const primary = rows[0];
  if (primary && primary.state === "pending") await attempt(env, report, primary);
}

/** Every destination not tried yet, for ctx.waitUntil after the response. */
export async function deliverSecondaries(env: Env, reportId: string): Promise<void> {
  const report = await getReport(env, reportId);
  if (!report) return;
  for (const row of await listDeliveries(env, reportId)) {
    if (row.state === "pending" && row.attempts === 0) await attempt(env, report, row);
  }
}

/** The 5-minute and daily Cron: every pending delivery whose next attempt is due. */
export async function retryDeliveries(env: Env, now = Date.now()): Promise<{ attempted: number; delivered: number }> {
  let attempted = 0;
  let delivered = 0;
  for (const row of await dueDeliveries(env, now)) {
    const report = await getReport(env, row.reportId);
    if (!report) continue;
    attempted += 1;
    if ((await attempt(env, report, row, { now })).state === "delivered") delivered += 1;
  }
  return { attempted, delivered };
}

/** Sends a thread event to every delivered destination whose adapter mirrors. A failure is logged, never thrown. */
export async function mirrorEvent(env: Env, report: StoredReport, event: ReportEvent): Promise<void> {
  const product = findProduct(env, report.product);
  if (!product) return;
  const configs = destinationsFor(env, product);
  for (const row of await listDeliveries(env, report.id)) {
    const adapter = ADAPTERS[row.adapter];
    const config = configs[row.position];
    if (row.state !== "delivered" || !adapter?.mirror || config?.adapter !== row.adapter) continue;
    try {
      await adapter.mirror(report, event, { state: "delivered", url: row.url ?? undefined, externalId: row.externalId ?? undefined }, config, env);
    } catch (e) {
      console.log(JSON.stringify({ event: "mirror", adapter: row.adapter, outcome: "failed", message: e instanceof Error ? e.message : String(e) }));
    }
  }
}
