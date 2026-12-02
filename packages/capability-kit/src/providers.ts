import type { CapabilityManifest, ProviderConfig } from "./types.ts";

export interface Picked<A> {
  adapter: A;
  provider: string; // provider id, or "standin"
}

/** True when stand-ins are forced for this capability. */
export function standinsForced(id: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.APP_STANDINS ?? "").trim();
  if (!v) return false;
  if (v === "all" || v === "1") return true;
  return v.split(",").map((s) => s.trim()).includes(id);
}

/**
 * Stand-in unless forced off: the chosen provider (or the first one) whose keys are all set.
 * `getKey` reads env first, then saved settings.
 */
export async function pickProvider<A>(
  m: CapabilityManifest<A>,
  base: Omit<ProviderConfig, "keys">,
  getKey: (name: string) => string | undefined,
  chosen?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Picked<A>> {
  if (!standinsForced(m.id, env)) {
    const order = chosen ? m.providers.filter((p) => p.id === chosen) : m.providers;
    for (const p of order) {
      const keys: Record<string, string> = {};
      if (p.keys.every((k) => (keys[k] = getKey(k) ?? "") !== "")) {
        const make = await p.load();
        return { adapter: await make({ ...base, keys }), provider: p.id };
      }
    }
  }
  return { adapter: await m.standin({ ...base, keys: {} }), provider: "standin" };
}
