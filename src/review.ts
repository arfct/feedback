import { defuseMentions, type BodyInput } from "./body";
import { api, GITHUB_USER_AGENT } from "./github";
import { failure, json, senderToken } from "./http";
import { findProduct, productAllowsOrigin, productSettings } from "./products";

/**
 * A comment on a screenshot: a point, or a region when it has a size. Coordinates are normalized 0..1.
 * `image` is the 0-based index of its screenshot in the report, omitted for screenshot 0.
 */
export interface Point { x: number; y: number; w?: number; h?: number; text: string; image?: number }
/** An issue attachment checked by its SHA-256, or an immutable commit on the assets branch. */
export type ImageRef = { url: string; sha256: string } | { path: string; sha: string };
/** `images` keeps one slot per screenshot in report order; null where GitHub refused to store it. */
export interface ReviewRecord { images: (ImageRef | null)[]; message: string; pins: Point[]; pinAuthor?: string }
export interface Comment { text: string; author: string }
export interface Pin extends Point { author?: string; id: string; resolved: boolean; replies: Comment[] }
interface GithubComment { id: number; body: string; user: { login: string } | null }
/** A report carries at most this many screenshots. */
export const MAX_SCREENSHOTS = 5;
type Event = ({ kind: "pin" } & Point)
  | { kind: "reply"; pin: string; text: string }
  | { kind: "resolve" | "reopen"; pin: string }
  | { kind: "comment"; text: string };

const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", Vary: "Authorization" };
const validText = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v.length <= 5000;
const coordinate = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 1;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const validPinId = (v: unknown): v is string => typeof v === "string" && /^[pc][1-9]\d{0,18}$/.test(v);
const assetPath = /^feedback\/\d{4}-\d{2}-\d{2}\/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\.(png|jpg)$/;
const validSha = (v: unknown): v is string => typeof v === "string" && /^[a-f\d]{40}$/.test(v);
const validSha256 = (v: unknown): v is string => typeof v === "string" && /^[a-f\d]{64}$/.test(v);
/** The only form of attachment URL a review record may name. */
export const attachmentUrl = /^https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}$/;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const validIndex = (v: unknown, count: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < count;

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
}

/** GitHub answers an attachment request with a redirect to a short-lived signed URL on one of these hosts. */
function signedAssetHost(url: URL): boolean {
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  return /^github-production-user-asset-[a-z\d-]+\.s3\.amazonaws\.com$/.test(url.hostname) || url.hostname === "private-user-images.githubusercontent.com";
}

function sniffImage(bytes: ArrayBuffer): "image/png" | "image/jpeg" | null {
  const head = new Uint8Array(bytes.slice(0, 8));
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b)) return "image/png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  return null;
}

// Normalized sums such as 0.1 + 0.9 may land a rounding error past the edge.
const EDGE = 1 + 1e-9;
const extent = (v: unknown): v is number => typeof v === "number" && v > 0 && v <= 1;

/** A comment's position: a point, or a region inside the screenshot. Null when invalid. */
function placement(value: { x?: unknown; y?: unknown; w?: unknown; h?: unknown }): Pick<Point, "x" | "y" | "w" | "h"> | null {
  const { x, y, w, h } = value;
  if (!coordinate(x) || !coordinate(y)) return null;
  if (w === undefined && h === undefined) return { x, y };
  if (!extent(w) || !extent(h) || x + w > EDGE || y + h > EDGE) return null;
  return { x, y, w, h };
}

/**
 * Up to 20 point or region comments with 3,000 characters in total, across every screenshot
 * of the report. Point-only records still parse. A comment's `image` must name one of the
 * report's `images` screenshots; a comment without one belongs to screenshot 0. The comments
 * come back grouped by screenshot, keeping their order within each, so p1 to pN run across
 * the report screenshot by screenshot.
 */
export function parsePoints(value: unknown, images = 1): Point[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;
  const points: Point[] = [];
  let total = 0;
  for (const point of value) {
    if (!object(point) || !validText(point.text)) return null;
    const at = placement(point);
    if (!at) return null;
    if (point.image !== undefined && !validIndex(point.image, Math.max(images, 1))) return null;
    total += point.text.length;
    if (total > 3000) return null;
    points.push({ ...at, text: point.text.trim(), ...(point.image ? { image: point.image as number } : {}) });
  }
  // A stable sort: comments keep their order within a screenshot.
  return points.sort((a, b) => (a.image ?? 0) - (b.image ?? 0));
}

