// Child processes in their own process groups. stopChild() and the exit hook kill each whole
// group, so a pnpm or tsx wrapper never leaves its node or vite process behind.

import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";

export type Child = {
  name: string;
  pid: number;
  startedAt: Date;
  /** Null while running. */
  exit: { code: number | null; signal: NodeJS.Signals | null } | null;
  exited: Promise<void>;
  proc: ChildProcess;
};

const children = new Set<Child>();

/** Starts `command` detached, in a new process group whose id is its pid. */
export function spawnGroup(name: string, command: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; onLine?: (line: string) => void }): Child {
  const proc = spawn(command, args, { cwd: opts.cwd, env: opts.env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  if (proc.pid === undefined) {
    proc.on("error", () => {});
    throw new Error(`could not start ${name} (${command}): is it installed and on PATH?`);
  }
  let resolveExit!: () => void;
  const child: Child = { name, pid: proc.pid, startedAt: new Date(), exit: null, exited: new Promise((r) => (resolveExit = r)), proc };
  children.add(child);
  for (const stream of [proc.stdout!, proc.stderr!]) createInterface({ input: stream }).on("line", (l) => opts.onLine?.(l));
  const done = (code: number | null, signal: NodeJS.Signals | null) => {
    if (child.exit) return;
    child.exit = { code, signal };
    children.delete(child);
    // The leader is gone: take the rest of its group with it.
    killGroup(child.pid, "SIGTERM");
    resolveExit();
  };
  proc.on("exit", done);
  proc.on("error", (err) => {
    opts.onLine?.(`${name} failed to start: ${err.message}`);
    done(null, null);
  });
  return child;
}

function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // ESRCH: the group is gone already.
  }
}

export function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** SIGTERM to the whole group, then SIGKILL after `graceMs` if anything in it still lives. */
export async function stopChild(child: Child, graceMs = 4000): Promise<void> {
  killGroup(child.pid, "SIGTERM");
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline && groupAlive(child.pid)) await new Promise((r) => setTimeout(r, 100));
  if (groupAlive(child.pid)) killGroup(child.pid, "SIGKILL");
  await Promise.race([child.exited, new Promise((r) => setTimeout(r, 1000))]);
  children.delete(child);
}

let hooked = false;
/** On a crash or process.exit(), SIGKILL every group still running. */
export function installExitHook(): void {
  if (hooked) return;
  hooked = true;
  process.on("exit", () => {
    for (const c of children) killGroup(c.pid, "SIGKILL");
  });
}

/** The first executable named `name` on PATH, then in `extraDirs`; else the bare name. */
export function findCommand(name: string, extraDirs: string[] = [], path = process.env.PATH ?? ""): string {
  for (const dir of [...path.split(delimiter), ...extraDirs]) {
    if (!dir) continue;
    const full = join(dir, name);
    try {
      accessSync(full, constants.X_OK);
      return full;
    } catch {
      // not here
    }
  }
  return name;
}

export const pnpmCommand = () => findCommand("pnpm", [process.env.PNPM_HOME ?? "", join(homedir(), "Library", "pnpm"), "/opt/homebrew/bin", "/usr/local/bin"]);
