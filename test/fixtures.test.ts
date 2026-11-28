import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { parseMeta, title } from "../src/body";
import { parsePoints } from "../src/review";
import metaFixture from "../fixtures/meta.json";
import pinsFixture from "../fixtures/pins.json";
import reportFixture from "../fixtures/report.json";
import titleFixture from "../fixtures/title.json";
import { FetchRouter } from "./fetch-router";
import { api, apiCall, issueBody, nextAddress, PNG, REPO, repoJson, uploads } from "./helpers";

// The golden vectors in fixtures/ are shared with apple/FeedbackKit's tests, so a
// change to the relay's rules shows up as a failing test on every platform.

type PinSet = { name: string; pins: unknown; count?: number };

/** Expands the fixture's `{ repeat, count }` texts and repeated sets. */
function expand(set: PinSet): unknown {
  if (!Array.isArray(set.pins)) return set.pins;
  const pins = set.pins.map((pin) => {
    if (!pin || typeof pin !== "object") return pin;
    const text = (pin as { text?: unknown }).text;
    if (text && typeof text === "object") {
      const { repeat, count } = text as { repeat: string; count: number };
      return { ...pin, text: repeat.repeat(count) };
    }
    return pin;
  });
  return set.count ? Array.from({ length: set.count }, () => pins[0]) : pins;
}

describe("fixtures/meta.json", () => {
  for (const vector of metaFixture.vectors) {
    it(vector.name, () => expect(parseMeta(vector.raw)).toEqual(vector.kept));
  }
});

describe("fixtures/title.json", () => {
  for (const vector of titleFixture.vectors) {
    it(vector.name, () => {
      const meta = vector.platform ? { platform: vector.platform } : {};
      expect(title(vector.message, meta, vector.product)).toBe(vector.title);
    });
  }
});

describe("fixtures/pins.json", () => {
  for (const set of pinsFixture.accept as (PinSet & { parsed?: unknown })[]) {
    it(`accepts ${set.name}`, () => {
      const parsed = parsePoints(expand(set));
      expect(parsed).not.toBeNull();
      if (set.parsed) expect(parsed).toEqual(set.parsed);
    });
  }
  for (const set of pinsFixture.reject as PinSet[]) {
    it(`rejects ${set.name}`, () => expect(parsePoints(expand(set))).toBeNull());
  }
});

describe("fixtures/report.json", () => {
  it("files a native report sent with no Origin header", async () => {
    const router = new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => Response.json({ url: "https://github.com/user-attachments/assets/6b24db4f-f644-429f-9485-ed273e9e3af4" }, { status: 201 }))
      .json("label", apiCall("POST", `/repos/${REPO}/labels`), {})
      .json("issue", apiCall("POST", `/repos/${REPO}/issues`), { number: 9, html_url: `https://github.com/${REPO}/issues/9` })
      .json("links", apiCall("POST", `/repos/${REPO}/issues/9/comments`), { id: 1 });
    const form = new FormData();
    form.set("product", reportFixture.product);
    form.set("message", reportFixture.message);
    form.set("meta", JSON.stringify(reportFixture.meta));
    form.set("review", "1");
    form.set("pins", JSON.stringify(reportFixture.pins));
    form.set("image", new File([PNG], "screenshot.png", { type: "image/png" }));
    const res = await SELF.fetch("https://relay.example.test/v1/reports", { method: "POST", body: form, headers: { "CF-Connecting-IP": nextAddress() } });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ number: 9, as: "relay", screenshot: "attachment" });
    const issue = issueBody(router);
    expect(issue.title).toBe(reportFixture.expect.title);
    for (const line of reportFixture.expect.lines) expect(issue.body).toContain(line);
  });
});
