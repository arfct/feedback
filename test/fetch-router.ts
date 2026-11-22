import { vi } from "vitest";

export interface Call {
  url: URL;
  method: string;
  headers: Headers;
  body: string | null;
}

type Matcher = (url: URL, call: Call) => boolean;
type Responder = (call: Call) => Response | Promise<Response>;

interface Route {
  match: Matcher;
  respond: Responder;
  remaining: number;
  label: string;
}

/**
 * Routes the code's outbound fetches to canned responses; unmatched calls
 * throw. Calls are recorded as plain data — the code under test runs inside a
 * Durable Object, and a Request or stream it created cannot be read from here.
 */
export class FetchRouter {
  private routes: Route[] = [];
  calls: Call[] = [];

  constructor() {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const call: Call = {
        url,
        method: init?.method ?? (input instanceof Request ? input.method : "GET"),
        headers: new Headers(init?.headers),
        body: typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : null,
      };
      this.calls.push(call);
      const route = this.routes.find((r) => r.remaining !== 0 && r.match(url, call));
      if (!route) throw new Error(`unmocked fetch: ${call.method} ${url.href}`);
      if (route.remaining > 0) route.remaining -= 1;
      return route.respond(call);
    });
  }

  /** `times` of -1 answers forever. */
  on(label: string, match: Matcher, respond: Responder, times = 1): this {
    this.routes.push({ label, match, respond, remaining: times });
    return this;
  }

  json(label: string, match: Matcher, body: unknown, times = 1): this {
    return this.on(label, match, () => Response.json(body), times);
  }

  assertAllUsed(): void {
    const pending = this.routes.filter((r) => r.remaining > 0).map((r) => r.label);
    if (pending.length) throw new Error(`routes never hit: ${pending.join(", ")}`);
  }
}
