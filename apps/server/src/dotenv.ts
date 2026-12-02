// Loads the repo's `.env` (copied from .env.example) into process.env. A variable already set in
// the shell wins, and an empty line like `DAYTONA_API_KEY=` sets nothing, so the copied example
// file behaves as if those lines were not there.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const ENV_FILE = fileURLToPath(new URL("../../../.env", import.meta.url));

/** Returns the names it set. */
export function loadDotEnv(file = ENV_FILE, env: NodeJS.ProcessEnv = process.env): string[] {
  if (!existsSync(file)) return [];
  const set: string[] = [];
  for (const [k, v] of Object.entries(parseEnv(readFileSync(file, "utf8")))) {
    if (v === undefined || v === "" || env[k] !== undefined) continue;
    env[k] = v;
    set.push(k);
  }
  return set;
}
