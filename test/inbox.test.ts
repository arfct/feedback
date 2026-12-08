import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import receiptFixture from "../fixtures/inbox-receipt.json";
import reportFixture from "../fixtures/report.json";
import { configuredProducts } from "../src/products";
import { inboxMarker, sweep, webhookPayload } from "../src/inbox";
import { FetchRouter, type Call } from "./fetch-router";
import { api, apiCall, ATTACHMENT_URL, MENAGERIE, multiForm, nextAddress, PNG, REPO, repoJson, report, shot, uploads } from "./helpers";
import multiFixture from "../fixtures/report-multi.json";
import type { D1Migration } from "cloudflare:test";

const INBOX = "inboxapp";
const RELAY = "https://relay.example.test";
const original = { PRODUCTS: env.PRODUCTS, ORG_DEFAULTS: env.ORG_DEFAULTS, INBOX_WEBHOOK: env.INBOX_WEBHOOK };

beforeAll(() => {
  // One product with the inbox destination, on the repo the helpers mock.
  env.PRODUCTS = { ...configuredProducts(env), [INBOX]: { repo: REPO, origins: [MENAGERIE], destination: "inbox" } };
});
afterAll(() => Object.assign(env, original));

interface EntryRow { id: string; product: string; seq: number; status: string; message: string; pins: string; meta: string; sender: string | null; image_key: string | null; image_sha256: string | null; issue_number: number | null; decided_by: string | null; note: string | null; duplicate_of: string | null }

const row = (id: string) => env.DB.prepare("SELECT * FROM entries WHERE id = ?1").bind(id).first<EntryRow>();
interface ImageRow { idx: number; key: string | null; type: string; sha256: string | null }
const imagesOf = async (id: string) => (await env.DB.prepare("SELECT idx, key, type, sha256 FROM entry_images WHERE entry_id = ?1 ORDER BY idx").bind(id).all<ImageRow>()).results;
const rowsFor = (id: string) => env.DB.prepare("SELECT COUNT(*) AS n FROM entries WHERE id = ?1").bind(id).first<{ n: number }>();

async function hex(bytes: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** No outbound fetch may happen: every call is recorded and unmatched calls throw. */
function noNetwork(): FetchRouter {
  return new FetchRouter();
}

async function sendToInbox(form?: FormData): Promise<{ entry: string; number: number }> {
  const router = noNetwork();
  const res = form
    ? await SELF.fetch(`${RELAY}/v1/reports`, { method: "POST", body: form, headers: { "CF-Connecting-IP": nextAddress() } })
    : await report({ product: INBOX });
  expect(res.status).toBe(201);
  expect(router.calls).toEqual([]);
  return res.json();
}

function triager(push = true, login = "maintainer"): FetchRouter {
  return new FetchRouter()
    .json("repo", api(`/repos/${REPO}`), repoJson(push), -1)
    .json("user", api("/user"), { login }, -1);
}

function inbox(path: string, init: RequestInit & { token?: string | null } = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.token !== null) headers.set("Authorization", `token ${init.token ?? "triager-token"}`);
  if (init.body) headers.set("Content-Type", "application/json");
  return SELF.fetch(`${RELAY}/v1/inbox${path}`, { ...init, headers });
}
const act = (id: string, body: unknown) => inbox(`/${id}`, { method: "POST", body: JSON.stringify(body) });

