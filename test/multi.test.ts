// Reports with up to five screenshots (docs/plans/2026-12-07-multi-screenshot-reports.md),
// phase 1: the relay files fixtures/report-multi.json as one issue.
import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import multiFixture from "../fixtures/report-multi.json";
import reportFixture from "../fixtures/report.json";
import { parsePoints, reviewBody, sha256Hex } from "../src/review";
import { FetchRouter } from "./fetch-router";
import { api, apiCall, issueBody, multiForm, nextAddress, PNG, REPO, repoJson, shot, tokenOf, uploads } from "./helpers";

const RELAY = "https://relay.example.test";
const issuePath = `/repos/${REPO}/issues/9`;
const sha = "a".repeat(40);
const assetUrl = (index: number) => `https://github.com/user-attachments/assets/6b24db4f-f644-429f-9485-ed273e9e3af${index}`;

function recordIn(body: string): Record<string, unknown> {
  const encoded = /<!-- feedback-review:v1 ([A-Za-z0-9+/=]+) -->$/.exec(body.trimEnd())![1];
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))));
}

const send = (form: FormData) => SELF.fetch(`${RELAY}/v1/reports`, { method: "POST", body: form, headers: { "CF-Connecting-IP": nextAddress() } });

/** A filing whose upload n answers with attachment URL n, or fails for the indexes in `failing`. */
function filing(failing: number[] = []): FetchRouter {
  let upload = 0;
  return new FetchRouter()
    .json("repo", api(`/repos/${REPO}`), repoJson(true))
    .on("upload", uploads, () => {
      const index = upload++;
      return failing.includes(index) ? new Response(null, { status: 500 }) : Response.json({ url: assetUrl(index) }, { status: 201 });
    }, -1)
    .on("no branch", api(`/repos/${REPO}/git/ref/heads/feedback-assets`), () => new Response(null, { status: 403 }), -1)
    .json("label", apiCall("POST", `/repos/${REPO}/labels`), {})
    .json("issue", apiCall("POST", `/repos/${REPO}/issues`), { number: 9, html_url: `https://github.com/${REPO}/issues/9` })
    .json("links", apiCall("POST", `${issuePath}/comments`), { id: 1 });
}

describe("fixtures/report-multi.json", () => {
  it("files three screenshots in one issue with a section each and p1 to p3 across the report", async () => {
    const router = filing();
    const res = await send(multiForm());
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ number: 9, as: "relay", screenshot: "attachment", screenshots: ["attachment", "attachment", "attachment"] });
    expect(router.calls.filter((c) => uploads(c.url))).toHaveLength(3);
    expect(router.calls.filter((c) => c.method === "POST" && c.url.pathname === `/repos/${REPO}/issues`)).toHaveLength(1);

    const { title, body } = issueBody(router);
    expect(title).toBe(multiFixture.expect.title);
    const lines = body.split("\n");
    // Every expected line; the screenshot sections in the fixture's order.
    for (const line of multiFixture.expect.lines) expect(lines, line).toContain(line);
    let at = -1;
    for (const line of multiFixture.expect.lines.filter((l) => !l.startsWith("|") && !l.startsWith("From "))) {
      const next = lines.indexOf(line, at + 1);
      expect(next, line).toBeGreaterThan(at);
      at = next;
    }
    // Each section ends with its own image, in report order.
    for (const index of [0, 1, 2]) {
      const image = lines.indexOf(`![Screenshot ${index + 1}](${assetUrl(index)})`);
      expect(image).toBeGreaterThan(lines.indexOf(`### Screenshot ${index + 1} of 3`));
      if (index < 2) expect(image).toBeLessThan(lines.indexOf(`### Screenshot ${index + 2} of 3`));
    }
    expect(body.indexOf(multiFixture.message)).toBeLessThan(body.indexOf("### Screenshot 1 of 3"));
    expect(body).not.toContain("![Screenshot](");

    const record = recordIn(body);
    expect(record).toEqual({
      images: await Promise.all([0, 1, 2].map(async (i) => ({ url: assetUrl(i), sha256: await sha256Hex(shot(i).slice().buffer) }))),
      message: multiFixture.message,
      pins: [
        { x: .25, y: .7, text: "This label is cut off" },
        { image: 2, x: .1, y: .2, w: .3, h: .4, text: "Too much space here" },
        { image: 2, x: .5, y: .5, text: "This toggle does nothing" },
      ],
    });
    router.assertAllUsed();
  });

  it("names the screenshots that couldn't be stored and reports the worst outcome", async () => {
    const router = filing([1]);
    const res = await send(multiForm());
    expect(await res.json()).toMatchObject({ screenshot: "missing", screenshots: ["attachment", "missing", "attachment"] });
    const { body } = issueBody(router);
    expect(body).toContain("_Screenshot 2 couldn't be stored._");
    expect(body).toContain(`![Screenshot 3](${assetUrl(2)})`);
    expect((recordIn(body).images as unknown[])[1]).toBeNull();
  });

  it("refuses a sixth image, too many bytes, and a comment on a screenshot the report doesn't have", async () => {
    new FetchRouter();
    const six = await send(multiForm(undefined, 6));
    expect(six.status).toBe(400);
    expect(await six.json()).toMatchObject({ error: "too_many_images" });
    filing();
    expect(await (await send(multiForm(undefined, 5))).json()).toMatchObject({ screenshots: Array(5).fill("attachment") });

    new FetchRouter();
    const big = new FormData();
    big.set("product", "menagerie");
    big.set("message", "Big");
    // Three images under the 10 MB cap each, over the 25 MB report budget together.
    for (let i = 0; i < 3; i++) {
      const bytes = new Uint8Array(9 * 1024 * 1024);
      bytes.set(PNG);
      big.append("image", new File([bytes], `big-${i}.png`, { type: "image/png" }));
    }
    const tooLarge = await send(big);
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toMatchObject({ error: "too_large" });

    const form = multiForm(undefined, 2);
    const wrong = await send(form);
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ error: "bad_pins" });
  });
});

