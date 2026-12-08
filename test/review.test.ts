import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { FetchRouter } from "./fetch-router";
import { api, apiCall, issueBody, nextAddress, PNG, REPO, repoJson, tokenOf, uploads } from "./helpers";
import { parsePoints, reviewBody, sha256Hex, type ImageRef } from "../src/review";

const host = "https://review.example.org";
const issue = `/repos/${REPO}/issues/42`;
const sha = "a".repeat(40);
const path = "feedback/2026-11-21/6b24db4f-f644-429f-9485-ed273e9e3af4.png";
const point = { x: .25, y: .7, text: "Spacing?" };
const asset = "https://github.com/user-attachments/assets/6b24db4f-f644-429f-9485-ed273e9e3af4";
const signed = "https://github-production-user-asset-6210df.s3.amazonaws.com/42/6b24db4f.png?X-Amz-Signature=abc";
const description = (image: ImageRef | null = { path, sha }) => reviewBody({ images: image ? [image] : [], message: "Settings", pins: [point] }, "menagerie", host);
/** An issue body as the relay wrote it before reports had several screenshots: one `image`, flattened into the record. */
function legacyDescription(record: Record<string, unknown>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(record));
  return `Review at \`${host}/review?product=menagerie&issue=NUMBER\` using this issue's number.\n\n<!-- feedback-review:v1 ${btoa(String.fromCharCode(...bytes))} -->`;
}
/** The review record a test issue body carries in its last line. */
function recordIn(body: string): Record<string, unknown> {
  const encoded = /<!-- feedback-review:v1 ([A-Za-z0-9+/=]+) -->$/.exec(body.trimEnd())![1];
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0))));
}
const record = (body = description()) => ({ body, html_url: `https://github.com/${REPO}/issues/42` });

function request(suffix = "", event?: unknown, token = "viewer") {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (token) headers.set("Authorization", `token ${token}`);
  return SELF.fetch(`${host}/v1/review${suffix}?product=menagerie&issue=42`, {
    method: event ? "POST" : "GET", headers, body: event ? JSON.stringify(event) : undefined,
  });
}

function report(message = "Settings", pins: unknown[] = [point]) {
  const data = new FormData();
  data.set("product", "menagerie");
  data.set("message", message);
  data.set("review", "1");
  data.set("image", new File([PNG], "screen.png", { type: "image/png" }));
  data.set("pins", JSON.stringify(pins));
  return SELF.fetch(`${host}/v1/reports`, { method: "POST", headers: { "CF-Connecting-IP": nextAddress() }, body: data });
}

it("files a new review with an attachment screenshot and hosted/local links, without a Contents write", async () => {
  const router = new FetchRouter()
    .json("repo", api(`/repos/${REPO}`), repoJson(true))
    .on("upload", uploads, () => Response.json({ url: asset }, { status: 201 }))
    .json("label", apiCall("POST", `/repos/${REPO}/labels`), {})
    .json("issue", apiCall("POST", `/repos/${REPO}/issues`), { number: 42, html_url: record().html_url })
    .json("links", apiCall("POST", issue + "/comments"), { id: 1 });
  const result = await report();
  expect(result.status).toBe(201);
  expect(await result.json()).toMatchObject({ review: host + "/review?product=menagerie&issue=42", reviewLinked: true, screenshot: "attachment" });
  const { body } = issueBody(router);
  expect(body).toContain(`![Screenshot](${asset})`);
  expect(body).toContain("Spacing?");
  expect(recordIn(body)).toEqual({ images: [{ url: asset, sha256: await sha256Hex(PNG.slice().buffer) }], message: "Settings", pins: [point] });
  expect(router.calls.some(c => c.method === "PUT" || c.url.pathname.includes("/contents/") || c.url.pathname.includes("/git/"))).toBe(false);
  expect(router.calls.at(-1)!.body).toContain("http://127.0.0.1:5184/review?product=menagerie&issue=42&cli=1");
  router.assertAllUsed();
});

