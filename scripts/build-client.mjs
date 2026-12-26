// Bundles the clients the relay serves under /v1/, so a site with no bundler can
// load them with a script tag. Writes into src/generated, which git ignores.
//
// The Worker's copies of feedback.js and studio.js leave the screenshot library
// out and import /v1/screenshot.js when a capture starts. The .js files are whole:
// `npm run review:local` serves those, and it has no screenshot.js route.
import { copyFileSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const screenshot = "export { domToBlob, domToCanvas } from \"modern-screenshot\";";
const beside = {
  name: "screenshot-beside",
  setup: (b) => b.onResolve({ filter: /^modern-screenshot$/ }, () => ({ path: "./screenshot.js", external: true })),
};

/** @param {import("esbuild").BuildOptions} options */
async function bundle(options) {
  const result = await build({
    bundle: true,
    format: "esm",
    target: "es2022",
    minify: true,
    legalComments: "eof",
    loader: { ".html": "text", ".css": "text" },
    write: false,
    ...options,
  });
  return result.outputFiles[0].text;
}

mkdirSync("src/generated", { recursive: true });
for (const [entry, file, module, options] of [
  ["client/feedback.js", "feedback", "client", { plugins: [beside] }],
  ["client/embed.js", "embed", "embed-client", { format: "iife" }],
  ["client/studio/index.js", "studio", "studio-client", { plugins: [beside] }],
  [null, "screenshot", "screenshot-client", { stdin: { contents: screenshot, resolveDir: "." } }],
]) {
  const served = await bundle({ ...(entry && { entryPoints: [entry] }), ...options });
  const whole = options.plugins ? await bundle({ entryPoints: [entry] }) : served;
  writeFileSync(`src/generated/${module}.ts`, `// Generated from ${entry ?? "modern-screenshot"}.\nexport default ${JSON.stringify(served)};\n`);
  writeFileSync(`src/generated/${file}.js`, whole);
  console.log(`${file} bundle: ${served.length} bytes`);
}

// The loopback server and the Worker serve the same viewer and widget.
copyFileSync("client/review.html", "src/generated/review.html");
const reviewHtml = readFileSync("client/review.html", "utf8");
writeFileSync("src/generated/review-page.ts", `export default ${JSON.stringify(reviewHtml)};\n`);
const inboxHtml = readFileSync("client/inbox.html", "utf8");
writeFileSync("src/generated/inbox-page.ts", `export default ${JSON.stringify(inboxHtml)};\n`);
await build({
  entryPoints: { "review-api": "src/review.ts", promotion: "src/promotion.ts" },
  outdir: "src/generated",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
});

// What the local relay (local/) shares with the Worker: the validator, the Markdown and the MCP tools.
await build({
  stdin: { contents: ["v2/envelope", "agentformat", "mcp/tools"].map((file) => `export * from "./src/${file}";`).join("\n"), resolveDir: "." },
  outfile: "src/generated/local.mjs",
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
});
