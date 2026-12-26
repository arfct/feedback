import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import extensionFixture from "../../fixtures/v2/report-extension.json";
import minimalFixture from "../../fixtures/v2/report-minimal.json";
import macosFixture from "../../fixtures/v2/report-macos-system.json";
import androidFixture from "../../fixtures/v2/report-android-system.json";
import fromV1Fixture from "../../fixtures/v2/from-v1.json";
import { configuredProducts } from "../../src/products";
import { parseEnvelope, validateSchema } from "../../src/v2/envelope";
import { retryDeliveries, RETRY_BASE_MS } from "../../src/destinations";
import { FetchRouter } from "../fetch-router";
import { api, apiCall, ATTACHMENT_URL, MENAGERIE, multiForm, nextAddress, PNG, REPO, repoJson, uploads } from "../helpers";

const RELAY = "https://relay.example.test";
const HOOK = "https://hooks.example.test/feedback";
const SLACK = "https://hooks.slack.com/services/T000/B000/xxxx";
const original = { PRODUCTS: env.PRODUCTS };
const vars = env as unknown as Record<string, string | undefined>;

beforeAll(() => {
  vars.TEST_WEBHOOK_SECRET = "whsec-test";
  vars.TEST_SLACK_URL = SLACK;
  env.PRODUCTS = {
    ...configuredProducts(env),
    // The fixtures' product, kept in an inbox so posting needs no GitHub calls.
    demo: { repo: REPO, origins: [MENAGERIE], destination: "inbox" },
    menagerie: { repo: REPO, origins: [MENAGERIE], destinations: [{ adapter: "inbox" }] },
    relayed: {
      repo: REPO,
      origins: [MENAGERIE],
      destinations: [{ adapter: "github" }, { adapter: "webhook", url: HOOK, secret: "TEST_WEBHOOK_SECRET" }, { adapter: "slack", secret: "TEST_SLACK_URL" }],
    },
    v1inbox: { repo: REPO, origins: [MENAGERIE], destination: "inbox" },
  };
});
afterAll(() => Object.assign(env, original));

/** The fixture as JSON with each declared attachment's bytes matching the part sent for it. */
function multipart(envelope: Record<string, unknown>, parts: Record<string, Uint8Array> = {}): FormData {
  const form = new FormData();
  form.set("report", JSON.stringify(envelope));
  for (const [id, bytes] of Object.entries(parts)) form.set(id, new File([bytes], id, { type: "application/octet-stream" }));
  return form;
}

function post(body: FormData | Record<string, unknown>, headers: Record<string, string> = {}): Promise<Response> {
  const h = new Headers({ "CF-Connecting-IP": nextAddress(), ...headers });
  if (!(body instanceof FormData)) h.set("Content-Type", "application/json");
  return SELF.fetch(`${RELAY}/v2/reports`, { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body), headers: h });
}

const count = async (sql: string, ...args: unknown[]) => (await env.DB.prepare(sql).bind(...args).first<{ n: number }>())!.n;

function extensionEnvelope(message = extensionFixture.message): Record<string, unknown> {
  const e = structuredClone(extensionFixture) as Record<string, unknown> & { attachments: { bytes?: number }[] };
  e.message = message;
  e.attachments[0].bytes = PNG.byteLength;
  return e;
}

/** A person signed in with GitHub, able to read (and, with push, write) the product's repo. */
function signedIn(push = false, login = "ada"): FetchRouter {
  return new FetchRouter().json("user", api("/user"), { login }, -1).json("repo", api(`/repos/${REPO}`), repoJson(push), -1);
}

