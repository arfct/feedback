// A short message under the toolbar button, for pages the overlay can't open on.

import { ext } from "./lib/shim.js";

const params = new URLSearchParams(location.search);
for (const id of ["title", "text"]) /** @type {HTMLElement} */ (document.getElementById(id)).textContent = params.get(id);
document.getElementById("options")?.addEventListener("click", () => void ext.runtime.openOptionsPage());
