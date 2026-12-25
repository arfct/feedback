import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { productSettings } from "../src/products";
import { FetchRouter } from "./fetch-router";
import { ATTACHMENT_URL, GIF, PNG, REPO, api, apiCall, filing, issueBody, repoJson, report, tokenOf, uploads } from "./helpers";

describe("validation", () => {
  it("rejects an unknown product", async () => {
    const res = await report({ product: "nope" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "unknown_product" });
  });

  it("rejects a product name inherited from Object.prototype", async () => {
    expect((await report({ product: "constructor" })).status).toBe(400);
  });

  it("rejects an origin the product doesn't list", async () => {
    const res = await report({ origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  it("accepts any localhost port for development", async () => {
    const router = new FetchRouter().json("repo", api(`/repos/${REPO}`), repoJson(true));
    filing(router);
    expect((await report({ origin: "http://localhost:5173" })).status).toBe(201);
    expect((await report({ origin: "http://localhost.evil.example:5173" })).status).toBe(403);
  });

  it("rejects an empty or oversized message when the report has no screenshot comments", async () => {
    expect((await report({ message: "   " })).status).toBe(400);
    expect((await report({ message: "x".repeat(5001) })).status).toBe(400);
  });

  it("rejects an image over 10 MB", async () => {
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    big.set(PNG);
    expect((await report({ image: big })).status).toBe(413);
  });

  it("rejects an image that isn't PNG or JPEG, whatever its declared type", async () => {
    const res = await report({ image: GIF, imageType: "image/png" });
    expect(res.status).toBe(415);
  });
});

describe("filing", () => {
  it("files an anonymous report with the machine token", async () => {
    const router = new FetchRouter().json("repo", api(`/repos/${REPO}`), repoJson(true));
    filing(router);
    const res = await report({ origin: null });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ issue: `https://github.com/${REPO}/issues/7`, number: 7, title: "The sort menu doesn't open", as: "relay", screenshot: "attachment", screenshots: ["attachment"] });
    router.assertAllUsed();
    expect(router.calls.map(tokenOf).every((t) => t === "token machine-token")).toBe(true);
    expect(router.calls.every(c => c.headers.get("User-Agent") === "revision-relay")).toBe(true);
    const { title, body, labels } = issueBody(router);
    expect(title).toBe("The sort menu doesn't open");
    expect(labels).toEqual(["feedback"]);
    expect(body).toContain(`![Screenshot](${ATTACHMENT_URL})`);
    expect(body).toContain("From an anonymous sender");
  });

  it("files as the sender when the sender can push to the repo", async () => {
    const router = new FetchRouter()
      .json("user", api("/user"), { login: "pusher" })
      .json("repo", api(`/repos/${REPO}`), repoJson(true));
    filing(router);
    const res = await report({ token: "sender-token" });
    expect(await res.json()).toMatchObject({ as: "sender" });
    expect(router.calls.map(tokenOf).every((t) => t === "token sender-token")).toBe(true);
    expect(issueBody(router).body).toContain("From @pusher");
  });

  it("files with the machine token and credits a sender who can't push", async () => {
    const router = new FetchRouter()
      .json("user", api("/user"), { login: "reader" })
      .on("sender repo", (url, call) => api(`/repos/${REPO}`)(url) && tokenOf(call) === "token reader-token", () => new Response("", { status: 404 }))
      .json("machine repo", (url, call) => api(`/repos/${REPO}`)(url) && tokenOf(call) === "token machine-token", repoJson(true));
    filing(router);
    const res = await report({ token: "reader-token", message: "cc @alcor and @arfct/everyone" });
    expect(await res.json()).toMatchObject({ as: "relay" });
    const { body } = issueBody(router);
    expect(body).toContain("From @reader");
    expect(body).toContain("cc @​alcor and @​arfct/everyone");
    const issueCall = router.calls.find((c) => c.url.pathname.endsWith("/issues"))!;
    expect(tokenOf(issueCall)).toBe("token machine-token");
  });

  it("refuses a sender token GitHub rejects", async () => {
    new FetchRouter().on("user", api("/user"), () => new Response("", { status: 401 }));
    const res = await report({ token: "stale" });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "invalid_token" });
  });

  it("commits the image to the feedback-assets branch when the attachment upload fails", async () => {
    const router = new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => new Response("", { status: 404 }))
      .on("no branch", api(`/repos/${REPO}/git/ref/heads/feedback-assets`), () => new Response("", { status: 404 }))
      .json("main", api(`/repos/${REPO}/git/ref/heads/main`), { object: { sha: "abc123" } })
      .on("create branch", apiCall("POST", `/repos/${REPO}/git/refs`), () => Response.json({}, { status: 201 }))
      .on("commit", (url, call) => call.method === "PUT" && url.pathname.startsWith(`/repos/${REPO}/contents/feedback/`), () => Response.json({}, { status: 201 }))
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 201 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => Response.json({ html_url: "u", number: 8 }, { status: 201 }));
    expect((await report()).status).toBe(201);
    router.assertAllUsed();
    const branch = router.calls.find((c) => c.method === "POST" && c.url.pathname.endsWith("/git/refs"))!;
    expect(JSON.parse(branch.body!)).toEqual({ ref: "refs/heads/feedback-assets", sha: "abc123" });
    expect(issueBody(router).body).toMatch(new RegExp(`https://github.com/${REPO}/blob/feedback-assets/feedback/\\d{4}-\\d{2}-\\d{2}/[0-9a-f-]+\\.png\\?raw=true`));
  });

  it("still files the issue, with a note, when both GitHub image stores fail", async () => {
    const router = new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => new Response("", { status: 500 }))
      .on("branch lookup", api(`/repos/${REPO}/git/ref/heads/feedback-assets`), () => new Response("", { status: 403 }))
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 201 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => Response.json({ html_url: "u", number: 9 }, { status: 201 }));
    const receipt = await report();
    expect(receipt.status).toBe(201);
    expect(await receipt.json()).toEqual({ issue: "u", number: 9, title: "The sort menu doesn't open", as: "relay", screenshot: "missing", screenshots: ["missing"] });
    expect(issueBody(router).body).toContain("_The screenshot couldn't be stored._");
    router.assertAllUsed();
  });

  it("answers 502 when GitHub refuses the issue", async () => {
    const router = new FetchRouter()
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => Response.json({ url: ATTACHMENT_URL }, { status: 201 }))
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 201 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => new Response("", { status: 410 }));
    const res = await report();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: "github_failed" });
    router.assertAllUsed();
  });

  it("keeps allowlisted meta and drops everything else", async () => {
    const router = new FetchRouter().json("repo", api(`/repos/${REPO}`), repoJson(true));
    filing(router);
    await report({
      image: null,
      meta: { version: "1.4.0", build: "abc1234", platform: "web", locale: "en-US", route: "/settings", uptime: 93.6, secret: "hunter2", email: "a@b.c" },
    });
    const { body } = issueBody(router);
    expect(body).toContain("| App | `1.4.0 (abc1234)` |");
    expect(body).toContain("| Locale | `en-US` |");
    expect(body).toContain("| Uptime | `94 s` |");
    expect(body).not.toContain("hunter2");
    expect(body).not.toContain("a@b.c");
    expect(body).not.toContain("Screenshot");
  });

  it("titles a report from its first line, cut to 80 characters", async () => {
    const router = new FetchRouter().json("repo", api(`/repos/${REPO}`), repoJson(true));
    filing(router);
    await report({ message: `\n${"word ".repeat(30)}\nsecond line` });
    const { title } = issueBody(router);
    expect(title.length).toBeLessThanOrEqual(80);
    expect(title.endsWith("…")).toBe(true);
  });
});

