import { defuseMentions, title, type Meta, parseMeta, body } from "./body";
import { api, commitAsset, createIssue, ensureLabel, repo as findRepo, uploadAttachment } from "./github";
import { attachmentUrl, commentList, importBody, importIndex, postReviewLinks, readComments, reviewBody, reviewUrl, sha256Hex, type Comment, type ImageRef, type Point } from "./review";

interface Promotion {
  /** Persist this ID and the start time before the first attempt, and serialize retries for this ID. */
  key: string;
  startedAt?: string;
  message: string;
  meta?: Meta;
  image: Uint8Array | null;
  type: "image/png" | "image/jpeg";
  pin?: Point & { author?: string; resolved: boolean; replies: Comment[] };
  comments: Comment[];
}

export async function existingIssue(token: string, repo: string, marker: string, startedAt?: string) {
  const query = new URLSearchParams({ state: "all", per_page: "100" });
  // Repository listing is not dependent on the issue search index. Include a clock-skew margin.
  if (startedAt) query.set("since", new Date(Date.parse(startedAt) - 86400000).toISOString());
  for (let page = 1; ; page++) {
    query.set("page", String(page));
    const res = await api(token, `/repos/${repo}/issues?${query}`);
    if (!res.ok) throw new Error(`GitHub could not check for a previous promotion (${res.status}).`);
    const issues = await res.json() as { number: number; html_url: string; body: string | null; pull_request?: unknown }[];
    const issue = issues.find(i => !i.pull_request && i.body?.split("\n").includes(marker));
    if (issue) return { url: issue.html_url, number: issue.number };
    if (!res.headers.get("Link")?.includes('rel="next"')) return null;
  }
}

/** The same order as a filed report: GitHub's attachment store, then a commit on the assets branch. */
async function promotionImage(token: string, repo: string, input: Promotion): Promise<{ image: ImageRef | null; url: string | null }> {
  if (!input.image) return { image: null, url: null };
  const target = await findRepo(token, repo);
  if (!target) throw new Error("GitHub denied access to the screenshot repository.");
  const bytes = new Uint8Array(input.image).buffer;
  const ext = input.type === "image/png" ? "png" : "jpg";
  const attached = await uploadAttachment(token, target.id, `${input.key}.${ext}`, input.type, bytes).catch(() => null);
  if (attached && attachmentUrl.test(attached)) return { image: { url: attached, sha256: await sha256Hex(bytes) }, url: attached };
  const date = (input.startedAt ?? new Date().toISOString()).slice(0, 10);
  const path = `feedback/${date}/${input.key}.${ext}`;
  const committed = await commitAsset(token, target, path, bytes).catch(() => null);
  if (committed?.sha) return { image: { path, sha: committed.sha }, url: committed.url };
  // A previous attempt may have committed the immutable file before filing the issue.
  const query = new URLSearchParams({ path, sha: "feedback-assets", per_page: "1" });
  const prior = await api(token, `/repos/${repo}/commits?${query}`);
  const commits = prior.ok ? await prior.json() as { sha: string }[] : [];
  if (!commits[0] || !/^[0-9a-f]{40}$/.test(commits[0].sha)) throw new Error("GitHub stored the screenshot neither as an issue attachment nor on feedback-assets. Check Issues write access and retry.");
  const sha = commits[0].sha;
  return { image: { path, sha }, url: `https://github.com/${repo}/blob/${sha}/${path}?raw=true` };
}

/** Publish only the selected conversation. Subsequent calls resume after the last copied entry. */
export async function promoteThread(token: string, repo: string, product: string, origin: string, input: Promotion): Promise<{ issue: string; review: string }> {
  if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(input.key)) throw new Error("Invalid promotion ID.");
  const marker = `<!-- feedback-promotion:v1 ${input.key} -->`;
  let issue = await existingIssue(token, repo, marker, input.startedAt);
  if (!issue) {
    const asset = await promotionImage(token, repo, input);
    const pin = input.pin;
    const pins = pin ? [{ x: pin.x, y: pin.y, ...(pin.w !== undefined && pin.h !== undefined ? { w: pin.w, h: pin.h } : {}), text: pin.text }] : [];
    // A promoted local review keeps one screenshot.
    const record = { images: asset.image ? [asset.image] : [], message: input.message, pins, pinAuthor: input.pin?.author };
    const meta = parseMeta(JSON.stringify(input.meta ?? {}));
    const comments = pins.length ? commentList(pins, true) : undefined;
    const description = [
      body({ message: defuseMentions(input.message), comments, imageUrl: asset.url, imageFailed: false, from: null, promoted: true, meta }),
      marker, reviewBody(record, product, origin),
    ].join("\n\n");
    await ensureLabel(token, repo, "feedback", "5319e7");
    issue = await createIssue(token, repo, title(input.pin?.text || input.message || input.comments[0]?.text || "", meta, product), description, ["feedback"]);
    if (!issue) throw new Error("GitHub could not create the issue. Check Issues write access and retry.");
  }

  const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
  const url = reviewUrl(product, issue.number, origin);
  if (local) url.searchParams.set("cli", "1");
  const issuePath = `/repos/${repo}/issues/${issue.number}`;
  const comments = await readComments(token, issuePath);
  if (comments instanceof Response) throw new Error(`GitHub could not read imported history (${comments.status}). Retry the promotion.`);
  const copied = new Set(comments.map(c => importIndex(c.body, input.key)));
  const history = input.pin ? input.pin.replies : input.comments;
  const events = history.map(c => ({ author: c.author, event: input.pin
    ? { kind: "reply" as const, pin: "p1", text: c.text }
    : { kind: "comment" as const, text: c.text } }));
  for (const [index, { author, event }] of events.entries()) {
    if (copied.has(index)) continue;
    const content = importBody(input.key, index, author, event);
    const res = await api(token, issuePath + "/comments", { method: "POST", body: JSON.stringify({ body: content }) });
    if (!res.ok) throw new Error(`GitHub paused the history import (${res.status}). Retry to finish this issue.`);
  }
  if (input.pin?.resolved && !copied.has(-2)) {
    const content = importBody(input.key, -2, input.pin.author ?? "Local reviewer", { kind: "resolve", pin: "p1" });
    const res = await api(token, issuePath + "/comments", { method: "POST", body: JSON.stringify({ body: content }) });
    if (!res.ok) throw new Error(`GitHub could not copy the pin's status (${res.status}). Retry the promotion.`);
  }
  if (!comments.some(c => c.body.includes("npm run review:local -- --github " + repo))) {
    await postReviewLinks(token, repo, issue.number, product, url).catch(() => false);
  }
  return { issue: issue.url, review: url.href };
}

/** Reconcile an explicitly filed Page review draft before creating a new issue.
 * The frozen body links each selection to its original app and saved capture. */
export async function publishWorkspaceIssue(token: string, repo: string, draft: { id: string; title: string; body: string; created_at: string }): Promise<string> {
  if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(draft.id)) throw new Error("Invalid issue draft ID.");
  const marker = `<!-- feedback-workspace:v1 ${draft.id} -->`;
  const existing = await existingIssue(token, repo, marker, draft.created_at);
  if (existing) return existing.url;
  await ensureLabel(token, repo, "feedback", "5319e7");
  const issue = await createIssue(token, repo, defuseMentions(draft.title), defuseMentions(draft.body) + "\n\n" + marker, ["feedback"]);
  if (!issue) throw new Error("GitHub could not create the issue. Check Issues write access and retry.");
  return issue.url;
}