describe("reports to an inbox product", () => {
  it("stores fixtures/report.json as one row and one R2 object with a matching sha256, with no GitHub call", async () => {
    const form = new FormData();
    form.set("product", INBOX);
    form.set("message", reportFixture.message);
    form.set("meta", JSON.stringify(reportFixture.meta));
    form.set("review", "1");
    form.set("pins", JSON.stringify(reportFixture.pins));
    form.set("image", new File([PNG], "screenshot.png", { type: "image/png" }));
    const router = noNetwork();
    const res = await SELF.fetch(`${RELAY}/v1/reports`, { method: "POST", body: form, headers: { "CF-Connecting-IP": nextAddress() } });
    expect(res.status).toBe(201);
    expect(router.calls).toEqual([]);
    const receipt = await res.json() as typeof receiptFixture.body;
    // The exact contract the native clients decode.
    expect(Object.keys(receipt).sort()).toEqual(Object.keys(receiptFixture.body).sort());
    expect(receipt).toMatchObject({ as: "inbox", screenshot: "stored", title: reportFixture.expect.title });
    expect(receipt.entry).toMatch(/^[0-9a-f-]{36}$/);
    expect(Number.isInteger(receipt.number) && receipt.number > 0).toBe(true);
    expect(receipt).not.toHaveProperty("issue");

    expect((await rowsFor(receipt.entry))?.n).toBe(1);
    const stored = (await row(receipt.entry))!;
    expect(stored).toMatchObject({ product: INBOX, seq: receipt.number, status: "new", message: reportFixture.message, sender: null });
    expect(JSON.parse(stored.pins)).toEqual(reportFixture.pins);
    expect(JSON.parse(stored.meta)).toMatchObject({ platform: "iOS", version: "1.4.0" });
    const [image, ...more] = await imagesOf(receipt.entry);
    expect(more).toEqual([]);
    expect(image).toMatchObject({ idx: 0, type: "image/png", key: `${INBOX}/${new Date().toISOString().slice(0, 10)}/${receipt.entry}-0.png` });
    const object = await env.CAPTURES.get(image.key!);
    expect(object).not.toBeNull();
    const bytes = await object!.arrayBuffer();
    expect(new Uint8Array(bytes)).toEqual(PNG);
    const sha = await hex(bytes);
    expect(image.sha256).toBe(sha);
    expect(Array.from(new Uint8Array(object!.checksums.sha256!), (b) => b.toString(16).padStart(2, "0")).join("")).toBe(sha);
    const events = await env.DB.prepare("SELECT kind FROM events WHERE entry_id = ?1").bind(receipt.entry).all<{ kind: string }>();
    expect(events.results.map((e) => e.kind)).toEqual(["created"]);
  });

  it("stores a report without a screenshot and no R2 object", async () => {
    const router = noNetwork();
    const res = await report({ product: INBOX, image: null });
    expect(res.status).toBe(201);
    expect(router.calls).toEqual([]);
    const receipt = await res.json() as { entry: string; screenshot: string };
    expect(receipt.screenshot).toBe("none");
    expect(await imagesOf(receipt.entry)).toEqual([]);
  });

  it("numbers entries per product in order", async () => {
    const a = await sendToInbox();
    const b = await sendToInbox();
    expect(b.number).toBe(a.number + 1);
  });

  it("still validates before storing", async () => {
    const router = noNetwork();
    expect((await report({ product: INBOX, origin: "https://evil.example" })).status).toBe(403);
    expect((await report({ product: INBOX, message: "" , image: null })).status).toBe(400);
    expect(router.calls).toEqual([]);
  });

  it("files directly when the signed-in sender can push", async () => {
    const router = new FetchRouter()
      .json("user", api("/user"), { login: "maintainer" })
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => Response.json({ url: ATTACHMENT_URL }, { status: 201 }))
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => Response.json({ html_url: `https://github.com/${REPO}/issues/5`, number: 5 }, { status: 201 }));
    const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM entries").first<{ n: number }>();
    const res = await report({ product: INBOX, token: "maintainer-token" });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ as: "sender", number: 5 });
    router.assertAllUsed();
    const after = await env.DB.prepare("SELECT COUNT(*) AS n FROM entries").first<{ n: number }>();
    expect(after?.n).toBe(before?.n);
  });

  it("keeps a signed-in sender without push in the inbox, with their login", async () => {
    const router = new FetchRouter()
      .json("user", api("/user"), { login: "visitor" })
      .json("repo", api(`/repos/${REPO}`), repoJson(false));
    const res = await report({ product: INBOX, token: "visitor-token" });
    expect(res.status).toBe(201);
    const receipt = await res.json() as { entry: string; as: string };
    expect(receipt.as).toBe("inbox");
    expect((await row(receipt.entry))?.sender).toBe("visitor");
    expect(router.calls.map((c) => c.url.pathname)).toEqual(["/user", `/repos/${REPO}`]);
  });

  it("keeps Send and assign on its GitHub path", async () => {
    new FetchRouter()
      .json("user", api("/user"), { login: "visitor" })
      .json("repo", api(`/repos/${REPO}`), repoJson(false));
    env.ORG_DEFAULTS = { arfct: { assignee: "triage-bot" } };
    const res = await report({ product: INBOX, token: "visitor-token", assign: true });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "assign_needs_write" });
  });
});

