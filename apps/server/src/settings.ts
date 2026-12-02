// The user's settings: agent, model, effort, "ask for writes", saved keys and provider choices. One JSON file in
// the OS app-data folder, user-only (0600 where the OS has modes), written atomically.
// Env always wins over a saved key. Keys never leave this module except to a provider.

import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface Settings {
  harness?: string;
  model?: string;
  effort?: string;
  /** Ask before app tools that write too (default off: only risky ones ask). */
  askWrites?: boolean;
  keys: Record<string, string>;
  /** capability id -> provider id */
  providers: Record<string, string>;
}

export type KeySource = "env" | "settings" | "none";

/** The OS app-data folder: ~/Library/Application Support, %APPDATA%, $XDG_CONFIG_HOME or ~/.config. */
export function appDataRoot(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") return join(homedir(), "Library", "Application Support");
  if (platform === "win32") return env.APPDATA || join(homedir(), "AppData", "Roaming");
  return env.XDG_CONFIG_HOME || join(homedir(), ".config");
}

/** "My App" -> "my-app". */
export const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app";

/** APP_DATA_DIR, else `<app-data>/<app name slug>`. */
export function dataDir(appName: string, env: NodeJS.ProcessEnv = process.env): string {
  return env.APP_DATA_DIR || join(appDataRoot(env), slug(appName));
}

const KEY_NAME = /^[A-Z][A-Z0-9_]{1,80}$/;

export class SettingsStore {
  readonly path: string;
  private data: Settings;

  constructor(
    dir: string,
    private readonly env: NodeJS.ProcessEnv = process.env,
  ) {
    this.path = join(dir, "settings.json");
    this.data = this.read();
  }

  private read(): Settings {
    try {
      const raw = JSON.parse(readFileSync(this.path, "utf8")) as Partial<Settings>;
      return {
        ...(typeof raw.harness === "string" ? { harness: raw.harness } : {}),
        ...(typeof raw.model === "string" ? { model: raw.model } : {}),
        ...(typeof raw.effort === "string" ? { effort: raw.effort } : {}),
        ...(raw.askWrites === true ? { askWrites: true } : {}),
        keys: raw.keys && typeof raw.keys === "object" ? { ...raw.keys } : {},
        providers: raw.providers && typeof raw.providers === "object" ? { ...raw.providers } : {},
      };
    } catch {
      return { keys: {}, providers: {} };
    }
  }

  private write(): void {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
    if (process.platform !== "win32") chmodSync(tmp, 0o600);
    renameSync(tmp, this.path);
  }

  get harness(): string | undefined {
    return this.data.harness;
  }
  get model(): string | undefined {
    return this.data.model;
  }
  get effort(): string | undefined {
    return this.data.effort;
  }
  get askWrites(): boolean {
    return this.data.askWrites === true;
  }
  provider(capId: string): string | undefined {
    return this.data.providers[capId];
  }

  /** Env first, then the saved key. */
  key(name: string): string | undefined {
    return this.env[name] || this.data.keys[name] || undefined;
  }

  source(name: string): KeySource {
    if (this.env[name]) return "env";
    return this.data.keys[name] ? "settings" : "none";
  }

  /** Applies a partial change. Undefined leaves a value as it is; an empty string, null or false
   * clears it. Throws on a bad key name. */
  update(patch: { harness?: string | null; model?: string | null; effort?: string | null; askWrites?: boolean | null; keys?: Record<string, string | null>; providers?: Record<string, string | null> }): void {
    for (const f of ["harness", "model", "effort"] as const) {
      if (patch[f] === undefined) continue; // not in this change
      const v = patch[f];
      if (v) this.data[f] = v;
      else delete this.data[f];
    }
    if (patch.askWrites !== undefined) {
      if (patch.askWrites === true) this.data.askWrites = true;
      else delete this.data.askWrites;
    }
    for (const [name, value] of Object.entries(patch.keys ?? {})) {
      if (!KEY_NAME.test(name)) throw new Error(`${name} is not a key name.`);
      if (value) this.data.keys[name] = value;
      else delete this.data.keys[name];
    }
    for (const [cap, value] of Object.entries(patch.providers ?? {})) {
      if (value) this.data.providers[cap] = value;
      else delete this.data.providers[cap];
    }
    this.write();
  }
}
