import { SELF } from "cloudflare:test";
import multiFixture from "../fixtures/report-multi.json";
import { FetchRouter, type Call } from "./fetch-router";

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
export const GIF = new TextEncoder().encode("GIF89a........");
export const MENAGERIE = "https://menagerie.fyi";
export const REPO = "arfct/menagerie";
export const ATTACHMENT_URL = "https://github.com/user-attachments/assets/0000-test";

let address = 0;
/** A fresh address per report, so the rate limit only bites where a test means it to. */
export const nextAddress = () => `203.0.113.${++address % 250}`;

export interface ReportInput {
  product?: string;
  message?: string;
  image?: Uint8Array | null;
  imageType?: string;
  meta?: unknown;
  token?: string;
  origin?: string | null;
  ip?: string;
  assign?: boolean;
}

export function report(input: ReportInput = {}): Promise<Response> {
  const form = new FormData();
  form.set("product", input.product ?? "menagerie");
  form.set("message", input.message ?? "The sort menu doesn't open");
  if (input.image !== null) form.set("image", new File([input.image ?? PNG], "shot.png", { type: input.imageType ?? "image/png" }));
  if (input.meta !== undefined) form.set("meta", JSON.stringify(input.meta));
  if (input.assign) form.set("assign", "1");
  const headers = new Headers({ "CF-Connecting-IP": input.ip ?? nextAddress() });
  if (input.origin !== null) headers.set("Origin", input.origin ?? MENAGERIE);
  if (input.token) headers.set("Authorization", `token ${input.token}`);
  return SELF.fetch("https://relay.example.test/v1/reports", { method: "POST", body: form, headers });
}

export const api = (path: string) => (url: URL) => url.hostname === "api.github.com" && url.pathname === path;
export const apiCall = (method: string, path: string) => (url: URL, call: Call) => call.method === method && api(path)(url);
export const uploads = (url: URL) => url.hostname === "uploads.github.com" && url.pathname === "/user-attachments/assets";
export const tokenOf = (call: Call) => call.headers.get("Authorization");

export function repoJson(push: boolean) {
  return { id: 42, full_name: REPO, default_branch: "main", permissions: { push, pull: true } };
}

/** The calls a report filed by `token` makes after the repo lookup: upload, label, issue. */
export function filing(router: FetchRouter, number = 7): FetchRouter {
  return router
    .on("upload", uploads, () => Response.json({ url: ATTACHMENT_URL }, { status: 201 }))
    .on("label", apiCall("POST", `/repos/${REPO}/labels`), () => Response.json({}, { status: 422 }))
    .on("issue", apiCall("POST", `/repos/${REPO}/issues`), () => Response.json({ html_url: `https://github.com/${REPO}/issues/${number}`, number }, { status: 201 }));
}

export function issueBody(router: FetchRouter): { title: string; body: string; labels: string[] } {
  const call = router.calls.find((c) => c.method === "POST" && c.url.pathname === `/repos/${REPO}/issues`);
  if (!call?.body) throw new Error("no issue was created");
  return JSON.parse(call.body);
}

/** A different, still valid PNG for each screenshot, so the tests can tell them apart. */
export const shot = (index: number) => new Uint8Array([...PNG, index]);

/** The form exactly as fixtures/report-multi.json lists its fields, in that order. */
export function multiForm(product = multiFixture.product, images = multiFixture.images): FormData {
  const form = new FormData();
  const values: Record<string, string> = {
    product,
    message: multiFixture.message,
    meta: JSON.stringify(multiFixture.meta),
    review: "1",
    pins: JSON.stringify(multiFixture.pins),
    shots: JSON.stringify(multiFixture.shots),
  };
  let index = 0;
  for (const field of multiFixture.expect.fields) {
    if (field === "image") {
      if (index < images) form.append("image", new File([shot(index)], `shot-${index}.png`, { type: "image/png" }));
      index += 1;
    } else form.append(field, values[field]);
  }
  for (; index < images; index += 1) form.append("image", new File([shot(index)], `shot-${index}.png`, { type: "image/png" }));
  return form;
}