describe("parsePoints", () => {
  it("accepts points and regions inside the screenshot, and old point-only records", () => {
    expect(parsePoints([point])).toEqual([point]);
    const region = { x: .1, y: .2, w: .5, h: .8, text: " Card " };
    expect(parsePoints([point, region])).toEqual([point, { ...region, text: "Card" }]);
    expect(parsePoints([{ x: .3, y: .1, w: .7, h: .9, text: "Edge to edge" }])).toHaveLength(1);
    expect(parsePoints([])).toEqual([]);
  });

  it("rejects regions outside the screenshot, empty or half-sized regions, and too much text", () => {
    for (const bad of [
      { x: .6, y: .1, w: .5, h: .1 }, { x: .1, y: .6, w: .1, h: .5 }, { x: .1, y: .1, w: 0, h: .1 },
      { x: .1, y: .1, w: .1, h: -.1 }, { x: .1, y: .1, w: .1 }, { x: .1, y: .1, h: .1 }, { x: 1.1, y: .1 },
      { x: .1, y: .1, w: "0.1", h: .1 },
    ]) expect(parsePoints([{ ...bad, text: "Bad" }])).toBeNull();
    expect(parsePoints([{ x: .1, y: .1, text: "  " }])).toBeNull();
    expect(parsePoints(Array(21).fill(point))).toBeNull();
    expect(parsePoints(Array(20).fill(point))).toHaveLength(20);
    expect(parsePoints([{ ...point, text: "x".repeat(2000) }, { ...point, text: "x".repeat(1001) }])).toBeNull();
  });
});

it("opens records written before reports had several screenshots", async () => {
  const hash = await sha256Hex(PNG.slice().buffer);
  const router = new FetchRouter()
    .json("attachment record", api(issue), record(legacyDescription({ url: asset, sha256: hash, message: "Settings", pins: [point] })))
    .json("comments", api(issue + "/comments"), [], 2)
    .json("text-only record", api(issue), record(legacyDescription({ path: null, sha: null, message: "Settings", pins: [point] })));
  expect(await (await request()).json()).toMatchObject({ hasImage: true, images: [true], pins: [{ id: "p1", ...point }] });
  expect(await (await request()).json()).toMatchObject({ hasImage: false, images: [], pins: [{ id: "p1", ...point }] });
  router.assertAllUsed();
});

describe("with webReview off", () => {
  afterEach(() => { (env as { ORG_DEFAULTS?: unknown }).ORG_DEFAULTS = {}; });

  it("files the comments and screenshot on GitHub with no viewer record or link comment", async () => {
    (env as { ORG_DEFAULTS?: unknown }).ORG_DEFAULTS = { arfct: { webReview: false } };
    const router = new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => Response.json({ url: asset }, { status: 201 }))
      .json("label", apiCall("POST", `/repos/${REPO}/labels`), {})
      .json("issue", apiCall("POST", `/repos/${REPO}/issues`), { number: 42, html_url: record().html_url });
    const result = await report();
    expect(result.status).toBe(201);
    const receipt = await result.json() as Record<string, unknown>;
    expect(receipt).toMatchObject({ number: 42, screenshot: "attachment" });
    expect(receipt).not.toHaveProperty("review");
    const { body } = issueBody(router);
    expect(body).toContain("1. **p1** (25%, 70%): Spacing?");
    expect(body).toContain(`![Screenshot](${asset})`);
    expect(body).not.toContain("feedback-review:v1");
    expect(body).not.toContain("/review");
    expect(router.calls.some(c => c.url.pathname.endsWith("/comments"))).toBe(false);
    router.assertAllUsed();
  });

  it("closes the viewer for the product", async () => {
    (env as { ORG_DEFAULTS?: unknown }).ORG_DEFAULTS = { arfct: { webReview: false } };
    new FetchRouter();
    const res = await request();
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "web_review_off" });
  });
});

