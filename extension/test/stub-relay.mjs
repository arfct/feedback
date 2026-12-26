// A stand-in for the relay, for the extension's tests and for trying the extension by
// hand. Serves the routes the extension calls:
//   POST /v1/auth/device, POST /v1/auth/device/poll   device flow (approves on the second poll)
//   GET  /v2/products/resolve?origin=, GET /v2/products
//   POST /v2/reports   multipart; the report part is validated against
//                      schema/report.v2.schema.json with ajv, parts are checked against
//                      the attachments, and the same id returns the first receipt.
//   GET  /_stub/reports   what was received, for tests
//   POST /_stub/fail      { count } makes the next `count` POST /v2/reports answer 503
//
// Usage: node test/stub-relay.mjs [port]   (default 8811)

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const here = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = join(here, "../../schema/report.v2.schema.json");
export const STUB_TOKEN = "gho_stub_token_for_tests";

export function validator() {
  const ajv = new Ajv2020({ allErrors: false, strict: false });
  addFormats(ajv);
  return ajv.compile(JSON.parse(readFileSync(SCHEMA_PATH, "utf8")));
}

/**
 * Parses a multipart/form-data body into parts.
 * @param {Buffer} body @param {string} contentType
 * @returns {{ name: string, filename?: string, type?: string, data: Buffer }[]}
 */
export function parseMultipart(body, contentType) {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  if (!boundary) throw new Error("no boundary");
  const delimiter = Buffer.from("--" + (boundary[1] ?? boundary[2]));
  const parts = [];
  let start = body.indexOf(delimiter);
  while (start >= 0) {
    start += delimiter.length;
    if (body.slice(start, start + 2).toString() === "--") break;
    start += 2; // CRLF
    const next = body.indexOf(delimiter, start);
    if (next < 0) break;
    const part = body.slice(start, next - 2);
    const split = part.indexOf("\r\n\r\n");
    const head = part.slice(0, split).toString();
    const data = part.slice(split + 4);
    const disposition = /content-disposition:[^\r\n]*/i.exec(head)?.[0] ?? "";
    const name = /\bname="([^"]*)"/.exec(disposition)?.[1] ?? "";
    const filename = /\bfilename="([^"]*)"/.exec(disposition)?.[1];
    const type = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim();
    parts.push({ name, filename, type, data });
    start = next;
  }
  return parts;
}

/**
 * @param {{ port?: number, products?: Record<string, { id: string, name?: string, keepQuery?: boolean }[]>, readable?: { id: string, name?: string }[] }} [options]
 */
export function startStub({ port = 8811, products = {}, readable = [{ id: "menagerie", name: "Menagerie" }, { id: "difference-engine", name: "Difference Engine" }] } = {}) {
  const validate = validator();
  /** @type {{ envelope: any, parts: { name: string, type?: string, bytes: number, data: Buffer }[], headers: Record<string, any>, valid: boolean, errors: any }[]} */
  const reports = [];
  /** @type {Map<string, any>} */
  const receipts = new Map();
  const polls = new Map();
  let failNext = 0;
  let number = 100;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const send = (/** @type {number} */ status, /** @type {unknown} */ data) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      });
      res.end(JSON.stringify(data));
    };
    const route = `${req.method} ${url.pathname}`;
    const authorized = req.headers.authorization === `token ${STUB_TOKEN}`;
    try {
      if (req.method === "OPTIONS") return send(204, {});
      switch (route) {
        case "POST /v1/auth/device":
          return send(200, { device_code: "stub-device", user_code: "ADA-1815", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 1 });
        case "POST /v1/auth/device/poll": {
          const { device_code } = JSON.parse(body.toString() || "{}");
          const n = (polls.get(device_code) ?? 0) + 1;
          polls.set(device_code, n);
          return send(200, n < 2 ? { error: "authorization_pending" } : { access_token: STUB_TOKEN, token_type: "bearer", scope: "repo" });
        }
        case "GET /v2/products/resolve":
          if (!authorized) return send(401, { error: "no_credential", message: "Send a GitHub token." });
          return send(200, { products: products[url.searchParams.get("origin") ?? ""] ?? [] });
        case "GET /v2/products":
          if (!authorized) return send(401, { error: "no_credential", message: "Send a GitHub token." });
          return send(200, { products: readable.map((p) => ({ ...p, canPush: true })) });
        case "POST /v2/reports": {
          if (failNext > 0) {
            failNext--;
            return send(503, { error: "unavailable", message: "The stub was told to fail." });
          }
          const parts = parseMultipart(body, String(req.headers["content-type"] ?? ""));
          const reportPart = parts.find((p) => p.name === "report");
          if (!reportPart) return send(400, { error: "invalid_envelope", message: "No report part." });
          const envelope = JSON.parse(reportPart.data.toString("utf8"));
          const valid = validate(envelope);
          const record = {
            envelope,
            parts: parts.filter((p) => p.name !== "report").map((p) => ({ name: p.name, type: p.type, bytes: p.data.length, data: p.data })),
            headers: req.headers,
            valid: Boolean(valid),
            errors: validate.errors,
          };
          reports.push(record);
          if (!valid) return send(400, { error: "invalid_envelope", message: validate.errors?.[0]?.message ?? "invalid", path: validate.errors?.[0]?.instancePath });
          if (!authorized) return send(401, { error: "no_credential", message: "Extension reports need a GitHub token." });
          for (const attachment of envelope.attachments ?? []) {
            const part = record.parts.find((p) => p.name === attachment.id);
            if (!part) return send(422, { error: "missing_part", message: `No part for ${attachment.id}.` });
          }
          const first = receipts.get(envelope.id);
          if (first) return send(200, { ...first, replayed: true });
          const receipt = {
            id: envelope.id,
            number: ++number,
            status: "new",
            statusUrl: `http://127.0.0.1:${port}/r/${envelope.id}#st_stub`,
            deliveries: [{ adapter: "github", state: "delivered", url: `https://github.com/arfct/${envelope.product}/issues/${number}` }],
            replayed: false,
          };
          receipts.set(envelope.id, receipt);
          return send(201, receipt);
        }
        case "GET /_stub/reports":
          return send(200, reports.map(({ envelope, parts, valid, errors, headers }) => ({ envelope, valid, errors, authorization: headers.authorization ?? null, parts: parts.map(({ name, type, bytes }) => ({ name, type, bytes })) })));
        case "POST /_stub/fail":
          failNext = Number(JSON.parse(body.toString() || "{}").count ?? 1);
          return send(200, { failNext });
        default:
          return send(404, { error: "not_found", message: route });
      }
    } catch (e) {
      return send(500, { error: "stub_error", message: String(e) });
    }
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      ({ port } = /** @type {import("node:net").AddressInfo} */ (server.address()));
      resolve({
        port,
        reports,
        url: `http://127.0.0.1:${port}`,
        failNext: (/** @type {number} */ n) => { failNext = n; },
        close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
      });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 8811);
  const stub = await startStub({ port, products: { "http://127.0.0.1:8812": [{ id: "menagerie", name: "Menagerie" }] } });
  console.log(`Stub relay on ${stub.url}`);
}
