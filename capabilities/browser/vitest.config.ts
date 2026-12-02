import { defineConfig } from "vitest/config";

// The root setup (stand-ins forced, real keys refused) is not inherited by projects, so load it here.
export default defineConfig({
  test: { name: "cap-browser", setupFiles: [new URL("../../vitest.setup.ts", import.meta.url).pathname] },
});
