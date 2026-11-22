import { body, defuseMentions, parseMeta, title } from "./body";
import { commitAsset, createIssue, ensureLabel, InvalidToken, login, repo, uploadAttachment, type Repo } from "./github";
import { failure, json, senderToken } from "./http";
import { findProduct, productAllowsOrigin, type Product } from "./products";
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
  if (!message || message.length > MAX_MESSAGE) return failure(400, "bad_message", `The message must be 1 to ${MAX_MESSAGE} characters.`);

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

  return file(env, product, message, imageResult, parseMeta(stringField(form, "meta")), sender);
}

async function file(env: Env, product: Product, message: string, image: Image | null, meta: ReturnType<typeof parseMeta>, sender: Sender | null): Promise<Response> {
  const senderRepo = sender ? await repo(sender.token, product.repo).catch(() => null) : null;
  const plans: { token: string; as: "sender" | "artifact-feedback" }[] = [];
  if (sender && senderRepo?.canPush) plans.push({ token: sender.token, as: "sender" });
  plans.push({ token: env.FEEDBACK_GITHUB_TOKEN, as: "artifact-feedback" });

  let upload: Upload = image ? "none" : "skipped";
  let imageUrl: string | null = null;

  // The sender's own attempt falls back to the machine account if GitHub refuses it.
  for (const plan of plans) {
    const target = plan.as === "sender" ? senderRepo : await repo(plan.token, product.repo);
    if (!target) continue;
    if (image && !imageUrl) ({ url: imageUrl, upload } = await store(plan.token, target, image));
    await ensureLabel(plan.token, target.fullName, LABEL.name, LABEL.color);
    const text = plan.as === "sender" ? message : defuseMentions(message);
    const issue = await createIssue(
      plan.token,
      target.fullName,
      title(message, meta, product.id),
      body({ message: text, imageUrl, imageFailed: image !== null && !imageUrl, from: sender?.login ?? null, meta }),
      [LABEL.name],
    );
    if (!issue) continue;
    log({ product: product.id, outcome: "filed", issue: issue.number, upload, as: plan.as });
    return json({ issue: issue.url, number: issue.number, as: plan.as }, 201);
  }

  log({ product: product.id, outcome: "failed", upload });
  return failure(502, "github_failed", "GitHub didn't accept the report. Try again later.");
}

async function store(token: string, target: Repo, image: Image): Promise<{ url: string | null; upload: Upload }> {
  const id = crypto.randomUUID();
  const attached = await uploadAttachment(token, target.id, `${id}.${image.ext}`, image.type, image.bytes);
  if (attached) return { url: attached, upload: "attachment" };
  const day = new Date().toISOString().slice(0, 10);
  const committed = await commitAsset(token, target, `feedback/${day}/${id}.${image.ext}`, image.bytes);
  if (committed) return { url: committed, upload: "branch" };
  return { url: null, upload: "none" };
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
