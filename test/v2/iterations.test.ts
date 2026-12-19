import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createKey, findKeyByHash, listEvents, putReport, recordDelivery, sha256Hex } from "../../src/store";
import { FetchRouter } from "../fetch-router";
import { api, apiCall, REPO, repoJson, tokenOf } from "../helpers";
import { compare, fixedComment, parseIteration, parseVerdict, statusPairs, verdictStatus, type Iteration, type ReportSummary } from "../../src/v2/iterations";

const iteration = (name: string, createdAt: number, previewUrl: string | null = null): Iteration =>
  ({ name, sha: null, branch: null, channel: null, previewUrl, notes: null, createdAt });

let n = 0;
const summary = (iterationName: string | null, status: string, fixedIn: string | null = null): ReportSummary =>
  ({ id: `r${++n}`, number: n, status, title: `Report ${n}`, iteration: iterationName, fixedIn });

const ID_A = "6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03";
const ID_B = "0b6d3c8a-1e2f-4a5b-8c7d-9e0f1a2b3c4d";

describe("compare", () => {
  const A = iteration("A", 1000);
  const B = iteration("B", 2000);
  const C = iteration("C", 3000);
  const registered = new Map([["A", 1000], ["B", 2000], ["C", 3000]]);

  it("sorts reports from A into fixed in B and still open", () => {
    const fixed = summary("A", "fixed", "B");
    const open = summary("A", "triaged");
    const result = compare(A, B, [fixed, open], registered);
    expect(result.fixed.map((r) => r.id)).toEqual([fixed.id]);
    expect(result.open.map((r) => r.id)).toEqual([open.id]);
    expect(result.new).toEqual([]);
    expect(result.verified).toEqual([]);
  });

  it("counts a fix in an iteration registered between from and to, not one after", () => {
    const early = summary("A", "fixed", "B");
    const late = summary("A", "fixed", "C");
    const result = compare(A, B, [early, late], registered);
    expect(result.fixed.map((r) => r.id)).toEqual([early.id]);
    expect(compare(A, C, [early, late], registered).fixed.map((r) => r.id)).toEqual([early.id, late.id]);
  });

  it("lists reports made against to as new, and verified fixes in to", () => {
    const fresh = summary("B", "new");
    const verified = summary("A", "verified", "B");
    const elsewhere = summary(null, "verified", "C");
    const result = compare(A, B, [fresh, verified, elsewhere], registered);
    expect(result.new.map((r) => r.id)).toEqual([fresh.id]);
    expect(result.verified.map((r) => r.id)).toEqual([verified.id]);
    expect(result.fixed.map((r) => r.id)).toEqual([verified.id]);
  });

  it("leaves declined and duplicate reports out of open", () => {
    const result = compare(A, B, [summary("A", "declined"), summary("A", "duplicate"), summary("A", "claimed"), summary("A", "fix_proposed")], registered);
    expect(result.open.map((r) => r.status)).toEqual(["claimed", "fix_proposed"]);
  });

  it("does not count a fixed_in on a report that was reopened", () => {
    expect(compare(A, B, [summary("A", "triaged", "B")], registered).fixed).toEqual([]);
  });
});

describe("parseIteration", () => {
  it("accepts a full registration and drops repeated fixes", () => {
    const parsed = parseIteration({ product: "menagerie", name: "2026-12-19.2", sha: "5264906", branch: "main", channel: "preview", previewUrl: "https://preview.menagerie.fyi", notes: "Save fix", fixes: [ID_A, ID_A, ID_B] });
    expect(parsed).toEqual({ ok: true, value: { product: "menagerie", name: "2026-12-19.2", sha: "5264906", branch: "main", channel: "preview", previewUrl: "https://preview.menagerie.fyi", notes: "Save fix", fixes: [ID_A, ID_B] } });
  });

  it("accepts the minimum", () => {
    expect(parseIteration({ product: "menagerie", name: "A" })).toMatchObject({ ok: true, value: { sha: null, fixes: [] } });
  });

  it.each([
    [{ name: "A" }, "/product"],
    [{ product: "menagerie", name: "a b" }, "/name"],
    [{ product: "menagerie", name: "x".repeat(65) }, "/name"],
    [{ product: "menagerie", name: "A", sha: "XYZ" }, "/sha"],
    [{ product: "menagerie", name: "A", channel: "nightly" }, "/channel"],
    [{ product: "menagerie", name: "A", previewUrl: "javascript:alert(1)" }, "/previewUrl"],
    [{ product: "menagerie", name: "A", fixes: ["7"] }, "/fixes/0"],
    [{ product: "menagerie", name: "A", fixes: "x" }, "/fixes"],
    [{ product: "menagerie", name: "A", extra: 1 }, "/extra"],
    [[], ""],
  ])("refuses %j at %s", (body, path) => {
    expect(parseIteration(body)).toMatchObject({ ok: false, path });
  });
});

