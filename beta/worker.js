// Serves the built site under /beta. Mirrors site() in src/index.ts: /beta/r/<id>
// is one page for every id, and a miss gets the site's 404 page. The copy is for
// review, so every response asks not to be indexed.

const BASE = "/beta";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed\n", { status: 405 });
    const path = new RegExp(`^${BASE}/r/[^/]+/?$`).test(url.pathname) ? `${BASE}/r/` : url.pathname;
    let response = await env.ASSETS.fetch(new Request(new URL(path + url.search, url), { method: request.method, headers: request.headers }));
    if (response.status === 404) {
      const page = await env.ASSETS.fetch(new Request(new URL(`${BASE}/404`, url)));
      response = page.ok ? new Response(page.body, { status: 404, headers: page.headers }) : response;
    }
    response = new Response(response.body, response);
    response.headers.set("X-Robots-Tag", "noindex");
    return response;
  },
};