describe("github products", () => {
  it("are unchanged: menagerie files an issue and stores nothing", async () => {
    const router = new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => Response.json({ url: ATTACHMENT_URL }, { status: 201 }))
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => Response.json({ html_url: `https://github.com/${REPO}/issues/7`, number: 7 }, { status: 201 }));
    const before = await env.DB.prepare("SELECT COUNT(*) AS n FROM entries").first<{ n: number }>();
    const res = await report();
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ issue: `https://github.com/${REPO}/issues/7`, as: "relay" });
    router.assertAllUsed();
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM entries").first<{ n: number }>())?.n).toBe(before?.n);
  });

  it("resolve destination product, then owner default, then github", async () => {
    const settings = async (product: string) => (await (await SELF.fetch(`${RELAY}/v1/settings?product=${product}`)).json() as { destination: string }).destination;
    env.ORG_DEFAULTS = { arfct: {} };
    expect(await settings("menagerie")).toBe("github");
    expect(await settings(INBOX)).toBe("inbox");
    env.ORG_DEFAULTS = { arfct: { destination: "inbox" } };
    expect(await settings("menagerie")).toBe("inbox");
    env.PRODUCTS = { ...(env.PRODUCTS as Record<string, object>), menagerie: { repo: REPO, origins: [MENAGERIE], destination: "github" } } as typeof env.PRODUCTS;
    expect(await settings("menagerie")).toBe("github");
    env.PRODUCTS = { ...configuredProducts({ ...env, PRODUCTS: original.PRODUCTS } as Env), [INBOX]: { repo: REPO, origins: [MENAGERIE], destination: "inbox" } };
    env.ORG_DEFAULTS = original.ORG_DEFAULTS;
  });
});

describe("triage auth", () => {
  it("answers 401 without a token and makes no GitHub call", async () => {
    const { entry } = await sendToInbox();
    const router = noNetwork();
    for (const res of [
      await inbox(`?product=${INBOX}`, { token: null }),
      await inbox(`/${entry}`, { token: null }),
      await inbox(`/${entry}/image`, { token: null }),
      await inbox(`/${entry}`, { method: "POST", token: null, body: JSON.stringify({ action: "decline" }) }),
    ]) {
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: "no_token" });
    }
    expect(router.calls).toEqual([]);
    expect((await row(entry))?.status).toBe("new");
  });

  it("answers 403 to a token without push, on every call", async () => {
    const { entry } = await sendToInbox();
    triager(false);
    for (const res of [
      await inbox(`?product=${INBOX}`),
      await inbox(`/${entry}`),
      await inbox(`/${entry}/image`),
      await act(entry, { action: "decline" }),
    ]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: "no_push" });
    }
    expect((await row(entry))?.status).toBe("new");
  });

  it("answers 401 when GitHub refuses the token", async () => {
    new FetchRouter().on("repo", api(`/repos/${REPO}`), () => new Response("{}", { status: 401 }));
    expect((await inbox(`?product=${INBOX}`)).status).toBe(401);
  });
});

