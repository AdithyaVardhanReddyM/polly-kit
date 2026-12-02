// The preset every package's vitest.config.ts merges. Project configs do not inherit the root
// config, so the setup (stand-ins forced, real keys refused) lives here, once.
import { fileURLToPath } from "node:url";
import { defineProject } from "vitest/config";

export default defineProject({
  test: { setupFiles: [fileURLToPath(new URL("./vitest.setup.ts", import.meta.url))] },
});
