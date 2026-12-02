// exe.dev provider. `@exedev/sdk` 0.7.0. Each sandbox is a standalone VM
// (`sandbox: true`) with egress limited to exe.dev integrations, so it cannot
// reach the internet. exe.dev has no idle stop, so the adapter pauses the VM
// after AUTO_STOP_MINUTES without use (see `nativeAutoStop: false`).
// Docs: https://exe.dev/docs/standalone-vms.md , https://exe.dev/docs/https-api.md ,
// npm README of @exedev/sdk 0.7.0 (checked 2026-12-02).

import exedev, { ExeAPIError, quote, VMFileError, type VM } from "@exedev/sdk";
import type { ProviderConfig } from "@polly-kit/capability-kit";
import { makeAdapter, type Driver, type SandboxAdapter } from "./adapter.ts";

/** exe.dev keeps tags, not key/value labels: `pk-install-<hash>` style. */
export function tagsFor(labels: Record<string, string>): string[] {
  return Object.entries(labels).map(([k, v]) => (k === "polly-kit" ? "polly-kit" : `${k}-${v}`));
}

export function createExedev(cfg: ProviderConfig): SandboxAdapter {
  const exe = exedev({ token: cfg.keys.EXE_TOKEN ?? "", userAgent: "polly-kit/0.1" });

  const matching = async (labels: Record<string, string>) => {
    const want = tagsFor(labels);
    return (await exe.ls()).filter((vm) => want.every((t) => vm.tags.includes(t)));
  };

  const driver: Driver<VM> = {
    id: "exedev",
    name: "exe.dev",
    nativeAutoStop: false,
    async find(labels) {
      const [vm] = await matching(labels);
      if (!vm) return undefined;
      if (vm.info.status === "paused") await vm.resume();
      return vm;
    },
    async create(labels) {
      // No env: the VM never sees an app key.
      return exe.new({ sandbox: true, egress: "integrations", tag: tagsFor(labels), "no-email": true, comment: "polly-kit sandbox" });
    },
    idOf: (vm) => vm.name,
    async run(vm, command, opts) {
      // Aborting ssh does not stop the command on the VM, so bound it there too.
      const secs = Math.ceil(opts.timeoutMs / 1000);
      const line = `${opts.cwd ? `cd ${quote(opts.cwd)} && ` : ""}timeout ${secs} sh -c ${quote(command)}`;
      const r = await vm.ssh(line, { signal: AbortSignal.timeout(opts.timeoutMs + 15_000) });
      return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr };
    },
    async readFile(vm, path) {
      return new TextDecoder().decode(await vm.readFile(path));
    },
    async writeFile(vm, path, content) {
      await vm.writeFile(path, content);
    },
    async listFiles(vm, path) {
      const r = await vm.ssh(`ls -1Ap ${quote(path)}`);
      if (r.exitCode !== 0) throw new VMFileError("ENOENT", vm.name, path);
      return r.stdout.split("\n").filter(Boolean).map((n) => ({ name: n.replace(/\/$/, ""), dir: n.endsWith("/") }));
    },
    async stop(vm) {
      await vm.pause();
    },
    async remove(vm) {
      // vm.rm() throws unless the VM is deleted.
      try {
        await vm.rm();
      } catch (e) {
        if (e instanceof ExeAPIError && e.status === 404) return;
        throw e;
      }
    },
    listAll: matching,
  };
  return makeAdapter(driver, { installId: cfg.installId });
}