/** Where a comment sits, for people reading the issue: "25%, 70%" or "region 10%, 20%, 30% × 40%". */
export function describePlacement(point: Pick<Point, "x" | "y" | "w" | "h">): string {
  const at = `${percent(point.x)}, ${percent(point.y)}`;
  return point.w !== undefined && point.h !== undefined ? `region ${at}, ${percent(point.w)} × ${percent(point.h)}` : at;
}

/** The numbered comments of a review as Markdown, one line each. */
export function commentList(points: Point[], bot: boolean): string {
  return commentLines(points, bot).join("\n");
}

function commentLines(points: Point[], bot: boolean): string[] {
  return points.map((point, index) => `${index + 1}. **p${index + 1}** (${describePlacement(point)}): ${(bot ? defuseMentions(point.text) : point.text).replace(/\s*\n\s*/g, " ")}`);
}

/** A screenshot's optional context from the form's `shots` field. */
export interface Shot { route?: string; capturedAt?: string }

/**
 * The comments and screenshot parts of an issue body. One screenshot (or none) keeps
 * today's layout: the comment list, then the image. Several get one section each, with
 * the comments numbered across the report.
 */
export function screenshotParts(points: Point[], stored: { url: string | null }[], shots: Shot[], bot: boolean): Pick<BodyInput, "comments" | "imageUrl" | "imageFailed" | "sections"> {
  if (stored.length <= 1) {
    const url = stored[0]?.url ?? null;
    return { comments: points.length ? commentList(points, bot) : undefined, imageUrl: url, imageFailed: stored.length === 1 && !url };
  }
  const lines = commentLines(points, bot);
  return {
    imageUrl: null,
    imageFailed: false,
    sections: stored.map((image, index) => ({
      imageUrl: image.url,
      route: shots[index]?.route,
      comments: lines.filter((_, i) => (points[i].image ?? 0) === index).join("\n") || undefined,
    })),
  };
}

// Base64 keeps arbitrary Unicode and Markdown out of the HTML comment delimiters.
function marker(type: "review" | "event", metadata: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(metadata));
  return `<!-- feedback-${type}:v1 ${btoa(String.fromCharCode(...bytes))} -->`;
}