describe("parsePoints across screenshots", () => {
  it("groups comments by screenshot in a stable order and checks the index against the report", () => {
    const a = { x: .1, y: .1, text: "a" }, b = { x: .2, y: .2, text: "b", image: 1 }, c = { x: .3, y: .3, text: "c", image: 0 };
    expect(parsePoints([b, a, c], 2)).toEqual([a, { x: .3, y: .3, text: "c" }, b]);
    expect(parsePoints([b], 1)).toBeNull();
    expect(parsePoints([{ ...a, image: -1 }], 3)).toBeNull();
    expect(parsePoints([{ ...a, image: 1.5 }], 3)).toBeNull();
    // A report keeps 20 comments across all of its screenshots.
    expect(parsePoints(Array.from({ length: 21 }, (_, i) => ({ ...a, image: i % 3 })), 3)).toBeNull();
  });
});

describe("fixtures/report.json", () => {
  it("still produces today's issue body byte for byte with one screenshot", async () => {
    const router = new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => Response.json({ url: assetUrl(0) }, { status: 201 }))
      .json("label", apiCall("POST", `/repos/${REPO}/labels`), {})
      .json("issue", apiCall("POST", `/repos/${REPO}/issues`), { number: 9, html_url: `https://github.com/${REPO}/issues/9` })
      .json("links", apiCall("POST", `${issuePath}/comments`), { id: 1 });
    const form = new FormData();
    form.set("product", reportFixture.product);
    form.set("message", reportFixture.message);
    form.set("meta", JSON.stringify(reportFixture.meta));
    form.set("review", "1");
    form.set("pins", JSON.stringify(reportFixture.pins));
    form.set("image", new File([PNG], "screenshot.png", { type: "image/png" }));
    expect((await send(form)).status).toBe(201);
    const { body } = issueBody(router);
    // The body the relay wrote before this change, captured from it. Only the encoded record after it differs.
    const before = [
      "The sort menu doesn't open",
      "",
      "1. **p1** (25%, 70%): This label is cut off",
      "2. **p2** (region 10%, 20%, 30% × 40%): Too much space here",
      "",
      `![Screenshot](${assetUrl(0)})`,
      "",
      "From an anonymous sender",
      "",
      "<details><summary>Details</summary>",
      "",
      "| Field | Value |",
      "| --- | --- |",
      "| App | `1.4.0 (212)` |",
      "| Platform | `iOS 26.1` |",
      "| Device | `iPhone18,1` |",
      "| Locale | `en_US` |",
      "| Route | `/settings` |",
      "| Uptime | `184 s` |",
      "",
      "</details>",
      "",
      "Review at `https://relay.example.test/review?product=menagerie&issue=NUMBER` using this issue's number. To reply to a point on GitHub, start a comment with `@pin p1` on its own line, substituting the point's ID.",
      "",
      "<!-- feedback-review:v1 ",
    ].join("\n");
    expect(body.startsWith(before)).toBe(true);
    expect(recordIn(body)).toMatchObject({ images: [{ url: assetUrl(0) }], pins: reportFixture.pins });
  });
});

