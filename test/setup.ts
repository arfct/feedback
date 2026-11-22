import { afterEach, beforeEach, vi } from "vitest";

// No test may reach the real network: outbound calls go through a FetchRouter
// the test installed, or throw. SELF.fetch is a binding call and is unaffected.
beforeEach(() => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    throw new Error(`network disabled in tests: ${req.method} ${req.url}`);
  });
});

afterEach(() => vi.unstubAllGlobals());