function decode(body: string, type: "review" | "event"): unknown {
  const match = body.trimEnd().split("\n").at(-1)?.match(/^<!-- feedback-(review|event):v1 ([A-Za-z0-9+/=]+) -->$/);
  if (!match || match[1] !== type) return null;
  try {
    const bytes = Uint8Array.from(atob(match[2]), ch => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch { return null; }
}

const percent = (n: number) => `${Math.round(n * 1000) / 10}%`;
export function reviewBody(record: ReviewRecord, product: string, origin: string): string {
  const url = new URL("/review", origin);
  url.searchParams.set("product", product);
  const stored = { images: record.images, message: record.message, pins: record.pins, ...(record.pinAuthor === undefined ? {} : { pinAuthor: record.pinAuthor }) };
  return [`Review at \`${url.href}&issue=NUMBER\` using this issue's number. To reply to a point on GitHub, start a comment with \`@pin p1\` on its own line, substituting the point's ID.`, marker("review", stored)].join("\n\n");
}

export function reviewUrl(product: string, issue: number, origin: string): URL {
  const url = new URL("/review", origin);
  url.search = new URLSearchParams({ product, issue: String(issue) }).toString();
  return url;
}

export async function postReviewLinks(token: string, repo: string, issue: number, product: string, hosted: URL): Promise<boolean> {
  const local = reviewUrl(product, issue, "http://127.0.0.1:5184");
  local.searchParams.set("cli", "1");
  const link = hosted.searchParams.get("cli") === "1" ? `[Open screenshot review on this computer](${hosted.href})` : `[Open screenshot review](${hosted.href}) · [Open on this computer](${local.href})`;
  const message = `${link}\n\nTo use the local link, in the feedback checkout run \`npm run review:local -- --github ${repo} --product ${product}\` with your GitHub CLI signed in.\n\n${marker("event", { kind: "links" })}`;
  return (await api(token, `/repos/${repo}/issues/${issue}/comments`, { method: "POST", body: JSON.stringify({ body: message }) })).ok;
}

function readImageRef(value: Record<string, unknown>): ImageRef | null | undefined {
  const { path, sha, url, sha256 } = value;
  if (url !== undefined || sha256 !== undefined) {
    if (path != null || sha != null || typeof url !== "string" || !attachmentUrl.test(url) || !validSha256(sha256)) return undefined;
    return { url, sha256 };
  }
  if (path === null && sha === null) return null;
  if (typeof path === "string" && assetPath.test(path) && validSha(sha)) return { path, sha };
  return undefined;
}

/** A record's screenshots: `images`, or the single image of a record written before reports had several. */
function readImages(value: Record<string, unknown>): (ImageRef | null)[] | undefined {
  if (value.images === undefined) {
    const image = readImageRef(value);
    return image === undefined ? undefined : image ? [image] : [];
  }
  if (!Array.isArray(value.images) || value.images.length > MAX_SCREENSHOTS) return undefined;
  const images: (ImageRef | null)[] = [];
  for (const entry of value.images) {
    if (entry === null) { images.push(null); continue; }
    const image = object(entry) ? readImageRef(entry) : undefined;
    // An entry is a stored image or null; a {path: null} placeholder only belongs to old records.
    if (!image) return undefined;
    images.push(image);
  }
  return images;
}

/** The `index` query parameter of an image request: 0 when absent, null when malformed. */
export function imageIndex(url: URL): number | null {
  const raw = url.searchParams.get("index");
  if (raw === null || raw === "") return 0;
  return /^[0-9]$/.test(raw) && Number(raw) < MAX_SCREENSHOTS ? Number(raw) : null;
}

function readRecord(body: string): ReviewRecord | null {
  const value = decode(body, "review");
  // The general message is optional when the review has comments.
  if (!object(value) || typeof value.message !== "string" || value.message.length > 5000) return null;
  const images = readImages(value);
  if (images === undefined) return null;
  let pins = parsePoints(value.pins, images.length);
  // An individual point added after capture may contain the full event text limit.
  if (!pins && Array.isArray(value.pins) && value.pins.length === 1) {
    const point = parseEvent({ ...value.pins[0], kind: "pin" });
    if (point?.kind === "pin" && validIndex(point.image ?? 0, Math.max(images.length, 1))) pins = [{ ...placement(point)!, text: point.text, ...(point.image ? { image: point.image } : {}) }];
  }
  // GitHub may have refused to store the screenshot; the points then stay as text threads.
  if (!pins) return null;
  return { images, message: value.message, pins, pinAuthor: typeof value.pinAuthor === "string" ? value.pinAuthor : undefined };
}

export function parseEvent(value: unknown): Event | null {
  if (!object(value)) return null;
  const { kind, pin, x, y, text, image } = value;
  if (kind === "pin" && coordinate(x) && coordinate(y) && validText(text)) {
    const at = placement(value);
    // The screenshot a pin was placed on; checked against the review's screenshots by the caller.
    if (image !== undefined && !validIndex(image, MAX_SCREENSHOTS)) return null;
    return at && { kind, ...at, text: text.trim(), ...(image ? { image: image as number } : {}) };
  }
  if (kind === "comment" && validText(text)) return { kind, text: text.trim() };
  if (!validPinId(pin)) return null;
  if (kind === "reply" && validText(text)) return { kind, pin, text: text.trim() };
  if (kind === "resolve" || kind === "reopen") return { kind, pin };
  return null;
}

function eventBody(event: Event): string {
  if (event.kind === "comment") return event.text + "\n\n" + marker("event", { kind: "comment" });
  const { text, ...metadata } = { text: "", ...event };
  const header = event.kind === "pin" ? `New pin at ${describePlacement(event)}` :
    event.kind === "reply" ? `Reply to ${event.pin}` : `${event.kind === "resolve" ? "Resolved" : "Reopened"} ${event.pin}`;
  return `**${header}**\n\n${text}\n\n${marker("event", metadata)}`;
}

function readEvent(body: string): Event | null {
  const metadata = decode(body, "event");
  if (!object(metadata)) {
    const reply = /^@pin ([pc][1-9]\d{0,18})\r?\n([\s\S]+)$/.exec(body);
    return reply ? parseEvent({ kind: "reply", pin: reply[1], text: reply[2] }) : null;
  }
  const content = body.trimEnd().slice(0, body.trimEnd().lastIndexOf("\n")).trimEnd();
  const text = metadata.kind === "comment" ? content : content.slice(content.indexOf("\n") + 1);
  return parseEvent({ ...metadata, text });
}

// A promotion copies history while GitHub correctly attributes those imported posts to the importer.
export function importBody(key: string, index: number, author: string, event: Event): string {
  const imported = eventBody(event);
  const original = marker("event", { key, index, author, imported: true });
  return `**Imported from local review · ${defuseMentions(author)}**\n\n${imported}\n${original}`;
}

function readImport(body: string) {
  const meta = decode(body, "event");
  if (!object(meta) || meta.imported !== true || typeof meta.author !== "string") return null;
  const contents = body.trimEnd().slice(0, body.trimEnd().lastIndexOf("\n"));
  const event = readEvent(contents.slice(contents.indexOf("\n") + 1).trimStart());
  return event && { event, author: meta.author };
}

export function importIndex(body: string, key: string) {
  const tag = decode(body, "event");
  return object(tag) && tag.imported === true && tag.key === key && typeof tag.index === "number" ? tag.index : -1;
}

function project(record: ReviewRecord, thread: GithubComment[]) {
  const pins = new Map<string, Pin>();
  const comments: Comment[] = [];
  for (const [index, point] of record.pins.entries()) {
    const id = `p${index + 1}`;
    pins.set(id, { ...point, author: record.pinAuthor, id, resolved: false, replies: [] });
  }
  for (const entry of thread) {
    const tag = decode(entry.body, "event");
    if (object(tag) && tag.kind === "links") continue;
    const imported = readImport(entry.body);
    const event = imported?.event ?? readEvent(entry.body);
    const author = imported?.author ?? entry.user?.login ?? "ghost";
    if (event?.kind === "pin") {
      const id = `c${entry.id}`;
      pins.set(id, { x: event.x, y: event.y, text: event.text, ...(event.image ? { image: event.image } : {}), author, id, resolved: false, replies: [] });
    } else if (event && "pin" in event && pins.has(event.pin)) {
      const pin = pins.get(event.pin)!;
      if (event.kind === "reply") pin.replies.push({ author, text: event.text });
      else pin.resolved = event.kind === "resolve";
    } else {
      comments.push({ author, text: event?.kind === "comment" ? event.text : entry.body });
    }
  }
  return { message: record.message, pins: [...pins.values()], comments };
}

function ghError(res: Response) {
  const message: Record<number, string> = {
    401: "GitHub refused this token. Sign in again.",
    403: "GitHub denied access or reached its rate limit for this account.",
    404: "GitHub could not find this review or grant this account access.",
    410: "GitHub Issues are disabled or this issue was deleted.",
    422: "GitHub refused to add this issue comment.",
    429: "GitHub's rate limit was reached. Try again later.",
  };
  return failure(message[res.status] ? res.status : 502, "github_error", message[res.status] ?? "GitHub could not complete this request.", privateHeaders);
}

export async function readComments(token: string, issuePath: string): Promise<GithubComment[] | Response> {
  const comments: GithubComment[] = [];
  // Page numbers keep the authenticated target fixed even when reading the Link header.
  for (let page = 1; ; page++) {
    const response = await api(token, `${issuePath}/comments?per_page=100&page=${page}`);
    if (!response.ok) return ghError(response);
    comments.push(...await response.json() as GithubComment[]);
    if (!response.headers.get("Link")?.includes('rel="next"')) return comments;
  }
}

export async function readRequestEvent(request: Request): Promise<Event | null> {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let source = "", size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 32_768) { await reader.cancel(); return null; }
    source += decoder.decode(value, { stream: true });
  }
  try { return parseEvent(JSON.parse(source + decoder.decode())); } catch { return null; }
}

