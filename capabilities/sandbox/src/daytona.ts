// Daytona provider. `@daytona/sdk` 2.5.0: the 0.x client API lives under `.v0`
// (`new Daytona().v0.create(...)`), and SDK 2.x only talks to Daytona Cloud.
// Docs: https://www.daytona.io/docs/en/typescript-sdk/ (checked 2026-12-02).

import { Daytona } from "@daytona/sdk";
import type { Sandbox } from "@daytona/sdk/v0";
import type { ProviderConfig } from "@polly-kit/capability-kit";
import { AUTO_STOP_MINUTES, makeAdapter, type Driver, type SandboxAdapter } from "./adapter.ts";

const CREATE_TIMEOUT_S = 120;
const START_TIMEOUT_S = 120;
const DELETE_TIMEOUT_S = 120;
/** States a sandbox does not come back from: skipped, so a new one is created. */
const GONE = new Set(["destroyed", "destroying"]);
const BROKEN = new Set(["error", "build_failed"]);

export function createDaytona(cfg: ProviderConfig): SandboxAdapter {
  // Key from Settings or env, passed explicitly. Nothing else of ours reaches the SDK.
  const root = new Daytona({ apiKey: cfg.keys.DAYTONA_API_KEY ?? "" });
  const client = () => root.v0;


  const driver: Driver<Sandbox> = {
    id: "daytona",
    name: "Daytona",
    nativeAutoStop: true,
    async find(labels) {
      for await (const s of client().list({ labels })) {
        if (GONE.has(s.state ?? "")) continue;
        if (BROKEN.has(s.state ?? "")) {
          // It cannot start again: delete it (without waiting) so the adapter creates a new one.
          await client().delete(s, DELETE_TIMEOUT_S, false).catch(() => undefined);
          continue;
        }
        if (s.state !== "started") await client().start(s, START_TIMEOUT_S);
        return s;
      }
      return undefined;
    },
    async create(labels) {
      // No envVars, no secrets: the sandbox never sees an app key.
      return client().create(
        { labels, language: "typescript", autoStopInterval: AUTO_STOP_MINUTES, public: false },
        { timeout: CREATE_TIMEOUT_S },
      );
    },
    idOf: (s) => s.id,
    async run(s, command, opts) {
      const r = await s.process.executeCommand(command, opts.cwd, undefined, Math.ceil(opts.timeoutMs / 1000));
      // Daytona merges stderr into `result`.
      return { exitCode: r.exitCode, stdout: r.result, stderr: "" };
    },
    async readFile(s, path) {
      return (await s.fs.downloadFile(path)).toString("utf8");
    },
    async writeFile(s, path, content) {
      await s.fs.uploadFile(Buffer.from(content, "utf8"), path);
    },
    async listFiles(s, path) {
      return (await s.fs.listFiles(path)).map((f) => ({ name: f.name, dir: f.isDir, size: f.size }));
    },
    async stop(s) {
      await client().stop(s);
    },
    async remove(s) {
      // wait=true: resolves only once Daytona reports it destroyed.
      await client().delete(s, DELETE_TIMEOUT_S, true);
    },
    async listAll(labels) {
      const out: Sandbox[] = [];
      for await (const s of client().list({ labels })) out.push(s);
      return out;
    },
    async dispose() {
      await root.close();
    },
  };
  return makeAdapter(driver, { installId: cfg.installId });
}
