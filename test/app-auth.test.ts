import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FetchRouter } from "./fetch-router";
import { MENAGERIE, REPO, api, repoJson } from "./helpers";

const RELAY = "https://relay.example.test";
const APP = "com.example.menagerie";
const RETURN = `revision.${APP}://signin`;
const VERIFIER = "a-verifier-only-the-app-that-started-this-knows";
const original = { PRODUCTS: env.PRODUCTS };

beforeAll(() => {
  env.PRODUCTS = {
    menagerie: { repo: REPO, origins: [MENAGERIE], surfaces: { bundleIds: [APP], packages: ["com.example.android"] } },
    one: { repo: "arfct/one", origins: [], surfaces: { bundleIds: ["com.example.twice"] } },
    two: { repo: "arfct/two", origins: [], surfaces: { bundleIds: ["com.example.twice"] } },
  };
});
afterAll(() => Object.assign(env, original));

async function challengeFor(verifier: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const start = (challenge: string, returnUrl = RETURN, cookie = "", product = `app:${APP}`) =>
  SELF.fetch(`${RELAY}/v1/auth/start?${new URLSearchParams({ product, return: returnUrl, challenge })}`, { redirect: "manual", headers: { Cookie: cookie } });
const cookieOf = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(name))!.split(";")[0];
const exchange = (code: string, verifier: string) => SELF.fetch(`${RELAY}/v1/auth/exchange`, { method: "POST", body: JSON.stringify({ code, verifier }) });
const confirm = (ticket: string, cookie: string) =>
  SELF.fetch(`${RELAY}/v1/auth/confirm`, { method: "POST", redirect: "manual", headers: { Cookie: cookie }, body: new URLSearchParams({ ticket }) });

/** Through GitHub to the confirmation page. */
async function toConfirmation() {
  const begun = await start(await challengeFor(VERIFIER));
  const state = new URL(begun.headers.get("Location")!).searchParams.get("state")!;
  new FetchRouter().json("exchange", (url) => url.pathname === "/login/oauth/access_token", { access_token: "gho_real" }).json("user", api("/user"), { login: "ada" });
  const page = await SELF.fetch(`${RELAY}/auth/callback?code=c&state=${encodeURIComponent(state)}`, { redirect: "manual", headers: { Cookie: cookieOf(begun, "feedback_oauth=") } });
  const body = await page.text();
  return { page, body, state, ticket: /name="ticket" value="([^"]+)"/.exec(body)![1], confirmCookie: cookieOf(page, "feedback_confirm="), session: cookieOf(page, "__Host-revision_arfct=") };
}
async function codeFrom(ticket: string, cookie: string) {
  const res = await confirm(ticket, cookie);
  expect(res.status).toBe(303);
  const location = res.headers.get("Location")!;
  expect(location.startsWith(`${RETURN}?code=`)).toBe(true);
  return location.slice(`${RETURN}?code=`.length);
}

describe("an app that names no product", () => {
  const settings = (product: string) => SELF.fetch(`${RELAY}/v1/settings?product=${encodeURIComponent(product)}`);
  it("is found by its bundle ID or package name", async () => {
    for (const id of [APP, "com.example.android"]) expect(await (await settings(`app:${id}`)).json()).toMatchObject({ product: "menagerie" });
  });
  it("learns whether it can sign in through the browser", async () => {
    const offered = async (app: string) => ((await (await SELF.fetch(`${RELAY}/v1/settings?product=menagerie&app=${app}`)).json()) as { appSignIn?: boolean }).appSignIn;
    expect(await offered(APP)).toBe(true);
    expect(await offered("com.example.nobody")).toBe(false);
    expect(await offered("")).toBeUndefined();
  });
  it("is refused when no product, or more than one, lists it", async () => {
    for (const id of ["com.example.nobody", "com.example.twice", ""]) expect((await settings(`app:${id}`)).status, id).toBe(404);
  });
});

describe("app sign-in", () => {
  it("asks the person, then gives the app a grant for its product and no GitHub token", async () => {
    const { page, body, ticket, confirmCookie } = await toConfirmation();
    expect(page.status).toBe(200);
    expect(body).toContain("@ada");
    expect(body).toContain(APP);
    expect(body).not.toContain("gho_real");
    const res = await exchange(await codeFrom(ticket, confirmCookie), VERIFIER);
    const { token, login } = (await res.json()) as { token: string; login: string };
    expect(login).toBe("ada");
    expect(token).toMatch(/^rvs_/);
    new FetchRouter().json("user", api("/user"), { login: "ada" }).json("repo", api(`/repos/${REPO}`), repoJson(true));
    const who = await SELF.fetch(`${RELAY}/v1/whoami?product=${encodeURIComponent(`app:${APP}`)}`, { headers: { Authorization: "token " + token } });
    expect(await who.json()).toEqual({ login: "ada", canWrite: true });
  });

  it("skips GitHub, but not the question, for a browser already signed in", async () => {
    const { session } = await toConfirmation();
    new FetchRouter().json("user", api("/user"), { login: "ada" });
    const res = await start(await challengeFor(VERIFIER), RETURN, session);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Continue");
  });

  it("refuses a code without its verifier, and any value signed for another step", async () => {
    const { ticket, state, confirmCookie } = await toConfirmation();
    const code = await codeFrom(ticket, confirmCookie);
    expect((await exchange(code, "another app's guess")).status).toBe(400);
    for (const wrong of [ticket, state]) expect((await exchange(wrong, VERIFIER)).status).toBe(400);
    for (const wrong of [code, state]) expect((await confirm(wrong, confirmCookie)).status).toBe(400);
  });

  it("refuses a confirmation from another browser", async () => {
    const { ticket } = await toConfirmation();
    expect((await confirm(ticket, "feedback_confirm=other")).status).toBe(400);
  });

  it("refuses a missing challenge and an app the product doesn't list", async () => {
    expect((await start("")).status).toBe(400);
    const challenge = await challengeFor(VERIFIER);
    for (const url of ["revision.com.evil://signin", `${RETURN}/x`, `revision.${APP}://other`]) expect((await start(challenge, url)).status, url).toBe(400);
  });
});
