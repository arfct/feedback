// The github adapter: files the issue as `file` in src/reports.ts does, with the relay's
// machine account. A hidden marker names the report, so a second call finds the first issue.
import { store, type Image, type Stored } from "../assets";
import { body, defuseMentions, title, type Meta } from "../body";
import { api, createIssue, ensureLabel, repo } from "../github";
import { findProduct } from "../products";
import { existingIssue } from "../promotion";
import { screenshotParts, type Point, type Shot } from "../review";
import { listAttachments, getAttachment, type StoredReport } from "../store";
import type { DestinationAdapter } from "./index";

const LABEL = { name: "feedback", color: "5319e7" };

export const reportMarker = (id: string) => `<!-- feedback-report:v2 ${id} -->`;

/** The envelope's context as version 1 meta, for the issue's Details table. */
export function metaOf(report: StoredReport): Meta {
  const context = (report.envelope.context ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const app = context.app ?? {};
  const device = context.device ?? {};
  const page = context.page ?? {};
  const session = context.session ?? {};
  const meta: Meta = {};
  const set = (key: keyof Meta, value: unknown) => { if (typeof value === "string" && value) meta[key] = value.slice(0, 300); else if (typeof value === "number") meta[key] = String(value); };
  set("version", app.version);
  set("build", app.build);
  set("platform", device.platform);
  set("osVersion", device.osVersion);
  set("device", device.model);
  set("userAgent", device.userAgent);
  set("locale", device.locale);
  set("route", page.route ?? report.route);
  set("uptime", session.uptime);
  return meta;
}

/** Annotations as version 1 points, numbered across the report's screenshots. */
export function pointsOf(report: StoredReport, screenshotIds: string[]): Point[] {
  const annotations = (report.envelope.annotations ?? []) as { attachment: string; x: number; y: number; w?: number; h?: number; text?: string }[];
  return annotations.map((a) => ({
    x: a.x, y: a.y, ...(a.w !== undefined ? { w: a.w } : {}), ...(a.h !== undefined ? { h: a.h } : {}),
    text: a.text ?? "",
    ...(screenshotIds.indexOf(a.attachment) > 0 ? { image: screenshotIds.indexOf(a.attachment) } : {}),
  }));
}

async function screenshots(env: Env, report: StoredReport): Promise<{ ids: string[]; images: (Image | null)[]; shots: Shot[] }> {
  const declared = (report.envelope.attachments ?? []) as { id: string; type: string; route?: string; capturedAt?: string }[];
  const rows = await listAttachments(env, report.id);
  const ids: string[] = [];
  const images: (Image | null)[] = [];
  const shots: Shot[] = [];
  for (const a of declared.filter((d) => d.type === "screenshot" || d.type === "image")) {
    const row = rows.find((r) => r.id === a.id);
    ids.push(a.id);
    shots.push({ ...(a.route ? { route: a.route } : {}), ...(a.capturedAt ? { capturedAt: a.capturedAt } : {}) });
    const found = row ? await getAttachment(env, report.id, a.id) : null;
    if (!found?.body || (row!.mediaType !== "image/png" && row!.mediaType !== "image/jpeg")) { images.push(null); continue; }
    const type = row!.mediaType as Image["type"];
    images.push({ bytes: await found.body.arrayBuffer(), type, ext: type === "image/png" ? "png" : "jpg" });
  }
  return { ids, images, shots };
}

export const github: DestinationAdapter = {
  name: "github",
  async deliver(report, _config, env) {
    const product = findProduct(env, report.product);
    if (!product) return { state: "failed", error: "Unknown product.", retryable: false };
    const token = env.FEEDBACK_GITHUB_TOKEN;
    if (!token) return { state: "failed", error: "The relay has no GitHub token.", retryable: false };
    const target = await repo(token, product.repo);
    if (!target) return { state: "failed", error: "GitHub denied access to the repository.", retryable: true };
    const marker = reportMarker(report.id);
    const found = await existingIssue(token, target.fullName, marker, new Date(report.createdAt).toISOString());
    if (found) return { state: "delivered", url: found.url, externalId: String(found.number) };

    const { ids, images, shots } = await screenshots(env, report);
    const stored: (Stored | null)[] = [];
    for (const image of images) stored.push(image ? await store(token, target, image, false) : null);
    await ensureLabel(token, target.fullName, LABEL.name, LABEL.color);
    const message = String(report.envelope.message ?? "");
    const points = pointsOf(report, ids);
    const parts = screenshotParts(points, stored.map((s) => ({ url: s?.url ?? null })), shots, true);
    const meta = metaOf(report);
    const description = body({ message: defuseMentions(message), ...parts, from: report.reporterLogin, meta }) + `\n${marker}\n`;
    const issue = await createIssue(token, target.fullName, title(message || points[0]?.text || "", meta, product.id), description, [LABEL.name]);
    if (!issue) return { state: "failed", error: "GitHub didn't accept the issue.", retryable: true };
    return { state: "delivered", url: issue.url, externalId: String(issue.number) };
  },
  async mirror(report, event, delivery, _config, env) {
    const product = findProduct(env, report.product);
    const number = Number(delivery.externalId);
    if (!product || !Number.isInteger(number) || !env.FEEDBACK_GITHUB_TOKEN) return;
    const path = `/repos/${product.repo}/issues/${number}`;
    if (event.type === "reply" && typeof event.body.text === "string") {
      const text = `${defuseMentions(event.body.text)}\n\nFrom ${event.actorKind === "reporter" ? "the reporter" : `${event.actor} (${event.actorKind})`} on the relay.`;
      await api(env.FEEDBACK_GITHUB_TOKEN, `${path}/comments`, { method: "POST", body: JSON.stringify({ body: text }) });
    } else if (event.type === "status" && event.body.to === "fixed") {
      await api(env.FEEDBACK_GITHUB_TOKEN, path, { method: "PATCH", body: JSON.stringify({ state: "closed", state_reason: "completed" }) });
    }
  },
};
