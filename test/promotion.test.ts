import { it, expect } from "vitest";
import { FetchRouter } from "./fetch-router";
import { apiCall, REPO, tokenOf, uploads } from "./helpers";
import { promoteThread, publishWorkspaceIssue } from "../src/promotion";
import { sha256Hex } from "../src/review";

function recordIn(body: string): Record<string, unknown> {
  const encoded = /<!-- feedback-review:v1 ([A-Za-z0-9+/=]+) -->$/.exec(body.trimEnd())![1];
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0))));
}

const key = "714f41d9-c98d-4847-a55f-184c67373515";
const repoPath = `/repos/${REPO}`;
const issuePath = repoPath + "/issues/31";
const issueUrl = "https://github.com/" + REPO + "/issues/31";
const token = "viewer-token";

it("reconciles a lost create response and resumes text-only discussion without duplicating comments", async () => {
  const issues: { number: number; body: string; html_url: string }[] = [];
  const comments: { id: number; body: string; user: { login: string } }[] = [];
  const router = new FetchRouter()
    .on("list issues", apiCall("GET", repoPath + "/issues"), () => Response.json(issues), -1)
    .json("label", apiCall("POST", repoPath + "/labels"), {})
    .on("create", apiCall("POST", repoPath + "/issues"), c => {
      issues.push({ number: 31, html_url: issueUrl, body: JSON.parse(c.body!).body });
      throw new Error("connection lost after GitHub accepted the issue");
    })
    .on("history", apiCall("GET", issuePath + "/comments"), () => Response.json(comments), -1)
    .on("write", apiCall("POST", issuePath + "/comments"), c => {
      const entry = { id: comments.length + 1, body: JSON.parse(c.body!).body, user: { login: "reader" } };
      comments.push(entry);
      return Response.json(entry, { status: 201 });
    }, -1);
  const input = { key, startedAt: "2026-11-22T00:00:00Z", message: "Export", type: "image/png" as const,
    image: null, comments: [{ author: "river", text: "Explain this step." }], meta: { route: "/export" } };
  const send = () => promoteThread(token, REPO, "menagerie", "http://127.0.0.1:5184", input);
  await expect(send()).rejects.toThrow("connection lost");
  const result = await send();
  expect(result).toEqual({ issue: issueUrl, review: "http://127.0.0.1:5184/review?product=menagerie&issue=31&cli=1" });
  expect(await send()).toEqual(result);
  expect(issues).toHaveLength(1);
  expect(issues[0].body).toContain("/export");
  expect(comments).toHaveLength(2);
  expect(comments[0].body).toContain("river");
  expect(comments[0].body).toContain("Explain this step.");
  expect(comments[1].body).toContain("Open screenshot review on this computer");
  expect(router.calls.every(c => tokenOf(c) === "token viewer-token")).toBe(true);
});

it("promotes only the selected point, preserves its original discussion and resolution", async () => {
  const input = {
    key, image: new Uint8Array([1,2,3]), type: "image/png" as const, message: "Overall review",
    pin: { x: 0, y: 1, text: "Fix title", author: "tester", resolved: true, replies: [{ author: "founder", text: "Verified" }] },
    comments: [{ author: "other", text: "Unrelated discussion" }],
  };
  const router = new FetchRouter()
    .json("list", apiCall("GET", repoPath + "/issues"), [])
    .json("repo", apiCall("GET", repoPath), { id: 2, full_name: REPO, default_branch: "main", permissions: { push: true } })
    .on("no attachment store", uploads, () => new Response(null, { status: 404 }))
    .json("branch", apiCall("GET", repoPath + "/git/ref/heads/feedback-assets"), {})
    .json("commit", (url,c) => c.method === "PUT" && url.pathname.startsWith(repoPath + "/contents/feedback/"), { commit: { sha: "a".repeat(40) } })
    .json("label", apiCall("POST", repoPath + "/labels"), {})
    .json("create", apiCall("POST", repoPath + "/issues"), { html_url: issueUrl, number: 31 })
    .json("list comments", apiCall("GET", issuePath + "/comments"), [])
    .json("post", apiCall("POST", issuePath + "/comments"), { id: 1 }, 3);
  const res = await promoteThread(token, REPO, "menagerie", "https://relay.example.com", input);
  expect(res.issue).toBe(issueUrl);
  const posts = router.calls.filter(c => c.method === "POST").map(c => c.body).join("\n");
  expect(posts).toContain("Fix title");
  expect(posts).toContain("Verified");
  expect(posts).toContain("founder");
  expect(posts).toContain("Resolved p1");
  expect(posts).not.toContain("Unrelated discussion");
  const created = router.calls.find(c => c.method === "POST" && c.url.pathname === repoPath + "/issues")!;
  expect(recordIn(JSON.parse(created.body!).body)).toMatchObject({ images: [{ path: `feedback/${new Date().toISOString().slice(0, 10)}/${key}.png`, sha: "a".repeat(40) }] });
  router.assertAllUsed();
});

