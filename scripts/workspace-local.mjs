import { open } from "node:fs/promises";
import path from "node:path";
import { applyWorkspaceAction, imageType, newWorkspace, workspaceState } from "../shared/workspace.js";

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

// Load SQLite only when an app first opens Page review. Classic local reviews use their existing files.
async function openWorkspace(directory) {
  const { DatabaseSync } = await import("node:sqlite");
  const filename = path.join(directory, "workspaces.sqlite");
  const file = await open(filename, "a", 0o600);
  await file.close();
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS destinations (local_scope TEXT PRIMARY KEY, repository TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workspaces (scope TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS snapshots (scope TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(scope,id));
    CREATE TABLE IF NOT EXISTS publications (scope TEXT NOT NULL, id TEXT NOT NULL, pid INTEGER NOT NULL, PRIMARY KEY(scope,id));`);
  return db;
}

function processAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== "ESRCH"; }
}

export function createLocalWorkspace({ directory, iteration, product, repository, publish }) {
  let connection;
  let pending = Promise.resolve();

  function transaction(db, callback) {
    // Only local reads and writes occur inside a transaction. GitHub calls run after COMMIT.
    const next = pending.then(async () => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = await callback();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    });
    pending = next.catch(() => {});
    return next;
  }

  async function route({ method, pathname, origin, requestedProduct, session, contentType, readBody }) {
    if (requestedProduct != null && requestedProduct !== product) fail(404, "Unknown product.");
    if (method !== "GET" && session !== iteration) fail(409, "This iteration changed. Reopen Page review.");
    const db = await (connection ??= openWorkspace(directory));
    let scope = JSON.stringify([product, origin]);
    if (repository) {
      // The first configured repository adopts offline captures. Another repository using the
      // same localhost origin and product automatically gets a separate store.
      const name = repository.toLowerCase();
      db.prepare("INSERT OR IGNORE INTO destinations VALUES (?,?)").run(scope, name);
      const first = db.prepare("SELECT repository FROM destinations WHERE local_scope=?").get(scope);
      if (first.repository !== name) scope = JSON.stringify([product, origin, name]);
    }
    const read = () => {
      const row = db.prepare("SELECT data FROM workspaces WHERE scope=?").get(scope);
      return row ? JSON.parse(row.data) : newWorkspace();
    };
    const write = store => db.prepare("INSERT OR REPLACE INTO workspaces VALUES (?,?)").run(scope, JSON.stringify(store));
    const state = (archived = false) => ({ ...workspaceState(read(), iteration, archived), iteration, product, repository: repository ?? null, autoCreateIssues: false });
    const image = /^\/v1\/studio\/snapshots\/([\w-]{1,128})$/.exec(pathname);
    if (image) {
      const id = image[1];
      if (method === "GET") {
        const row = db.prepare("SELECT type,bytes FROM snapshots WHERE scope=? AND id=?").get(scope, id);
        if (!row) fail(404, "No screenshot saved.");
        return new Response(row.bytes, { headers: { "Content-Type": row.type } });
      }
      if (method !== "PUT") fail(405, "Method not allowed.");
      const bytes = await readBody(3 * 1024 * 1024);
      const type = imageType(bytes);
      if (!type || type !== contentType) fail(415, "Use a PNG or JPEG screenshot.");
      await transaction(db, () => {
        const store = read();
        const note = store.notes.find(n => n.id === id);
        if (!note) fail(404, "Unknown note.");
        if (note.iteration !== iteration) fail(409, "Archived feedback is read-only.");
        const saved = db.prepare("SELECT bytes FROM snapshots WHERE scope=? AND id=?").get(scope, id);
        if (saved) {
          if (!bytes.equals(saved.bytes)) fail(409, "The original screenshot is already saved.");
          return;
        }
        db.prepare("INSERT INTO snapshots VALUES (?,?,?,?)").run(scope, id, type, bytes);
        note.hasSnapshot = true;
        write(store);
      });
      return Response.json({ snapshotUrl: "/v1/studio/snapshots/" + id + "?product=" + encodeURIComponent(product) });
    }
    const archive = /^\/v1\/studio\/archive(?:\/([\w-]{1,128}))?$/.exec(pathname);
    if (pathname !== "/v1/studio" && !archive) fail(404, "Unknown workspace endpoint.");
    if (method === "GET") {
      const current = state(Boolean(archive));
      if (!archive?.[1]) return Response.json(current);
      const note = current.notes.find(n => n.id === archive[1]);
      if (!note) fail(404, "Archived feedback not found.");
      return Response.json(note);
    }
    if (method !== "POST" || archive) fail(405, "Method not allowed.");
    if (contentType !== "application/json") fail(415, "Send JSON.");
    const raw = await readBody(128 * 1024);
    let input;
    try { input = JSON.parse(raw); } catch { fail(400, "Invalid JSON."); }

    const config = { origin, iteration, repository };
    if (input?.action !== "publish") {
      await transaction(db, async () => {
        const store = read();
        await applyWorkspaceAction(store, input, config);
        if (input.action === "remove") db.prepare("DELETE FROM snapshots WHERE scope=? AND id=?").run(scope, input.id);
        write(store);
      });
    } else {
      // Claim the frozen draft and pin its repository before making an externally visible request.
      const draft = await transaction(db, () => {
        const store = read();
        const draft = store.issues.find(d => d.id === input.id && d.iteration === iteration);
        if (!draft) fail(404, "Issue draft not found.");
        if (draft.githubUrl) return null;
        if (!repository || !publish) fail(409, "Restart with --github OWNER/REPO to publish this draft.");
        if (draft.repository && draft.repository.toLowerCase() !== repository.toLowerCase()) fail(409, "Resume publication with the original repository.");
        const owner = db.prepare("SELECT pid FROM publications WHERE scope=? AND id=?").get(scope, draft.id);
        if (owner && processAlive(owner.pid)) fail(409, "Issue publication in progress. Refresh shortly.");
        db.prepare("INSERT OR REPLACE INTO publications VALUES (?,?,?)").run(scope, draft.id, process.pid);
        draft.repository = repository;
        write(store);
        return draft;
      });
      if (draft) {
        try {
          const url = await publish(draft);
          await transaction(db, () => {
            const store = read();
            store.issues.find(d => d.id === draft.id).githubUrl = url;
            write(store);
          });
        } catch (error) {
          fail(502, error.message);
        } finally {
          await transaction(db, () => db.prepare("DELETE FROM publications WHERE scope=? AND id=? AND pid=?").run(scope, draft.id, process.pid));
        }
      }
    }
    return Response.json(state());
  }

  return { route, close: () => connection?.then(db => db.close()).catch(() => {}) };
}