describe("settings", () => {
  it("resolves reviewMode from the product, then the owner's defaults, then pins", async () => {
    const res = await SELF.fetch("https://relay.example.test/v1/settings?product=menagerie");
    expect(await res.json()).toEqual({ product: "menagerie", reviewMode: "pins", webReview: true, assignee: "triage-bot", destination: "github", maxScreenshots: 5 });
    expect((await SELF.fetch("https://relay.example.test/v1/settings?product=nope")).status).toBe(404);
    const env = { GITHUB_OAUTH_CLIENT_ID: "client", ORG_DEFAULTS: JSON.stringify({ "example-owner": { reviewMode: "markup" } }) } as Env;
    const product = { id: "web", repo: "Example-Owner/app", origins: [] };
    expect(productSettings(env, product)).toEqual({ reviewMode: "markup", webReview: true, destination: "github" });
    // A relay with no GitHub OAuth app offers no sign-in.
    expect(productSettings({ ...env, GITHUB_OAUTH_CLIENT_ID: "" }, product).signIn).toBe(false);
    expect(productSettings(env, { ...product, reviewMode: "pins" })).toEqual({ reviewMode: "pins", webReview: true, destination: "github" });
    expect(productSettings(env, { ...product, repo: "other/app" })).toEqual({ reviewMode: "pins", webReview: true, destination: "github" });
  });

  it("resolves webReview from the product, then the owner's defaults, then on", () => {
    const env = { ORG_DEFAULTS: { "example-owner": { webReview: false } } } as unknown as Env;
    const product = { id: "web", repo: "Example-Owner/app", origins: [] };
    expect(productSettings(env, product).webReview).toBe(false);
    expect(productSettings(env, { ...product, webReview: true }).webReview).toBe(true);
    expect(productSettings(env, { ...product, repo: "other/app" }).webReview).toBe(true);
  });
});