describe("triage", () => {
  it("lists, reads and serves the screenshot to a triager with push", async () => {
    const { entry, number } = await sendToInbox();
    triager();
    const list = await (await inbox(`?product=${INBOX}&status=new`)).json() as { entries: { id: string; number: number }[]; counts: Record<string, number> };
    expect(list.entries.find((e) => e.id === entry)?.number).toBe(number);
    expect(list.counts.new).toBeGreaterThan(0);
    const one = await (await inbox(`/${entry}`)).json() as { entry: { id: string; hasImage: boolean } };
    expect(one.entry).toMatchObject({ id: entry, hasImage: true });
    const image = await inbox(`/${entry}/image`);
    expect(image.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(PNG);
  });

  it("accepts into one issue with the triager's token, and a retry finds the marker and files none", async () => {
    const { entry } = await sendToInbox();
    const marker = inboxMarker(entry);
    let created: Call | undefined;
    const router = triager()
      .json("existing", apiCall("GET", `/repos/${REPO}/issues`), [])
      .on("upload", uploads, () => Response.json({ url: ATTACHMENT_URL }, { status: 201 }))
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), (call) => {
        created = call;
        return Response.json({ html_url: `https://github.com/${REPO}/issues/31`, number: 31 }, { status: 201 });
      });
    const res = await act(entry, { action: "accept" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ entry: { status: "accepted", issue_number: 31, decided_by: "maintainer" } });
    router.assertAllUsed();
    expect(created!.headers.get("Authorization")).toBe("token triager-token");
    const issue = JSON.parse(created!.body!) as { title: string; body: string; labels: string[] };
    expect(issue.body.split("\n")).toContain(marker);
    expect(issue.body).toContain("From an anonymous sender");
    expect(issue.body).toContain(`![Screenshot](${ATTACHMENT_URL})`);
    expect(issue.labels).toEqual(["feedback"]);

    // A second accept on an accepted entry calls GitHub only for the push check.
    const again = triager();
    expect((await act(entry, { action: "accept" })).status).toBe(200);
    expect(again.calls.some((c) => c.method === "POST")).toBe(false);

    // A crash after GitHub filed the issue leaves the row new; the retry finds the marker.
    await env.DB.prepare("UPDATE entries SET status = 'new', issue_url = NULL, issue_number = NULL WHERE id = ?1").bind(entry).run();
    const retry = triager().json("existing", apiCall("GET", `/repos/${REPO}/issues`), [
      { number: 30, html_url: `https://github.com/${REPO}/issues/30`, body: "unrelated" },
      { number: 31, html_url: `https://github.com/${REPO}/issues/31`, body: `report\n${marker}` },
    ]);
    const res2 = await act(entry, { action: "accept" });
    expect(await res2.json()).toMatchObject({ entry: { status: "accepted", issue_number: 31 } });
    expect(retry.calls.filter((c) => c.method === "POST")).toEqual([]);
    expect(retry.calls.some((c) => c.url.hostname === "uploads.github.com")).toBe(false);
  });

  it("defuses @mentions in an accepted report", async () => {
    const form = new FormData();
    form.set("product", INBOX);
    form.set("message", "Ping @someone please");
    const { entry } = await sendToInbox(form);
    let body = "";
    triager()
      .json("existing", apiCall("GET", `/repos/${REPO}/issues`), [])
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), (call) => {
        body = JSON.parse(call.body!).body;
        return Response.json({ html_url: `https://github.com/${REPO}/issues/40`, number: 40 }, { status: 201 });
      });
    expect((await act(entry, { action: "accept" })).status).toBe(200);
    expect(body).not.toContain("Ping @someone");
  });

  it("adds an entry to an existing issue as one comment, and a retry posts none", async () => {
    const { entry } = await sendToInbox();
    const marker = inboxMarker(entry);
    const issue = { number: 12, html_url: `https://github.com/${REPO}/issues/12` };
    const comments: { body: string }[] = [];
    const router = triager()
      .json("issue", apiCall("GET", `/repos/${REPO}/issues/12`), issue, -1)
      .on("comments", apiCall("GET", `/repos/${REPO}/issues/12/comments`), () => Response.json(comments), -1)
      .on("upload", uploads, () => Response.json({ url: ATTACHMENT_URL }, { status: 201 }))
      .on("comment", apiCall("POST", `/repos/${REPO}/issues/12/comments`), (call) => {
        comments.push({ body: JSON.parse(call.body!).body });
        return Response.json({ id: 1 }, { status: 201 });
      });
    const res = await act(entry, { action: "accept_into", issue: 12 });
    expect(await res.json()).toMatchObject({ entry: { status: "accepted", issue_number: 12 } });
    router.assertAllUsed();
    expect(comments).toHaveLength(1);
    expect(comments[0].body.split("\n")).toContain(marker);
    await env.DB.prepare("UPDATE entries SET status = 'new' WHERE id = ?1").bind(entry).run();
    expect((await act(entry, { action: "accept_into", issue: "#12" })).status).toBe(200);
    expect(comments).toHaveLength(1);
  });

  it("declines with a note, reopens, and marks a duplicate", async () => {
    const first = await sendToInbox();
    const { entry } = await sendToInbox();
    triager();
    const declined = await (await act(entry, { action: "decline", note: "Works as intended" })).json() as { entry: Record<string, unknown> };
    expect(declined.entry).toMatchObject({ status: "declined", note: "Works as intended", decided_by: "maintainer" });
    const reopened = await (await act(entry, { action: "reopen" })).json() as { entry: Record<string, unknown> };
    expect(reopened.entry).toMatchObject({ status: "new", note: null, decided_by: null });
    const dup = await (await act(entry, { action: "duplicate", of: first.number })).json() as { entry: Record<string, unknown> };
    expect(dup.entry).toMatchObject({ status: "duplicate", duplicate_of: first.entry });
    expect((await act(entry, { action: "duplicate", of: entry })).status).toBe(400);
    expect((await act(entry, { action: "accept" })).status).toBe(409);
    const events = await env.DB.prepare("SELECT kind FROM events WHERE entry_id = ?1 ORDER BY id").bind(entry).all<{ kind: string }>();
    expect(events.results.map((e) => e.kind)).toEqual(["created", "declined", "reopened", "duplicate"]);
  });

  it("rejects an unknown action and an unknown entry", async () => {
    const { entry } = await sendToInbox();
    triager();
    expect((await act(entry, { action: "delete" })).status).toBe(400);
    expect((await inbox(`/${crypto.randomUUID()}`)).status).toBe(404);
  });
});

