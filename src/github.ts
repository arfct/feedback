export const GITHUB_USER_AGENT = "revision-relay";

let API = "https://api.github.com";
let UPLOADS = "https://uploads.github.com";

/**
 * Local demo only: sends GitHub API and upload calls to a loopback stub, or back to
 * GitHub with null. index.ts calls it on every request with the result of
 * `githubStub()`, which is null unless DEV_GITHUB_STUB is set and both the request
 * and the stub are on loopback, so a deployed relay always talks to GitHub.
 */
export function useGitHubStub(origin: string | null): void {
  API = origin ?? "https://api.github.com";
  UPLOADS = origin ?? "https://uploads.github.com";
}
const ASSETS_BRANCH = "feedback-assets";

export interface Repo {
  id: number;
  fullName: string;
  defaultBranch: string;
  canPush: boolean;
}

export interface Issue {
  url: string;
  number: number;
  title: string;
  /** The logins GitHub kept; it drops an assignee who can't be assigned in the repo. */
  assignees: string[];
}

// The attachment upload answers 404 to `Bearer`; `token` works everywhere.
function headers(token: string, extra: HeadersInit = {}): Headers {
  const h = new Headers(extra);
  h.set("Authorization", `token ${token}`);
  if (!h.has("Accept")) h.set("Accept", "application/vnd.github+json");
  h.set("User-Agent", GITHUB_USER_AGENT);
  h.set("X-GitHub-Api-Version", "2022-11-28");
  return h;
}

export function api(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${API}${path}`, { ...init, headers: headers(token, init.headers) });
}

export class InvalidToken extends Error {}

/** The login behind a token; throws InvalidToken when GitHub refuses it. */
export async function login(token: string): Promise<string> {
  const res = await api(token, "/user");
  if (res.status === 401) throw new InvalidToken();
  if (!res.ok) throw new Error(`GET /user: ${res.status}`);
  return ((await res.json()) as { login: string }).login;
}

/** The repo as this token sees it, or null when the token can't see it. */
export async function repo(token: string, fullName: string): Promise<Repo | null> {
  if (!fullName) return null;
  const res = await api(token, `/repos/${fullName}`);
  if (res.status === 401) throw new InvalidToken();
  if (res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw new Error(`GET /repos/${fullName}: ${res.status}`);
  const r = (await res.json()) as { id: number; full_name: string; default_branch: string; permissions?: { push?: boolean } };
  return { id: r.id, fullName: r.full_name, defaultBranch: r.default_branch, canPush: r.permissions?.push === true };
}

/** GitHub's issue attachment store; undocumented, so callers keep a fallback. */
export async function uploadAttachment(token: string, repoId: number, name: string, type: string, bytes: ArrayBuffer): Promise<string | null> {
  const query = new URLSearchParams({ repository_id: String(repoId), name, content_type: type });
  const res = await fetch(`${UPLOADS}/user-attachments/assets?${query}`, {
    method: "POST",
    headers: headers(token, { "Content-Type": "application/octet-stream" }),
    body: bytes,
  });
  if (res.status !== 201) return null;
  const { url } = (await res.json()) as { url?: string };
  return url ?? null;
}

/** Commits the image to the assets branch, creating the branch from the default branch when it's missing. */
export async function commitAsset(token: string, target: Repo, path: string, bytes: ArrayBuffer): Promise<{ url: string; sha?: string } | null> {
  if (!(await ensureAssetsBranch(token, target))) return null;
  const res = await api(token, `/repos/${target.fullName}/contents/${path}`, {
    method: "PUT",
    body: JSON.stringify({ message: `Add feedback screenshot ${path}`, content: base64(bytes), branch: ASSETS_BRANCH }),
  });
  if (!res.ok) return null;
  const { commit } = await res.json() as { commit?: { sha?: string } };
  const sha = commit?.sha;
  return { url: `https://github.com/${target.fullName}/blob/${sha ?? ASSETS_BRANCH}/${path}?raw=true`, sha };
}

async function ensureAssetsBranch(token: string, target: Repo): Promise<boolean> {
  const existing = await api(token, `/repos/${target.fullName}/git/ref/heads/${ASSETS_BRANCH}`);
  if (existing.ok) return true;
  if (existing.status !== 404) return false;
  const base = await api(token, `/repos/${target.fullName}/git/ref/heads/${target.defaultBranch}`);
  if (!base.ok) return false;
  const { object } = (await base.json()) as { object: { sha: string } };
  const created = await api(token, `/repos/${target.fullName}/git/refs`, {
    method: "POST",
    body: JSON.stringify({ ref: `refs/heads/${ASSETS_BRANCH}`, sha: object.sha }),
  });
  return created.ok || created.status === 422;
}

/** Creates the label if it's missing; 422 means it already exists. */
export async function ensureLabel(token: string, fullName: string, name: string, color: string): Promise<void> {
  await api(token, `/repos/${fullName}/labels`, { method: "POST", body: JSON.stringify({ name, color }) });
}

export async function createIssue(token: string, fullName: string, title: string, body: string, labels: string[], assignees: string[] = []): Promise<Issue | null> {
  const fields = assignees.length ? { title, body, labels, assignees } : { title, body, labels };
  const res = await api(token, `/repos/${fullName}/issues`, { method: "POST", body: JSON.stringify(fields) });
  if (!res.ok) return null;
  const issue = (await res.json()) as { html_url: string; number: number; assignees?: { login: string }[] };
  return { url: issue.html_url, number: issue.number, title, assignees: (issue.assignees ?? []).map((a) => a.login) };
}

/** Chunked so a 10 MB image doesn't overflow String.fromCharCode's argument limit. */
function base64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 0x8000) binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(binary);
}
