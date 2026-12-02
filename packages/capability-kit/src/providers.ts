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

/** A provider the user picked in Settings cannot run: its keys are missing. */
export class ProviderKeysMissing extends Error {
  override name = "ProviderKeysMissing";
}

/**
 * Stand-in when forced; else the chosen provider, or with none chosen the first one whose keys
 * are all set, or the stand-in when none has its keys. `getKey` reads env first, then saved
 * settings. A chosen provider with a key missing throws `ProviderKeysMissing` (names, never
 * values) instead of quietly running the stand-in: the server shows it as the capability's
 * problem in Settings. A chosen id that is not one of the providers counts as no choice.
 */
export async function pickProvider<A>(
  m: CapabilityManifest<A>,
  base: Omit<ProviderConfig, "keys">,
  getKey: (name: string) => string | undefined,
  chosen?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Picked<A>> {
  if (!standinsForced(m.id, env)) {
    const picked = chosen ? m.providers.find((p) => p.id === chosen) : undefined;
    for (const p of picked ? [picked] : m.providers) {
      const keys: Record<string, string> = {};
      const missing = p.keys.filter((k) => (keys[k] = getKey(k) ?? "") === "");
      if (!missing.length) {
        const make = await p.load();
        return { adapter: await make({ ...base, keys }), provider: p.id };
      }
      if (picked) {
        throw new ProviderKeysMissing(
          `${p.name} is chosen, but ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not set. ` +
            `Add ${missing.length === 1 ? "it" : "them"} in Settings, or choose "First with a key".`,
        );
      }
    }
  }
  return { adapter: await m.standin({ ...base, keys: {} }), provider: "standin" };
}