async function settled(id: string): Promise<{ adapter: string; state: string }[]> {
  for (let i = 0; i < 100; i++) {
    const { results } = await env.DB.prepare("SELECT adapter, position, state, attempts FROM deliveries WHERE report_id = ?1 ORDER BY position").bind(id).all<{ adapter: string; state: string; attempts: number }>();
    if (results.every((r) => r.attempts > 0)) return results;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("deliveries never settled");
}

describe("the version 2 envelope", () => {
  it("accepts every fixture in fixtures/v2", async () => {
    // Every file in the directory, so a new fixture is checked without editing this test.
    const all = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, unknown> }).glob("../../fixtures/v2/*.json", { eager: true, import: "default" });
    expect(Object.keys(all).length).toBeGreaterThanOrEqual(5);
    expect(Object.values(all)).toEqual(expect.arrayContaining([extensionFixture, minimalFixture, macosFixture, androidFixture, fromV1Fixture]));
    for (const fixture of Object.values(all)) {
      expect(validateSchema(fixture)).toBeNull();
      expect("envelope" in parseEnvelope(fixture)).toBe(true);
    }
  });

  const bad: [string, (e: Record<string, unknown>) => void, string][] = [
    ["no client", (e) => delete e.client, "/client"],
    ["an unknown field", (e) => { e.colour = "blue"; }, "/colour"],
    ["the wrong schema", (e) => { e.schema = "feedback.report/1"; }, "/schema"],
    ["a bad createdAt", (e) => { e.createdAt = "yesterday"; }, "/createdAt"],
    ["an annotation on no attachment", (e) => { (e.annotations as { attachment: string }[])[0].attachment = "shot-9"; }, "/annotations/0/attachment"],
  ];
  for (const [name, change, path] of bad) {
    it(`refuses ${name} with path ${path}`, async () => {
      const envelope = extensionEnvelope();
      change(envelope);
      const res = await post(multipart(envelope, { "shot-1": PNG }));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: "invalid_envelope", path });
    });
  }

  it("answers 415 for a video attachment", async () => {
    const envelope = { ...structuredClone(minimalFixture), id: crypto.randomUUID(), attachments: [{ id: "v", type: "video", mediaType: "video/mp4" }] };
    const res = await post(multipart(envelope, { v: PNG }), { Origin: MENAGERIE });
    expect(res.status).toBe(415);
  });
});

