// The one interface the app uses for sandboxes. One sandbox per conversation,
// labelled with the install id so cleanup only touches this install's sandboxes.
//
// Each provider writes a small `Driver`; `makeAdapter` adds what every provider
// needs the same way: the per-conversation lock, find-before-create, a sweep
// after a failed create, plain-sentence errors and the last command output.

import { createHash } from "node:crypto";

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
}

export interface RunResult {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  at: number;
}

export interface FileEntry {
  name: string;
  dir: boolean;
  size?: number;
}

export interface SandboxInfo {
  id: string;
  conversationId: string;
  provider: string;
}

export interface SandboxAdapter {
  provider: string;
  ensure(conversationId: string): Promise<SandboxInfo>;
  run(conversationId: string, command: string, opts?: RunOptions): Promise<RunResult>;
  readFile(conversationId: string, path: string): Promise<string>;
  writeFile(conversationId: string, path: string, content: string): Promise<void>;
  listFiles(conversationId: string, path?: string): Promise<FileEntry[]>;
  /** Stops the sandbox but keeps its files. */
  stop(conversationId: string): Promise<void>;
  /** Deletes the sandbox and waits until the provider reports it gone. */
  remove(conversationId: string): Promise<void>;
  /** Deletes every sandbox of this install. Answers how many were deleted. */
  cleanup(installId?: string): Promise<number>;
  /** The last command run in this conversation's sandbox (for the panel). */
  lastRun(conversationId: string): RunResult | undefined;
  /** True while this conversation's sandbox is started and held by the adapter. */
  active(conversationId: string): boolean;
  dispose(): Promise<void>;
}

/** Idle minutes before a sandbox stops. Never 0: a sandbox that never stops bills forever. */
export const AUTO_STOP_MINUTES = 15;
export const DEFAULT_TIMEOUT_MS = 120_000;
export const MAX_TIMEOUT_MS = 10 * 60_000;

/** Labels every sandbox carries. Values are hashed so any id fits every provider's label rules. */
export function labelsFor(installId: string, conversationId?: string): Record<string, string> {
  const l: Record<string, string> = { "polly-kit": "1", "pk-install": short(installId) };
  if (conversationId !== undefined) l["pk-conversation"] = short(conversationId);
  return l;
}

export function short(id: string): string {
  return createHash("sha256").update(id).digest("hex").slice(0, 16);
}

export function clampTimeout(ms?: number): number {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.round(ms), MAX_TIMEOUT_MS);
}

/** An error whose message is safe to show: no SDK text, no key. */
export class SandboxError extends Error {
  override name = "SandboxError";
}

/** What a provider implements. `H` is its own sandbox handle. */
export interface Driver<H> {
  id: string;
  name: string;
  /** This install's sandbox for the conversation, started, or undefined. */
  find(labels: Record<string, string>): Promise<H | undefined>;
  create(labels: Record<string, string>): Promise<H>;
  idOf(h: H): string;
  run(h: H, command: string, opts: Required<Pick<RunOptions, "timeoutMs">> & RunOptions): Promise<Omit<RunResult, "command" | "at">>;
  readFile(h: H, path: string): Promise<string>;
  writeFile(h: H, path: string, content: string): Promise<void>;
  listFiles(h: H, path: string): Promise<FileEntry[]>;
  stop(h: H): Promise<void>;
  /** Must resolve only once the sandbox is gone. */
  remove(h: H): Promise<void>;
  /** Every sandbox matching these labels (used by cleanup and the create sweep). */
  listAll(labels: Record<string, string>): Promise<H[]>;
  /**
   * False when the provider has no idle stop of its own; the adapter then stops
   * the sandbox after AUTO_STOP_MINUTES without use.
   */
  nativeAutoStop: boolean;
  dispose?(): Promise<void>;
}

export interface AdapterOptions {
  installId: string;
  /** Overrides AUTO_STOP_MINUTES for the adapter's own idle timer (tests). */
  idleStopMs?: number;
}

