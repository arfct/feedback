import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sweepSessions } from "../src/session";
import { FetchRouter } from "./fetch-router";
import { MENAGERIE, REPO, api, repoJson, report } from "./helpers";

const RELAY = "https://relay.example.test";
const SECOND = "https://second.example";
const OTHER = "https://other-org.example";
const original = { PRODUCTS: env.PRODUCTS };

beforeAll(() => {
  env.PRODUCTS = {
    menagerie: { repo: REPO, origins: [MENAGERIE] },
    second: { repo: "arfct/second", origins: [SECOND] },
    other: { repo: "elsewhere/other", origins: [OTHER] },
  };
});
afterAll(() => Object.assign(env, original));

const exchange = (url: URL) => url.hostname === "github.com" && url.pathname === "/login/oauth/access_token";
const start = (product: string, origin: string, cookie = "") =>
  SELF.fetch(`${RELAY}/v1/auth/start?product=${product}&return=${encodeURIComponent(`${origin}/`)}`, { redirect: "manual", headers: { Cookie: cookie } });
const fragment = (res: Response) => new URLSearchParams(new URL(res.headers.get("Location")!).hash.slice(1));
const whoami = (product: string, token: string) => SELF.fetch(`${RELAY}/v1/whoami?product=${product}`, { headers: { Authorization: "token " + token } });

/** Signs in to menagerie through GitHub: the page's grant and the browser's cookie for the relay. */
async function signIn(): Promise<{ grant: string; cookie: string; setCookie: string }> {
  const begun = await start("menagerie", MENAGERIE);
  const state = new URL(begun.headers.get("Location")!).searchParams.get("state")!;
  const nonce = begun.headers.get("Set-Cookie")!.split(";")[0];
  new FetchRouter().json("exchange", exchange, { access_token: "gho_real" }).json("user", api("/user"), { login: "ada" });
  const back = await SELF.fetch(`${RELAY}/auth/callback?code=c&state=${encodeURIComponent(state)}`, { redirect: "manual", headers: { Cookie: nonce } });
  const setCookie = back.headers.getSetCookie().find((c) => c.startsWith("__Host-revision_arfct="))!;
  return { grant: fragment(back).get("feedback_token")!, cookie: setCookie.split(";")[0], setCookie };
}

describe("shared sign-in", () => {
  it("keeps the GitHub token encrypted at the relay, behind a host-only cookie", async () => {
    const { setCookie } = await signIn();
    for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(setCookie).toContain(attribute);
    const { results } = await env.DB.prepare("SELECT * FROM sessions").all();
    expect(results.length).toBeGreaterThan(0);
    expect(JSON.stringify(results)).not.toContain("gho_real");
  });

  it("signs in a second product of the organization without GitHub's page", async () => {
    const { grant, cookie } = await signIn();
    new FetchRouter().json("user", api("/user"), { login: "ada" });
    const res = await start("second", SECOND, cookie);
    expect(new URL(res.headers.get("Location")!).origin).toBe(SECOND);
    expect(fragment(res).get("feedback_login")).toBe("ada");
    expect(fragment(res).get("feedback_token")).toMatch(/^rvs_/);
    expect(fragment(res).get("feedback_token")).not.toBe(grant);
  });

  it("sends another organization's product to GitHub", async () => {
    const { cookie } = await signIn();
    const res = await start("other", OTHER, cookie);
    expect(new URL(res.headers.get("Location")!).hostname).toBe("github.com");
  });

  it("uses the GitHub token for the grant's own product and refuses every other", async () => {
    const { grant } = await signIn();
    const router = new FetchRouter().json("user", api("/user"), { login: "ada" }).json("repo", api(`/repos/${REPO}`), repoJson(true));
    expect(await (await whoami("menagerie", grant)).json()).toEqual({ login: "ada", canWrite: true });
    expect(router.calls.every((c) => c.headers.get("Authorization") === "token gho_real")).toBe(true);

    const calls = new FetchRouter().calls;
    expect((await whoami("second", grant)).status).toBe(401);
    expect((await report({ product: "second", origin: SECOND, token: grant })).status).toBe(401);
    for (const path of ["/v1/inbox?product=second", "/v2/reports?product=second", "/v2/keys?product=second", "/v1/review?product=second&issue=1"]) {
      expect((await SELF.fetch(RELAY + path, { headers: { Authorization: "token " + grant } })).status, path).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it("lists only the grant's product, and ignores a scope the client claims", async () => {
    const { grant } = await signIn();
    new FetchRouter().json("user", api("/user"), { login: "ada" }, -1).json("repo", (url) => url.pathname.startsWith("/repos/"), repoJson(true), -1);
    const list = async (headers: Record<string, string>) => (await (await SELF.fetch(`${RELAY}/v2/products`, { headers })).json() as { products: { product: string }[] }).products.map((p) => p.product);
    expect(await list({ Authorization: "token " + grant, "X-Revision-Scope": "second" })).toEqual(["menagerie"]);
    expect(await list({ Authorization: "token gho_direct" })).toEqual(["menagerie", "second", "other"]);
  });

  it("goes back to GitHub when the token was revoked there", async () => {
    const { cookie, grant } = await signIn();
    new FetchRouter().on("user", api("/user"), () => new Response("", { status: 401 }));
    expect(new URL((await start("second", SECOND, cookie)).headers.get("Location")!).hostname).toBe("github.com");
    expect((await whoami("menagerie", grant)).status).toBe(401);
  });

  it("ends the sign-in for every product on sign-out", async () => {
    const { grant, cookie } = await signIn();
    const res = await SELF.fetch(`${RELAY}/v1/auth/signout`, { method: "POST", headers: { Authorization: "token " + grant, Origin: MENAGERIE } });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(MENAGERIE);
    expect((await whoami("menagerie", grant)).status).toBe(401);
    expect(new URL((await start("second", SECOND, cookie)).headers.get("Location")!).hostname).toBe("github.com");
  });

  it("expires after 90 days", async () => {
    await signIn();
    await sweepSessions(env, Date.now() + 91 * 86_400_000);
    for (const table of ["sessions", "session_grants"]) expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).toEqual({ n: 0 });
  });
});
