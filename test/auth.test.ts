import { SELF } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { FetchRouter } from "./fetch-router";
import { MENAGERIE, REPO, api, repoJson } from "./helpers";

const RELAY = "https://relay.example.test";
const github = (path: string) => (url: URL) => url.hostname === "github.com" && url.pathname === path;

async function start(returnUrl = `${MENAGERIE}/settings`) {
  const res = await SELF.fetch(`${RELAY}/v1/auth/start?product=menagerie&return=${encodeURIComponent(returnUrl)}`, { redirect: "manual" });
  const location = new URL(res.headers.get("Location") ?? "about:blank");
  const nonce = res.headers.get("Set-Cookie")?.match(/feedback_oauth=([^;]+)/)?.[1];
  return { res, location, state: location.searchParams.get("state") ?? "", nonce };
}

describe("web sign-in", () => {
  it("sends the browser to GitHub with repo scope and a signed state", async () => {
    const { res, location, nonce } = await start();
    expect(res.status).toBe(302);
    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(location.searchParams.get("client_id")).toBe("Ov23lit2es3xxQI6IrAA");
    expect(location.searchParams.get("scope")).toBe("repo");
    expect(location.searchParams.get("redirect_uri")).toBe(`${RELAY}/auth/callback`);
    expect(nonce).toBeTruthy();
  });

  it("uses the canonical public origin for the callback whatever host the request reached", async () => {
    const config = env as Partial<Env>;
    config.PUBLIC_ORIGIN = "https://canonical.example.test";
    try {
      const { location } = await start();
      expect(location.searchParams.get("redirect_uri")).toBe("https://canonical.example.test/auth/callback");
    } finally {
      delete config.PUBLIC_ORIGIN;
    }
  });

  it("refuses a return URL outside the product's origins", async () => {
    const res = await SELF.fetch(`${RELAY}/v1/auth/start?product=menagerie&return=${encodeURIComponent("https://evil.example/")}`, { redirect: "manual" });
    expect(res.status).toBe(400);
  });

  it("returns a grant in the fragment, never the query and never the GitHub token", async () => {
    const { state, nonce } = await start();
    const router = new FetchRouter()
      .json("exchange", github("/login/oauth/access_token"), { access_token: "gho_new", token_type: "bearer", scope: "repo" })
      .json("user", api("/user"), { login: "tester" });
    const res = await SELF.fetch(`${RELAY}/auth/callback?code=abc&state=${encodeURIComponent(state)}`, {
      redirect: "manual",
      headers: { Cookie: `feedback_oauth=${nonce}` },
    });
    expect(res.status).toBe(302);
    const back = new URL(res.headers.get("Location")!);
    expect(back.origin + back.pathname).toBe(`${MENAGERIE}/settings`);
    expect(back.search).toBe("");
    expect(new URLSearchParams(back.hash.slice(1)).get("feedback_token")).toMatch(/^rvs_[\w-]{43}$/);
    expect(back.href).not.toContain("gho_new");
    expect(new URLSearchParams(back.hash.slice(1)).get("feedback_login")).toBe("tester");
    router.assertAllUsed();
    const exchange = new URLSearchParams(router.calls[0].body ?? "");
    expect(exchange.get("client_secret")).toBe("oauth-secret");
    expect(exchange.get("code")).toBe("abc");
    expect(exchange.get("redirect_uri")).toBe(`${RELAY}/auth/callback`);
  });

  it("refuses a callback from a browser that didn't start the flow", async () => {
    const { state } = await start();
    const res = await SELF.fetch(`${RELAY}/auth/callback?code=abc&state=${encodeURIComponent(state)}`, {
      redirect: "manual",
      headers: { Cookie: "feedback_oauth=someone-else" },
    });
    expect(res.status).toBe(400);
  });

  it("refuses a tampered state", async () => {
    const { state, nonce } = await start();
    const [payload] = state.split(".");
    const res = await SELF.fetch(`${RELAY}/auth/callback?code=abc&state=${payload}.forged`, {
      redirect: "manual",
      headers: { Cookie: `feedback_oauth=${nonce}` },
    });
    expect(res.status).toBe(400);
  });

  it("passes a denied authorization back to the page", async () => {
    const { state, nonce } = await start();
    const res = await SELF.fetch(`${RELAY}/auth/callback?error=access_denied&state=${encodeURIComponent(state)}`, {
      redirect: "manual",
      headers: { Cookie: `feedback_oauth=${nonce}` },
    });
    expect(new URL(res.headers.get("Location")!).hash).toBe("#feedback_error=access_denied");
  });
});

describe("device flow", () => {
  it("proxies the device code request with repo scope", async () => {
    const router = new FetchRouter().json("device", github("/login/device/code"), { device_code: "d", user_code: "ABCD-1234", verification_uri: "https://github.com/login/device", interval: 5 });
    const res = await SELF.fetch(`${RELAY}/v1/auth/device`, { method: "POST" });
    expect(await res.json()).toMatchObject({ user_code: "ABCD-1234" });
    const sent = new URLSearchParams(router.calls[0].body ?? "");
    expect(sent.get("scope")).toBe("repo");
    expect(sent.get("client_id")).toBe("Ov23lit2es3xxQI6IrAA");
  });

  it("passes authorization_pending through while polling", async () => {
    new FetchRouter().json("poll", github("/login/oauth/access_token"), { error: "authorization_pending" });
    const res = await SELF.fetch(`${RELAY}/v1/auth/device/poll`, { method: "POST", body: JSON.stringify({ device_code: "d" }) });
    expect(await res.json()).toEqual({ error: "authorization_pending" });
  });

  it("requires a device code", async () => {
    const res = await SELF.fetch(`${RELAY}/v1/auth/device/poll`, { method: "POST", body: "{}" });
    expect(res.status).toBe(400);
  });
});

describe("whoami", () => {
  it("reports the login and whether issues will be the sender's own", async () => {
    new FetchRouter().json("user", api("/user"), { login: "tester" }).json("repo", api(`/repos/${REPO}`), repoJson(false));
    const res = await SELF.fetch(`${RELAY}/v1/whoami?product=menagerie`, { headers: { Authorization: "token t" } });
    expect(await res.json()).toEqual({ login: "tester", canWrite: false });
  });

  it("answers 401 for a token GitHub rejects", async () => {
    new FetchRouter().on("user", api("/user"), () => new Response("", { status: 401 }));
    const res = await SELF.fetch(`${RELAY}/v1/whoami?product=menagerie`, { headers: { Authorization: "token t" } });
    expect(res.status).toBe(401);
  });
});

describe("plumbing", () => {
  it("answers health with a version", async () => {
    const res = await SELF.fetch(`${RELAY}/v1/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });

  it("answers a preflight from a product origin and refuses others", async () => {
    const ok = await SELF.fetch(`${RELAY}/v1/reports`, { method: "OPTIONS", headers: { Origin: MENAGERIE } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(MENAGERIE);
    expect(ok.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
    const no = await SELF.fetch(`${RELAY}/v1/reports`, { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
    expect(no.status).toBe(403);
  });
});
