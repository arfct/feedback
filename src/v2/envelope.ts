// The version 2 envelope: validation against schema/report.v2.schema.json and the checks
// the schema cannot express. Workers can't compile validators at run time (no eval), so
// this walks the schema itself, for the keywords the schema uses.
import schemaJson from "../../schema/report.v2.schema.json";

export const schema = schemaJson as unknown as Schema;

export const LIMITS = {
  screenshots: 5,
  attachments: 12,
  imageBytes: 10 * 1024 * 1024,
  smallBytes: 1024 * 1024,
  audioBytes: 10 * 1024 * 1024,
  fileBytes: 10 * 1024 * 1024,
  requestBytes: 25 * 1024 * 1024,
  annotationText: 3000,
  console: 200,
  consoleText: 2000,
  network: 100,
  actions: 50,
} as const;

export interface Envelope {
  schema: "feedback.report/2";
  id: string;
  product: string;
  createdAt: string;
  kind?: "bug" | "idea" | "question" | "praise" | "other";
  message?: string;
  client: { name: string; version: string; kind: "widget" | "sdk" | "extension" | "system" | "api" | "agent" };
  reporter?: { name?: string; notify?: "none" | "status" | "github" };
  routing?: { assign?: boolean; destination?: string; labels?: string[] };
  attachments?: EnvelopeAttachment[];
  annotations?: Annotation[];
  context?: Record<string, unknown> & {
    app?: { id?: string; version?: string; build?: string; sha?: string; branch?: string; channel?: string; iteration?: string; previewUrl?: string };
    surface?: { kind: "app" | "web" | "system"; origin?: string; bundleId?: string; package?: string; appName?: string; windowTitle?: string };
    page?: { url?: string; route?: string; title?: string; viewport?: { width: number; height: number; scale?: number } };
    device?: Record<string, unknown>;
    session?: { uptime?: number };
    console?: { truncated?: boolean; entries: { at?: string; level: string; text: string; source?: string }[] };
    network?: { truncated?: boolean; entries: { at?: string; method: string; url: string; status?: number; durationMs?: number; error?: string }[] };
    actions?: { entries: { at?: string; type: string; target?: Target; route?: string }[] };
    hierarchy?: { format: string; attachment: string };
    custom?: Record<string, string | number | boolean>;
  };
}

export interface EnvelopeAttachment {
  id: string;
  type: "screenshot" | "image" | "video" | "audio" | "log" | "har" | "hierarchy" | "file";
  mediaType: string;
  bytes?: number;
  sha256?: string;
  size?: { width: number; height: number; scale?: number };
  route?: string;
  capturedAt?: string;
  label?: string;
  markup?: "none" | "burned";
}

export interface Target { selector?: string; path?: string; role?: string; name?: string; identifier?: string; text?: string; component?: string; source?: string; rect?: { x: number; y: number; w: number; h: number } }
export interface Annotation { attachment: string; x: number; y: number; w?: number; h?: number; text?: string; target?: Target }

/** A failure: the JSON pointer of the first failing value, and what was wrong. */
export interface Invalid { path: string; message: string }

interface Schema {
  $ref?: string;
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  pattern?: string;
  format?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  required?: string[];
  properties?: Record<string, Schema>;
  patternProperties?: Record<string, Schema>;
  additionalProperties?: boolean | Schema;
  propertyNames?: Schema;
  maxProperties?: number;
  items?: Schema;
  minItems?: number;
  maxItems?: number;
  anyOf?: Schema[];
  $defs?: Record<string, Schema>;
}

