// The one interface the app uses for sandboxes. One sandbox per conversation,
// labelled with the install id so cleanup only touches this install's sandboxes.
//
// Each provider writes a small `Driver`; `makeAdapter` adds what every provider
// needs the same way: the per-conversation lock, find-before-create, a sweep
// after a failed create, plain-sentence errors and the last command output.
//
// A provider may stop a sandbox behind the adapter's back (its own idle stop). So a held
// handle is trusted only within the idle window after its last use, and an action that
// fails on a held handle drops it, finds or creates the sandbox again and retries once.
// Listing files for the panel is not a use: it never starts a sandbox or keeps one awake.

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
  /** For the panel: lists only while the sandbox is active, and does not count as use. */
  listFiles(conversationId: string, path?: string): Promise<FileEntry[]>;
  /** Stops the sandbox but keeps its files. */
  stop(conversationId: string): Promise<void>;
  /** Deletes the sandbox and waits until the provider reports it gone. */
  remove(conversationId: string): Promise<void>;
  /** Deletes every sandbox of this install. Answers how many were deleted. */
  cleanup(installId?: string): Promise<number>;
  /** The last command run in this conversation's sandbox (for the panel). */
  lastRun(conversationId: string): RunResult | undefined;
  /** True while this conversation's sandbox is held by the adapter and used within the idle window. */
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
  const lastUse = new Map<string, number>();
  const idleMs = o.idleStopMs ?? AUTO_STOP_MINUTES * 60_000;
  // A provider's idle clock may start a little before ours: stop trusting a handle a bit early.
  const trustMs = d.nativeAutoStop ? idleMs - Math.min(60_000, idleMs / 10) : idleMs;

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

  /** A held handle the provider has not idle-stopped yet, as far as the adapter can tell. */
  function held(conversationId: string): H | undefined {
    const h = handles.get(conversationId);
    if (h === undefined) return undefined;
    if (Date.now() - (lastUse.get(conversationId) ?? 0) < trustMs) return h;
    handles.delete(conversationId);
    return undefined;
  }

  /** A real use: resets the idle clock (the panel listing files is not one). */
  function used(conversationId: string) {
    lastUse.set(conversationId, Date.now());
    touch(conversationId);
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
    const cached = held(conversationId);
    if (cached !== undefined) {
      used(conversationId);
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
    used(conversationId);
    return h;
  }

  /**
   * Runs `fn` on the conversation's sandbox. When it fails on a handle held from before, the
   * sandbox may have been stopped or removed by the provider: drop the handle, find or create
   * the sandbox again, and retry once. Timeouts, refused keys and missing files are answers,
   * not a stale handle, so they are not retried.
   */
  async function withSandbox<T>(conversationId: string, action: string, fn: (h: H) => Promise<T>): Promise<T> {
    const wasHeld = held(conversationId) !== undefined;
    const h = await handle(conversationId);
    try {
      return await fn(h);
    } catch (e) {
      if (!wasHeld || !retryable(e)) throw plain(d.name, action, e);
      if (handles.get(conversationId) === h) handles.delete(conversationId);
    } finally {
      used(conversationId);
    }
    const again = await handle(conversationId);
    try {
      return await fn(again);
    } catch (e) {
      throw plain(d.name, action, e);
    } finally {
      used(conversationId);
    }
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
        const r = await withSandbox(c, "run the command", (h) => d.run(h, command, { ...opts, timeoutMs: clampTimeout(opts.timeoutMs) }));
        const result: RunResult = { command, ...r, at: Date.now() };
        last.set(c, result);
        return result;
      }),
    readFile: (c, path) => locked(c, () => withSandbox(c, `read ${path}`, (h) => d.readFile(h, path))),
    writeFile: (c, path, content) => locked(c, () => withSandbox(c, `write ${path}`, (h) => d.writeFile(h, path, content))),
    // No lock: a listing must not wait behind a long command, and it only reads a held handle.
    listFiles: async (c, path = ".") => {
      const h = held(c);
      if (h === undefined) throw new SandboxError("The sandbox is not running. It starts again when the agent uses it.");
      return guard(`list ${path}`, () => d.listFiles(h, path));
    },
    stop: (c) =>
      locked(c, async () => {
        clearTimeout(idle.get(c));
        const cached = handles.get(c);
        const h = held(c);
        handles.delete(c);
        // Held past the idle window: the provider has stopped it already.
        if (cached !== undefined && h === undefined) return;
        const target = h ?? (await guard("find the sandbox", () => d.find(labelsFor(o.installId, c))));
        if (target !== undefined) await guard("stop the sandbox", () => d.stop(target));
      }),
    remove: (c) =>
      locked(c, async () => {
        clearTimeout(idle.get(c));
        handles.delete(c);
        last.delete(c);
        lastUse.delete(c);
        const all = await guard("find the sandbox", () => d.listAll(labelsFor(o.installId, c)));
        for (const h of all) await guard("delete the sandbox", () => d.remove(h));
      }),
    cleanup: async (installId = o.installId) => {
      for (const t of idle.values()) clearTimeout(t);
      idle.clear();
      handles.clear();
      lastUse.clear();
      return sweep(labelsFor(installId));
    },
    lastRun: (c) => last.get(c),
    active: (c) => handles.has(c) && Date.now() - (lastUse.get(c) ?? 0) < trustMs,
    dispose: async () => {
      for (const t of idle.values()) clearTimeout(t);
      idle.clear();
      await d.dispose?.();
    },
  };
}

/** Whether an error on a held handle may mean the sandbox was stopped or removed meanwhile. */
export function retryable(e: unknown): boolean {
  if (e instanceof SandboxError) return false;
  const name = e instanceof Error ? e.name : "";
  const status = typeof e === "object" && e && "status" in e ? Number((e as { status: unknown }).status) : undefined;
  if (/Timeout|Abort|FileNotFound|VMFileError|Authentication|Unauthori[sz]ed|Forbidden|RateLimit/i.test(name)) return false;
  return status !== 401 && status !== 403 && status !== 429;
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