export function makeAdapter<H>(d: Driver<H>, o: AdapterOptions): SandboxAdapter {
  const handles = new Map<string, H>();
  const locks = new Map<string, Promise<unknown>>();
  const last = new Map<string, RunResult>();
  const idle = new Map<string, NodeJS.Timeout>();
  const idleMs = o.idleStopMs ?? AUTO_STOP_MINUTES * 60_000;

  function locked<T>(conversationId: string, fn: () => Promise<T>): Promise<T> {
    const prev = locks.get(conversationId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    locks.set(conversationId, next);
    void next.finally(() => { if (locks.get(conversationId) === next) locks.delete(conversationId); }).catch(() => undefined);
    return next;
  }

  async function guard<T>(action: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw plain(d.name, action, e);
    }
  }

  function touch(conversationId: string) {
    if (d.nativeAutoStop) return;
    clearTimeout(idle.get(conversationId));
    const t = setTimeout(() => {
      idle.delete(conversationId);
      const h = handles.get(conversationId);
      if (h === undefined) return;
      handles.delete(conversationId);
      void locked(conversationId, () => d.stop(h)).catch(() => undefined);
    }, idleMs);
    t.unref?.();
    idle.set(conversationId, t);
  }

  async function handle(conversationId: string): Promise<H> {
    const cached = handles.get(conversationId);
    if (cached !== undefined) {
      touch(conversationId);
      return cached;
    }
    const labels = labelsFor(o.installId, conversationId);
    let h = await guard("find the sandbox", () => d.find(labels));
    if (h === undefined) {
      try {
        h = await d.create(labels);
      } catch (e) {
        // A create that failed half way can leave a sandbox behind: sweep by label.
        await sweep(labels);
        throw plain(d.name, "start a sandbox", e);
      }
    }
    handles.set(conversationId, h);
    touch(conversationId);
    return h;
  }

  async function sweep(labels: Record<string, string>): Promise<number> {
    let n = 0;
    for (const h of await d.listAll(labels).catch(() => [] as H[])) {
      try {
        await d.remove(h);
        n++;
      } catch {
        // keep going; the next cleanup tries again
      }
    }
    return n;
  }

  return {
    provider: d.id,
    ensure: (c) => locked(c, async () => ({ id: d.idOf(await handle(c)), conversationId: c, provider: d.id })),
    run: (c, command, opts = {}) =>
      locked(c, async () => {
        const h = await handle(c);
        const r = await guard("run the command", () => d.run(h, command, { ...opts, timeoutMs: clampTimeout(opts.timeoutMs) }));
        const result: RunResult = { command, ...r, at: Date.now() };
        last.set(c, result);
        return result;
      }),
    readFile: (c, path) => locked(c, async () => { const h = await handle(c); return guard(`read ${path}`, () => d.readFile(h, path)); }),
    writeFile: (c, path, content) => locked(c, async () => { const h = await handle(c); await guard(`write ${path}`, () => d.writeFile(h, path, content)); }),
    listFiles: (c, path = ".") => locked(c, async () => { const h = await handle(c); return guard(`list ${path}`, () => d.listFiles(h, path)); }),
    stop: (c) =>
      locked(c, async () => {
        clearTimeout(idle.get(c));
        const h = handles.get(c) ?? (await guard("find the sandbox", () => d.find(labelsFor(o.installId, c))));
        handles.delete(c);
        if (h !== undefined) await guard("stop the sandbox", () => d.stop(h));
      }),
    remove: (c) =>
      locked(c, async () => {
        clearTimeout(idle.get(c));
        handles.delete(c);
        last.delete(c);
        const all = await guard("find the sandbox", () => d.listAll(labelsFor(o.installId, c)));
        for (const h of all) await guard("delete the sandbox", () => d.remove(h));
      }),
    cleanup: async (installId = o.installId) => {
      for (const t of idle.values()) clearTimeout(t);
      idle.clear();
      handles.clear();
      return sweep(labelsFor(installId));
    },
    lastRun: (c) => last.get(c),
    active: (c) => handles.has(c),
    dispose: async () => {
      for (const t of idle.values()) clearTimeout(t);
      idle.clear();
      await d.dispose?.();
    },
  };
}

/** Turns a provider error into a sentence. The SDK's own text is never passed on: it can carry ids, URLs or keys. */
export function plain(provider: string, action: string, e: unknown): SandboxError {
  if (e instanceof SandboxError) return e;
  const name = e instanceof Error ? e.name : "";
  const status = typeof e === "object" && e && "status" in e ? Number((e as { status: unknown }).status) : undefined;
  if (/Authentication|Unauthori[sz]ed|Forbidden/i.test(name) || status === 401 || status === 403) {
    return new SandboxError(`${provider} refused the key. Check it in Settings.`);
  }
  if (/RateLimit/i.test(name) || status === 429) {
    return new SandboxError(`${provider} is limiting requests. Wait a minute and try again.`);
  }
  if (/Timeout/i.test(name)) return new SandboxError(`${provider} took too long to ${action}.`);
  if (/NotFound|FileNotFound|VMFileError/i.test(name) || status === 404) {
    return new SandboxError(`Could not ${action}: it was not found.`);
  }
  return new SandboxError(`${provider} could not ${action}.`);
}
