// The environment a harness process starts with. The harness runs shell commands for the model,
// so it must never see the app's token or any capability key. Three rules, all data:
//   1. names the app and its capabilities declare (APP_TOKEN, manifest secrets and keys) go;
//   2. other harnesses' provider keys go;
//   3. anything that looks like a credential (SECRET_NAME below) goes.
// The harness's own provider variables are the exception: they are how the user signed it in.

import { HARNESSES, searchPath, type Harness } from "./harnesses.ts";

/** The app's own secrets, whatever capabilities are on. */
export const APP_SECRETS = ["APP_TOKEN"];
const APP_KEY = /^APP_.*_KEY$/;

/** Names that look like a credential. Matched case-insensitively (Windows env names are). */
export const SECRET_NAME = /(_API_KEY|_KEY|_TOKEN|_SECRET|_SID|_PASSWORD)$/i;

/**
 * Names SECRET_NAME matches that are not secrets. Public and publishable keys are made to be
 * shared (a Stripe publishable key, a JWT public key); a harness may need them to build a project.
 */
const NOT_SECRET = /(_PUBLIC_KEY|_PUBLISHABLE_KEY)$/i;

export interface HarnessEnvOptions {
  /** Every secret and key name the app's capabilities declare (manifest `secrets` and provider `keys`). */
  secretNames?: string[];
  /** The provider key chosen in Settings: provider id and its value. */
  chosenKey?: { provider: string; value: string };
  /** Applied last; null removes the variable. */
  extra?: Record<string, string | null>;
  /** The environment to start from (default `process.env`). */
  base?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

/** Every variable a harness's providers read, set or clear. */
const providerVars = (h: Harness): string[] => h.providers.flatMap((p) => [...p.env, ...Object.keys(p.extra ?? {}), ...(p.clear ?? [])]);

/** Whether `name` is kept out of a harness whose own provider variables are `own`. */
export function isSecretName(name: string, own: ReadonlySet<string>, declared: ReadonlySet<string>): boolean {
  if (own.has(name)) return false;
  if (declared.has(name) || APP_KEY.test(name)) return true;
  return SECRET_NAME.test(name) && !NOT_SECRET.test(name);
}

export function harnessEnv(h: Harness, opts: HarnessEnvOptions = {}): NodeJS.ProcessEnv {
  const base = opts.base ?? process.env;
  const own = new Set(providerVars(h));
  // Other harnesses' provider keys, by name (most also match SECRET_NAME).
  const others = HARNESSES.filter((x) => x.id !== h.id).flatMap((x) => x.providers.flatMap((p) => p.env));
  const declared = new Set([...APP_SECRETS, ...others, ...(opts.secretNames ?? [])]);
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined || isSecretName(k, own, declared)) continue;
    env[k] = v;
  }
  // A key chosen in Settings replaces every provider variable of this harness, so a stray
  // exported key cannot take over. With none chosen, the inherited sign-in stays.
  if (opts.chosenKey) {
    const p = h.providers.find((x) => x.id === opts.chosenKey?.provider);
    if (!p) throw new Error(`${h.name} has no key provider ${JSON.stringify(opts.chosenKey.provider)}.`);
    for (const k of own) delete env[k];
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
