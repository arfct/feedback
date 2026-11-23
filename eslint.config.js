import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/.wrangler/**", "**/worker-configuration.d.ts", "src/generated/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // tsc checks names in client/ (checkJs); scripts/ is one Node build script.
  { files: ["**/*.js", "**/*.mjs"], rules: { "no-undef": "off" } },
);
