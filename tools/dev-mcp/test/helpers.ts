// A throwaway repo root whose apps/server/src/main.ts is the stand-in server, plus one capability.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function fakeRepo(): { root: string; env: NodeJS.ProcessEnv } {
  const root = mkdtempSync(join(tmpdir(), "app-dev-test-"));
  mkdirSync(join(root, "apps", "server", "src"), { recursive: true });
  const standin = pathToFileURL(join(import.meta.dirname, "standin-server.ts")).href;
  writeFileSync(join(root, "apps", "server", "src", "main.ts"), `import ${JSON.stringify(standin)};\n`);
  mkdirSync(join(root, "capabilities", "memory"), { recursive: true });
  writeFileSync(join(root, "capabilities", "memory", "capability.ts"), "export default {};\n");
  const env: NodeJS.ProcessEnv = { ...process.env, APP_REPO_ROOT: root, APP_DEV_OUT: join(root, "runs") };
  delete env.APP_DEV_STANDINS_ONLY;
  delete env.APP_ALLOW_REAL;
  delete env.INIT_CWD;
  return { root, env };
}