describe("one issue per review", () => {
  const filed = () => new FetchRouter()
    .json("repo", api(`/repos/${REPO}`), repoJson(true))
    .on("upload", uploads, () => Response.json({ url: asset }, { status: 201 }))
    .json("label", apiCall("POST", `/repos/${REPO}/labels`), {})
    .json("issue", apiCall("POST", `/repos/${REPO}/issues`), { number: 42, html_url: record().html_url })
    .json("links", apiCall("POST", issue + "/comments"), { id: 1 });
  const region = { x: .1, y: .2, w: .3, h: .4, text: "This card is cramped" };

  it("files the general message, every numbered point and region, and the screenshot in a single issue", async () => {
    const router = filed();
    expect((await report("Whole screen feels slow", [point, region])).status).toBe(201);
    expect(router.calls.filter(c => c.method === "POST" && c.url.pathname === `/repos/${REPO}/issues`)).toHaveLength(1);
    const { title, body } = issueBody(router);
    expect(title).toBe("Whole screen feels slow");
    expect(body).toContain("1. **p1** (25%, 70%): Spacing?");
    expect(body).toContain("2. **p2** (region 10%, 20%, 30% × 40%): This card is cramped");
    expect(body.indexOf("Whole screen feels slow")).toBeLessThan(body.indexOf("**p1**"));
    expect(body).toContain(`![Screenshot](${asset})`);
    expect(recordIn(body)).toMatchObject({ message: "Whole screen feels slow", pins: [point, region] });
  });

  it("accepts comments without a general message and titles the issue from the first comment", async () => {
    const router = filed();
    expect((await report("  ", [region, point])).status).toBe(201);
    const { title, body } = issueBody(router);
    expect(title).toBe("This card is cramped");
    expect(body.startsWith("1. **p1** (region")).toBe(true);
    expect(recordIn(body)).toMatchObject({ message: "", pins: [region, point] });
  });

  it("reads a comments-only record back with its regions", async () => {
    const body = reviewBody({ images: [{ path, sha }], message: "", pins: [region] }, "menagerie", host);
    const router = new FetchRouter().json("issue", api(issue), record(body)).json("comments", api(issue + "/comments"), []);
    expect(await (await request()).json()).toMatchObject({ message: "", pins: [{ id: "p1", ...region }] });
    router.assertAllUsed();
  });

  it("still needs a message or at least one comment", async () => {
    expect((await report("", [])).status).toBe(400);
    expect((await report("x".repeat(5001), [point])).status).toBe(400);
    expect((await report("", [{ x: .9, y: .1, w: .2, h: .1, text: "Off the edge" }])).status).toBe(400);
  });
});

it("commits the review screenshot to the assets branch when the attachment store fails", async () => {
  const router = new FetchRouter()
    .json("repo", api(`/repos/${REPO}`), repoJson(true))
    .on("upload", uploads, () => new Response(null, { status: 404 }))
    .json("branch", api(`/repos/${REPO}/git/ref/heads/feedback-assets`), {})
    .json("image", (url, call) => call.method === "PUT" && url.pathname.startsWith(`/repos/${REPO}/contents/feedback/`), { commit: { sha } })
    .json("label", apiCall("POST", `/repos/${REPO}/labels`), {})
    .json("issue", apiCall("POST", `/repos/${REPO}/issues`), { number: 42, html_url: record().html_url })
    .json("links", apiCall("POST", issue + "/comments"), { id: 1 });
  const result = await report();
  expect(await result.json()).toMatchObject({ screenshot: "branch", reviewLinked: true });
  const { body } = issueBody(router);
  expect(body).toContain(`/blob/${sha}/feedback/`);
  const saved = recordIn(body) as { images: { path: string; sha: string }[] };
  expect(saved).toMatchObject({ images: [{ sha }], message: "Settings", pins: [point] });
  expect(saved.images[0].path).toMatch(/^feedback\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.png$/);
  expect(saved).not.toHaveProperty("url");
  router.assertAllUsed();
});

it("still files the issue with a note when GitHub cannot store the screenshot", async () => {
  const router = new FetchRouter()
    .json("repo", api(`/repos/${REPO}`), repoJson(true))
    .on("upload", uploads, () => new Response(null, { status: 500 }))
    .on("branch unavailable", api(`/repos/${REPO}/git/ref/heads/feedback-assets`), () => new Response(null, { status: 403 }))
    .json("label", apiCall("POST", `/repos/${REPO}/labels`), {})
    .json("issue", apiCall("POST", `/repos/${REPO}/issues`), { number: 43, html_url: `https://github.com/${REPO}/issues/43` })
    .json("links", apiCall("POST", `/repos/${REPO}/issues/43/comments`), { id: 1 });
  const result = await report();
  expect(result.status).toBe(201);
  expect(await result.json()).toMatchObject({ number: 43, as: "relay", screenshot: "missing" });
  const { body } = issueBody(router);
  expect(body).toContain("_The screenshot couldn't be stored._");
  // The points remain as threads without a screenshot.
  expect(recordIn(body)).toEqual({ images: [null], message: "Settings", pins: [point] });
  router.assertAllUsed();
});

