import { DurableObject } from "cloudflare:workers";
import { applyWorkspaceAction, imageType, newWorkspace, workspaceState } from "../shared/workspace.js";
import { InvalidToken, repo } from "./github";
import { failure, json, senderToken } from "./http";
import { findProduct, productAllowsOrigin, productSettings } from "./products";
import { publishWorkspaceIssue } from "./promotion";

const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const problem = (code: number, message: string) => failure(code, "studio_error", message, privateHeaders);

export async function handleStudio(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const product = findProduct(env, url.searchParams.get("product"));
  const iteration = product?.workspaceIteration;
  if (!product || !iteration) return problem(404, "Page review is not configured for this product.");
  const origin = request.headers.get("Origin") ?? url.origin;
  if (!productAllowsOrigin(product, origin))
    return problem(403, "Origin is not registered for this product.");
  const token = senderToken(request, product.id);
  if (!token) return problem(401, "Sign in with GitHub to review this page.");
  try {
    const target = await repo(token, product.repo);
    if (!target?.canPush) return problem(403, "Repository write access is required for page review.");
    if (!["GET", "POST", "PUT"].includes(request.method)) return problem(405, "Method not allowed.");
    if (request.method !== "GET" && request.headers.get("X-Feedback-Session") !== iteration)
      return problem(409, "This iteration changed. Reopen the review before saving.");
    const id = env.PAGE_REVIEWS.idFromName(JSON.stringify([target.id, product.id, origin]));
    // The object accepts only an internal binding request. Rebuild headers from validated values.
    const headers = new Headers({
      "Studio-Product": product.id,
      "Studio-Origin": origin,
      "Studio-Iteration": iteration,
      "Studio-Repository": target.fullName,
    });
    headers.set("Studio-Automatic", String(productSettings(env, product).autoCreateIssues === true));
    headers.set("Content-Type", request.headers.get("Content-Type") ?? "");
    if (request.method === "POST") headers.set("Authorization", "token " + token);
    return await env.PAGE_REVIEWS.get(id).fetch(url.href, {
      method: request.method,
      headers,
      body: request.body,
    });
  } catch (error) {
    if (error instanceof InvalidToken) return problem(401, "Sign in with GitHub again.");
    throw error;
  }
}

type Store = ReturnType<typeof newWorkspace>;
type RecordRow = { id: string; kind: string; data: string };

