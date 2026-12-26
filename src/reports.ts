import { store, type Image, type Stored } from "./assets";
import { body, defuseMentions, parseMeta, title } from "./body";
import { createIssue, ensureLabel, InvalidToken, login, repo, type Repo } from "./github";
import { deliverPrimary, deliverSecondaries, routesFor, type Route } from "./destinations";
import { failure, json, senderToken, tokenScope } from "./http";
import { storeEntry } from "./inbox";
import { findProduct, listedDestinations, productAllowsOrigin, productSettings, type Product } from "./products";
import { MAX_SCREENSHOTS, parsePoints, postReviewLinks, reviewBody, reviewUrl, screenshotParts, type Point, type Shot } from "./review";
import { limitReports } from "./ratelimit";
import { finishV1, storeV1, type V1Report } from "./v2/reports";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** All of a report's screenshots together; each one is also held to MAX_IMAGE_BYTES. */
export const MAX_IMAGES_BYTES = 25 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_IMAGES_BYTES + 1024 * 1024;
const MAX_ROUTE = 300;
const MAX_MESSAGE = 5000;
const LABEL = { name: "feedback", color: "5319e7" };

interface Sender {
  login: string;
  token: string;
}

/**
 * POST /v1/reports. The form keeps its validation and responses; every accepted report is
 * also stored as a version 2 envelope (src/v2/reports.ts fromV1) with a deliveries row for
 * each destination, so /v2/reports and agents see version 1 reports too.
 */
export async function handleReport(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const limit = await limitReports(env, address);
  if (!limit.allowed) {
    const seconds = Math.ceil(limit.retryAfterMs / 1000);
    return failure(429, "rate_limited", `Too many reports from this address; try again in ${seconds} seconds.`, { "Retry-After": String(seconds) });
  }
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_REQUEST_BYTES) return failure(413, "too_large", "Reports are limited to 25 MB of images, 10 MB each.");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return failure(400, "bad_form", "Send the report as multipart/form-data.");
  }

  const product = findProduct(env, stringField(form, "product"));
  if (!product) return failure(400, "unknown_product", "Unknown product.");
  const origin = request.headers.get("Origin");
  // Native apps send no Origin; browsers always do, and must match the product.
  if (origin && !productAllowsOrigin(product, origin)) return failure(403, "origin_not_allowed", "This origin can't send reports for this product.");

  const message = (stringField(form, "message") ?? "").trim();
  if (message.length > MAX_MESSAGE) return failure(400, "bad_message", `The message must be 1 to ${MAX_MESSAGE} characters.`);

  const images = await readImages(form.getAll("image"));
  if (images instanceof Response) return images;
  const shots = parseShots(stringField(form, "shots"));

  let sender: Sender | null = null;
  const scope = tokenScope(request);
  if (scope !== null && scope !== product.id) return failure(401, "invalid_token", "This sign-in is for another product. Sign in again.");
  const token = senderToken(request, product.id);
  if (token) {
    try {
      sender = { login: await login(token), token };
    } catch (e) {
      if (e instanceof InvalidToken) return failure(401, "invalid_token", "GitHub refused the sender's token. Sign in again.");
      throw e;
    }
  }

  let review: Review | null = null;
  if (form.get("review") === "1") {
    let fields: unknown;
    try { fields = JSON.parse(stringField(form, "pins") ?? "[]"); } catch { fields = null; }
    const pins = parsePoints(fields, images.length);
    if (!pins) return failure(400, "bad_pins", "Submit up to 20 screenshot points with 3,000 characters of discussion in total, each on one of the report's screenshots.");
    if (!images.length) return failure(400, "review_image_required", "A screenshot is required for an interactive review.");
    review = { origin: env.PUBLIC_ORIGIN ?? new URL(request.url).origin, pins, web: productSettings(env, product).webReview };
  }
  // A general message alone, comments alone, or both: one of them must say something.
  if (!message && !review?.pins.length) return failure(400, "bad_message", `Write a message of 1 to ${MAX_MESSAGE} characters or comment on the screenshot.`);

  // Send and assign: filed and assigned by the signed-in sender, so the assignment
  // carries a person's name. The relay's machine account never assigns.
  let assignee: string | null = null;
  if (form.get("assign") === "1") {
    assignee = productSettings(env, product).assignee ?? null;
    if (!assignee) return failure(400, "assign_unavailable", "This product has no assignee for Send and assign.");
    if (!sender) return failure(403, "assign_needs_sign_in", "Sign in with GitHub to send and assign.");
  }

  const meta = parseMeta(stringField(form, "meta"));
  const senderRepo = sender ? await repo(sender.token, product.repo).catch(() => null) : null;
  const v1: V1Report = { product, message, images, shots, pins: review?.pins ?? [], meta, origin, assign: !!assignee };
  const routes = routesV1(env, product, senderRepo?.canPush === true, !!assignee);
  const primary = routes[0];
  if (primary?.adapter === "inbox") {
    const kept = await storeEntry(env, product, { message, images, shots, pins: review?.pins ?? [], meta, sender: sender?.login ?? null, origin });
    if (kept.status === 201) {
      // The inbox entry and the report share an id and a number; the screenshots stay under the entry's keys.
      const { entry, number } = await kept.clone().json() as { entry: string; number: number };
      const { results } = await env.DB.prepare("SELECT key FROM entry_images WHERE entry_id = ?1 ORDER BY idx").bind(entry).all<{ key: string }>();
      const report = await storeV1(env, { ...v1, id: entry }, sender?.login ?? null, routes, { number, keys: results.map((r) => r.key) });
      await finishV1(env, report, primary, kept);
      if (report && routes.length > 1) ctx.waitUntil(deliverSecondaries(env, report.id));
    }
    return kept;
  }
  const report = await storeV1(env, v1, sender?.login ?? null, routes);
  if (primary?.adapter === "github") {
    const filed = await file(env, product, message, images, shots, meta, sender, senderRepo, review, assignee);
    await finishV1(env, report, primary, filed);
    if (report && routes.length > 1 && filed.status === 201) ctx.waitUntil(deliverSecondaries(env, report.id));
    return filed;
  }
  // A chat, a webhook or an agent. The report is kept whether or not the delivery worked, and the Cron retries it.
  if (!report) return failure(503, "store_unavailable", "The report couldn't be kept. Try again later.");
  await deliverPrimary(env, report);
  if (routes.length > 1) ctx.waitUntil(deliverSecondaries(env, report.id));
  // Clients know "inbox" as "kept by the relay, no issue to link"; `adapter` says where it went.
  return json({ entry: report.id, number: report.number, title: report.title, as: "inbox", screenshot: images.length ? "stored" : "none", ...(primary ? { adapter: primary.adapter } : {}) }, 201);
}

