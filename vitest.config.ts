import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

// The inbox tables, applied to each test run's local D1 by test/setup.ts.
const migrations = await readD1Migrations("./migrations");

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          FEEDBACK_GITHUB_TOKEN: "machine-token",
          GITHUB_OAUTH_CLIENT_SECRET: "oauth-secret",
          // Tests cover the relay's defaults, not Artifact's deployment choices.
          // The one owner default lets the tests send and assign.
          ORG_DEFAULTS: { arfct: { assignee: "triage-bot" } },
          TEST_MIGRATIONS: migrations,
        },
      },
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
  },
});
