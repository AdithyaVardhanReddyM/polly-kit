import { join } from "node:path";
import type { ProviderConfig } from "@polly-kit/capability-kit";
import { FileMemory } from "./file-memory.ts";

/** File memory is its own stand-in: plain files in the data folder, no key, no network. */
export function memoryFolder(cfg: Pick<ProviderConfig, "dataDir">): string {
  return join(cfg.dataDir, "memory");
}

export function createStandin(cfg: ProviderConfig): FileMemory {
  return new FileMemory(memoryFolder(cfg));
}
