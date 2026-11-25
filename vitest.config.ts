import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          FEEDBACK_GITHUB_TOKEN: "machine-token",
          GITHUB_OAUTH_CLIENT_SECRET: "oauth-secret",
          // Tests cover the relay's defaults, not Artifact's deployment choices.
          ORG_DEFAULTS: {},
        },
      },
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
  },
});
