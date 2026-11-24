import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { handleReview } from "../src/generated/review-api.mjs";
import { promoteThread, publishWorkspaceIssue } from "../src/generated/promotion.mjs";

const run = promisify(execFile);

async function activeGitHubToken() {
  const { stdout } = await run("gh", ["auth", "token", "--hostname", "github.com"], { timeout: 10_000 });
  return stdout.trim();
}

/** Delegate only the configured repository's screenshot-review operations to the local gh login. */
export function createGitHubLocal(repo, product, getToken = activeGitHubToken) {
  if (!/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repo) || !/^[a-z0-9_.-]+$/i.test(product)) {
    throw new Error("Supply a GitHub owner/repository and a product ID.");
  }
  const env = { PRODUCTS: { [product]: { repo, origins: [] } } };
  const handle = async (request) => {
    const url = new URL(request.url);
    if (url.searchParams.get("product") !== product || !/^[1-9]\d*$/.test(url.searchParams.get("issue") ?? "")) {
      return Response.json({ message: "This server is configured for a different product or issue." }, { status: 404 });
    }
    let token;
    try {
      token = await getToken();
    } catch {
      return Response.json({ message: "Run gh auth login for github.com, then refresh this review." }, { status: 401 });
    }
    if (!token) return Response.json({ message: "The local gh login is unavailable." }, { status: 401 });
    const checked = new Request(request);
    checked.headers.set("Authorization", `Bearer ${token}`);
    return handleReview(checked, env);
  };
  handle.promote = async ({ origin, ...thread }) => {
    const token = await getToken();
    if (!token) throw new Error("Sign into github.com with the GitHub CLI to create an issue.");
    const link = await promoteThread(token, repo, product, origin, {
      ...thread, image: thread.image ?? null, type: thread.type ?? "image/png",
    });
    const local = new URL(link.review);
    local.searchParams.set("cli", "1");
    return { issue: link.issue, review: local.href };
  };
  handle.publishWorkspace = async (draft) => {
    const token = await getToken();
    if (!token) throw new Error("Sign into github.com with the GitHub CLI to create an issue.");
    return publishWorkspaceIssue(token, repo, draft);
  };
  return handle;
}
