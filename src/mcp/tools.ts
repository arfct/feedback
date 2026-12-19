// The MCP tools (docs/plans/2026-12-19-platform.md, "Agent interface"): their names,
// descriptions and JSON Schema inputs, and a small validator for those inputs.
// The handlers that run them are in ./handlers.ts.

export const STATUSES = ["new", "triaged", "claimed", "fix_proposed", "fixed", "verified", "declined", "duplicate"] as const;
export type Status = (typeof STATUSES)[number];
/** What an agent may set without a person (Open 7). `fixed` comes from a person or a CI iteration. */
export const AGENT_STATUSES = ["triaged", "fix_proposed", "duplicate", "declined"] as const;
export const LINK_KINDS = ["pull_request", "commit", "preview", "issue"] as const;

export const CLAIM_DEFAULT_MINUTES = 30;
export const CLAIM_MAX_MINUTES = 120;
export const LIST_DEFAULT_LIMIT = 25;
export const LIST_MAX_LIMIT = 100;
export const MAX_REPLY = 10_000;

interface JsonSchema {
  type: "object";
  properties: Record<string, Record<string, unknown>>;
  required?: string[];
  additionalProperties: false;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
}

const UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
const reportId = { type: "string", pattern: UUID, description: "The report id, a UUID." };
const product = { type: "string", pattern: "^[a-z0-9][a-z0-9_-]{0,63}$", description: "The product name, as in the relay's configuration." };