/**
 * Issue bodies are editable, so the URL is checked again and the bytes must match the
 * hash the relay recorded. Only github.com sees the viewer's token; the signed asset host
 * it redirects to gets a bare request.
 */
async function attachmentImage(token: string, image: { url: string; sha256: string }): Promise<Response> {
  if (!attachmentUrl.test(image.url)) return failure(404, "no_image", "This review names an unsupported screenshot.", privateHeaders);
  let res = await fetch(image.url, { headers: { Authorization: `token ${token}`, "User-Agent": GITHUB_USER_AGENT }, redirect: "manual" });
  if ([301, 302, 303, 307, 308].includes(res.status)) {
    const location = res.headers.get("Location");
    const target = location && URL.canParse(location) ? new URL(location) : null;
    if (!target || !signedAssetHost(target))
      return failure(502, "bad_image_redirect", "GitHub returned an unsupported screenshot location.", privateHeaders);
    res = await fetch(target.href, { headers: { "User-Agent": GITHUB_USER_AGENT }, redirect: "manual" });
  }
  if (!res.ok) return ghError(res);
  if (Number(res.headers.get("Content-Length") ?? 0) > MAX_IMAGE_BYTES) return failure(502, "bad_image", "The screenshot is larger than a report allows.", privateHeaders);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > MAX_IMAGE_BYTES) return failure(502, "bad_image", "The screenshot is larger than a report allows.", privateHeaders);
  if (await sha256Hex(bytes) !== image.sha256) return failure(502, "image_mismatch", "The screenshot does not match the one filed with this review.", privateHeaders);
  const type = sniffImage(bytes);
  if (!type) return failure(502, "bad_image", "The screenshot is not a PNG or JPEG.", privateHeaders);
  return new Response(bytes, { headers: { ...privateHeaders, "Content-Type": type, "Content-Security-Policy": "default-src 'none'; sandbox" } });
}

