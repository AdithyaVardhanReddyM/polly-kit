// The one object every tool group gets: repo root, the run folder, the log buffer and cleanups.

import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { newRun, repoRoot, runsRoot, scrub, type Run } from "./run.ts";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogLine = { t: number; source: string; level: LogLevel; text: string };

const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const MAX_LINES = 5000;

/** A guess at a raw output line's level. */
export function levelOf(text: string): LogLevel {
  if (/\b(error|exception|fatal|uncaught)\b/i.test(text)) return "error";
  if (/\bwarn(ing)?\b/i.test(text)) return "warn";
  return "info";
}

export class Logs {
  private lines: LogLine[] = [];
  constructor(private run: () => Run) {}

  /** Records a line (scrubbed) and appends it to <run>/logs/<source>.log. */
  add(source: string, text: string, level?: LogLevel): void {
    const line: LogLine = { t: Date.now(), source, level: level ?? levelOf(text), text: scrub(text) };
    this.lines.push(line);
    if (this.lines.length > MAX_LINES) this.lines.splice(0, this.lines.length - MAX_LINES);
    try {
      appendFileSync(join(this.run().logs, `${source.replace(/[^A-Za-z0-9_-]/g, "_")}.log`), `${new Date(line.t).toISOString()} ${line.level} ${line.text}\n`);
    } catch {
      // A log file we cannot write is not worth failing a tool over.
    }
  }

  /** Lines at or after epoch ms `t`, oldest first; `level` is the minimum; `source` matches exactly or as a prefix ("page" matches "page:p1"). */
  since(t = 0, opts: { level?: LogLevel; source?: string } = {}): LogLine[] {
    const min = RANK[opts.level ?? "debug"];
    const src = opts.source;
    return this.lines.filter((l) => l.t >= t && RANK[l.level] >= min && (!src || l.source === src || l.source.startsWith(`${src}:`)));
  }
}

export class Context {
  readonly repoRoot: string;
  readonly log: Logs;
  private current: Run | null = null;
  private hooks: Array<() => Promise<void> | void> = [];
  private runs: string;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.repoRoot = repoRoot(env);
    this.runs = runsRoot(env);
    this.log = new Logs(() => this.run());
  }

  /** This process's run folder, made on first use (the newest 10 are kept). */
  run(): Run {
    return (this.current ??= newRun(this.runs));
  }

  onShutdown(fn: () => Promise<void> | void): void {
    this.hooks.push(fn);
  }

  /** Runs every cleanup, newest first; a failing one is logged, never thrown. */
  async shutdown(): Promise<void> {
    for (const fn of [...this.hooks].reverse()) {
      try {
        await fn();
      } catch (e) {
        process.stderr.write(`app-dev: cleanup failed: ${e instanceof Error ? e.message : String(e)}\n`);
      }
    }
  }
}