const pointer = (path: string, key: string | number) => `${path}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/;

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function typeMatches(value: unknown, type: string): boolean {
  const actual = typeOf(value);
  return actual === type || (type === "number" && actual === "integer");
}

function resolve(ref: string): Schema {
  const name = ref.replace(/^#\/\$defs\//, "");
  return schema.$defs![name];
}

/** The first failure of `value` against `node`, or null. */
function check(value: unknown, node: Schema, path: string): Invalid | null {
  if (node.$ref) return check(value, resolve(node.$ref), path);
  if (node.type !== undefined) {
    const types = Array.isArray(node.type) ? node.type : [node.type];
    if (!types.some((t) => typeMatches(value, t))) return { path, message: `Expected ${types.join(" or ")}.` };
  }
  if ("const" in node && value !== node.const) return { path, message: `Expected ${JSON.stringify(node.const)}.` };
  if (node.enum && !node.enum.includes(value)) return { path, message: `Expected one of ${node.enum.map((v) => JSON.stringify(v)).join(", ")}.` };
  if (typeof value === "string") {
    if (node.minLength !== undefined && value.length < node.minLength) return { path, message: `At least ${node.minLength} characters.` };
    if (node.maxLength !== undefined && value.length > node.maxLength) return { path, message: `At most ${node.maxLength} characters.` };
    if (node.pattern && !new RegExp(node.pattern, "u").test(value)) return { path, message: `Does not match ${node.pattern}.` };
    if (node.format === "date-time" && (!DATE_TIME.test(value) || Number.isNaN(Date.parse(value)))) return { path, message: "Expected an RFC 3339 date-time." };
    if (node.format === "uri" && !URL.canParse(value)) return { path, message: "Expected an absolute URI." };
  }
  if (typeof value === "number") {
    if (node.minimum !== undefined && value < node.minimum) return { path, message: `At least ${node.minimum}.` };
    if (node.maximum !== undefined && value > node.maximum) return { path, message: `At most ${node.maximum}.` };
    if (node.exclusiveMinimum !== undefined && value <= node.exclusiveMinimum) return { path, message: `Greater than ${node.exclusiveMinimum}.` };
  }
  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) return { path, message: `At least ${node.minItems} items.` };
    if (node.maxItems !== undefined && value.length > node.maxItems) return { path, message: `At most ${node.maxItems} items.` };
    if (node.items) {
      for (const [i, item] of value.entries()) {
        const failed = check(item, node.items, pointer(path, i));
        if (failed) return failed;
      }
    }
  }
  if (typeOf(value) === "object") {
    const object = value as Record<string, unknown>;
    for (const key of node.required ?? []) {
      if (!Object.hasOwn(object, key)) return { path: pointer(path, key), message: "Required." };
    }
    if (node.maxProperties !== undefined && Object.keys(object).length > node.maxProperties) return { path, message: `At most ${node.maxProperties} properties.` };
    for (const [key, child] of Object.entries(object)) {
      const at = pointer(path, key);
      if (node.propertyNames) {
        const failed = check(key, node.propertyNames, at);
        if (failed) return { path: at, message: `Property name: ${failed.message}` };
      }
      let matched = false;
      if (node.properties && Object.hasOwn(node.properties, key)) {
        matched = true;
        const failed = check(child, node.properties[key], at);
        if (failed) return failed;
      }
      for (const [pattern, sub] of Object.entries(node.patternProperties ?? {})) {
        if (new RegExp(pattern, "u").test(key)) {
          matched = true;
          const failed = check(child, sub, at);
          if (failed) return failed;
        }
      }
      if (!matched) {
        if (node.additionalProperties === false) return { path: at, message: "Unknown field." };
        if (node.additionalProperties && typeof node.additionalProperties === "object") {
          const failed = check(child, node.additionalProperties, at);
          if (failed) return failed;
        }
      }
    }
  }
  if (node.anyOf) {
    const failures = node.anyOf.map((sub) => check(value, sub, path));
    if (failures.every(Boolean)) return { path, message: "A report needs a message, an annotation or an attachment." };
  }
  return null;
}

/** Schema validation alone: the first failure, or null. */
export function validateSchema(value: unknown): Invalid | null {
  return check(value, schema, "");
}

/**
 * Applies the bounds of Settled 7 by truncating rather than refusing: the last 200 console
 * entries of 2000 characters, the last 100 network lines with query strings removed unless
 * `keepQuery`, the last 50 actions, and no typed text on an input action. Returns a copy.
 */
export function normalize(raw: unknown, options: { keepQuery?: boolean } = {}): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const envelope = structuredClone(raw) as Record<string, unknown>;
  const context = envelope.context as Record<string, unknown> | undefined;
  if (!context || typeof context !== "object" || Array.isArray(context)) return envelope;
  const log = context.console as { entries?: unknown; truncated?: boolean } | undefined;
  if (log && Array.isArray(log.entries)) {
    if (log.entries.length > LIMITS.console) { log.entries = log.entries.slice(-LIMITS.console); log.truncated = true; }
    for (const entry of log.entries as Record<string, unknown>[]) {
      if (entry && typeof entry.text === "string" && entry.text.length > LIMITS.consoleText) { entry.text = entry.text.slice(0, LIMITS.consoleText); log.truncated = true; }
    }
  }
  const network = context.network as { entries?: unknown; truncated?: boolean } | undefined;
  if (network && Array.isArray(network.entries)) {
    if (network.entries.length > LIMITS.network) { network.entries = network.entries.slice(-LIMITS.network); network.truncated = true; }
    if (!options.keepQuery) {
      for (const entry of network.entries as Record<string, unknown>[]) {
        if (entry && typeof entry.url === "string") entry.url = entry.url.replace(/[?#].*$/s, "");
      }
    }
  }
  const actions = context.actions as { entries?: unknown } | undefined;
  if (actions && Array.isArray(actions.entries)) {
    if (actions.entries.length > LIMITS.actions) actions.entries = actions.entries.slice(-LIMITS.actions);
    for (const entry of actions.entries as Record<string, unknown>[]) {
      const target = entry?.target as Record<string, unknown> | undefined;
      if (entry?.type === "input" && target && typeof target === "object") delete target.text;
    }
  }
  return envelope;
}

/** The checks the schema can't express. Run after validateSchema passes. */
export function validateRefs(envelope: Envelope): Invalid | null {
  const attachments = envelope.attachments ?? [];
  const ids = new Set<string>();
  for (const [i, a] of attachments.entries()) {
    if (ids.has(a.id)) return { path: `/attachments/${i}/id`, message: "Attachment ids must be unique." };
    ids.add(a.id);
  }
  const shots = attachments.filter((a) => a.type === "screenshot" || a.type === "image");
  if (shots.length > LIMITS.screenshots) return { path: "/attachments", message: `At most ${LIMITS.screenshots} screenshots.` };
  for (const [i, n] of (envelope.annotations ?? []).entries()) {
    if (!ids.has(n.attachment)) return { path: `/annotations/${i}/attachment`, message: "Names no attachment of this report." };
  }
  const text = (envelope.annotations ?? []).reduce((sum, n) => sum + (n.text?.length ?? 0), 0);
  if (text > LIMITS.annotationText) return { path: "/annotations", message: `At most ${LIMITS.annotationText} characters of annotation text in total.` };
  const hierarchy = envelope.context?.hierarchy;
  if (hierarchy) {
    const target = attachments.find((a) => a.id === hierarchy.attachment);
    if (!target || target.type !== "hierarchy") return { path: "/context/hierarchy/attachment", message: "Names no attachment of type hierarchy." };
  }
  if ((envelope.client.kind === "extension" || envelope.client.kind === "system") && !envelope.context?.surface) {
    return { path: "/context/surface", message: "Required for extension and system clients." };
  }
  return null;
}

/** Normalize, then schema, then references. */
export function parseEnvelope(raw: unknown, options: { keepQuery?: boolean } = {}): { envelope: Envelope } | { invalid: Invalid } {
  const value = normalize(raw, options);
  const invalid = validateSchema(value) ?? validateRefs(value as Envelope);
  return invalid ? { invalid } : { envelope: value as Envelope };
}

/** The largest size the relay accepts for an attachment of this type. */
export function maxBytes(type: EnvelopeAttachment["type"]): number {
  switch (type) {
    case "screenshot":
    case "image":
      return LIMITS.imageBytes;
    case "log":
    case "har":
    case "hierarchy":
      return LIMITS.smallBytes;
    case "audio":
      return LIMITS.audioBytes;
    default:
      return LIMITS.fileBytes;
  }
}

/** The report's one-line title: the first line of the message, else the first annotation's text. */
export function envelopeTitle(envelope: Envelope): string {
  const source = envelope.message?.trim() || envelope.annotations?.find((a) => a.text?.trim())?.text || "";
  const first = source.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  if (!first) {
    const where = envelope.context?.surface?.appName ?? envelope.context?.page?.title ?? envelope.product;
    return `Feedback from ${where}`;
  }
  return first.length <= 80 ? first : `${first.slice(0, 79).trimEnd()}…`;
}
