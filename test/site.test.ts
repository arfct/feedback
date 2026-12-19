import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const RELAY = "https://relay.example.test";
const html = { Accept: "text/html" };

describe("the static site", () => {
  it("serves each page after the relay's routes miss", async () => {
    for (const path of ["/", "/setup", "/docs", "/agents", "/download", "/privacy", "/support"]) {
      const res = await SELF.fetch(RELAY + path, { headers: html });
      expect(res.status, path).toBe(200);
      expect(res.headers.get("Content-Type"), path).toContain("text/html");
    }
    const llms = await SELF.fetch(`${RELAY}/llms.txt`);
    expect(llms.status).toBe(200);
    expect(llms.headers.get("Content-Type")).toContain("text/plain");
  });

  it("serves one status page for every report id", async () => {
    const res = await SELF.fetch(`${RELAY}/r/6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03`, { headers: html });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('data-page="status"');
  });

  it("leaves existing routes to the relay", async () => {
    const health = await SELF.fetch(`${RELAY}/v1/health`);
    expect(await health.json()).toMatchObject({ ok: true });
    const review = await SELF.fetch(`${RELAY}/review`);
    expect(review.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    const inbox = await SELF.fetch(`${RELAY}/inbox`);
    expect(inbox.headers.get("X-Frame-Options")).toBe("DENY");
    const client = await SELF.fetch(`${RELAY}/v1/feedback.js`);
    expect(client.headers.get("Content-Type")).toContain("text/javascript");
  });

  it("answers an API miss as JSON, never as a page", async () => {
    for (const [method, path] of [["GET", "/v1/nope"], ["GET", "/v2/schema/report.json"], ["POST", "/mcp"], ["POST", "/setup"], ["GET", "/auth/nope"]]) {
      const res = await SELF.fetch(RELAY + path, { method, headers: html });
      expect(res.status, path).toBe(404);
      expect(await res.json(), path).toMatchObject({ error: "not_found" });
    }
  });

  it("answers an unknown page with the 404 page for a browser and JSON otherwise", async () => {
    const page = await SELF.fetch(`${RELAY}/nope`, { headers: html });
    expect(page.status).toBe(404);
    expect(await page.text()).toContain("No page at this address");
    const api = await SELF.fetch(`${RELAY}/nope`);
    expect(api.status).toBe(404);
    expect(await api.json()).toMatchObject({ error: "not_found" });
  });

  it("does not serve the site's tests or readmes", async () => {
    for (const path of ["/test/package.json", "/README.md", "/mock/README.md"]) {
      expect((await SELF.fetch(RELAY + path)).status, path).toBe(404);
    }
  });
});
