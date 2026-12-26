// Asks for one origin's host permission. permissions.request needs a user gesture in
// an extension page, which the overlay (a content script) cannot provide.

import { ext } from "./lib/shim.js";
import { originOf, originPattern } from "./lib/net.js";

const origin = originOf(new URLSearchParams(location.search).get("origin") ?? "");
const result = /** @type {HTMLElement} */ (document.getElementById("result"));
const allow = /** @type {HTMLButtonElement} */ (document.getElementById("allow"));

if (!origin) {
  result.textContent = "This page can't be recorded.";
  allow.disabled = true;
} else {
  /** @type {HTMLElement} */ (document.getElementById("host")).textContent = new URL(origin).host;
}

allow.addEventListener("click", async () => {
  if (!origin) return;
  const granted = await ext.permissions.request({ origins: [originPattern(origin)] });
  if (!granted) {
    result.textContent = "Chrome did not allow it. Recording stays off.";
    return;
  }
  const answer = await ext.runtime.sendMessage({ type: "startRecording", origin });
  if (!answer?.ok || !answer.value?.ok) {
    result.textContent = answer?.value?.error ?? answer?.error ?? "Recording could not start.";
    return;
  }
  result.textContent = "Recording is on. It starts with the next thing the page does, and covers this site's tabs from now on.";
  setTimeout(() => window.close(), 1500);
});
document.getElementById("cancel")?.addEventListener("click", () => window.close());