describe("review records", () => {
  const host = "https://review.example.org";
  const path = (i: number) => `feedback/2026-12-07/6b24db4f-f644-429f-9485-ed273e9e3af${i}.png`;
  const request = (suffix = "", event?: unknown) => SELF.fetch(`${host}/v1/review${suffix}`, {
    method: event ? "POST" : "GET",
    headers: { Authorization: "token viewer", "Content-Type": "application/json" },
    body: event ? JSON.stringify(event) : undefined,
  });
  const q = "?product=menagerie&issue=9";

  it("opens an old record with a single image and serves it at index 0", async () => {
    const legacy = { path: path(0), sha, message: "Settings", pins: [{ x: .25, y: .7, text: "Spacing?" }] };
    const bytes = new TextEncoder().encode(JSON.stringify(legacy));
    const body = `Review at x.\n\n<!-- feedback-review:v1 ${btoa(String.fromCharCode(...bytes))} -->`;
    const router = new FetchRouter()
      .json("issue", api(issuePath), { body, html_url: `https://github.com/${REPO}/issues/9` }, -1)
      .json("comments", api(`${issuePath}/comments`), [])
      .on("image", (url) => api(`/repos/${REPO}/contents/${path(0)}`)(url) && url.searchParams.get("ref") === sha, () => new Response(PNG), -1);
    expect(await (await request(q)).json()).toMatchObject({ hasImage: true, images: [true], pins: [{ id: "p1", text: "Spacing?" }] });
    for (const suffix of ["/image" + q, "/image" + q + "&index=0"]) {
      const res = await request(suffix);
      expect(res.status).toBe(200);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    }
    expect((await request("/image" + q + "&index=1")).status).toBe(404);
    expect((await request("/image" + q + "&index=x")).status).toBe(400);
    expect(router.calls.every((c) => tokenOf(c) === "token viewer")).toBe(true);
  });

  it("serves each screenshot by index and keeps a viewer's pin on the screenshot it was placed on", async () => {
    const body = reviewBody({ images: [0, 1, 2].map((i) => ({ path: path(i), sha })), message: "Three", pins: [{ x: .1, y: .1, text: "First" }, { image: 2, x: .5, y: .5, text: "Third" }] }, "menagerie", host);
    const thread: { id: number; body: string; user: { login: string } }[] = [];
    new FetchRouter()
      .json("issue", api(issuePath), { body, html_url: `https://github.com/${REPO}/issues/9` }, -1)
      .on("image", (url) => url.pathname.startsWith(`/repos/${REPO}/contents/feedback/`), (call) => new Response(shot(Number(call.url.pathname.at(-5)))), -1)
      .on("comments", apiCall("GET", `${issuePath}/comments`), () => Response.json(thread), -1)
      .on("post", apiCall("POST", `${issuePath}/comments`), (call) => {
        thread.push({ id: 5, body: JSON.parse(call.body!).body, user: { login: "viewer" } });
        return Response.json({ id: 5 }, { status: 201 });
      });
    for (const index of [0, 1, 2]) {
      expect(new Uint8Array(await (await request(`/image${q}&index=${index}`)).arrayBuffer())).toEqual(shot(index));
    }
    expect((await request(`/image${q}&index=3`)).status).toBe(404);
    expect((await request("/events" + q, { kind: "pin", image: 3, x: .2, y: .2, text: "Nowhere" })).status).toBe(400);
    expect((await request("/events" + q, { kind: "pin", image: 1, x: .2, y: .2, text: "Second" })).status).toBe(201);
    expect(await (await request(q)).json()).toMatchObject({
      images: [true, true, true],
      pins: [{ id: "p1", text: "First" }, { id: "p2", image: 2, text: "Third" }, { id: "c5", image: 1, text: "Second" }],
    });
  });
});