/**
 * Where a version 1 report goes, the first being the one the sender waits for. With only the
 * older `destination` string, a sender who can push files on GitHub even for an inbox product,
 * since they could open the issue by hand anyway. Send and assign always files on GitHub first.
 */
function routesV1(env: Env, product: Product, developer: boolean, assign: boolean): Route[] {
  const routes = listedDestinations(env, product)
    ? routesFor(env, product, developer ? "developer" : "user")
    : [{ adapter: productSettings(env, product).destination === "inbox" && !developer ? "inbox" : "github", position: 0 }];
  if (!assign) return routes;
  const github = routes.find((r) => r.adapter === "github") ?? { adapter: "github", position: 0 };
  return [github, ...routes.filter((r) => r !== github)];
}

/** `web` is false when the product keeps its pin reviews on GitHub only: no viewer record and no link comment. */
interface Review { origin: string; pins: Point[]; web: boolean }

async function file(env: Env, product: Product, message: string, images: Image[], shots: Shot[], meta: ReturnType<typeof parseMeta>, sender: Sender | null, senderRepo: Repo | null, review: Review | null, assignee: string | null): Promise<Response> {
  if (assignee && !senderRepo?.canPush) return failure(403, "assign_needs_write", `Only someone who can push to the repository can send and assign. Send without assigning instead.`);
  const plans: { token: string; as: "sender" | "relay" }[] = [];
  if (sender && senderRepo?.canPush) plans.push({ token: sender.token, as: "sender" });
  // An assignment is the sender's, so a refused filing doesn't fall back to the machine account.
  if (env.FEEDBACK_GITHUB_TOKEN && !assignee) plans.push({ token: env.FEEDBACK_GITHUB_TOKEN, as: "relay" });

  // One slot per screenshot, in report order.
  const stored: (Stored | null)[] = images.map(() => null);

  // The sender's own attempt falls back to the machine account if GitHub refuses it.
  for (const plan of plans) {
    const target = plan.as === "sender" ? senderRepo : await repo(plan.token, product.repo);
    if (!target) continue;
    // One image after another, keeping any a previous plan already stored.
    for (const [index, image] of images.entries()) {
      if (!stored[index]?.url) stored[index] = await store(plan.token, target, image, review?.web === true);
    }
    await ensureLabel(plan.token, target.fullName, LABEL.name, LABEL.color);
    const bot = plan.as !== "sender";
    const text = bot ? defuseMentions(message) : message;
    const parts = screenshotParts(review?.pins ?? [], stored.map((s) => ({ url: s?.url ?? null })), shots, bot);
    let description = body({ message: text, ...parts, from: sender?.login ?? null, meta });
    if (review?.web) {
      description += "\n" + reviewBody({ images: stored.map((s) => s?.ref ?? null), message, pins: review.pins }, product.id, review.origin);
    }
    const issue = await createIssue(
      plan.token,
      target.fullName,
      // Without a general message, the first screenshot comment names the issue.
      title(message || review?.pins[0]?.text || "", meta, product.id),
      description,
      [LABEL.name],
      assignee && plan.as === "sender" ? [assignee] : [],
    );
    if (!issue) continue;
    const screenshots = stored.map((s) => receiptValue(s?.upload ?? "none"));
    // The worst outcome over every image, so a client built for one screenshot words its sent screen correctly.
    const screenshot = screenshots.length ? WORST.find((v) => screenshots.includes(v))! : "none";
    // GitHub files the issue and drops an assignee it can't assign, so the receipt says which happened.
    const assigned = assignee ? issue.assignees.some((a) => a.toLowerCase() === assignee.toLowerCase()) : null;
    log({ product: product.id, outcome: "filed", issue: issue.number, upload: screenshots.length ? screenshot : "skipped", ...(screenshots.length > 1 ? { uploads: screenshots } : {}), as: plan.as, ...(assignee ? { assigned } : {}) });
    const receipt = {
      issue: issue.url, number: issue.number, title: issue.title, as: plan.as, screenshot, screenshots,
      ...(assignee ? { assignee, assigned } : {}),
    };
    if (review?.web) {
      // A link comment needs the assigned issue number. Failure must not create a duplicate issue.
      const url = reviewUrl(product.id, issue.number, review.origin);
      const linked = await postReviewLinks(plan.token, target.fullName, issue.number, product.id, url).catch(() => false);
      return json({ ...receipt, review: url.href, reviewLinked: linked }, 201);
    }
    return json(receipt, 201);
  }

  log({ product: product.id, outcome: "failed", upload: images.length ? stored.map((s) => s?.upload ?? "none") : "skipped" });
  return failure(502, "github_failed", "GitHub didn't accept the report. Try again later.");
}

