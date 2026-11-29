import { body, defuseMentions, parseMeta, title } from "./body";
import { commitAsset, createIssue, ensureLabel, InvalidToken, login, repo, uploadAttachment, type Repo } from "./github";
import { failure, json, senderToken } from "./http";
import { findProduct, productAllowsOrigin, productSettings, type Product } from "./products";
import { attachmentUrl, commentList, parsePoints, postReviewLinks, reviewBody, reviewUrl, sha256Hex, type ImageRef, type Point } from "./review";
import { limitReports } from "./ratelimit";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_IMAGE_BYTES + 1024 * 1024;
const MAX_MESSAGE = 5000;
const LABEL = { name: "feedback", color: "5319e7" };

type Upload = "attachment" | "branch" | "none" | "skipped";

interface Image {
  bytes: ArrayBuffer;
  type: "image/png" | "image/jpeg";
  ext: "png" | "jpg";
}

interface Sender {
  login: string;
  token: string;
}

export async function handleReport(request: Request, env: Env): Promise<Response> {
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const limit = await limitReports(env, address);
  if (!limit.allowed) {
    const seconds = Math.ceil(limit.retryAfterMs / 1000);
    return failure(429, "rate_limited", `Too many reports from this address; try again in ${seconds} seconds.`, { "Retry-After": String(seconds) });
  }
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_REQUEST_BYTES) return failure(413, "too_large", "Reports are limited to a 10 MB image.");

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

  const imageResult = await readImage(form.get("image"));
  if (imageResult instanceof Response) return imageResult;

  let sender: Sender | null = null;
  const token = senderToken(request);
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
    const pins = parsePoints(fields);
    if (!pins) return failure(400, "bad_pins", "Submit up to 20 screenshot points with 3,000 characters of discussion in total.");
    if (!imageResult) return failure(400, "review_image_required", "A screenshot is required for an interactive review.");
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

  return file(env, product, message, imageResult, parseMeta(stringField(form, "meta")), sender, review, assignee);
}

/** `web` is false when the product keeps its pin reviews on GitHub only: no viewer record and no link comment. */
interface Review { origin: string; pins: Point[]; web: boolean }

async function file(env: Env, product: Product, message: string, image: Image | null, meta: ReturnType<typeof parseMeta>, sender: Sender | null, review: Review | null, assignee: string | null): Promise<Response> {
  const senderRepo = sender ? await repo(sender.token, product.repo).catch(() => null) : null;
  if (assignee && !senderRepo?.canPush) return failure(403, "assign_needs_write", `Only someone who can push to the repository can send and assign. Send without assigning instead.`);
  const plans: { token: string; as: "sender" | "relay" }[] = [];
  if (sender && senderRepo?.canPush) plans.push({ token: sender.token, as: "sender" });
  // An assignment is the sender's, so a refused filing doesn't fall back to the machine account.
  if (env.FEEDBACK_GITHUB_TOKEN && !assignee) plans.push({ token: env.FEEDBACK_GITHUB_TOKEN, as: "relay" });

  let stored: Stored | null = null;

  // The sender's own attempt falls back to the machine account if GitHub refuses it.
  for (const plan of plans) {
    const target = plan.as === "sender" ? senderRepo : await repo(plan.token, product.repo);
    if (!target) continue;
    if (image && !stored?.url) stored = await store(plan.token, target, image, review?.web === true);
    const imageUrl = stored?.url ?? null;
    await ensureLabel(plan.token, target.fullName, LABEL.name, LABEL.color);
    const bot = plan.as !== "sender";
    const text = bot ? defuseMentions(message) : message;
    const comments = review?.pins.length ? commentList(review.pins, bot) : undefined;
    let description = body({ message: text, comments, imageUrl, imageFailed: image !== null && !imageUrl, from: sender?.login ?? null, meta });
    if (review?.web) {
      description += "\n" + reviewBody({ image: stored?.ref ?? null, message, pins: review.pins }, product.id, review.origin);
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
    const upload = stored?.upload ?? "skipped";
    // GitHub files the issue and drops an assignee it can't assign, so the receipt says which happened.
    const assigned = assignee ? issue.assignees.some((a) => a.toLowerCase() === assignee.toLowerCase()) : null;
    log({ product: product.id, outcome: "filed", issue: issue.number, upload, as: plan.as, ...(assignee ? { assigned } : {}) });
    const screenshot = upload === "skipped" ? "none" : upload === "none" ? "missing" : upload;
    const receipt = {
      issue: issue.url, number: issue.number, title: issue.title, as: plan.as, screenshot,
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

  log({ product: product.id, outcome: "failed", upload: stored?.upload ?? (image ? "none" : "skipped") });
  return failure(502, "github_failed", "GitHub didn't accept the report. Try again later.");
}

function assetPath(ext: string): string {
  return `feedback/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
}

interface Stored {
  url: string | null;
  upload: Upload;
  /** What a review record names so the viewer can fetch and check the image. */
  ref: ImageRef | null;
}

/** GitHub's attachment store first, then a commit on the assets branch. */
async function store(token: string, target: Repo, image: Image, forReview: boolean): Promise<Stored> {
  const id = crypto.randomUUID();
  const attached = await uploadAttachment(token, target.id, `${id}.${image.ext}`, image.type, image.bytes).catch(() => null);
  // The viewer fetches only canonical attachment URLs, so a review falls through to the branch for any other form.
  if (attached && attachmentUrl.test(attached)) return { url: attached, upload: "attachment", ref: { url: attached, sha256: await sha256Hex(image.bytes) } };
  if (attached && !forReview) return { url: attached, upload: "attachment", ref: null };
  const path = assetPath(image.ext);
  const committed = await commitAsset(token, target, path, image.bytes).catch(() => null);
  if (committed) return { url: committed.url, upload: "branch", ref: committed.sha && /^[0-9a-f]{40}$/.test(committed.sha) ? { path, sha: committed.sha } : null };
  if (attached) return { url: attached, upload: "attachment", ref: null };
  return { url: null, upload: "none", ref: null };
}

/** The image's bytes and type, sniffed from its first bytes rather than trusted from the form. */
async function readImage(entry: File | string | null): Promise<Image | null | Response> {
  if (entry === null || typeof entry === "string" || entry.size === 0) return null;
  if (entry.size > MAX_IMAGE_BYTES) return failure(413, "too_large", "The image must be 10 MB or smaller.");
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
