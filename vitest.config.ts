import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/*", "capabilities/*", "apps/*", "tools/*"],
    setupFiles: [new URL("./vitest.setup.ts", import.meta.url).pathname],
  },
});