describe("sweep", () => {
  const DAY = 86_400_000;
  // Now, so rows the other tests stored today stay out of the 30 and 180 day windows.
  const now = new Date();
  const ago = (days: number) => new Date(now.getTime() - days * DAY).toISOString();

  async function seed(name: string, status: string, created: string, decided: string | null) {
    const id = crypto.randomUUID();
    const key = `sweep/${name}/${id}.png`;
    await env.CAPTURES.put(key, PNG);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO entries (id, product, seq, created_at, status, message, decided_at) VALUES (?1, 'sweep', ?2, ?3, ?4, ?5, ?6)")
        .bind(id, Math.floor(Math.random() * 1e9), created, status, name, decided),
      env.DB.prepare("INSERT INTO entry_images (entry_id, idx, key, type, sha256) VALUES (?1, 0, ?2, 'image/png', ?3)").bind(id, key, "0".repeat(64)),
    ]);
    return { id, key };
  }

  it("deletes exactly the expected R2 keys on backdated rows and expires old new entries", async () => {
    const oldDeclined = await seed("old-declined", "declined", ago(60), ago(31));
    const oldDuplicate = await seed("old-duplicate", "duplicate", ago(60), ago(45));
    const oldAccepted = await seed("old-accepted", "accepted", ago(60), ago(31));
    const recentDeclined = await seed("recent-declined", "declined", ago(60), ago(29));
    const recentAccepted = await seed("recent-accepted", "accepted", ago(40), ago(2));
    const newRecent = await seed("new-recent", "new", ago(179), null);
    const newExpired = await seed("new-expired", "new", ago(181), null);

    const result = await sweep(env, now);
    expect(result.deleted.sort()).toEqual([oldDeclined.key, oldDuplicate.key, oldAccepted.key].sort());
    expect(result.expired).toBeGreaterThanOrEqual(1);
    for (const gone of [oldDeclined, oldDuplicate, oldAccepted]) {
      expect(await env.CAPTURES.head(gone.key)).toBeNull();
      expect((await imagesOf(gone.id))[0].key).toBeNull();
    }
    for (const kept of [recentDeclined, recentAccepted, newRecent, newExpired]) {
      expect(await env.CAPTURES.head(kept.key)).not.toBeNull();
    }
    expect(await row(newExpired.id)).toMatchObject({ status: "declined", note: "expired", decided_by: "relay" });
    expect((await row(newRecent.id))?.status).toBe("new");

    // The expired entry's screenshot goes 30 days after that decision.
    const later = await sweep(env, new Date(now.getTime() + 31 * DAY));
    expect(later.deleted).toContain(newExpired.key);
    expect(later.deleted).not.toContain(newRecent.key);
  });
});

