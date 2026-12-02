// The capability UI the page shows: one slot per capability listed in app.config.ts that has a
// `ui/index.ts`. Each module is loaded only when its capability is on, so turning a capability
// on or off is one line in app.config.ts, and deleting its folder leaves nothing to edit here.

import config from "../../../../app.config.ts";
import type { CapabilitySlot, CapabilityUi } from "./capability-ui.ts";

const modules = import.meta.glob<{ ui: CapabilityUi }>("../../../../capabilities/*/ui/index.ts");

export const appName = config.name;
export const appTagline = config.tagline ?? "";
export const appStarters = config.starters ?? [];

/** Filled by `loadSlots()` before the app renders. */
export const slots: CapabilitySlot[] = [];

export async function loadSlots(): Promise<void> {
  const loaded = await Promise.all(
    config.capabilities.map(async (id) => {
      const load = modules[`../../../../capabilities/${id}/ui/index.ts`];
      if (!load) return null;
      try {
        return { id, name: id[0]!.toUpperCase() + id.slice(1), ui: (await load()).ui };
      } catch (e) {
        console.error(`The ${id} UI did not load:`, e);
        return null;
      }
    }),
  );
  slots.splice(0, slots.length, ...loaded.filter((s): s is CapabilitySlot => s !== null));
}
