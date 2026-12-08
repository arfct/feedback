/** The meta keys a report may carry; anything else is dropped. Order is the table's order. */
const META_FIELDS = {
  app: "App",
  platform: "Platform",
  device: "Device",
  userAgent: "User agent",
  locale: "Locale",
  route: "Route",
  uptime: "Uptime",
} as const;

export const META_KEYS = ["version", "build", "platform", "osVersion", "device", "userAgent", "locale", "route", "uptime"] as const;
export type Meta = Partial<Record<(typeof META_KEYS)[number], string>>;

const MAX_META_VALUE = 300;
const MAX_TITLE = 80;

/** Keeps allowlisted string and number values, flattened to one trimmed line each. */
export function parseMeta(raw: string | null): Meta {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const meta: Meta = {};
  for (const key of META_KEYS) {
    const value = (parsed as Record<string, unknown>)[key];
    if (typeof value !== "string" && typeof value !== "number") continue;
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    const line = String(value).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MAX_META_VALUE);
    if (line) meta[key] = line;
  }
  return meta;
}

export function title(message: string, meta: Meta, productId: string): string {
  const first = message.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  if (!first) return `Feedback from ${meta.platform ?? productId}`;
  return first.length <= MAX_TITLE ? first : `${first.slice(0, MAX_TITLE - 1).trimEnd()}…`;
}

/**
 * Breaks @mentions so a report filed by the machine account can't notify
 * people or teams on the sender's behalf. A zero-width space after the @
 * keeps the text readable and unlinked.
 */
export function defuseMentions(text: string): string {
  return text.replace(/(^|[^\w`])@(?=[A-Za-z0-9])/g, "$1@​");
}

export interface BodyInput {
  message: string;
  imageUrl: string | null;
  imageFailed: boolean;
  from: string | null;
  promoted?: boolean;
  /** The numbered screenshot comments as Markdown, listed after the general message. */
  comments?: string;
  /**
   * A report with several screenshots: one section each, in place of `comments` and the
   * single image. A null `imageUrl` is a screenshot that couldn't be stored.
   */
  sections?: ScreenshotSection[];
  meta: Meta;
}

export interface ScreenshotSection { imageUrl: string | null; route?: string; comments?: string }

export function body({ message, imageUrl, imageFailed, from, meta, promoted, comments, sections }: BodyInput): string {
  // A review may carry only screenshot comments, with no general message.
  const parts = [message.trim(), comments?.trim() ?? ""].filter(Boolean);
  if (sections?.length) {
    sections.forEach((section, index) => {
      parts.push(`### Screenshot ${index + 1} of ${sections.length}`);
      const route = section.route?.trim();
      if (route) parts.push(`Route: ${cell(route)}`);
      if (section.comments?.trim()) parts.push(section.comments.trim());
      parts.push(section.imageUrl ? `![Screenshot ${index + 1}](${section.imageUrl})` : `_Screenshot ${index + 1} couldn't be stored._`);
    });
  } else if (imageUrl) parts.push(`![Screenshot](${imageUrl})`);
  else if (imageFailed) parts.push("_The screenshot couldn't be stored._");
  parts.push(promoted ? "Promoted from a local review" : from ? `From @${from}` : "From an anonymous sender");
  const rows = detailRows(meta);
  if (rows.length) {
    parts.push(["<details><summary>Details</summary>", "", "| Field | Value |", "| --- | --- |", ...rows, "", "</details>"].join("\n"));
  }
  return parts.join("\n\n") + "\n";
}

function detailRows(meta: Meta): string[] {
  const values: Record<keyof typeof META_FIELDS, string | undefined> = {
    app: meta.version && meta.build ? `${meta.version} (${meta.build})` : (meta.version ?? meta.build),
    platform: [meta.platform, meta.osVersion].filter(Boolean).join(" ") || undefined,
    device: meta.device,
    userAgent: meta.userAgent,
    locale: meta.locale,
    route: meta.route,
    uptime: meta.uptime && /^\d+(\.\d+)?$/.test(meta.uptime) ? `${Math.round(Number(meta.uptime))} s` : meta.uptime,
  };
  return (Object.keys(META_FIELDS) as (keyof typeof META_FIELDS)[])
    .filter((key) => values[key])
    .map((key) => `| ${META_FIELDS[key]} | ${cell(values[key]!)} |`);
}

/** A code span: no markdown, links or mentions inside a sender's value. */
function cell(value: string): string {
  return "`" + value.replace(/`/g, "'").replace(/\|/g, "\\|") + "`";
}
