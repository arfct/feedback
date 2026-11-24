import { forgetToken, tokenFor } from "./session.js";

const scriptUrl = new URL(import.meta.url);
const servedRelay =
  scriptUrl.pathname === "/v1/studio.js" ? scriptUrl.origin : "";

export class StudioTransport {
  constructor(element) {
    const address = element.getAttribute("relay") || servedRelay;
    if (!address) throw Error("Set the feedback relay on this Studio.");
    const url = new URL(address, location.href);
    if (
      url.username ||
      url.password ||
      !["https:", "http:"].includes(url.protocol)
    )
      throw Error("Invalid feedback relay.");
    this.relay = url.origin;
    this.local = element.hasAttribute("local");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (this.local && !loopback)
      throw Error("Local Studio requires a loopback relay.");
    if (!loopback && url.protocol !== "https:")
      throw Error("Use HTTPS for a hosted feedback relay.");
    this.product = element.getAttribute("product") || "";
    if (!this.local && !this.product)
      throw Error("Set the hosted feedback product on this Studio.");
    this.expected = element.getAttribute("iteration");
    this.iteration = null;
  }
  async request(path, { method = "GET", body, type, binary = false } = {}) {
    const url = new URL(path, this.relay);
    if (url.origin !== this.relay || !url.pathname.startsWith("/v1/studio"))
      throw Error("Invalid Studio resource.");
    if (this.product) url.searchParams.set("product", this.product);
    const headers = {};
    if (!this.local) {
      const token = tokenFor(this.relay);
      if (!token)
        throw Object.assign(
          Error("Sign in with GitHub to review this repository."),
          { status: 401 },
        );
      headers.Authorization = "token " + token;
    }
    if (method !== "GET") {
      if (!this.iteration)
        throw Error("Reload the current review before saving.");
      headers["X-Feedback-Session"] = this.iteration;
      headers["Content-Type"] = type || "application/json";
    }
    const response = await fetch(url, {
      method,
      headers,
      body: body instanceof Blob || !body ? body : JSON.stringify(body),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "origin",
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      if (response.status === 401 && !this.local) forgetToken(this.relay);
      throw Object.assign(
        Error(
          error.message ||
            error.error ||
            "The feedback relay could not complete this request.",
        ),
        { status: response.status },
      );
    }
    return binary ? response.blob() : response.json();
  }
  async state() {
    const data = await this.request("/v1/studio");
    if (!data.iteration || (this.expected && this.expected !== data.iteration))
      throw Error(
        "The host and relay are using different review iterations. Reload the current version.",
      );
    this.iteration = data.iteration;
    return data;
  }
  change(body) {
    return this.request("/v1/studio", { method: "POST", body });
  }
  snapshot(id, blob) {
    return this.request("/v1/studio/snapshots/" + encodeURIComponent(id), {
      method: "PUT",
      type: blob.type,
      body: blob,
    });
  }
}
