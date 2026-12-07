import { commitAsset, uploadAttachment, type Repo } from "./github";
import { attachmentUrl, sha256Hex, type ImageRef } from "./review";

/** A report's screenshot, sniffed from its first bytes. */
export interface Image {
  bytes: ArrayBuffer;
  type: "image/png" | "image/jpeg";
  ext: "png" | "jpg";
}

export type Upload = "attachment" | "branch" | "none" | "skipped";

export interface Stored {
  url: string | null;
  upload: Upload;
  /** What a review record names so the viewer can fetch and check the image. */
  ref: ImageRef | null;
}

function assetPath(ext: string): string {
  return `feedback/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
}

/**
 * GitHub's attachment store first, then a commit on the assets branch. Used by a
 * filed report and by an accepted inbox entry, so both put a screenshot on GitHub
 * the same way.
 */
export async function store(token: string, target: Repo, image: Image, forReview: boolean): Promise<Stored> {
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
