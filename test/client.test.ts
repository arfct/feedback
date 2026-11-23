import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("GET /v1/feedback.js", () => {
  it("serves the bundled sheet to any page", async () => {
    const res = await SELF.fetch("https://feedback.artifact.com/v1/feedback.js", { headers: { Origin: "https://example.com" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const code = await res.text();
    expect(code).toContain('customElements.define("artifact-feedback"');
    // modern-screenshot is bundled in, so no bare import is left for a browser to fail on.
    expect(code).not.toMatch(/import\(\s*["']modern-screenshot["']\s*\)/);
  });

  it("points the sheet at the relay it was loaded from", async () => {
    const code = await (await SELF.fetch("https://relay.example.org/v1/feedback.js")).text();
    expect(code).toContain('"https://relay.example.org"');
    expect(code).not.toContain('"https://feedback.artifact.com"');
  });
});
