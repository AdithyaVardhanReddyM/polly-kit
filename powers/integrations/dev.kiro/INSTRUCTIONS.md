# polly-kit integrations

You are working on the integrations capability of a polly-kit app: `capabilities/integrations/`
(package `@polly-kit/cap-integrations`). It lets the agent act in the user's own accounts, so
every action is classed and asked about before it runs, and the provider key never leaves the
server.

## First steps

1. Read the `integrations` skill (`skills/integrations/SKILL.md`) for the adapter, the classify
   rule, grants, the cards, the traps and how to add a provider.
2. Run the tests on the stand-in before and after a change:
   `pnpm vitest --run capabilities/integrations` and `pnpm --filter @polly-kit/cap-integrations typecheck`.

| Task | Where |
| --- | --- |
| The interface the app uses | `capabilities/integrations/src/adapter.ts` |
| read / write / ask per action | `capabilities/integrations/src/classify.ts` |
| Grants file | `capabilities/integrations/src/grants.ts` |
| Agent tools, cards, preamble | `capabilities/integrations/src/tools.ts` |
| Composio | `capabilities/integrations/src/composio.ts` (and its `CATALOG`) |
| Stand-in apps | `capabilities/integrations/src/standin.ts` |
| Providers, routes | `capabilities/integrations/capability.ts` |
| Cards, panel, Settings | `capabilities/integrations/ui/` |
| Turning integrations on in an app | `workflow-step.md` (the `add-capability` step) |

## Tools the agent gets (app MCP server)

`app_list` and `app_find_actions` are `read`. `app_run` decides per call: classify, then grants,
then the `integrations.run` card; an unlinked app shows `integrations.connect` first.

## Rules while this power is active

See `steering/integrations.md`.
