// Bundles the two scripts Chrome injects into pages (they cannot be ES modules) into
// build/. The service worker and the extension pages load src/ directly as modules.

import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: { overlay: join(root, "src/overlay/main.js"), recorder: join(root, "src/recorder.js") },
  outdir: join(root, "build"),
  bundle: true,
  format: "iife",
  target: "chrome116",
  legalComments: "none",
  banner: { js: "/* eslint-disable */" },
  logLevel: "warning",
});