async function readBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = request.body?.getReader();
  if (!reader) throw Object.assign(new Error("Request body required."), { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if ((size += value.byteLength) > limit) {
      await reader.cancel();
      throw Object.assign(new Error("Request body too large."), { status: 413 });
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export class PageReviews extends DurableObject<Env> {
  private pending: Promise<void> = Promise.resolve();
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS records (id TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (kind,id))",
    );
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS pixels (id TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(id,part))",
    );
  }

  override async fetch(request: Request): Promise<Response> {
    // Serialize mutations, including the remote GitHub handoff, within this workspace.
    const result = this.pending.then(() => this.route(request));
    this.pending = result.then(
      () => {},
      () => {},
    );
    try {
      return await result;
    } catch (err) {
      if (err instanceof Error && "status" in err && typeof err.status === "number")
        return problem(err.status, err.message);
      if (err instanceof SyntaxError) return problem(400, "Invalid JSON.");
      throw err;
    }
  }

  private async route(request: Request): Promise<Response> {
    const sql = this.ctx.storage.sql;
    const repository = request.headers.get("Studio-Repository")!;
    const product = request.headers.get("Studio-Product")!;
    const origin = request.headers.get("Studio-Origin")!;
    const iteration = request.headers.get("Studio-Iteration")!;
    const path = new URL(request.url).pathname.slice("/v1/studio".length);
    const shot = /^\/snapshots\/([\w-]{1,128})$/.exec(path);
    if (shot) {
      const id = shot[1]!;
      const row = sql.exec<RecordRow>("SELECT * FROM records WHERE id=? AND kind='notes'", id).toArray()[0];
      if (!row) return problem(404, "Unknown note.");
      const note = JSON.parse(row.data);
      if (request.method === "GET") {
        const chunks = sql
          .exec<{ bytes: ArrayBuffer }>("SELECT bytes FROM pixels WHERE id=? ORDER BY part", id)
          .toArray();
        if (!chunks.length) return problem(404, "No screenshot saved.");
        return new Response(new Blob(chunks.map((c) => c.bytes)), {
          headers: { ...privateHeaders, "Content-Type": note.imageType },
        });
      }
      if (request.method !== "PUT") return problem(405, "Method not allowed.");
      if (note.iteration !== iteration) return problem(409, "Archived feedback is read-only.");
      const bytes = await readBody(request, 3 * 1024 * 1024);
      const type = imageType(bytes);
      if (!type || type !== request.headers.get("Content-Type")?.split(";")[0])
        return problem(415, "Use a PNG or JPEG screenshot.");
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      if (note.imageHash && note.imageHash !== hash)
        return problem(409, "The original screenshot is already saved.");
      if (!note.imageHash)
        this.ctx.storage.transactionSync(() => {
          for (let i = 0; i < bytes.length; i += 65536)
            sql.exec("INSERT INTO pixels VALUES (?,?,?)", id, i, bytes.slice(i, i + 65536));
          sql.exec(
            "UPDATE records SET data=? WHERE kind='notes' AND id=?",
            JSON.stringify({ ...note, hasSnapshot: true, imageType: type, imageHash: hash }),
            id,
          );
        });
      return json(
        { snapshotUrl: "/v1/studio/snapshots/" + id + "?product=" + encodeURIComponent(product) },
        200,
        privateHeaders,
      );
    }

    const store = newWorkspace();
    const before = new Map<string, string>();
    for (const row of sql.exec<RecordRow>("SELECT id,kind,data FROM records ORDER BY rowid")) {
      if (row.kind === "removed") store.removed.push(row.id);
      else if (row.kind === "notes" || row.kind === "issues") store[row.kind].push(JSON.parse(row.data));
      before.set(row.kind + ":" + row.id, row.data);
    }
    const archive = /^\/archive(?:\/([\w-]{1,128}))?$/.exec(path);
    if (path && !archive) return problem(404, "Unknown workspace endpoint.");
    if (request.method === "POST" && !archive) {
      if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json")
        return problem(415, "JSON required.");
      const input = JSON.parse(new TextDecoder().decode(await readBody(request, 128 * 1024)));
      await applyWorkspaceAction(store, input, {
        iteration,
        origin,
        repository,
        publish: (draft) => publishWorkspaceIssue(senderToken(request, null)!, repository, draft),
      });
      this.persist(store, before);
    } else if (request.method !== "GET") return problem(405, "Method not allowed.");
    const state = workspaceState(store, iteration, Boolean(archive));
    if (archive?.[1]) {
      const note = state.notes.find((n) => n.id === archive[1]);
      return note ? json(note, 200, privateHeaders) : problem(404, "Archived feedback not found.");
    }
    return json(
      {
        ...state,
        iteration,
        product,
        repository,
        autoCreateIssues: request.headers.get("Studio-Automatic") === "true",
      },
      200,
      privateHeaders,
    );
  }

  private persist(store: Store, before: Map<string, string>) {
    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      for (const kind of ["notes", "issues", "removed"] as const) {
        for (const entry of store[kind]) {
          const id = typeof entry === "string" ? entry : entry.id;
          const data = JSON.stringify(entry);
          const key = kind + ":" + id;
          if (before.get(key) !== data)
            sql.exec(
              "INSERT INTO records VALUES (?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data",
              id,
              kind,
              data,
            );
          before.delete(key);
        }
      }
      for (const key of before.keys()) {
        const [kind, id] = key.split(":");
        sql.exec("DELETE FROM records WHERE kind=? AND id=?", kind!, id!);
        if (kind === "notes") sql.exec("DELETE FROM pixels WHERE id=?", id!);
      }
    });
  }
}
