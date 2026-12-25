import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { selectConfig } from "./deployment-config.mjs";

const require = createRequire(import.meta.url);
const manifest = require("wrangler/package.json");
const bin = path.resolve(path.dirname(require.resolve("wrangler/package.json")), manifest.bin.wrangler);
const [command, ...args] = process.argv.slice(2);
const { config, forwarded } = selectConfig(args, process.env.FEEDBACK_CONFIG, command === "dev" ? "wrangler.jsonc" : undefined);
const result = spawnSync(process.execPath, [bin, command, "--config", config, ...forwarded], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
