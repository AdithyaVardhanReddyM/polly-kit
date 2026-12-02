// The environment a harness process starts with. The harness runs shell commands for the model,
// so it must never see the app's token or any capability key.

import { searchPath, type Harness } from "./harnesses.ts";

/** The app's own secrets, whatever capabilities are on. */
export const APP_SECRETS = ["APP_TOKEN"];
const APP_KEY = /^APP_.*_KEY$/;

export interface HarnessEnvOptions {
  /** Every secret name the app and its capabilities declare (manifest `secrets`). */
  secretNames?: string[];
  /** The provider key chosen in Settings: provider id and its value. */
  chosenKey?: { provider: string; value: string };
  /** Applied last; null removes the variable. */
  extra?: Record<string, string | null>;
  /** The environment to start from (default `process.env`). */
  base?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

export function harnessEnv(h: Harness, opts: HarnessEnvOptions = {}): NodeJS.ProcessEnv {
  const base = opts.base ?? process.env;
  const own = new Set(h.providers.flatMap((p) => p.env));
  const secrets = new Set([...APP_SECRETS, ...(opts.secretNames ?? [])]);
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if ((secrets.has(k) || APP_KEY.test(k)) && !own.has(k)) continue;
    env[k] = v;
  }
  // Clear every provider variable of this harness, so a stray exported key cannot take over
  // the sign-in chosen in Settings.
  for (const p of h.providers) {
    for (const k of [...p.env, ...Object.keys(p.extra ?? {}), ...(p.clear ?? [])]) delete env[k];
  }
  if (opts.chosenKey) {
    const p = h.providers.find((x) => x.id === opts.chosenKey?.provider);
    if (!p) throw new Error(`${h.name} has no key provider ${JSON.stringify(opts.chosenKey.provider)}.`);
    for (const k of p.env) env[k] = opts.chosenKey.value;
    Object.assign(env, p.extra ?? {});
  }
  const platform = opts.platform ?? process.platform;
  const pathKey = platform === "win32" && "Path" in env && !("PATH" in env) ? "Path" : "PATH";
  env[pathKey] = searchPath(env, platform);
  for (const [k, v] of Object.entries(opts.extra ?? {})) {
    if (v === null) delete env[k];
    else env[k] = v;
  }
  return env;
}