describe("send and assign", () => {
  const assignedIssue = (assignees: string[]) => () => Response.json({ html_url: `https://github.com/${REPO}/issues/7`, number: 7, assignees: assignees.map((login) => ({ login })) }, { status: 201 });

  it("files and assigns with the sender's token when the sender can push", async () => {
    const router = new FetchRouter()
      .json("user", api("/user"), { login: "pusher" })
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => Response.json({ url: ATTACHMENT_URL }, { status: 201 }))
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), assignedIssue(["triage-bot"]));
    const res = await report({ token: "sender-token", assign: true });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ as: "sender", assignee: "triage-bot", assigned: true });
    expect(router.calls.map(tokenOf).every((t) => t === "token sender-token")).toBe(true);
    expect(issueBody(router)).toMatchObject({ assignees: ["triage-bot"] });
  });

  it("reports an assignee GitHub dropped", async () => {
    const router = new FetchRouter()
      .json("user", api("/user"), { login: "pusher" })
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => Response.json({ url: ATTACHMENT_URL }, { status: 201 }))
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), assignedIssue([]));
    expect(await (await report({ token: "sender-token", assign: true })).json()).toMatchObject({ assignee: "triage-bot", assigned: false });
    router.assertAllUsed();
  });

  it("refuses to assign for an anonymous sender, before anything reaches GitHub", async () => {
    const router = new FetchRouter();
    const res = await report({ assign: true });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "assign_needs_sign_in" });
    expect(router.calls).toHaveLength(0);
  });

  it("refuses to assign for a sender who can't push, and files nothing", async () => {
    const router = new FetchRouter()
      .json("user", api("/user"), { login: "reader" })
      .json("repo", api(`/repos/${REPO}`), repoJson(false));
    const res = await report({ token: "reader-token", assign: true });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "assign_needs_write" });
    expect(router.calls.some((c) => c.url.pathname.endsWith("/issues"))).toBe(false);
  });

  it("doesn't fall back to the machine account when the sender's filing fails", async () => {
    const router = new FetchRouter()
      .json("user", api("/user"), { login: "pusher" })
      .json("repo", api(`/repos/${REPO}`), repoJson(true))
      .on("upload", uploads, () => Response.json({ url: ATTACHMENT_URL }, { status: 201 }))
      .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
      .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => new Response("", { status: 500 }));
    expect((await report({ token: "sender-token", assign: true })).status).toBe(502);
    expect(router.calls.map(tokenOf).every((t) => t === "token sender-token")).toBe(true);
  });

  it("resolves assignee from the product, then the owner's defaults, and drops a value that isn't a login", () => {
    const env = { ORG_DEFAULTS: { "example-owner": { assignee: "org-bot" } } } as unknown as Env;
    const product = { id: "web", repo: "Example-Owner/app", origins: [] };
    expect(productSettings(env, product).assignee).toBe("org-bot");
    expect(productSettings(env, { ...product, assignee: "product-bot" }).assignee).toBe("product-bot");
    expect(productSettings(env, { ...product, repo: "other/app" }).assignee).toBeUndefined();
    expect(productSettings(env, { ...product, assignee: "a b" }).assignee).toBe(undefined);
    expect(productSettings(env, { ...product, assignee: "-bad" }).assignee).toBe(undefined);
  });
});

describe("rate limit", () => {
  it("allows 10 reports per address in 10 minutes, then answers 429", async () => {
    const ip = "198.51.100.7";
    for (let i = 0; i < 10; i++) expect((await report({ product: "nope", ip })).status).toBe(400);
    const res = await report({ product: "nope", ip });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await report({ product: "nope", ip: "198.51.100.8" })).status).toBe(400);
  });
});