it("stores a promoted screenshot as an attachment without writing repository contents", async () => {
  const asset = "https://github.com/user-attachments/assets/1c3d6f0e-7b0a-4a51-9f62-1d2c3b4a5e6f";
  const image = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const router = new FetchRouter()
    .json("list", apiCall("GET", repoPath + "/issues"), [])
    .json("repo", apiCall("GET", repoPath), { id: 2, full_name: REPO, default_branch: "main", permissions: { push: false } })
    .on("attachment", uploads, () => Response.json({ url: asset }, { status: 201 }))
    .json("label", apiCall("POST", repoPath + "/labels"), {})
    .json("create", apiCall("POST", repoPath + "/issues"), { html_url: issueUrl, number: 31 })
    .json("list comments", apiCall("GET", issuePath + "/comments"), [])
    .json("post", apiCall("POST", issuePath + "/comments"), { id: 1 }, -1);
  await promoteThread(token, REPO, "menagerie", "http://127.0.0.1:5184", {
    key, image, type: "image/png", message: "Overall review",
    pin: { x: .5, y: .5, w: .25, h: .125, text: "Fix title", resolved: false, replies: [] }, comments: [],
  });
  const upload = router.calls.find(c => uploads(c.url))!;
  expect(upload.url.searchParams.get("repository_id")).toBe("2");
  expect(tokenOf(upload)).toBe("token viewer-token");
  const created = router.calls.find(c => c.method === "POST" && c.url.pathname === repoPath + "/issues")!;
  const { body } = JSON.parse(created.body!);
  expect(body).toContain(`![Screenshot](${asset})`);
  expect(recordIn(body)).toMatchObject({ images: [{ url: asset, sha256: await sha256Hex(image.slice().buffer) }], pins: [{ x: .5, y: .5, w: .25, h: .125, text: "Fix title" }] });
  expect(body).toContain("1. **p1** (region 50%, 50%, 25% × 12.5%): Fix title");
  expect(router.calls.some(c => c.method === "PUT" || c.url.pathname.includes("/git/") || c.url.pathname.includes("/contents/"))).toBe(false);
});

it("resumes a Page review publication after GitHub accepts the issue and its response is lost", async () => {
  const issues: { number: number; body: string; html_url: string }[] = [];
  const draft = { id: key, title: "Follow up", body: "Review @tester\n\n[Reopen this feedback](<https://app.example/news?feedback-note=n1>)", created_at: "2026-11-22T01:00:00Z" };
  const router = new FetchRouter()
    .on("list", apiCall("GET", repoPath + "/issues"), () => Response.json(issues), -1)
    .json("label", apiCall("POST", repoPath + "/labels"), {})
    .on("create once", apiCall("POST", repoPath + "/issues"), c => {
      issues.push({ number: 31, body: JSON.parse(c.body!).body, html_url: issueUrl });
      throw new Error("response lost");
    });
  const publish = () => publishWorkspaceIssue(token, REPO, draft);
  await expect(publish()).rejects.toThrow("response lost");
  expect(await publish()).toBe(issueUrl);
  expect(issues).toHaveLength(1);
  expect(issues[0].body).toContain("https://app.example/news?feedback-note=n1");
  expect(issues[0].body).not.toContain("@tester");
  router.assertAllUsed();
});
