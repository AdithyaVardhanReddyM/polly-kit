// The stack: the app server (`node --import tsx apps/server/src/main.ts`) and the Vite web dev
// server, started on stand-ins with a fresh token and their own data folder. Only what app-dev
// started is ever stopped; a web dev server already on the port is reused (owned: false).

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Context } from "../context.ts";
import { addSecret, DevError, errorWords, lastLines } from "../run.ts";
import { pnpmCommand, spawnGroup, stopChild, type Child } from "./spawn.ts";
import { planStandins, realRunRefusal, standinEnv, standinNames, type StandinPlan } from "./standins.ts";

export const PART_NAMES = ["server", "web"] as const;
export type PartName = (typeof PART_NAMES)[number];
export const WEB_PORT = 5173;

const READY = /^APP_SERVER_READY port=(\d+)\s*$/;

/** The port from the server's ready line, or null for any other line. */
export function parseReadyLine(line: string): number | null {
  const m = READY.exec(line.trim());
  const port = m ? Number(m[1]) : 0;
  return port > 0 && port < 65536 ? port : null;
}

/** GET `url`; null when nothing answers. */
export async function probe(url: string, timeoutMs = 1500): Promise<{ status: number; body: string } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    return { status: res.status, body: (await res.text()).slice(0, 4096) };
  } catch {
    return null;
  }
}

/** The app's index page as Vite serves it. */
export const looksLikeAppWeb = (p: { status: number; body: string } | null): boolean => !!p && p.status === 200 && p.body.includes("/src/main.tsx");

type Part = { name: PartName; url: string; owned: boolean; child: Child | null; since: Date; notes: string[] };

export type UpOptions = { parts?: PartName[]; standins?: { off?: string[] }; dataDir?: string; webPort?: number };

/** `node --import tsx`, with tsx resolved from this package so the repo root needs none of its own. */
function tsxImport(): string {
  return import.meta.resolve("tsx");
}

export class Stack {
  private parts = new Map<PartName, Part>();
  private plan: StandinPlan | null = null;
  private dataDir: string | null = null;
  private token: string | null = null;

  constructor(private ctx: Context, private env: NodeJS.ProcessEnv = process.env) {
    ctx.onShutdown(async () => void (await this.down()));
  }

  /** The server's address and token, or a DevError when it is down. */
  server(): { url: string; token: string } {
    const p = this.live("server");
    if (!p || !this.token) throw new DevError("The app server is not running. Call stack_up first.");
    return { url: p.url, token: this.token };
  }

  web(): string {
    const p = this.live("web");
    if (!p) throw new DevError("The web dev server is not running. Call stack_up first (parts: ['web']).");
    return p.url;
  }

  /** The token pages open with: ours when we started the server. */
  pageToken(): string | null {
    return this.live("server") ? this.token : null;
  }

  /** The parts up now. */
  running(): PartName[] {
    return PART_NAMES.filter((n) => this.live(n));
  }

  private live(name: PartName): Part | null {
    const p = this.parts.get(name);
    if (!p || (p.owned && p.child?.exit)) return null;
    return p;
  }

  async up(opts: UpOptions) {
    const wanted = PART_NAMES.filter((n) => !opts.parts?.length || opts.parts.includes(n));
    const plan = planStandins(standinNames(this.ctx.repoRoot), opts.standins?.off ?? []);
    const refusal = realRunRefusal(plan.off, this.env);
    if (refusal) throw new DevError(refusal);
    const run = this.ctx.run();
    const out: Array<Record<string, unknown>> = [];
    // The server first: the web dev server needs its address (proxy) and token (put in the dev page).
    for (const name of wanted) {
      const existing = this.live(name);
      if (existing) {
        const notes = ["already running: reused, not started twice"];
        if (name === "server" && plan.off.join() !== this.plan?.off.join()) notes.push("stand-ins unchanged: call stack_down first to change them");
        if (name === "server" && opts.dataDir && resolve(opts.dataDir) !== this.dataDir) notes.push("dataDir unchanged: call stack_down first to change it");
        out.push({ ...this.describe(existing), notes: [...notes, ...existing.notes] });
        continue;
      }
      const t0 = Date.now();
      try {
        const part = name === "server" ? await this.startServer(plan, opts.dataDir ? resolve(opts.dataDir) : run.data) : await this.startWeb(opts.webPort ?? WEB_PORT);
        this.parts.set(name, part);
        this.ctx.log.add("app-dev", `${name} ${part.owned ? "started" : "reused"} at ${part.url}`);
        out.push({ ...this.describe(part), readyMs: Date.now() - t0 });
      } catch (e) {
        this.ctx.log.add("app-dev", `${name} failed: ${errorWords(e)}`, "error");
        out.push({ name, ok: false, error: errorWords(e) });
      }
    }
    return {
      ok: out.every((p) => p.ok !== false),
      run: run.dir,
      parts: out,
      ...(this.plan ? { standins: { on: this.plan.on, off: this.plan.off }, dataDir: this.dataDir } : {}),
    };
  }

