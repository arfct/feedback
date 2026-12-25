// Reports on disk, one folder each, with a copy in memory. Every change is one synchronous
// step, so two waiting agents can't take the same report.
import { EventEmitter } from "node:events";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { envelopeTitle } from "../../src/generated/local.mjs";
import { failure } from "./failure.mjs";
import { readJSON, writeJSON } from "./files.mjs";

const DAY = 86_400_000;
const CLOSED = ["fixed", "verified", "declined", "duplicate"];
const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "text/plain": "txt", "application/json": "json" };
const RELAY = { name: "relay", kind: "relay" };
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

export function openReports(home, now, maxBytes = 2 * 1024 ** 3) {
  const root = path.join(home, "reports");
  const changes = new EventEmitter().setMaxListeners(0);
  const all = new Map(); // id -> { envelope, record, events }
  for (const id of readdirSync(root)) {
    const dir = path.join(root, id);
    if (id.startsWith(".")) { rmSync(dir, { recursive: true, force: true }); continue; } // A report that was never finished.
    const events = readdirSync(path.join(dir, "events")).filter((f) => f.endsWith(".json")).map((f) => readJSON(path.join(dir, "events", f)));
    all.set(id, { envelope: readJSON(path.join(dir, "envelope.json")), record: readJSON(path.join(dir, "record.json")), events: events.sort((a, b) => a.id - b.id) });
  }

  // The cursor. It follows the clock, so it never goes back, also when old reports are deleted.
  let last = Math.max(0, ...[...all.values()].flatMap((r) => [r.record.order, ...r.events.map((e) => e.id)]));
  const next = () => (last = Math.max(last + 1, now()));
  const folder = (id) => path.join(root, id);
  const save = (r) => writeJSON(path.join(folder(r.envelope.id), "record.json"), r.record);
  const of = (product) => [...all.values()].filter((r) => !product || r.envelope.product === product);

  /** Adds to the thread, applies `change` to the record, and wakes whoever waits. */
  function add(r, actor, type, body, change = {}) {
    const event = { id: next(), at: iso(now()), actor: actor.name, actorKind: actor.kind, type, body };
    writeJSON(path.join(folder(r.envelope.id), "events", `${event.id}.json`), event);
    r.events.push(event);
    const { status } = r.record;
    Object.assign(r.record, change, { updatedAt: now() });
    if (r.record.status !== status) {
      if (r.record.status === "new") r.record.available = event.id;
      r.record.closedAt = CLOSED.includes(r.record.status) ? now() : null;
    }
    save(r);
    changes.emit("change");
    return event;
  }

  /** Whether the same id holds the same report. Undefined when the id is free. */
  function known(envelope, files) {
    const r = all.get(envelope.id);
    if (!r) return undefined;
    const hashes = (list) => list.map((a) => a.sha256);
    if (!isDeepStrictEqual(r.envelope, envelope) || !isDeepStrictEqual(hashes(r.record.attachments), hashes(files))) {
      throw failure(409, "id_conflict", "This id holds another report.");
    }
    return r;
  }

  function put(envelope, files, reporter, number) {
    const making = path.join(root, `.${envelope.id}`);
    mkdirSync(path.join(making, "events"), { recursive: true, mode: 0o700 });
    const attachments = files.map(({ data, ...a }) => {
      const own = a.id === "envelope" || a.id === "record"; // The relay's own files have these names.
      const file = `${a.id}.${(!own && EXTENSIONS[a.mediaType]) || "bin"}`;
      writeFileSync(path.join(making, file), data, { mode: 0o600 });
      return { ...a, bytes: data.length, file };
    });
    const order = next();
    const record = {
      number, order, available: order, status: "new", title: envelopeTitle(envelope), reporter, delivered: false,
      createdAt: now(), updatedAt: now(), closedAt: null, claimedBy: null, claimExpiresAt: null, attachments,
    };
    writeJSON(path.join(making, "envelope.json"), envelope);
    writeJSON(path.join(making, "record.json"), record);
    renameSync(making, folder(envelope.id));
    const r = { envelope, record, events: [] };
    all.set(envelope.id, r);
    changes.emit("change");
    return r;
  }

  function claim(r, actor, minutes = 30) {
    const { claimedBy, status } = r.record;
    if (claimedBy && claimedBy !== actor.name) throw failure(409, "claimed", `${claimedBy} holds this report.`);
    const expiresAt = now() + Math.min(Math.max(Math.round(minutes), 1), 120) * 60_000;
    const open = status === "new" || status === "triaged";
    add(r, actor, "claim", { expiresAt }, { claimedBy: actor.name, claimExpiresAt: expiresAt, ...(open ? { status: "claimed", before: status } : {}) });
  }

  function release(r, actor, reason) {
    if (!r.record.claimedBy || (actor !== RELAY && r.record.claimedBy !== actor.name)) throw failure(409, "not_claimed", "You don't hold this report.");
    const status = r.record.status === "claimed" ? r.record.before ?? "new" : r.record.status;
    add(r, actor, "release", reason ? { reason } : {}, { claimedBy: null, claimExpiresAt: null, status });
  }

  function seen(r) {
    if (r.record.delivered) return;
    r.record.delivered = true;
    save(r);
  }

  /**
   * What an agent hasn't seen: reports that are new and free, and other people's events. With
   * `lease`, the oldest free report only, leased in the same step. Null when there is nothing.
   */
  function take({ product, after, lease, actor }) {
    let reports = of(product).filter((r) => r.record.status === "new" && !r.record.claimedBy && (lease || r.record.available > after))
      .sort((a, b) => a.record.order - b.record.order);
    const events = after ? of(product).flatMap((r) => r.events.filter((e) => e.id > after && e.type !== "claim" && e.actor !== actor.name)
      .map((e) => ({ ...e, reportId: r.envelope.id }))).sort((a, b) => a.id - b.id) : [];
    if (!reports.length && !events.length) return null;
    if (lease) reports = reports.slice(0, 1);
    for (const r of reports) {
      if (lease) claim(r, actor);
      seen(r);
    }
    return { reports, events, cursor: String(last) };
  }

  /** Ends leases that ran out and deletes what is past its time. */
  function sweep(retentionDays = 30) {
    const drop = (r) => {
      all.delete(r.envelope.id);
      rmSync(folder(r.envelope.id), { recursive: true, force: true });
    };
    const size = (r) => r.record.attachments.reduce((sum, a) => sum + a.bytes, 0);
    for (const r of all.values()) {
      if (r.record.claimedBy && r.record.claimExpiresAt <= now()) release(r, RELAY, "expired");
      if (now() - r.record.updatedAt > retentionDays * DAY || (r.record.closedAt && now() - r.record.closedAt > 7 * DAY)) drop(r);
    }
    let total = of().reduce((sum, r) => sum + size(r), 0);
    if (total <= maxBytes) return;
    const oldest = of().sort((a, b) => a.record.order - b.record.order);
    for (const r of [...oldest.filter((r) => r.record.closedAt), ...oldest.filter((r) => !r.record.closedAt && now() - r.record.createdAt > 7 * DAY)]) {
      if (total <= maxBytes) return;
      total -= size(r);
      drop(r);
    }
  }

  const view = ({ envelope: e, record: r }) => ({
    id: e.id, product: e.product, number: r.number, status: r.status, kind: e.kind ?? "other", title: r.title, reporter: r.reporter,
    iteration: e.context?.app?.iteration ?? null, sha: e.context?.app?.sha ?? null, route: e.context?.page?.route ?? null,
    duplicateOf: r.duplicateOf ?? null, claimedBy: r.claimedBy, claimExpiresAt: iso(r.claimExpiresAt), fixedIn: r.fixedIn ?? null,
    createdAt: iso(r.createdAt), updatedAt: iso(r.updatedAt),
  });
  const deliveries = (r) => [{ adapter: "agent", state: r.record.delivered ? "delivered" : "pending" }];

  return {
    changes, folder, add, known, put, claim, release, seen, take, sweep, view, deliveries,
    get: (id) => all.get(id),
    cursor: () => String(last),
    highest: (product) => Math.max(0, ...of(product).map((r) => r.record.number)),
    full: (r) => ({
      ...view(r), envelope: r.envelope, deliveries: deliveries(r), thread: r.events,
      attachments: r.record.attachments.map(({ file, ...a }) => ({ ...a, available: Boolean(file) })),
    }),
    file(r, id) {
      const found = r.record.attachments.find((a) => a.id === id);
      return found && { ...found, path: path.join(folder(r.envelope.id), found.file), read: () => readFileSync(path.join(folder(r.envelope.id), found.file)) };
    },
    list({ product, statuses, iteration, since, cursor, limit }) {
      const found = of(product).filter((r) => (!statuses?.length || statuses.includes(r.record.status)) && (!since || r.record.createdAt >= since) &&
        (!iteration || r.envelope.context?.app?.iteration === iteration) && (!cursor || r.record.order < cursor)).sort((a, b) => b.record.order - a.record.order);
      const page = found.slice(0, limit);
      return { reports: page.map(view), cursor: found.length > limit ? String(page.at(-1).record.order) : null };
    },
  };
}
