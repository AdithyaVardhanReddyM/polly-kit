// Commands that run this package's own TypeScript scripts (fake agent, wire tap) as child
// processes on the current Node, through tsx so they run on every supported Node version.

import { fileURLToPath } from "node:url";

function tsxLoader(): string[] {
  try {
    return ["--import", import.meta.resolve("tsx")];
  } catch {
    // shortcut: without tsx we rely on Node's own type stripping (Node 22.18+).
    return [];
  }
}

export function scriptCommand(file: string, args: string[] = []): string[] {
  return [process.execPath, ...tsxLoader(), fileURLToPath(new URL(file, import.meta.url)), ...args];
}

/** The command that starts the fake ACP agent (`fake-agent.ts`). */
export function fakeAgentCommand(): string[] {
  return scriptCommand("./fake-agent.ts");
}
