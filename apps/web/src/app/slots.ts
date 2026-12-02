// The one file that imports capability UI. `add-capability` adds a line per capability:
//   import { ui as memory } from "@polly-kit/cap-memory/ui";
//   { id: "memory", name: "Memory", ui: memory },

import type { CapabilitySlot } from "./capability-ui.ts";

export const slots: CapabilitySlot[] = [];
