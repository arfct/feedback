// Bundles client/feedback.js with modern-screenshot into one file the relay
// serves at /v1/feedback.js, so a site with no bundler can load the sheet with
// a script tag. Writes src/generated/client.ts, which git ignores.
import { copyFileSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

mkdirSync("src/generated", { recursive: true });
for (const [entry, file, module, format = "esm"] of [
  ["client/feedback.js", "feedback", "client"],
  ["client/embed.js", "embed", "embed-client", "iife"],
  ["client/studio/index.js", "studio", "studio-client"],
]) {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format,
    target: "es2022",
    minify: true,
    legalComments: "eof",
    loader: { ".html": "text", ".css": "text" },
    write: false,
  });
  const code = result.outputFiles[0].text;
  writeFileSync(`src/generated/${module}.ts`, `// Generated from ${entry}.\nexport default ${JSON.stringify(code)};\n`);
  writeFileSync(`src/generated/${file}.js`, code);
  console.log(`${file} bundle: ${code.length} bytes`);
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
