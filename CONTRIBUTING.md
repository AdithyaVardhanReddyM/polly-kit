# Contributing

Thanks for helping. Polly Kit is a template: every change lands in someone else's app, so the bar is "works on a fresh clone with no keys" and "says what it does".

## Setup

```bash
pnpm install
pnpm dev:practice   # server + web on the practice agent, no keys, nothing leaves your computer
pnpm check          # typecheck, every suite on stand-ins, the Kiro hook tests
```

Needs Node 22.22+ and pnpm 12 (`corepack enable` picks the version from `package.json`).

The easiest way to work on the template is the way it's meant to be used: open it in [Kiro](https://kiro.dev). The steering docs in `.kiro/steering/` load for the files you touch, the hooks guard secrets and stand-ins, and the `builder` agent runs the checks before it says it's done.

## Rules of the road

**Stand-ins first.** Every capability works with no key. Tests run on stand-ins only, and each capability has a guard test that fails if a real key is in the environment. A change to a real provider needs the same change in its stand-in.

**The agent never sees the app's keys.** A new secret goes in the capability manifest's `secrets` and in `.env.example`. `harnessEnv()` strips it from the agent's environment.

**Every tool has a risk.** `read` runs, `write` runs unless the user turned on "Ask before every change", `ask` always shows a card. Anything that calls, sends, pays, deletes, shares or invites is `ask`.

**Outside text is data.** Wrap anything from a page, a call, a sandbox or an integration with `asData()` before the agent reads it.

**One look.** Colours, fonts, radii and motion come from `apps/web/src/theme/tokens.css` only. Light theme. State is a word, never a coloured dot. Dithered pixels (`apps/web/src/ui/Dither.tsx`) are the one decoration.

**Pinned versions.** Dependencies are pinned exactly and bumped by hand. pnpm's `minimumReleaseAge` holds new releases back for a day; add an exclusion in `pnpm-workspace.yaml` only with a reason.

## Adding things

### A provider to an existing capability

1. Write `capabilities/<id>/src/<provider>.ts` against the capability's adapter interface in `src/adapter.ts`.
2. Add a `ProviderSpec` to `capabilities/<id>/capability.ts`: its id, name, the env keys it needs, docs link, and a dynamic `load()` so the SDK only loads when used.
3. Add its keys to `.env.example`.
4. Update `powers/<id>/` (steering and skill) with the provider's traps.

### A capability

Run the `add-capability` workflow in Kiro, or copy the shape of `capabilities/memory`:

```
capabilities/<id>/
  capability.ts      manifest: secrets, providers, stand-in, tools, routes, preamble
  src/adapter.ts     the one interface the app talks to
  src/standin.ts     works with no key
  src/<provider>.ts  real providers
  src/tools.ts       the agent's tools, each with a risk
  ui/index.ts        panel, settings, step renderers, approval cards (optional)
  test/              stand-in tests and the key guard
powers/<id>/         Kiro's knowledge of it: steering, skill, workflow step
```

Then add the id to `capabilities` in `app.config.ts`.

### An agent CLI

Add a row to `packages/acp/src/harnesses.ts` (command, install, sign-in, provider key env, how model and effort are set), a logo to `apps/web/public/logos/harness/`, and a line to the agents table in the README. Check it with the `harness-matrix` workflow in Kiro, or probe the default agent without spending anything (initialize and `session/new`, no prompt): `pnpm --filter @polly-kit/server exec tsx scripts/probe-default.ts`.

## Pull requests

- Keep them small and say what and why.
- `pnpm check` must pass.
- UI changes: add before and after screenshots, light theme.
- Write commit messages in the imperative, plain English, no prefixes needed.

## License

By contributing you agree your work is released under the [MIT License](LICENSE).
