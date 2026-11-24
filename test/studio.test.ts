import { env } from "cloudflare:workers";
import { SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { FetchRouter } from "./fetch-router";
import { api, repoJson, REPO } from "./helpers";
import type { ProductConfig } from "../src/products";

const app = "https://author.example.test";
const productConfig: ProductConfig = {
  repo: REPO,
  origins: [app, "https://other.example.test"],
  workspaceIteration: "first",
};
function call(
  path = "",
  method = "GET",
  input?: unknown,
  options: { origin?: string; token?: string; iteration?: string; product?: string } = {},
) {
  const headers = new Headers({ Origin: options.origin ?? app });
  if (options.token !== "") headers.set("Authorization", "token " + (options.token ?? "reviewer"));
  if (method !== "GET") headers.set("X-Feedback-Session", options.iteration ?? "first");
  if (input !== undefined)
    headers.set("Content-Type", input instanceof Uint8Array ? "image/png" : "application/json");
  return SELF.fetch(
    "https://relay.example.test/v1/studio" + path + "?product=" + (options.product ?? "test-studio"),
    {
      method,
      headers,
      body:
        input === undefined
          ? undefined
          : input instanceof Uint8Array
            ? new Blob([new Uint8Array(input)])
            : JSON.stringify(input),
    },
  );
}
const add = (id: string) => ({
  action: "add",
  id,
  text: "The page",
  route: "/plans",
  device: "phone",
  theme: "dark",
  wholePage: true,
});
describe("hosted page review workspace", () => {
  beforeEach(() => {
    env.PRODUCTS = { "test-studio": productConfig, sheet: { repo: REPO, origins: [app] } };
  });
  it("requires opt-in, the registered origin and the viewer's own repository access", async () => {
    expect((await call("", "GET", undefined, { product: "sheet" })).status).toBe(404);
    expect((await call("", "GET", undefined, { origin: "https://outside.test" })).status).toBe(403);
    expect((await call("", "GET", undefined, { token: "" })).status).toBe(401);
    new FetchRouter().json("read-only repository", api("/repos/" + REPO), repoJson(false));
    expect((await call()).status).toBe(403);
  });
  it("stores an edit and a grouped draft, rejects stale sessions, and isolates application origins", async () => {
    new FetchRouter().json("repo", api("/repos/" + REPO), repoJson(true), -1);
    expect((await call("", "POST", add("p1"), { iteration: "stale" })).status).toBe(409);
    expect((await call("", "POST", add("p1"))).status).toBe(200);
    expect((await call("", "POST", add("p2"))).status).toBe(200);
    expect(
      (await call("", "POST", { action: "edit", id: "p1", previousText: "The page", text: "Changed" }))
        .status,
    ).toBe(200);
    const body = { action: "convert", mode: "combined", ids: ["p1", "p2"], requestId: "g1" };
    expect((await call("", "POST", body)).status).toBe(200);
    const again = await (await call("", "POST", body)).json<{ issues: { body: string }[] }>();
    expect(again.issues).toHaveLength(1);
    expect(again.issues[0].body).toContain("https://author.example.test/plans?feedback-note=p1");
    expect(
      (
        await (
          await call("", "GET", undefined, { origin: "https://other.example.test" })
        ).json<{ notes: unknown[] }>()
      ).notes,
    ).toEqual([]);
    env.PRODUCTS = { "test-studio": { ...productConfig, workspaceIteration: "second" } };
    expect((await (await call()).json<{ notes: unknown[] }>()).notes).toEqual([]);
    expect(await (await call("/archive/p1")).json()).toMatchObject({ text: "Changed", iteration: "first" });
  });
  it("round-trips immutable screenshot bytes and honors operator automatic filing defaults", async () => {
    new FetchRouter().json("repo", api("/repos/" + REPO), repoJson(true), -1);
    env.ORG_DEFAULTS = { [REPO.split("/")[0]]: { autoCreateIssues: true } };
    expect(await (await call()).json()).toMatchObject({ autoCreateIssues: true });
    env.PRODUCTS = { "test-studio": { ...productConfig, autoCreateIssues: false } };
    expect(await (await call()).json()).toMatchObject({ autoCreateIssues: false });
    const preflight = await SELF.fetch("https://relay.example.test/v1/studio/snapshots/pixel", {
      method: "OPTIONS",
      headers: { Origin: app, "Access-Control-Request-Method": "PUT" },
    });
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(app);
    expect(preflight.headers.get("Access-Control-Allow-Headers")).toContain("X-Feedback-Session");
    expect(preflight.headers.get("Access-Control-Allow-Methods")).toContain("PUT");
    expect((await call("", "POST", add("pixel"))).status).toBe(200);
    const png = Uint8Array.from(
      atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WL9raUAAAAASUVORK5CYII="),
      (c) => c.charCodeAt(0),
    );
    expect((await call("/snapshots/pixel", "PUT", png)).status).toBe(200);
    expect((await call("/snapshots/pixel", "PUT", png)).status).toBe(200);
    const image = await call("/snapshots/pixel");
    expect(image.headers.get("Cache-Control")).toContain("no-store");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(png);
    expect(
      (await call("/snapshots/pixel", "GET", undefined, { origin: "https://other.example.test" })).status,
    ).toBe(404);
  });
});
