import { defineConfig } from "vitest/config";

// The root setup forces stand-ins and refuses real keys; a project config does not inherit it.
export default defineConfig({
  test: { name: "cap-voice", setupFiles: [new URL("../../vitest.setup.ts", import.meta.url).pathname] },
});
