import { defineConfig } from "vitest/config";

// Project configs do not inherit the root setup, so load it here: stand-ins forced, real keys refused.
export default defineConfig({
  test: { name: "cap-integrations", setupFiles: [new URL("../../vitest.setup.ts", import.meta.url).pathname] },
});