export const TOOLS: ToolDefinition[] = [
  {
    name: "list_reports",
    title: "List reports",
    description: "Lists a product's stored reports, newest first, as the YAML front matter of each. Needs push access to the product's repository.",
    inputSchema: {
      type: "object",
      properties: {
        product,
        status: { type: "string", enum: [...STATUSES], description: "Only reports with this status." },
        iteration: { type: "string", pattern: "^[A-Za-z0-9._-]{1,64}$", description: "Only reports made against this iteration (context.app.iteration)." },
        since: { type: "string", format: "date-time", description: "Only reports created at or after this time." },
        limit: { type: "integer", minimum: 1, maximum: LIST_MAX_LIMIT, default: LIST_DEFAULT_LIMIT },
      },
      required: ["product"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_report",
    title: "Get a report",
    description: "One report with its annotations, errors, environment, attachments and thread. Markdown by default; json gives the stored envelope and the relay's fields.",
    inputSchema: {
      type: "object",
      properties: { id: reportId, format: { type: "string", enum: ["markdown", "json"], default: "markdown" } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_attachment",
    title: "Get an attachment",
    description: "An attachment's content: an image for screenshots and images up to 5 MB, text for logs, HAR files and view hierarchies.",
    inputSchema: {
      type: "object",
      properties: { id: reportId, attachment: { type: "string", pattern: "^[a-z][a-z0-9-]{0,31}$", description: "The attachment id, e.g. shot-1." } },
      required: ["id", "attachment"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "find_similar",
    title: "Find similar reports",
    description: "Reports in the same product with the same route and target, or similar text, each with a score from 0 to 1. Use it before working a report, to find duplicates.",
    inputSchema: { type: "object", properties: { id: reportId }, required: ["id"], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "claim_report",
    title: "Claim a report",
    description: `Takes a lease on a report so other agents leave it alone. The lease ends after minutes (default ${CLAIM_DEFAULT_MINUTES}, at most ${CLAIM_MAX_MINUTES}); claim again to extend it. Fails with the holder's login if someone else holds it.`,
    inputSchema: {
      type: "object",
      properties: { id: reportId, minutes: { type: "integer", minimum: 1, maximum: CLAIM_MAX_MINUTES, default: CLAIM_DEFAULT_MINUTES } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "release_report",
    title: "Release a report",
    description: "Ends your lease on a report.",
    inputSchema: { type: "object", properties: { id: reportId }, required: ["id"], additionalProperties: false },
    annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "reply",
    title: "Reply on a report",
    description: "Adds a reply to the report's thread. The reply is also posted to the report's primary destination, such as a comment on its GitHub issue.",
    inputSchema: {
      type: "object",
      properties: { id: reportId, text: { type: "string", minLength: 1, maxLength: MAX_REPLY } },
      required: ["id", "text"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
  },
  {
    name: "link",
    title: "Link a report",
    description: "Records a pull request, commit, preview or issue on the report's thread, and posts it to the primary destination.",
    inputSchema: {
      type: "object",
      properties: {
        id: reportId,
        kind: { type: "string", enum: [...LINK_KINDS] },
        url: { type: "string", format: "uri", pattern: "^https?://", maxLength: 2000 },
      },
      required: ["id", "kind", "url"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
  },
  {
    name: "set_status",
    title: "Set a report's status",
    description: "Agents may set triaged, fix_proposed, duplicate (with duplicateOf) or declined. fixed is set by a person or by an iteration registered from CI.",
    inputSchema: {
      type: "object",
      properties: {
        id: reportId,
        status: { type: "string", enum: [...STATUSES] },
        duplicateOf: { ...reportId, description: "With duplicate: the report this one repeats." },
        fixedIn: { type: "string", pattern: "^[A-Za-z0-9._-]{1,64}$", description: "With fixed: the iteration name." },
        note: { type: "string", maxLength: 1000 },
      },
      required: ["id", "status"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
  },
  {
    name: "watch_reports",
    title: "Watch for new reports and events",
    description: "Waits up to 25 seconds for new reports or thread events in a product after the cursor, then returns them and a new cursor. Pass after: \"0\" to start, or the cursor from the last call.",
    inputSchema: {
      type: "object",
      properties: { product, after: { type: "string", pattern: "^\\d{1,19}$", description: "The event cursor from the last call." } },
      required: ["product", "after"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

export class InvalidArguments extends Error {}

/**
 * Checks arguments against a tool's inputSchema: required, additionalProperties, type,
 * enum, pattern, minimum, maximum, minLength and maxLength. Fills defaults. Throws
 * InvalidArguments with the first failure.
 */
export function checkArguments(tool: ToolDefinition, input: unknown): Record<string, unknown> {
  if (input === undefined || input === null) input = {};
  if (typeof input !== "object" || Array.isArray(input)) throw new InvalidArguments("arguments must be an object");
  const args: Record<string, unknown> = { ...(input as Record<string, unknown>) };
  const { properties, required = [] } = tool.inputSchema;
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(properties, key)) throw new InvalidArguments(`unknown argument ${key}`);
  }
  for (const key of required) {
    if (args[key] === undefined) throw new InvalidArguments(`${key} is required`);
  }
  for (const [key, schema] of Object.entries(properties)) {
    const value = args[key];
    if (value === undefined) {
      if (schema.default !== undefined) args[key] = schema.default;
      continue;
    }
    const fail = (why: string) => new InvalidArguments(`${key} ${why}`);
    if (schema.type === "string") {
      if (typeof value !== "string") throw fail("must be a string");
      if (typeof schema.minLength === "number" && value.length < schema.minLength) throw fail(`must be at least ${schema.minLength} characters`);
      if (typeof schema.maxLength === "number" && value.length > schema.maxLength) throw fail(`must be at most ${schema.maxLength} characters`);
      if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) throw fail("has the wrong form");
      if (schema.format === "date-time" && Number.isNaN(Date.parse(value))) throw fail("must be a date-time");
      if (schema.format === "uri" && !URL.canParse(value)) throw fail("must be a URL");
    } else if (schema.type === "integer") {
      if (typeof value !== "number" || !Number.isInteger(value)) throw fail("must be an integer");
      if (typeof schema.minimum === "number" && value < schema.minimum) throw fail(`must be at least ${schema.minimum}`);
      if (typeof schema.maximum === "number" && value > schema.maximum) throw fail(`must be at most ${schema.maximum}`);
    }
    if (Array.isArray(schema.enum) && !schema.enum.includes(value)) throw fail(`must be one of ${schema.enum.join(", ")}`);
  }
  return args;
}

export const findTool = (name: unknown) => TOOLS.find((t) => t.name === name);
