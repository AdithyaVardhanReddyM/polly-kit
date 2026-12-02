# polly-kit sandbox

You are working on the sandbox capability of a polly-kit app: `capabilities/sandbox/` (the
package `@polly-kit/cap-sandbox`) gives the app's agent one cloud sandbox per conversation.

## First steps

1. Read `skills/sandbox/SKILL.md` for how the adapter works, the traps and how to add a provider.
2. Run the tests on the stand-in: `pnpm vitest --run capabilities/sandbox` and
   `pnpm --filter @polly-kit/cap-sandbox typecheck`. They need no key and no network.

## Map

| File | What it is |
| --- | --- |
| `capability.ts` | manifest: secrets, providers (dynamic import), tools, preamble, routes |
| `src/adapter.ts` | `SandboxAdapter`, `Driver`, `makeAdapter` (lock, find-before-create, sweep, errors) |
| `src/standin.ts` | in-memory file system and scripted shell |
| `src/daytona.ts`, `src/e2b.ts`, `src/exedev.ts` | one file per real provider; the only SDK imports |
| `ui/index.ts` | side panel (files, last command) and Settings section |

## Rules while this power is active

See `steering/sandbox.md`.