describe("verdicts", () => {
  it("works moves to verified, broken back to triaged with the note", () => {
    const works = parseVerdict({ type: "verdict", verdict: "works" });
    expect(works).toEqual({ ok: true, value: { works: true, note: null } });
    const broken = parseVerdict({ type: "verdict", verdict: "broken", note: " Still grey. " });
    expect(broken).toEqual({ ok: true, value: { works: false, note: "Still grey." } });
    if (works.ok && broken.ok) {
      expect(verdictStatus(works.value)).toBe("verified");
      expect(verdictStatus(broken.value)).toBe("triaged");
    }
  });

  it("refuses anything else", () => {
    expect(parseVerdict({ verdict: "maybe" })).toMatchObject({ ok: false, path: "/verdict" });
    expect(parseVerdict({ verdict: "works", note: 7 })).toMatchObject({ ok: false, path: "/note" });
  });
});

describe("statusPairs", () => {
  it("pairs ids and tokens in order", () => {
    expect(statusPairs(`${ID_A},${ID_B}`, "st_1, st_2")).toEqual({ ok: true, value: [{ id: ID_A, token: "st_1" }, { id: ID_B, token: "st_2" }] });
  });

  it("needs one token per id", () => {
    expect(statusPairs(`${ID_A},${ID_B}`, "st_1")).toMatchObject({ ok: false });
    expect(statusPairs(null, null)).toMatchObject({ ok: false, path: "/ids" });
    expect(statusPairs("nope", "st_1")).toMatchObject({ ok: false, path: "/ids/0" });
  });
});

it("fixedComment names the iteration and its preview", () => {
  expect(fixedComment("ada", iteration("B", 1, "https://b.example.test"))).toBe("@ada this is fixed in B. Try it: https://b.example.test");
  expect(fixedComment("ada", iteration("B", 1))).toBe("@ada this is fixed in B.");
});

// ---------------------------------------------------------------------------------------
// The endpoints against the Worker, with reports seeded through src/store.ts.

const RELAY = "https://relay.example.test";
const SECRET = "fbk_sec_test_iterations_0001";
let seq = 0;
const uuid = () => crypto.randomUUID();
const uniq = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++seq}`;

async function secretKey(product = "menagerie", secret = SECRET): Promise<string> {
  if (!await findKeyByHash(env, await sha256Hex(secret))) await createKey(env, { owner: "arfct", product, kind: "sec", hash: await sha256Hex(secret), createdBy: "test" });
  return secret;
}

async function seed(iterationName: string, options: { reporterLogin?: string; issue?: number } = {}): Promise<{ id: string; token: string }> {
  const id = uuid();
  const token = `st_${id}`;
  const envelope = {
    schema: "feedback.report/2", id, product: "menagerie", createdAt: new Date().toISOString(), message: `Report against ${iterationName}`,
    client: { name: "test", version: "1", kind: "api" }, context: { app: { iteration: iterationName } },
  };
  await putReport(env, { envelope, owner: "arfct", title: envelope.message, attachments: [], reporterLogin: options.reporterLogin ?? null, statusTokenHash: await sha256Hex(token), destinations: ["github"] });
  if (options.issue) await recordDelivery(env, id, "github", 0, { state: "delivered", url: `https://github.com/${REPO}/issues/${options.issue}`, externalId: String(options.issue) });
  return { id, token };
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  SELF.fetch(`${RELAY}${path}`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers } });
const get = (path: string, headers: Record<string, string> = {}) => SELF.fetch(`${RELAY}${path}`, { headers });

