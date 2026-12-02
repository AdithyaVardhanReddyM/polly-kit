// A pass-through tap on one harness's ACP stdio, for dev runs (APP_ACP_TAP=<folder>).
//
//   node --import tsx tap.ts <log folder> <label> -- kiro-cli acp
//
// Copies bytes both ways unchanged and writes each line to <folder>/<label>-<time>-<pid>.jsonl as
// {"t": <epoch s>, "dir": "in" | "out" | "err", "msg": <parsed line or {"raw": text}>}.
// "in" is app -> harness, "out" harness -> app, "err" its stderr; the first line is
// {"dir":"start"} and the last {"dir":"exit"}. Values under any `env` or `headers` key are
// replaced with "[redacted]" (session/new carries MCP tokens there).

import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { scriptCommand } from "./fake-agent-command.ts";
import { searchPath, which } from "./harnesses.ts";

const REDACT_KEYS = new Set(["env", "headers"]);
/** Longer lines are logged clipped, never passed on clipped. */
export const LOG_LIMIT = 200_000;

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (REDACT_KEYS.has(k) && v) {
      if (Array.isArray(v)) out[k] = v.map((e) => (e && typeof e === "object" && "value" in e ? { ...e, value: "[redacted]" } : "[redacted]"));
      else if (typeof v === "object") out[k] = Object.fromEntries(Object.keys(v).map((kk) => [kk, "[redacted]"]));
      else out[k] = "[redacted]";
    } else out[k] = redact(v);
  }
  return out;
}

export function parseLine(text: string): unknown {
  if (text.length > LOG_LIMIT) return { raw: text.slice(0, LOG_LIMIT), clipped: text.length };
  try {
    return redact(JSON.parse(text));
  } catch {
    return { raw: text };
  }
}

/** The harness command run through the tap when `dir` (default APP_ACP_TAP) names a folder. A
 * command that is not on the PATH is left as it is, so "Is it installed?" still reads right. */
export function tapCommand(command: string[], label: string, dir: string | undefined = process.env.APP_ACP_TAP, path = searchPath()): string[] {
  if (!dir || !command.length || which(command[0]!, path) === null) return command;
  return scriptCommand("./tap.ts", [dir, label.replace(/[^A-Za-z0-9_.-]/g, "_"), "--", ...command]);
}

function lines(onLine: (line: string) => void): (chunk: Buffer) => void {
  let rest = "";
  return (chunk) => {
    rest += chunk.toString("utf8");
    let i: number;
    while ((i = rest.indexOf("\n")) >= 0) {
      const line = rest.slice(0, i).replace(/\r$/, "");
      rest = rest.slice(i + 1);
      if (line.trim()) onLine(line);
    }
  };
}

function main(argv: string[]): void {
  if (argv.length < 4 || argv[2] !== "--") {
    process.stderr.write("usage: tap.ts <log folder> <label> -- <command...>\n");
    process.exit(2);
  }
  const [folder, label, , cmd, ...args] = argv as [string, string, string, string, ...string[]];
  mkdirSync(folder, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
  const file = join(folder, `${label}-${stamp}-${process.pid}.jsonl`);
  const log = (dir: string, msg: unknown): void => appendFileSync(file, `${JSON.stringify({ t: Math.round(Date.now()) / 1000, dir, msg })}\n`);

  const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] });
  log("start", { pid: process.pid, child: child.pid, label, cwd: process.cwd(), command: cmd });
  child.on("error", (e) => {
    log("exit", { error: e.message });
    process.stderr.write(`tap: could not run ${cmd}: ${e.message}\n`);
    process.exit(127);
  });
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => child.kill(sig));

  const toChild = lines((l) => log("in", parseLine(l)));
  process.stdin.on("data", (b: Buffer) => {
    child.stdin.write(b);
    toChild(b);
  });
  process.stdin.on("end", () => child.stdin.end());
  child.stdin.on("error", () => {});
  const fromChild = lines((l) => log("out", parseLine(l)));
  child.stdout.on("data", (b: Buffer) => {
    process.stdout.write(b);
    fromChild(b);
  });
  const errLines = lines((l) => log("err", { raw: l }));
  child.stderr.on("data", (b: Buffer) => {
    process.stderr.write(b);
    errLines(b);
  });
  child.on("close", (code, signal) => {
    log("exit", { code, signal });
    // A killed harness exits like a killed process.
    process.exitCode = code ?? 128 + 9;
    process.stdin.destroy();
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
