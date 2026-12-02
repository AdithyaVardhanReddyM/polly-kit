// E2B provider. `e2b` 2.67.1. Every timeout is in milliseconds (the Python SDK uses seconds).
// The sandbox is killed when its timeout runs out; each use pushes the timeout out again.
// Docs: https://docs.e2b.dev/sandbox , https://docs.e2b.dev/docs/commands (checked 2026-12-02).

import { CommandExitError, Sandbox, SandboxNotFoundError } from "e2b";
import type { ProviderConfig } from "@polly-kit/capability-kit";
import { AUTO_STOP_MINUTES, makeAdapter, type Driver, type SandboxAdapter } from "./adapter.ts";

const IDLE_MS = AUTO_STOP_MINUTES * 60_000;
const GONE_WAIT_MS = 60_000;

/** A sandbox id, connected on first use (listing must not resume paused sandboxes). */
interface Handle {
  id: string;
  s?: Sandbox;
}

export function createE2b(cfg: ProviderConfig): SandboxAdapter {
  const apiKey = cfg.keys.E2B_API_KEY ?? "";

  const ids = async (metadata: Record<string, string>): Promise<Handle[]> => {
    const pages = Sandbox.list({ apiKey, query: { metadata } });
    const out: Handle[] = [];
    do {
      for (const i of await pages.nextItems()) out.push({ id: i.sandboxId });
    } while (pages.hasNext);
    return out;
  };
  // connect resumes a paused sandbox and extends its timeout.
  const live = async (h: Handle) => (h.s ??= await Sandbox.connect(h.id, { apiKey, timeoutMs: IDLE_MS }));

  const driver: Driver<Handle> = {
    id: "e2b",
    name: "E2B",
    nativeAutoStop: true,
    async find(labels) {
      const [h] = await ids(labels);
      if (h) await live(h);
      return h;
    },
    async create(labels) {
      // No envs: the sandbox never sees an app key.
      const s = await Sandbox.create({ apiKey, metadata: labels, timeoutMs: IDLE_MS, lifecycle: { onTimeout: "kill" } });
      return { id: s.sandboxId, s };
    },
    idOf: (h) => h.id,
    async run(h, command, opts) {
      const s = await live(h);
      await s.setTimeout(IDLE_MS);
      try {
        const r = await s.commands.run(command, { cwd: opts.cwd, timeoutMs: opts.timeoutMs });
        return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr };
      } catch (e) {
        // A non-zero exit is an answer, not a failure.
        if (e instanceof CommandExitError) return { exitCode: e.exitCode, stdout: e.stdout, stderr: e.stderr };
        throw e;
      }
    },
    async readFile(h, path) {
      return (await live(h)).files.read(path);
    },
    async writeFile(h, path, content) {
      await (await live(h)).files.write(path, content);
    },
    async listFiles(h, path) {
      return (await (await live(h)).files.list(path)).map((f) => ({ name: f.name, dir: f.type === "dir", size: f.size }));
    },
    async stop(h) {
      await (await live(h)).pause();
      h.s = undefined;
    },
    async remove(h) {
      await Sandbox.kill(h.id, { apiKey });
      // kill answers when the request is accepted; wait until E2B no longer knows it.
      const until = Date.now() + GONE_WAIT_MS;
      while (Date.now() < until) {
        try {
          await Sandbox.getInfo(h.id, { apiKey });
        } catch (e) {
          if (e instanceof SandboxNotFoundError) return;
          throw e;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      throw Object.assign(new Error("still there"), { name: "TimeoutError" });
    },
    listAll: ids,
  };
  return makeAdapter(driver, { installId: cfg.installId });
}
