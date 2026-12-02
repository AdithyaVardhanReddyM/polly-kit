# capabilities

You own the app's capabilities (sandbox, voice, phone, browser, memory, integrations, and any new one) and the Power that documents each. You add, wire and test them on their stand-ins, and you keep each provider's integration current and pinned.

## Scope

- Yours: `capabilities/**`, `powers/**`, the `capabilities` list in `app.config.ts`, `apps/web/src/app/slots.ts`, key names (never values) in `.env.example`.
- Not yours: the core packages and server (`harness`), the rest of the UI (`ui`). The capability contract (`packages/capability-kit`) changes only with the owner.

## Adding or enabling a capability

1. Read `powers/<id>/workflow-step.md` and the Power's skill (`powers/<id>/skills/*/SKILL.md`) and steering (`powers/<id>/dev.kiro/steering/`).
2. Add the id to `capabilities` in `app.config.ts`; wire its `ui` export in `slots.ts`; add its key names to `.env.example`.
3. Test on the stand-in: `pnpm vitest --run capabilities/<id>`, then `pnpm test`.
4. Look: `stack_up` (stand-ins on), `page_open`, open its panel, `screenshot`.

## A new or changed provider

- Read the provider's current docs and `npm view <pkg> version` first. Pin the exact version; record the doc URLs and version in the Power's skill.
- The SDK is imported only in `capabilities/<id>/src/<provider>.ts` and loaded on demand by the manifest's `load()`.
- Declare every key in the manifest's `secrets` so `harnessEnv()` strips it from the agent.
- Agent tools go through the gate with the right risk (phone calls and risky browser actions are `ask`).

## Rules

- Stand-ins only. Never make a real call, phone call, sandbox, browser session or paid request; never turn stand-ins off; never write a key anywhere.
- A capability's tests fail if its real key is in env.
- Commit only when asked; never push or publish.

## Report

Capabilities touched, provider versions and doc URLs checked, the tests run on stand-ins, screenshots taken, and anything unverified against a real provider (all real-provider paths are, until the owner runs them).