describe("POST /v2/reports", () => {
  it("stores report-extension.json once and replays the receipt", async () => {
    signedIn();
    const first = await post(multipart(extensionEnvelope(), { "shot-1": PNG }), { Authorization: "token reporter-token" });
    expect(first.status).toBe(201);
    const receipt = await first.json() as { id: string; number: number; replayed: boolean; statusUrl: string; deliveries: { adapter: string; state: string }[] };
    expect(receipt).toMatchObject({ id: extensionFixture.id, replayed: false, status: "new", deliveries: [{ adapter: "inbox", state: "delivered" }] });

    const second = await post(multipart(extensionEnvelope(), { "shot-1": PNG }), { Authorization: "token reporter-token" });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ id: receipt.id, number: receipt.number, replayed: true, statusUrl: receipt.statusUrl });
    expect(await count("SELECT COUNT(*) AS n FROM reports WHERE id = ?1", extensionFixture.id)).toBe(1);
    const stored = await env.DB.prepare("SELECT reporter_login, iteration, sha, route FROM reports WHERE id = ?1").bind(extensionFixture.id).first();
    expect(stored).toEqual({ reporter_login: "ada", iteration: "2026-12-19.2", sha: "5264906", route: "/animals/new" });

    // The status token in the receipt reads the report, and nothing else does without push access.
    const token = receipt.statusUrl.split("#")[1];
    const read = await SELF.fetch(`${RELAY}/v2/reports/${receipt.id}`, { headers: { "X-Feedback-Status-Token": token } });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ id: receipt.id, attachments: [{ id: "shot-1", available: true }] });
    const image = await SELF.fetch(`${RELAY}/v2/reports/${receipt.id}/attachments/shot-1`, { headers: { "X-Feedback-Status-Token": token } });
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(PNG);
    const denied = await SELF.fetch(`${RELAY}/v2/reports/${receipt.id}`, { headers: { "X-Feedback-Status-Token": "st_wrong" } });
    expect(denied.status).toBe(401);
  });

  it("refuses the same id with a changed message: 409 id_conflict", async () => {
    signedIn();
    const res = await post(multipart(extensionEnvelope("A different message."), { "shot-1": PNG }), { Authorization: "token reporter-token" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "id_conflict" });
  });

  it("refuses a system client without a token: 401 no_credential", async () => {
    new FetchRouter();
    const res = await post(macosFixture as Record<string, unknown>);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "no_credential" });
  });

  it("sends one report to github, webhook and slack, three deliveries rows and a signature that verifies", async () => {
    const router = new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(false))
      .json("issues", apiCall("GET", `/repos/${REPO}/issues`), [])
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => Response.json({ html_url: `https://github.com/${REPO}/issues/31`, number: 31 }, { status: 201 }))
      .on("webhook", (url) => url.href === HOOK, () => new Response(null, { status: 204 }))
      .on("slack", (url) => url.href === SLACK, () => new Response("ok"));
    const envelope = { ...structuredClone(minimalFixture), id: crypto.randomUUID(), product: "relayed", client: { name: "feedback-widget", version: "2", kind: "widget" } };
    const res = await post(envelope, { Origin: MENAGERIE });
    expect(res.status).toBe(201);
    const receipt = await res.json() as { id: string; number: number; deliveries: { adapter: string; state: string; url?: string }[] };
    expect(receipt.deliveries[0]).toEqual({ adapter: "github", state: "delivered", url: `https://github.com/${REPO}/issues/31` });
    expect(await settled(receipt.id)).toMatchObject([
      { adapter: "github", state: "delivered" }, { adapter: "webhook", state: "delivered" }, { adapter: "slack", state: "delivered" },
    ]);
    router.assertAllUsed();
    expect(router.calls.find((c) => c.url.pathname === `/repos/${REPO}/issues` && c.method === "POST")!.body).toContain(`feedback-report:v2 ${receipt.id}`);

    const hook = router.calls.find((c) => c.url.href === HOOK)!;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("whsec-test"), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const signature = hook.headers.get("X-Feedback-Signature")!.replace(/^sha256=/, "");
    const mac = new Uint8Array(signature.match(/../g)!.map((h) => parseInt(h, 16)));
    expect(await crypto.subtle.verify("HMAC", key, mac, new TextEncoder().encode(hook.body!))).toBe(true);
    expect(JSON.parse(hook.body!)).toMatchObject({ event: "report.created", report: { id: receipt.id, product: "relayed" } });
    expect(hook.headers.get("X-Feedback-Event")).toBe("report.created");
    const slack = JSON.parse(router.calls.find((c) => c.url.href === SLACK)!.body!) as { text: string };
    expect(slack.text.split("\n")).toEqual([`New report in relayed: #${receipt.number} ${minimalFixture.message}`, "From an anonymous sender", `<${RELAY}/v2/reports/${receipt.id}|Report>`]);
  });

  it("sends only to the chosen destination, and retries it with its own configuration", async () => {
    let fail = true;
    const router = new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(false), -1)
      .on("webhook", (url) => url.href === HOOK, () => new Response(null, { status: fail ? 503 : 204 }), -1);
    const envelope = { ...structuredClone(minimalFixture), id: crypto.randomUUID(), product: "relayed", routing: { destination: "webhook" }, client: { name: "feedback-widget", version: "2", kind: "widget" } };
    const res = await post(envelope, { Origin: MENAGERIE });
    expect(res.status).toBe(201);
    const receipt = await res.json() as { id: string; deliveries: { adapter: string; state: string }[] };
    // Attempted before the response, as a primary is, though it is second in the product's list.
    expect(receipt.deliveries).toEqual([{ adapter: "webhook", state: "pending" }]);
    fail = false;
    await retryDeliveries(env, Date.now() + RETRY_BASE_MS + 1000);
    const { results } = await env.DB.prepare("SELECT adapter, position, state, attempts FROM deliveries WHERE report_id = ?1").bind(receipt.id).all();
    expect(results).toEqual([{ adapter: "webhook", position: 1, state: "delivered", attempts: 2 }]);
    expect(router.calls.some((c) => c.url.pathname.endsWith("/issues"))).toBe(false);
  });

  it("refuses a destination the product doesn't list, and stores nothing", async () => {
    new FetchRouter().json("repo", api(`/repos/${REPO}`), repoJson(false), -1);
    const envelope = { ...structuredClone(minimalFixture), id: crypto.randomUUID(), product: "relayed", routing: { destination: "discord" }, client: { name: "feedback-widget", version: "2", kind: "widget" } };
    const res = await post(envelope, { Origin: MENAGERIE });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_envelope", path: "/routing/destination" });
    expect(await count("SELECT COUNT(*) AS n FROM reports WHERE id = ?1", envelope.id)).toBe(0);
  });

  it("lists each product's destinations by adapter name, without their configuration", async () => {
    new FetchRouter().json("user", api("/user"), { login: "ada" }, -1)
      .on("repo", (url) => url.href.startsWith("https://api.github.com/repos/"), () => Response.json(repoJson(false)), -1);
    const res = await SELF.fetch(`${RELAY}/v2/products`, { headers: { Authorization: "token gho_test" } });
    expect(res.status).toBe(200);
    const text = await res.text();
    const { products } = JSON.parse(text) as { products: { product: string; destinations: string[] }[] };
    expect(products.find((p) => p.product === "relayed")!.destinations).toEqual(["github", "webhook", "slack"]);
    expect(products.find((p) => p.product === "demo")!.destinations).toEqual(["inbox"]);
    expect(text).not.toMatch(/SECRET|hooks\.example/);
  });

  it("retries a failed webhook from the cron and leaves it delivered", async () => {
    let fail = true;
    new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(false))
      .json("issues", apiCall("GET", `/repos/${REPO}/issues`), [])
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => Response.json({ html_url: `https://github.com/${REPO}/issues/32`, number: 32 }, { status: 201 }))
      .on("webhook", (url) => url.href === HOOK, () => new Response(null, { status: fail ? 503 : 204 }), -1)
      .on("slack", (url) => url.href === SLACK, () => new Response("ok"));
    const envelope = { ...structuredClone(minimalFixture), id: crypto.randomUUID(), product: "relayed", client: { name: "feedback-widget", version: "2", kind: "widget" } };
    const { id } = await (await post(envelope, { Origin: MENAGERIE })).json() as { id: string };
    expect((await settled(id))[1]).toMatchObject({ adapter: "webhook", state: "pending" });
    fail = false;
    await retryDeliveries(env, Date.now() + RETRY_BASE_MS + 1000);
    const row = await env.DB.prepare("SELECT state, attempts FROM deliveries WHERE report_id = ?1 AND position = 1").bind(id).first();
    expect(row).toEqual({ state: "delivered", attempts: 2 });
  });
});

