import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // PUBLIC_BASE_URL is pinned to the tests' request origin; otherwise .dev.vars or wrangler.jsonc would leak in.
      miniflare: { bindings: { INTERNAL_KEY: "test-internal-key", PUBLIC_BASE_URL: "https://catalog.test" } },
    }),
  ],
  test: { include: ["test/**/*.test.ts"] },
});
