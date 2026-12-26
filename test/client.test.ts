import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("GET /v1/feedback.js", () => {
  it("serves the bundled sheet to any page", async () => {
    const res = await SELF.fetch("https://relay.example.test/v1/feedback.js", { headers: { Origin: "https://example.com" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const code = await res.text();
    expect(code).toContain('customElements.define("artifact-feedback"');
    expect(code).toContain('customElements.define("feedback-widget"');
    // No bare import is left for a browser to fail on. The library loads from beside the sheet.
    expect(code).not.toMatch(/import\(\s*["']modern-screenshot["']\s*\)/);
    expect(code).toContain('import("./screenshot.js")');
  });

  it("serves the screenshot library on its own, so a page loads it only to capture", async () => {
    const res = await SELF.fetch("https://relay.example.test/v1/screenshot.js", { headers: { Origin: "https://example.com" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const code = await res.text();
    expect(code).toMatch(/export\{.*domToBlob/);
    expect(code).toMatch(/export\{.*domToCanvas/);
    const studio = await (await SELF.fetch("https://relay.example.test/v1/studio.js")).text();
    expect(studio).toContain('import("./screenshot.js")');
  });

  it("starts lazy images before capturing, so the capture doesn't wait out their timeout", async () => {
    const code = await (await SELF.fetch("https://relay.example.test/v1/feedback.js")).text();
    expect(code).toMatch(/(\w+)\.loading==="lazy"&&!\1\.complete&&\(\1\.loading="eager"\)/);
  });

  it("serves one editor for both whole-screen and pinned feedback", async () => {
    const code = await (await SELF.fetch("https://relay.example.test/v1/feedback.js")).text();
    // Source strings such as a library's escaped HTML aren't editor elements.
    const editors = [...code.matchAll(/<textarea\s+id="([^"]+)"/g)].map((match) => match[1]);
    expect(editors).toEqual(["fb-message"]);
  });

  it("points the sheet at the relay it was loaded from", async () => {
    const code = await (await SELF.fetch("https://relay.example.org/v1/feedback.js")).text();
    const other = await (await SELF.fetch("https://another-relay.example/v1/feedback.js")).text();
    expect(other).toEqual(code);
    expect(code).not.toContain("feedback.artifact.com");
    expect(code).not.toContain("artifact-feedback:");
    expect(code).toContain("new URL(import.meta.url)");
    expect(code).toContain('"/v1/feedback.js"');
  });

  it("drives the screenshot with pointer events so touch, pen and mouse behave alike", async () => {
    const code = await (await SELF.fetch("https://relay.example.test/v1/feedback.js")).text();
    expect(code).toContain("pointerdown");
    expect(code).toContain("touch-action: none");
    expect(code).not.toMatch(/"mouse(down|move|up)"/);
    expect(code).not.toMatch(/"touch(start|move|end)"/);
  });
});