it("answers 502 when GitHub refuses the review issue", async () => {
  new FetchRouter()
    .json("repo", api(`/repos/${REPO}`), repoJson(true))
    .on("upload", uploads, () => Response.json({ url: asset }, { status: 201 }))
    .json("label", apiCall("POST", `/repos/${REPO}/labels`), {})
    .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => new Response(null, { status: 403 }));
  const result = await report();
  expect(result.status).toBe(502);
  expect(await result.json()).toMatchObject({ error: "github_failed" });
});

it("reads the immutable screenshot with only the reviewer's token", async () => {
  const router = new FetchRouter().json("issue", api(issue), record())
    .on("image", (url, call) => api(`/repos/${REPO}/contents/${path}`)(url) && url.searchParams.get("ref") === sha &&
      call.headers.get("Accept") === "application/vnd.github.raw+json", () => new Response(PNG));
  const result = await request("/image");
  expect(result.status).toBe(200);
  expect(result.headers.get("Cache-Control")).toContain("no-store");
  expect(new Uint8Array(await result.arrayBuffer())).toEqual(PNG);
  expect(router.calls.map(tokenOf)).toEqual(["token viewer", "token viewer"]);
});

describe("attachment screenshots", () => {
  const attached = async (bytes: Uint8Array = PNG) => record(description({ url: asset, sha256: await sha256Hex(bytes.slice().buffer) }));
  const githubAsset = (url: URL) => url.href === asset;
  const signedHost = (url: URL) => url.hostname === new URL(signed).hostname;

  it("follows GitHub's redirect without the viewer's token and checks the bytes", async () => {
    const router = new FetchRouter().json("issue", api(issue), await attached())
      .on("asset", githubAsset, () => new Response(null, { status: 302, headers: { Location: signed } }))
      .on("signed", signedHost, () => new Response(PNG, { headers: { "Content-Type": "application/octet-stream" } }));
    const result = await request("/image");
    expect(result.status).toBe(200);
    expect(result.headers.get("Content-Type")).toBe("image/png");
    expect(result.headers.get("Cache-Control")).toContain("no-store");
    expect(new Uint8Array(await result.arrayBuffer())).toEqual(PNG);
    expect(router.calls.map(tokenOf)).toEqual(["token viewer", "token viewer", null]);
    expect(router.calls[2].url.href).toBe(signed);
    router.assertAllUsed();
  });

  it("refuses a redirect to any host other than GitHub's signed asset hosts", async () => {
    for (const location of ["https://evil.example/x.png", "http://github-production-user-asset-6210df.s3.amazonaws.com/x", "https://github-production-user-asset-6210df.s3.amazonaws.com.evil.example/x", "https://other-bucket.s3.amazonaws.com/x"]) {
      const router = new FetchRouter().json("issue", api(issue), await attached())
        .on("asset", githubAsset, () => new Response(null, { status: 302, headers: { Location: location } }));
      const result = await request("/image");
      expect(result.status).toBe(502);
      expect(await result.json()).toMatchObject({ error: "bad_image_redirect" });
      expect(router.calls).toHaveLength(2);
    }
  });

  it("refuses a record naming a URL outside GitHub's attachment store", async () => {
    const router = new FetchRouter()
      .json("issue", api(issue), record(description({ url: "https://evil.example/user-attachments/assets/6b24db4f-f644-429f-9485-ed273e9e3af4", sha256: "0".repeat(64) })));
    expect((await request("/image")).status).toBe(404);
    expect(router.calls.map(c => c.url.hostname)).toEqual(["api.github.com"]);
  });

  it("fails closed when the bytes don't match the recorded hash", async () => {
    const other = new Uint8Array([...PNG, 1]);
    new FetchRouter().json("issue", api(issue), await attached(other))
      .on("asset", githubAsset, () => new Response(null, { status: 302, headers: { Location: signed } }))
      .on("signed", signedHost, () => new Response(PNG));
    const result = await request("/image");
    expect(result.status).toBe(502);
    expect(await result.json()).toMatchObject({ error: "image_mismatch" });
  });

  it("passes GitHub's refusal through when the viewer can't read the attachment", async () => {
    new FetchRouter().json("issue", api(issue), await attached())
      .on("asset", githubAsset, () => new Response(null, { status: 404 }));
    expect((await request("/image")).status).toBe(404);
  });
});