  private async startServer(plan: StandinPlan, dataDir: string): Promise<Part> {
    const main = join(this.ctx.repoRoot, "apps", "server", "src", "main.ts");
    if (!existsSync(main)) throw new DevError(`No server at ${main}.`);
    mkdirSync(dataDir, { recursive: true });
    const token = randomBytes(24).toString("base64url");
    addSecret(token);
    const env = standinEnv(plan, { ...this.env, APP_PORT: "0", APP_TOKEN: token, APP_DATA_DIR: dataDir, APP_ACP_TAP: this.ctx.run().acp, FORCE_COLOR: "0" });
    const tail: string[] = [];
    let onReady!: (port: number) => void;
    const ready = new Promise<number>((r) => (onReady = r));
    const child = spawnGroup("server", process.execPath, ["--import", tsxImport(), main], {
      cwd: this.ctx.repoRoot,
      env,
      onLine: (line) => {
        this.ctx.log.add("server", line);
        tail.push(line);
        if (tail.length > 20) tail.shift();
        const port = parseReadyLine(line);
        if (port) onReady(port);
      },
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      const port = await Promise.race([
        ready,
        child.exited.then(() => {
          throw new DevError(`The server exited (${child.exit?.code ?? child.exit?.signal}) before its ready line. Last lines:\n${lastLines(tail)}`);
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new DevError(`No APP_SERVER_READY line within 60 s. Last lines:\n${lastLines(tail)}`)), 60_000);
        }),
      ]).finally(() => clearTimeout(timer));
      const url = `http://127.0.0.1:${port}`;
      const health = await probe(`${url}/api/health`, 3000);
      if (health?.status !== 200) throw new DevError(`The server printed its ready line on port ${port} but /api/health did not answer 200.`);
      this.plan = plan;
      this.dataDir = dataDir;
      this.token = token;
      const notes = plan.off.length ? [`stand-ins off: ${plan.off.join(", ")} (real accounts)`] : ["all stand-ins on: no key, no network, no cost"];
      return { name: "server", url, owned: true, child, since: child.startedAt, notes };
    } catch (e) {
      await stopChild(child);
      throw e;
    }
  }

  private async startWeb(port: number): Promise<Part> {
    const url = `http://127.0.0.1:${port}`;
    const found = await probe(`${url}/`);
    if (found) {
      if (!looksLikeAppWeb(found)) throw new DevError(`Port ${port} is in use by something that is not the app's web dev server (HTTP ${found.status}). Free it or pass webPort.`);
      return { name: "web", url, owned: false, child: null, since: new Date(), notes: [`reused a web dev server already on ${port} (not started by app-dev, never stopped by it); its /api proxy points at the server it was started with`] };
    }
    const dir = join(this.ctx.repoRoot, "apps", "web");
    if (!existsSync(join(dir, "node_modules"))) throw new DevError("apps/web/node_modules is missing: run `pnpm install` first.");
    const server = this.live("server");
    const env: NodeJS.ProcessEnv = { ...this.env, BROWSER: "none", FORCE_COLOR: "0" };
    if (server && this.token) {
      env.APP_SERVER_URL = server.url;
      env.APP_TOKEN = this.token;
    }
    const tail: string[] = [];
    const child = spawnGroup("web", pnpmCommand(), ["--dir", dir, "exec", "vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
      cwd: dir,
      env,
      onLine: (line) => {
        this.ctx.log.add("web", line);
        tail.push(line);
        if (tail.length > 20) tail.shift();
      },
    });
    const deadline = Date.now() + 90_000;
    for (;;) {
      if (child.exit) throw new DevError(`The web dev server exited (${child.exit.code ?? child.exit.signal}). Last lines:\n${lastLines(tail)}`);
      if (looksLikeAppWeb(await probe(`${url}/`))) break;
      if (Date.now() > deadline) {
        await stopChild(child);
        throw new DevError(`The web dev server did not answer on ${port} in 90 s. Last lines:\n${lastLines(tail)}`);
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    return { name: "web", url, owned: true, child, since: child.startedAt, notes: server ? [] : ["started without an app-dev server: its /api proxy points at APP_PORT or 8787"] };
  }

  private describe(p: Part) {
    return { name: p.name, ok: true, url: p.url, owned: p.owned, pid: p.child?.pid ?? null, since: p.since.toISOString(), notes: p.notes };
  }

  /** Stops what app-dev started, and only that. */
  async down() {
    const stopped: string[] = [];
    const left: string[] = [];
    // The web dev server first: it proxies to the server.
    for (const name of [...PART_NAMES].reverse()) {
      const p = this.parts.get(name);
      if (!p) continue;
      if (p.owned && p.child) {
        await stopChild(p.child);
        stopped.push(name);
      } else left.push(`${name} (${p.url}, not started by app-dev)`);
    }
    this.parts.clear();
    this.plan = null;
    this.dataDir = null;
    this.token = null;
    if (stopped.length || left.length) this.ctx.log.add("app-dev", `stack down: stopped ${stopped.join(", ") || "nothing"}`);
    return { ok: true, stopped, leftRunning: left };
  }

  /** Stops the server only (scenarios restart it on a fresh data folder and keep web up). */
  async stopServer(): Promise<void> {
    const p = this.parts.get("server");
    if (p?.owned && p.child) await stopChild(p.child);
    this.parts.delete("server");
    this.plan = null;
    this.dataDir = null;
    this.token = null;
  }

  async status() {
    const parts = await Promise.all(
      PART_NAMES.map(async (name) => {
        const p = this.parts.get(name);
        if (!p) return { name, state: "stopped" };
        const exited = p.owned ? p.child?.exit : null;
        const answers = !exited && (await probe(name === "server" ? `${p.url}/api/health` : `${p.url}/`)) !== null;
        return {
          ...this.describe(p),
          state: exited ? `exited (${exited.code ?? exited.signal})` : answers ? "running" : "not answering",
          uptimeSeconds: exited ? null : Math.round((Date.now() - p.since.getTime()) / 1000),
        };
      }),
    );
    return { run: this.ctx.run().dir, parts, ...(this.plan ? { standins: { on: this.plan.on, off: this.plan.off }, dataDir: this.dataDir } : {}) };
  }
}