describe("iterations endpoints", () => {
  it("registers, fixes, compares, reports status and takes verdicts", async () => {
    const key = await secretKey();
    const A = uniq("A");
    const B = uniq("B");
    const auth = { "X-Feedback-Key": key };
    expect((await post("/v2/iterations", { product: "menagerie", name: A, sha: "aaaaaaa" }, auth)).status).toBe(201);
    const one = await seed(A);
    const two = await seed(A);

    const registered = await post("/v2/iterations", { product: "menagerie", name: B, sha: "bbbbbbb", previewUrl: "https://b.menagerie.example.test", fixes: [one.id] }, auth);
    expect(registered.status).toBe(201);
    expect(await registered.json()).toMatchObject({ fixed: [one.id], skipped: [], replayed: false });

    const compared = await get(`/v2/iterations/compare?product=menagerie&from=${A}&to=${B}`, auth);
    expect(compared.status).toBe(200);
    const result = await compared.json() as { fixed: { id: string }[]; open: { id: string }[]; new: unknown[]; verified: unknown[] };
    expect(result.fixed.map((r) => r.id)).toEqual([one.id]);
    expect(result.open.map((r) => r.id)).toEqual([two.id]);
    expect(result.new).toEqual([]);
    expect(result.verified).toEqual([]);

    const status = await get(`/v2/reports/status?ids=${one.id},${two.id}`, { "X-Feedback-Status-Tokens": `${one.token},${two.token}` });
    expect(status.status).toBe(200);
    const { reports } = await status.json() as { reports: { id: string; status: string; fixed_in: string | null; previewUrl: string | null }[] };
    expect(reports).toEqual([
      expect.objectContaining({ id: one.id, status: "fixed", fixed_in: B, previewUrl: "https://b.menagerie.example.test" }),
      expect.objectContaining({ id: two.id, status: "new", fixed_in: null, previewUrl: null }),
    ]);

    const works = await post(`/v2/reports/${one.id}/events`, { type: "verdict", verdict: "works" }, { "X-Feedback-Status-Token": one.token });
    expect(works.status).toBe(201);
    expect(await works.json()).toEqual({ id: one.id, status: "verified", fixed_in: B });
    const after = await get(`/v2/iterations/compare?product=menagerie&from=${A}&to=${B}`, auth);
    expect(((await after.json()) as { verified: { id: string }[] }).verified.map((r) => r.id)).toEqual([one.id]);
  });

  it("a broken verdict moves the report back to triaged with the note in the thread", async () => {
    const key = await secretKey();
    const A = uniq("A");
    const B = uniq("B");
    await post("/v2/iterations", { product: "menagerie", name: A }, { "X-Feedback-Key": key });
    const report = await seed(A);
    await post("/v2/iterations", { product: "menagerie", name: B, fixes: [report.id] }, { "X-Feedback-Key": key });
    const res = await post(`/v2/reports/${report.id}/events`, { type: "verdict", verdict: "broken", note: "Still grey after the error clears." }, { "X-Feedback-Status-Token": report.token });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: report.id, status: "triaged", fixed_in: null });
    const thread = await listEvents(env, report.id);
    expect(thread.find((e) => e.type === "verdict")?.body).toEqual({ verdict: "broken", iteration: B, note: "Still grey after the error clears." });
    expect(thread.at(-1)).toMatchObject({ type: "status", actorKind: "reporter", body: { from: "fixed", to: "triaged", note: "Still grey after the error clears." } });
  });

  it("refuses a verdict without the report's token, or on a report that is not fixed", async () => {
    const report = await seed(uniq("A"));
    expect((await post(`/v2/reports/${report.id}/events`, { type: "verdict", verdict: "works" })).status).toBe(401);
    expect((await post(`/v2/reports/${report.id}/events`, { type: "verdict", verdict: "works" }, { "X-Feedback-Status-Token": "st_wrong" })).status).toBe(403);
    const res = await post(`/v2/reports/${report.id}/events`, { type: "verdict", verdict: "works" }, { "X-Feedback-Status-Token": report.token });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "not_fixed", status: "new" });
    const broken = await post(`/v2/reports/${report.id}/events`, { type: "verdict", verdict: "broken", note: "Never worked." }, { "X-Feedback-Status-Token": report.token });
    expect(await broken.json()).toEqual({ id: report.id, status: "triaged", fixed_in: null });
    const again = await post(`/v2/reports/${report.id}/events`, { type: "verdict", verdict: "broken", note: "Still not." }, { "X-Feedback-Status-Token": report.token });
    expect(await again.json()).toEqual({ id: report.id, status: "triaged", fixed_in: null });
    const thread = await listEvents(env, report.id);
    expect(thread.map((e) => [e.type, e.body.note])).toEqual([["verdict", "Never worked."], ["status", "Never worked."], ["verdict", "Still not."]]);
  });

  it("comments on the GitHub issue for a signed-in reporter when the report is fixed", async () => {
    const key = await secretKey();
    const A = uniq("A");
    const B = uniq("B");
    await post("/v2/iterations", { product: "menagerie", name: A }, { "X-Feedback-Key": key });
    const signedIn = await seed(A, { reporterLogin: "ada-lovelace", issue: 211 });
    const anonymous = await seed(A, { issue: 212 });
    const router = new FetchRouter().on("comment", apiCall("POST", `/repos/${REPO}/issues/211/comments`), () => Response.json({ id: 1 }, { status: 201 }));
    const res = await post("/v2/iterations", { product: "menagerie", name: B, previewUrl: "https://b.menagerie.example.test", fixes: [signedIn.id, anonymous.id] }, { "X-Feedback-Key": key });
    expect(res.status).toBe(201);
    router.assertAllUsed();
    expect(router.calls).toHaveLength(1);
    expect(JSON.parse(router.calls[0].body!)).toEqual({ body: `@ada-lovelace this is fixed in ${B}. Try it: https://b.menagerie.example.test` });
    expect(tokenOf(router.calls[0])).toBe("token machine-token");
    const thread = await listEvents(env, signedIn.id);
    expect(thread.map((e) => e.type)).toEqual(["status", "reply"]);
    expect(thread[0].body).toEqual({ from: "new", to: "fixed", fixedIn: B });
  });

  it("needs a secret key of the product to register, and push access or a key to read", async () => {
    const A = uniq("A");
    expect((await post("/v2/iterations", { product: "menagerie", name: A })).status).toBe(401);
    expect((await post("/v2/iterations", { product: "menagerie", name: A }, { "X-Feedback-Key": "fbk_sec_nobody" })).status).toBe(403);
    expect((await post("/v2/iterations", { product: "menagerie", name: A }, { Authorization: "token gh-person" })).status).toBe(403);
    const otherKey = await secretKey("wildcard", "fbk_sec_wildcard_0001");
    expect((await post("/v2/iterations", { product: "menagerie", name: A }, { "X-Feedback-Key": otherKey })).status).toBe(403);
    expect((await get("/v2/iterations?product=menagerie")).status).toBe(401);

    new FetchRouter().json("repo", api(`/repos/${REPO}`), repoJson(false));
    expect((await get("/v2/iterations?product=menagerie", { Authorization: "token gh-reader" })).status).toBe(403);
    new FetchRouter().json("repo", api(`/repos/${REPO}`), repoJson(true)).json("user", api("/user"), { login: "charles-babbage" });
    expect((await get("/v2/iterations?product=menagerie", { Authorization: "token gh-pusher" })).status).toBe(200);
  });

  it("lists newest first, replays a CI retry and refuses a reused name with another sha", async () => {
    const key = await secretKey();
    const first = uniq("L");
    const second = uniq("L");
    expect((await post("/v2/iterations", { product: "menagerie", name: first, sha: "1111111" }, { "X-Feedback-Key": key })).status).toBe(201);
    await new Promise((r) => setTimeout(r, 5));
    expect((await post("/v2/iterations", { product: "menagerie", name: second, sha: "2222222" }, { "X-Feedback-Key": key })).status).toBe(201);
    const replay = await post("/v2/iterations", { product: "menagerie", name: second, sha: "2222222" }, { "X-Feedback-Key": key });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ replayed: true });
    const clash = await post("/v2/iterations", { product: "menagerie", name: second, sha: "3333333" }, { "X-Feedback-Key": key });
    expect(clash.status).toBe(409);
    const listed = await (await get("/v2/iterations?product=menagerie", { "X-Feedback-Key": key })).json() as { iterations: { name: string }[] };
    const names = listed.iterations.map((i) => i.name);
    expect(names.indexOf(second)).toBeLessThan(names.indexOf(first));
  });

  it("refuses a bad body with the path of the first failure, and unknown iterations in compare", async () => {
    const key = await secretKey();
    const res = await post("/v2/iterations", { product: "menagerie", name: "has space" }, { "X-Feedback-Key": key });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_iteration", path: "/name" });
    const compared = await get("/v2/iterations/compare?product=menagerie&from=nope&to=nope", { "X-Feedback-Key": key });
    expect(compared.status).toBe(404);
    expect((await get("/v2/reports/status?ids=x", {})).status).toBe(400);
  });

  it("answers status only for ids whose token matches", async () => {
    const report = await seed(uniq("A"));
    const other = await seed(uniq("A"));
    const res = await get(`/v2/reports/status?ids=${report.id},${other.id}`, { "X-Feedback-Status-Tokens": `${report.token},${report.token}` });
    expect(await res.json()).toMatchObject({ reports: [{ id: report.id, status: "new" }], unknown: [other.id] });
  });
});