it("respects GitHub visibility, leaves old issues alone and rejects unrelated asset paths", async () => {
  expect((await request("/image", undefined, "")).status).toBe(401);
  const router = new FetchRouter()
    .on("inaccessible", api(issue), () => new Response(null, { status: 404 }))
    .json("classic", api(issue), record("Feedback with an ordinary attachment"))
    .json("corrupt marker", api(issue), record(description({ path: "../other.png", sha })));
  expect((await request()).status).toBe(404);
  expect((await request()).status).toBe(404);
  expect((await request("/image")).status).toBe(404);
  expect(router.calls.map(tokenOf)).toEqual(Array(3).fill("token viewer"));
});

it("reconstructs points, replies, status and GitHub comments across pages", async () => {
  const thread = [{ id: 1, body: "Is it fixed?", user: { login: "owner" } }];
  const router = new FetchRouter()
    .json("issue", api(issue), record(), -1)
    .on("page 1", (url, c) => apiCall("GET", issue + "/comments")(url, c) && url.searchParams.get("page") === "1", () =>
      Response.json(thread.slice(0, 1), { headers: { Link: '<https://api.github.com/page2>; rel="next"' } }), -1)
    .on("page 2", (url, c) => apiCall("GET", issue + "/comments")(url, c) && url.searchParams.get("page") === "2", () =>
      Response.json(thread.slice(1)), -1)
    .on("record event", apiCall("POST", issue + "/comments"), call => {
      const id = thread.length + 1;
      thread.push({ id, body: JSON.parse(call.body!).body, user: { login: "reviewer" } });
      return Response.json({ id }, { status: 201 });
    }, -1);
  expect(await (await request("/events", { kind: "pin", x: .1, y: .4, text: "Tap here" })).json()).toEqual({ id: "c2" });
  expect((await request("/events", { kind: "reply", pin: "c2", text: "Fixed" })).status).toBe(201);
  expect((await request("/events", { kind: "resolve", pin: "c2" })).status).toBe(201);
  expect((await request("/events", { kind: "resolve", pin: "p1" })).status).toBe(201);
  expect((await request("/events", { kind: "reopen", pin: "p1" })).status).toBe(201);
  thread.push({ id: 7, body: "@pin p1\nThanks!", user: { login: "owner" } });
  expect(await (await request()).json()).toMatchObject({
    issue: record().html_url,
    message: "Settings",
    pins: [
      { id: "p1", resolved: false, replies: [{ text: "Thanks!", author: "owner" }] },
      { id: "c2", x: .1, y: .4, resolved: true, replies: [{ text: "Fixed", author: "reviewer" }] },
    ],
    comments: [{ text: "Is it fixed?", author: "owner" }],
  });
  expect((await request("/events", { kind: "reply", pin: "c9", text: "Hi" })).status).toBe(404);
  expect((await request("/events", { kind: "pin", x: -2, y: 0, text: "Hi" })).status).toBe(400);
  expect(router.calls.every(c => tokenOf(c) === "token viewer")).toBe(true);
});

it("uses the actual relay for OAuth and permits the product's review page", async () => {
  const link = (back: string) => SELF.fetch(`${host}/v1/auth/start?product=menagerie&return=${encodeURIComponent(back)}`, { redirect: "manual" });
  const result = await link(host + "/review?product=menagerie&issue=42");
  expect(result.status).toBe(302);
  expect(new URL(result.headers.get("Location")!).searchParams.get("redirect_uri")).toBe(host + "/auth/callback");
  expect((await link(host + "/wrong")).status).toBe(400);
  expect((await link(host + "/review?product=other")).status).toBe(400);
});

it("stops before posting when product routing has changed since promotion", async () => {
  const router = new FetchRouter().json("different issue", api(issue), record());
  const url = new URL(host + "/v1/review/events?product=menagerie&issue=42");
  url.searchParams.set("expectedIssue", "https://github.com/another-owner/another-repo/issues/42");
  const result = await SELF.fetch(url.href, { method: "POST", headers: { Authorization: "token viewer", "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "comment", text: "This belongs to the original repo." }) });
  expect(result.status).toBe(409);
  expect(router.calls).toHaveLength(1);
});