describe("keys", () => {
  it("creates, revokes, and then refuses a revoked key: 403 key_revoked", async () => {
    signedIn(true, "babbage");
    const created = await SELF.fetch(`${RELAY}/v2/keys`, {
      method: "POST", body: JSON.stringify({ product: "demo", kind: "pub" }), headers: { Authorization: "token maintainer", "Content-Type": "application/json" },
    });
    expect(created.status).toBe(201);
    const { id, key } = await created.json() as { id: string; key: string };
    expect(key).toMatch(/^fbk_pub_[A-Za-z0-9]{32}$/);
    expect(await count("SELECT COUNT(*) AS n FROM keys WHERE hash = ?1", key)).toBe(0);

    const accepted = await post({ ...structuredClone(minimalFixture), id: crypto.randomUUID() }, { "X-Feedback-Key": key });
    expect(accepted.status).toBe(201);

    const revoked = await SELF.fetch(`${RELAY}/v2/keys/${id}`, { method: "DELETE", headers: { Authorization: "token maintainer" } });
    expect(revoked.status).toBe(200);
    const res = await post({ ...structuredClone(minimalFixture), id: crypto.randomUUID() }, { "X-Feedback-Key": key });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "key_revoked" });
  });
});

describe("the /v1/reports shim", () => {
  it("stores a version 1 multipart report as the envelope in fixtures/v2/from-v1.json", async () => {
    new FetchRouter();
    const res = await SELF.fetch(`${RELAY}/v1/reports`, { method: "POST", body: multiForm("v1inbox"), headers: { "CF-Connecting-IP": nextAddress() } });
    expect(res.status).toBe(201);
    const { entry, number } = await res.json() as { entry: string; number: number };
    const row = await env.DB.prepare("SELECT number, envelope FROM reports WHERE id = ?1").bind(entry).first<{ number: number; envelope: string }>();
    expect(row!.number).toBe(number);
    const envelope = JSON.parse(row!.envelope);
    expect({ ...envelope, id: fromV1Fixture.id, createdAt: fromV1Fixture.createdAt }).toEqual(fromV1Fixture);
    const delivery = await env.DB.prepare("SELECT adapter, state FROM deliveries WHERE report_id = ?1").bind(entry).first();
    expect(delivery).toEqual({ adapter: "inbox", state: "delivered" });
    // The screenshots are the inbox entry's objects, not copies.
    expect(await count("SELECT COUNT(*) AS n FROM report_attachments a JOIN entry_images i ON i.key = a.r2_key WHERE a.report_id = ?1", entry)).toBe(3);

    // A decision in /v1/inbox is the report's status too.
    signedIn(true, "babbage");
    const declined = await SELF.fetch(`${RELAY}/v1/inbox/${entry}`, {
      method: "POST", body: JSON.stringify({ action: "decline", note: "Not planned" }), headers: { Authorization: "token triager", "Content-Type": "application/json" },
    });
    expect(declined.status).toBe(200);
    expect(await env.DB.prepare("SELECT status FROM reports WHERE id = ?1").bind(entry).first()).toEqual({ status: "declined" });
  });

  it("files a version 1 report on GitHub and sends it to the product's other destinations", async () => {
    new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(false), -1)
      .on("upload", uploads, () => Response.json({ url: ATTACHMENT_URL }, { status: 201 }))
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => Response.json({ html_url: `https://github.com/${REPO}/issues/40`, number: 40 }, { status: 201 }))
      .on("webhook", (url) => url.href === HOOK, () => new Response(null, { status: 204 }))
      .on("slack", (url) => url.href === SLACK, () => new Response("ok"));
    const form = new FormData();
    form.set("product", "relayed");
    form.set("message", "The sort menu doesn't open");
    form.set("image", new File([PNG], "shot.png", { type: "image/png" }));
    const res = await SELF.fetch(`${RELAY}/v1/reports`, { method: "POST", body: form, headers: { "CF-Connecting-IP": nextAddress(), Origin: MENAGERIE } });
    expect(res.status).toBe(201);
    const row = await env.DB.prepare("SELECT d.report_id, d.adapter, d.state, d.url, d.external_id FROM deliveries d JOIN reports r ON r.id = d.report_id WHERE r.product = 'relayed' AND d.url LIKE '%/40'").first<{ report_id: string }>();
    expect(row).toMatchObject({ adapter: "github", state: "delivered", url: `https://github.com/${REPO}/issues/40`, external_id: "40" });
    expect((await settled(row!.report_id)).map((d) => `${d.adapter} ${d.state}`)).toEqual(["github delivered", "webhook delivered", "slack delivered"]);
  });
});