describe("reports with several screenshots", () => {
  const assetUrl = (index: number) => `https://github.com/user-attachments/assets/6b24db4f-f644-429f-9485-ed273e9e3af${index}`;

  it("stores fixtures/report-multi.json with three R2 objects, files one issue with three images, and sweeps them all", async () => {
    const { entry } = await sendToInbox(multiForm(INBOX));
    const day = new Date().toISOString().slice(0, 10);
    const images = await imagesOf(entry);
    expect(images.map((i) => i.key)).toEqual([0, 1, 2].map((i) => `${INBOX}/${day}/${entry}-${i}.png`));
    for (const [index, image] of images.entries()) {
      const object = await env.CAPTURES.get(image.key!);
      expect(new Uint8Array(await object!.arrayBuffer())).toEqual(shot(index));
      expect(image.sha256).toBe(await hex(shot(index).slice().buffer));
    }

    triager();
    const one = await (await inbox(`/${entry}`)).json() as { entry: { hasImage: boolean; images: unknown[]; meta: Record<string, unknown> } };
    expect(one.entry.hasImage).toBe(true);
    expect(one.entry.images).toEqual(multiFixture.shots.map((s, index) => ({ index, type: "image/png", sha256: images[index].sha256, stored: true, ...s })));
    expect(one.entry.meta).not.toHaveProperty("shots");
    const list = await (await inbox(`?product=${INBOX}&status=new`)).json() as { entries: { id: string; screenshots: number }[] };
    expect(list.entries.find((e) => e.id === entry)?.screenshots).toBe(3);
    for (const index of [0, 1, 2]) {
      expect(new Uint8Array(await (await inbox(`/${entry}/image?index=${index}`)).arrayBuffer())).toEqual(shot(index));
    }
    expect((await inbox(`/${entry}/image?index=3`)).status).toBe(404);

    let upload = 0;
    let created: Call | undefined;
    const router = triager()
      .json("existing", apiCall("GET", `/repos/${REPO}/issues`), [])
      .on("upload", uploads, () => Response.json({ url: assetUrl(upload++) }, { status: 201 }), 3)
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), (call) => {
        created = call;
        return Response.json({ html_url: `https://github.com/${REPO}/issues/50`, number: 50 }, { status: 201 });
      })
      .json("links", apiCall("POST", `/repos/${REPO}/issues/50/comments`), { id: 1 });
    expect(await (await act(entry, { action: "accept" })).json()).toMatchObject({ entry: { status: "accepted", issue_number: 50 } });
    router.assertAllUsed();
    expect(router.calls.filter((c) => c.method === "POST" && c.url.pathname === `/repos/${REPO}/issues`)).toHaveLength(1);
    const { body } = JSON.parse(created!.body!) as { body: string };
    for (const line of multiFixture.expect.lines) expect(body.split("\n")).toContain(line);
    for (const index of [0, 1, 2]) expect(body).toContain(`![Screenshot ${index + 1}](${assetUrl(index)})`);
    const accepted = await env.DB.prepare("SELECT detail FROM events WHERE entry_id = ?1 AND kind = 'accepted'").bind(entry).first<{ detail: string }>();
    expect(JSON.parse(accepted!.detail)).toMatchObject({ upload: ["attachment", "attachment", "attachment"] });

    // 31 days after acceptance every object goes, and one event lists the indexes.
    const result = await sweep(env, new Date(Date.now() + 31 * 86_400_000));
    expect(result.deleted).toEqual(expect.arrayContaining(images.map((i) => i.key)));
    for (const image of images) expect(await env.CAPTURES.head(image.key!)).toBeNull();
    expect((await env.CAPTURES.list({ prefix: `${INBOX}/${day}/${entry}` })).objects).toHaveLength(0);
    expect((await imagesOf(entry)).map((i) => i.key)).toEqual([null, null, null]);
    const deleted = await env.DB.prepare("SELECT detail FROM events WHERE entry_id = ?1 AND kind = 'image_deleted'").bind(entry).all<{ detail: string }>();
    expect(deleted.results.map((e) => JSON.parse(e.detail).indexes)).toEqual([[0, 1, 2]]);
  });

  it("accepts into an existing issue with every screenshot", async () => {
    const { entry } = await sendToInbox(multiForm(INBOX));
    let upload = 0;
    const comments: string[] = [];
    triager()
      .json("issue", apiCall("GET", `/repos/${REPO}/issues/13`), { number: 13, html_url: `https://github.com/${REPO}/issues/13` })
      .json("comments", apiCall("GET", `/repos/${REPO}/issues/13/comments`), [])
      .on("upload", uploads, () => Response.json({ url: assetUrl(upload++) }, { status: 201 }), 3)
      .on("comment", apiCall("POST", `/repos/${REPO}/issues/13/comments`), (call) => {
        comments.push(JSON.parse(call.body!).body);
        return Response.json({ id: 1 }, { status: 201 });
      });
    expect((await act(entry, { action: "accept_into", issue: 13 })).status).toBe(200);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain("### Screenshot 3 of 3");
    for (const index of [0, 1, 2]) expect(comments[0]).toContain(`![Screenshot ${index + 1}](${assetUrl(index)})`);
  });

  it("serves an entry stored before migration 0002 at index 0", async () => {
    const id = crypto.randomUUID();
    const key = `${INBOX}/2026-12-01/${id}.png`;
    await env.CAPTURES.put(key, PNG);
    await env.DB.prepare("INSERT INTO entries (id, product, seq, created_at, status, message, image_key, image_type, image_sha256) VALUES (?1, ?2, ?3, ?4, 'new', 'Old', ?5, 'image/png', ?6)")
      .bind(id, INBOX, 900_000 + Math.floor(Math.random() * 1e5), new Date().toISOString(), key, await hex(PNG.slice().buffer)).run();
    // The backfill in 0002, run again over the row 0001 stored.
    const migration = (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS.find((m) => m.name.startsWith("0002"))!;
    const backfill = migration.queries.find((q) => q.trim().startsWith("INSERT INTO entry_images"))!;
    await env.DB.prepare(backfill.replace(/;\s*$/, "") + " AND id = ?1").bind(id).run();
    expect(await imagesOf(id)).toEqual([{ idx: 0, key, type: "image/png", sha256: await hex(PNG.slice().buffer) }]);
    triager();
    for (const suffix of ["", "?index=0"]) {
      const res = await inbox(`/${id}/image${suffix}`);
      expect(res.status).toBe(200);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    }
    expect(await (await inbox(`/${id}`)).json()).toMatchObject({ entry: { hasImage: true, images: [{ index: 0, stored: true }] } });
  });
});

