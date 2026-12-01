import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: { bindings: { INTERNAL_KEY: "test-internal-key" } },
    }),
  ],
  test: { include: ["test/**/*.test.ts"] },
});
