# polly-kit browser

You are working on the browser capability of a polly-kit app: `capabilities/browser/`
(package `@polly-kit/cap-browser`). It gives the agent a web page it can read and act on.

## First steps

1. Read `skills/browser/SKILL.md` in this power for how the adapter works, the traps, and how to
   add a provider.
2. Run the tests on the stand-in: `pnpm vitest --run capabilities/browser` and
   `pnpm --filter @polly-kit/cap-browser typecheck`. They need no key and no network.

## Map

| File | What |
| --- | --- |
| `capability.ts` | Manifest: secrets, providers, tools, preamble, routes (`/view`, `/refresh`, `/info`, `/close-all`) |
| `src/adapter.ts` | The `BrowserAdapter` interface and the snapshot format |
| `src/standin.ts` | Built-in pages in memory (`https://standin.test/search`, `/form`, `/list`, `/long`) |
| `src/playwright-page.ts` | Shared logic for real providers on a playwright-core `Page` |
| `src/browserbase.ts` | Browserbase session + `connectOverCDP` |
| `src/local.ts` | Installed Chrome with a profile folder in the app data dir |
| `src/risk.ts` | The risk table (password and card fields, danger words, Enter in forms, private hosts) |
| `src/tools.ts` | The eight `browser_*` tools |
| `ui/` | Side panel (URL + last screenshot), step renderers, settings |

## Rules while this power is active

See `steering/browser.md`.
