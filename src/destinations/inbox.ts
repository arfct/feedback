// The inbox adapter: no external record. The report waits for triage in /v1/inbox, which
// keeps its 0001 tables; this writes the entry with the report's id and number, so the
// inbox entry and the report are the same row. Accepting the entry files it on GitHub.
import { listAttachments, type StoredReport } from "../store";
import { metaOf, pointsOf } from "./github";
import type { DestinationAdapter } from "./index";

/** The inbox's own copy of a report: one entries row and its entry_images, written once. */
export async function writeEntry(env: Env, report: StoredReport): Promise<void> {
  const declared = (report.envelope.attachments ?? []) as { id: string; type: string; route?: string; capturedAt?: string }[];
  const shotIds = declared.filter((a) => a.type === "screenshot" || a.type === "image").map((a) => a.id);
  const rows = (await listAttachments(env, report.id)).filter((a) => shotIds.includes(a.id) && (a.mediaType === "image/png" || a.mediaType === "image/jpeg"));
  const shots = shotIds.map((id) => {
    const a = declared.find((d) => d.id === id)!;
    return { ...(a.route ? { route: a.route } : {}), ...(a.capturedAt ? { capturedAt: a.capturedAt } : {}) };
  });
  const meta = shots.some((s) => Object.keys(s).length) ? { ...metaOf(report), shots } : metaOf(report);
  const surface = (report.envelope.context as { surface?: { origin?: string } } | undefined)?.surface;
  const created = new Date(report.createdAt).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO entries (id, product, seq, created_at, status, message, pins, meta, sender, origin)
       VALUES (?1, ?2, ?3, ?4, 'new', ?5, ?6, ?7, ?8, ?9) ON CONFLICT DO NOTHING`,
    ).bind(report.id, report.product, report.number, created, String(report.envelope.message ?? ""), JSON.stringify(pointsOf(report, shotIds)),
      JSON.stringify(meta), report.reporterLogin, surface?.origin ?? null),
    ...rows.map((a) => env.DB.prepare("INSERT INTO entry_images (entry_id, idx, key, type, sha256) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING")
      .bind(report.id, shotIds.indexOf(a.id), a.r2Key, a.mediaType, a.sha256)),
    env.DB.prepare("INSERT INTO events (entry_id, at, actor, kind, detail) SELECT ?1, ?2, ?3, 'created', '{}' WHERE NOT EXISTS (SELECT 1 FROM events WHERE entry_id = ?1 AND kind = 'created')")
      .bind(report.id, created, report.reporterLogin),
  ]);
}

export const inbox: DestinationAdapter = {
  name: "inbox",
  async deliver(report, _config, env) {
    await writeEntry(env, report);
    return { state: "delivered", externalId: String(report.number) };
  },
};
