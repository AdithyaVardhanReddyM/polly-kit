// Stand-in sandbox: an in-memory file system and a tiny scripted shell.
// No network, no key, no process. It runs the full tool and UI path.

import { posix } from "node:path";
import { makeAdapter, type Driver, type FileEntry, type SandboxAdapter } from "./adapter.ts";

const HOME = "/home/user";

/** The whole env a stand-in sandbox has. App keys are never part of it. */
export const STANDIN_ENV: Readonly<Record<string, string>> = { HOME, USER: "user", PATH: "/usr/local/bin:/usr/bin:/bin", SHELL: "/bin/sh" };

export interface StandinBox {
  id: string;
  labels: Record<string, string>;
  files: Map<string, string>;
  dirs: Set<string>;
  state: "started" | "stopped";
}

export function standinDriver(): Driver<StandinBox> & { boxes: StandinBox[] } {
  const boxes: StandinBox[] = [];
  let n = 0;
  const matches = (b: StandinBox, labels: Record<string, string>) => Object.entries(labels).every(([k, v]) => b.labels[k] === v);
  // Like a provider, a stopped or deleted box answers nothing until it is found (and started) again.
  const live = (b: StandinBox): StandinBox => {
    if (!boxes.includes(b) || b.state !== "started") throw Object.assign(new Error("not running"), { name: "SandboxNotRunningError" });
    return b;
  };
  return {
    id: "standin",
    name: "The stand-in sandbox",
    nativeAutoStop: false,
    boxes,
    async find(labels) {
      const b = boxes.find((x) => matches(x, labels));
      if (b) b.state = "started";
      return b;
    },
    async create(labels) {
      const b: StandinBox = { id: `standin-${++n}`, labels: { ...labels }, files: new Map(), dirs: new Set(["/", "/home", HOME]), state: "started" };
      boxes.push(b);
      return b;
    },
    idOf: (b) => b.id,
    async run(b, command, opts) {
      return shell(live(b), command, opts.cwd ? abs(HOME, opts.cwd) : HOME);
    },
    async readFile(b, path) {
      live(b);
      const p = abs(HOME, path);
      const f = b.files.get(p);
      if (f === undefined) throw notFound();
      return f;
    },
    async writeFile(b, path, content) {
      live(b);
      const p = abs(HOME, path);
      mkdirs(b, posix.dirname(p));
      b.files.set(p, content);
    },
    async listFiles(b, path) {
      live(b);
      const p = abs(HOME, path);
      if (!b.dirs.has(p)) throw notFound();
      return list(b, p);
    },
    async stop(b) {
      b.state = "stopped";
    },
    async remove(b) {
      const i = boxes.indexOf(b);
      if (i >= 0) boxes.splice(i, 1);
    },
    async listAll(labels) {
      return boxes.filter((x) => matches(x, labels));
    },
  };
}

export function createStandin(installId: string, idleStopMs?: number): SandboxAdapter {
  return makeAdapter(standinDriver(), { installId, idleStopMs });
}

function notFound(): Error {
  const e = new Error("not found");
  e.name = "FileNotFound";
  return e;
}

function abs(cwd: string, p: string): string {
  return posix.normalize(posix.isAbsolute(p) ? p : posix.join(cwd, p)).replace(/(.)\/$/, "$1");
}

function mkdirs(b: StandinBox, dir: string) {
  let d = dir;
  while (!b.dirs.has(d)) {
    b.dirs.add(d);
    d = posix.dirname(d);
  }
}

function list(b: StandinBox, dir: string): FileEntry[] {
  const out: FileEntry[] = [];
  const prefix = dir === "/" ? "/" : `${dir}/`;
  for (const d of b.dirs) if (d !== dir && d.startsWith(prefix) && !d.slice(prefix.length).includes("/")) out.push({ name: d.slice(prefix.length), dir: true });
  for (const [f, c] of b.files) if (f.startsWith(prefix) && !f.slice(prefix.length).includes("/")) out.push({ name: f.slice(prefix.length), dir: false, size: Buffer.byteLength(c) });
  return out.sort((x, y) => x.name.localeCompare(y.name));
}

/** Splits a command line into words, honouring single and double quotes. */
function words(line: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  for (const m of line.matchAll(re)) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : (m[2] ?? m[3] ?? ""));
  return out;
}

function shell(b: StandinBox, command: string, cwd: string): { exitCode: number; stdout: string; stderr: string } {
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  for (const part of command.split("&&").map((s) => s.trim()).filter(Boolean)) {
    const r = one(b, part, cwd);
    stdout += r.stdout;
    stderr += r.stderr;
    exitCode = r.exitCode;
    if (r.cwd) cwd = r.cwd;
    if (exitCode !== 0) break;
  }
  return { exitCode, stdout, stderr };
}

function one(b: StandinBox, line: string, cwd: string): { exitCode: number; stdout: string; stderr: string; cwd?: string } {
  let target: { path: string; append: boolean } | undefined;
  const redirect = line.match(/^(.*?)\s*(>>?)\s*(\S+)\s*$/);
  if (redirect) {
    line = redirect[1] ?? "";
    target = { path: abs(cwd, words(redirect[3] ?? "")[0] ?? ""), append: redirect[2] === ">>" };
  }
  const [cmd = "", ...args] = words(line);
  const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: "" });
  const fail = (stderr: string, exitCode = 1) => ({ exitCode, stdout: "", stderr: `${stderr}\n` });
  let r: { exitCode: number; stdout: string; stderr: string; cwd?: string };
  switch (cmd) {
    case "echo":
      r = ok(`${args.join(" ")}\n`);
      break;
    case "pwd":
      r = ok(`${cwd}\n`);
      break;
    case "env":
      r = ok(Object.entries(STANDIN_ENV).map(([k, v]) => `${k}=${v}\n`).join(""));
      break;
    case "cd": {
      const p = abs(cwd, args[0] ?? HOME);
      r = b.dirs.has(p) ? { ...ok(""), cwd: p } : fail(`cd: ${args[0]}: No such file or directory`);
      break;
    }
    case "mkdir": {
      const paths = args.filter((a) => a !== "-p");
      if (!paths.length) { r = fail("mkdir: missing operand"); break; }
      for (const p of paths) mkdirs(b, abs(cwd, p));
      r = ok("");
      break;
    }
    case "ls": {
      const p = abs(cwd, args.find((a) => !a.startsWith("-")) ?? ".");
      if (b.files.has(p)) r = ok(`${posix.basename(p)}\n`);
      else if (b.dirs.has(p)) r = ok(list(b, p).map((e) => `${e.name}${e.dir ? "/" : ""}\n`).join(""));
      else r = fail(`ls: cannot access '${args[0]}': No such file or directory`, 2);
      break;
    }
    case "cat": {
      if (!args.length) { r = fail("cat: missing operand"); break; }
      let out = "";
      r = ok("");
      for (const a of args) {
        const f = b.files.get(abs(cwd, a));
        if (f === undefined) { r = fail(`cat: ${a}: No such file or directory`); break; }
        out += f;
      }
      if (r.exitCode === 0) r = ok(out);
      break;
    }
    case "":
      r = ok("");
      break;
    default:
      return fail(`sh: ${cmd}: command not found`, 127);
  }
  if (target && r.exitCode === 0) {
    if (!b.dirs.has(posix.dirname(target.path))) return fail(`sh: ${target.path}: No such file or directory`);
    b.files.set(target.path, (target.append ? (b.files.get(target.path) ?? "") : "") + r.stdout);
    r = { ...r, stdout: "" };
  }
  return r;
}