/** Every GitHub read and mutation uses the current reviewer's credential. */
export async function handleReview(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const product = findProduct(env, url.searchParams.get("product"));
  const number = url.searchParams.get("issue") ?? "";
  if (!product || !/^[1-9]\d{0,9}$/.test(number)) return failure(400, "bad_review", "Choose a configured product and an issue number.", privateHeaders);
  if (!productSettings(env, product).webReview) return failure(404, "web_review_off", "This product keeps its reviews on GitHub. Open the issue there.", privateHeaders);
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(env.PUBLIC_ORIGIN ?? url.origin).origin && !productAllowsOrigin(product, origin))
    return failure(403, "origin_not_allowed", "This site's origin cannot open this product.", privateHeaders);
  const token = senderToken(request, product.id);
  if (!token) return failure(401, "no_token", "Sign in with GitHub to open this review.", privateHeaders);
  const issuePath = `/repos/${product.repo}/issues/${number}`;
  const response = await api(token, issuePath);
  if (!response.ok) return ghError(response);
  const issue = await response.json() as { body: string | null; pull_request?: unknown; html_url: string };
  const expected = url.searchParams.get("expectedIssue");
  if (expected && expected.toLowerCase() !== issue.html_url?.toLowerCase())
    return failure(409, "issue_changed", "This product now points to a different GitHub issue. Open the original issue link.", privateHeaders);
  const record = !issue.pull_request && readRecord(issue.body ?? "");
  if (!record) return failure(404, "not_a_review", "This issue has no interactive screenshot review.", privateHeaders);

  if (url.pathname === "/v1/review/image") {
    const index = imageIndex(url);
    if (index === null) return failure(400, "bad_index", "Name a screenshot by its 0-based index.", privateHeaders);
    const image = record.images[index];
    if (!image) return failure(404, "no_image", record.images.length ? "This review has no such screenshot." : "This review contains text only.", privateHeaders);
    if ("url" in image) return attachmentImage(token, image);
    // Issue bodies are editable. Only request an immutable image path in this repository.
    let raw = await api(token, `/repos/${product.repo}/contents/${image.path}?ref=${image.sha}`, { headers: { Accept: "application/vnd.github.raw+json" }, redirect: "manual" });
    if (raw.status === 302) {
      // GitHub may issue a short-lived signed raw URL. Never forward the viewer token to that host.
      const location = raw.headers.get("Location");
      const rawUrl = location && URL.canParse(location) ? new URL(location) : null;
      if (!rawUrl || rawUrl.origin !== "https://raw.githubusercontent.com" || rawUrl.username || rawUrl.password)
        return failure(502, "bad_image_redirect", "GitHub returned an unsupported screenshot location.", privateHeaders);
      raw = await fetch(rawUrl.href, { redirect: "manual" });
    }
    if (!raw.ok) return ghError(raw);
    return new Response(raw.body, { headers: { ...privateHeaders, "Content-Type": image.path.endsWith(".png") ? "image/png" : "image/jpeg", "Content-Security-Policy": "default-src 'none'; sandbox" } });
  }

  let event: Event | null = null;
  if (request.method === "POST") {
    event = await readRequestEvent(request);
    if (!record.images.some(Boolean) && event?.kind === "pin") return failure(400, "no_image", "This review contains text only.", privateHeaders);
    if (event?.kind === "pin" && (event.image ?? 0) >= record.images.length) return failure(400, "bad_event", "Place the point on one of the review's screenshots.", privateHeaders);
    if (!event) return failure(400, "bad_event", "Enter a valid screenshot point, comment, or reply.", privateHeaders);
  }
  if (!event || "pin" in event) {
    const comments = await readComments(token, issuePath);
    if (comments instanceof Response) return comments;
    const review = project(record, comments);
    // `images` has one entry per screenshot, false where GitHub couldn't store it.
    if (!event) return json({ ...review, hasImage: record.images.some(Boolean), images: record.images.map(Boolean), issue: issue.html_url }, 200, privateHeaders);
    if ("pin" in event && !review.pins.some(pin => pin.id === event.pin))
      return failure(404, "unknown_pin", "This point no longer exists.", privateHeaders);
  }
  const created = await api(token, `${issuePath}/comments`, { method: "POST", body: JSON.stringify({ body: eventBody(event) }) });
  if (!created.ok) return ghError(created);
  const { id } = await created.json() as { id: number };
  return json({ id: event.kind === "pin" ? `c${id}` : String(id) }, 201, privateHeaders);
}