/** The receipt's words for a stored image, worst first. */
const WORST = ["missing", "branch", "attachment"] as const;
function receiptValue(upload: Stored["upload"]): (typeof WORST)[number] {
  return upload === "attachment" || upload === "branch" ? upload : "missing";
}

/**
 * Every `image` field in form order, up to MAX_SCREENSHOTS and 25 MB together. An empty
 * file or a string is skipped, as a lone empty `image` always has been.
 */
async function readImages(entries: (File | string)[]): Promise<Image[] | Response> {
  const files = entries.filter((e): e is File => typeof e !== "string" && e.size > 0);
  if (files.length > MAX_SCREENSHOTS) return failure(400, "too_many_images", `A report carries at most ${MAX_SCREENSHOTS} screenshots.`);
  if (files.reduce((n, f) => n + f.size, 0) > MAX_IMAGES_BYTES) return failure(413, "too_large", "A report's screenshots must be 25 MB or smaller together.");
  const images: Image[] = [];
  for (const file of files) {
    const image = await readImage(file);
    if (image instanceof Response) return image;
    images.push(image);
  }
  return images;
}

/** The optional `shots` field: one object per screenshot with a one-line route. Anything malformed is ignored. */
function parseShots(raw: string | null): Shot[] {
  let parsed: unknown;
  try { parsed = JSON.parse(raw ?? "[]"); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed.slice(0, MAX_SCREENSHOTS).map((shot) => {
    if (!shot || typeof shot !== "object" || Array.isArray(shot)) return {};
    const { route, capturedAt } = shot as Record<string, unknown>;
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    const line = typeof route === "string" ? route.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MAX_ROUTE) : "";
    const at = typeof capturedAt === "string" && capturedAt.length <= 40 && !Number.isNaN(Date.parse(capturedAt)) ? capturedAt : undefined;
    return { ...(line ? { route: line } : {}), ...(at ? { capturedAt: at } : {}) };
  });
}

/** The image's bytes and type, sniffed from its first bytes rather than trusted from the form. */
async function readImage(entry: File): Promise<Image | Response> {
  if (entry.size > MAX_IMAGE_BYTES) return failure(413, "too_large", "Each image must be 10 MB or smaller.");
  const bytes = await entry.arrayBuffer();
  const head = new Uint8Array(bytes.slice(0, 8));
  const isPng = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b);
  if (isPng) return { bytes, type: "image/png", ext: "png" };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { bytes, type: "image/jpeg", ext: "jpg" };
  return failure(415, "unsupported_image", "The image must be a PNG or JPEG.");
}

function stringField(form: FormData, name: string): string | null {
  const value = form.get(name);
  return typeof value === "string" ? value : null;
}

/** Never the token, the message or the image. */
function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event: "report", ...fields }));
}
