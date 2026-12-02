import { defineConfig } from "vitest/config";

// Each project's own vitest.config.ts merges vitest.shared.ts, which loads vitest.setup.ts.
export default defineConfig({
  test: {
    projects: ["packages/*", "capabilities/*", "apps/*", "tools/*"],
  },
});