describe("INBOX_WEBHOOK", () => {
  it("posts product, number and title, never the message", async () => {
    env.INBOX_WEBHOOK = JSON.stringify({ arfct: "https://discord.com/api/webhooks/1/abc" });
    const router = new FetchRouter().on("hook", (url) => url.hostname === "discord.com", () => new Response(null, { status: 204 }));
    const form = new FormData();
    form.set("product", INBOX);
    form.set("message", "Short title\nThe private details of the report.");
    const res = await SELF.fetch(`${RELAY}/v1/reports`, { method: "POST", body: form, headers: { "CF-Connecting-IP": nextAddress() } });
    expect(res.status).toBe(201);
    const { number } = await res.json() as { number: number };
    router.assertAllUsed();
    const payload = JSON.parse(router.calls[0].body!) as { content: string };
    expect(payload.content).toContain(INBOX);
    expect(payload.content).toContain(`#${number}`);
    expect(payload.content).toContain("Short title");
    expect(router.calls[0].body).not.toContain("private details");
    env.INBOX_WEBHOOK = original.INBOX_WEBHOOK;
  });

  it("uses Slack's shape for other hosts and escapes its markup", () => {
    const payload = webhookPayload("https://hooks.slack.com/services/T/B/x", INBOX, 3, "<!channel> broke");
    expect(payload).toEqual({ text: `New report in the ${INBOX} inbox: #3 &lt;!channel&gt; broke` });
    expect(Object.keys(webhookPayload("https://discord.com/api/webhooks/1/x", INBOX, 3, "t"))).toEqual(["content", "allowed_mentions"]);
  });

  it("does not fail the report when the webhook fails", async () => {
    env.INBOX_WEBHOOK = JSON.stringify({ arfct: "https://discord.com/api/webhooks/1/abc" });
    new FetchRouter().on("hook", (url) => url.hostname === "discord.com", () => { throw new Error("down"); });
    expect((await report({ product: INBOX })).status).toBe(201);
    env.INBOX_WEBHOOK = original.INBOX_WEBHOOK;
  });
});
