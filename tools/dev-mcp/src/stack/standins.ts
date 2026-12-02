// Stand-ins: every capability's stand-in and the fake agent are on unless named in standins.off.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DevError } from "../run.ts";

/** The fake ACP agent as the default harness. Off: the app's own default (a real harness). */
export const HARNESS = "harness";

/** Every stand-in name: the capability ids under capabilities/, plus "harness". */
export function standinNames(repoRoot: string): string[] {
  const dir = join(repoRoot, "capabilities");
  let caps: string[] = [];
  try {
    caps = readdirSync(dir)
      .filter((n) => existsSync(join(dir, n, "capability.ts")))
      .sort();
  } catch {
    // no capabilities folder: only the harness
  }
  return [...caps, HARNESS];
}

export type StandinPlan = { on: string[]; off: string[] };

export function planStandins(names: string[], off: string[] = []): StandinPlan {
  const offSet = new Set<string>();
  for (const raw of off) {
    const n = raw.trim().toLowerCase();
    if (!names.includes(n)) throw new DevError(`"${raw}" is not a stand-in. Stand-ins: ${names.join(", ")}.`);
    offSet.add(n);
  }
  return { on: names.filter((n) => !offSet.has(n)), off: names.filter((n) => offSet.has(n)) };
}

/**
 * Why turning these stand-ins off is refused, or null when allowed. An app-dev started with
 * APP_DEV_STANDINS_ONLY=1 (every custom agent starts it that way) keeps every stand-in on unless
 * the owner also set APP_ALLOW_REAL=1. stack_up and scenario_run both go through this.
 */
export function realRunRefusal(off: string[], env: NodeJS.ProcessEnv = process.env): string | null {
  if (!off.length || env.APP_DEV_STANDINS_ONLY !== "1" || env.APP_ALLOW_REAL === "1") return null;
  return `Turning off ${off.join(", ")} would use real accounts and can cost money. This app-dev keeps every stand-in on. If the owner wants a real run, they start the agent with APP_ALLOW_REAL=1.`;
}

/** The server's stand-in env on top of `base`. */
export function standinEnv(plan: StandinPlan, base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...base };
  const capsOn = plan.on.filter((n) => n !== HARNESS);
  const capsOff = plan.off.filter((n) => n !== HARNESS);
  env.APP_STANDINS = capsOff.length === 0 ? "all" : capsOn.join(",") || "none";
  if (plan.on.includes(HARNESS)) env.APP_DEFAULT_HARNESS = "fake";
  return env;
}
