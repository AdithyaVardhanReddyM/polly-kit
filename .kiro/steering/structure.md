---
inclusion: always
---

# Repo layout

Written from `.kiro/specs/starter-template/design.md` and `docs/contracts.md`. Some folders below are filled in by later tasks; check the tree before relying on a path.

```
package.json  pnpm-workspace.yaml  tsconfig.base.json  app.config.ts  .env.example  LICENSE  README.md
apps/web/                 Vite + React UI
  src/app/                layout: conversation list | chat | side panel slot; slots.ts (loads the UI of each capability in app.config.ts)
  src/chat/               CopilotKit wiring, render registry, step rows, plan strip, approval card, composer
  src/settings/           agent, model / effort, keys per capability
  src/theme/tokens.css    the one token file
apps/server/              Node server on 127.0.0.1
  src/main.ts             http + ws, per-launch secret, ready line "APP_SERVER_READY port=<n>"
  src/copilot.ts          self-hosted CopilotKit runtime + AcpAgent
  src/routes/             conversations, approvals, settings, harnesses, capability routes
  src/settings-store.ts   app-data settings file (0600), env wins
packages/acp/             harnesses.ts, env.ts, session.ts, turn.ts, approvals.ts, fake-agent.ts, tap.ts, probe.ts, items.ts
packages/agui/            toAgUi.ts (pure), events.ts, chat-blocks.ts
packages/app-tools/       define.ts, gate.ts, mcp-server.ts, samples.ts
packages/capability-kit/  types.ts, registry.ts, providers.ts, secrets.ts
capabilities/<id>/        capability.ts  src/adapter.ts  src/standin.ts  src/<provider>.ts  ui/  test/
shells/desktop/           Tauri v2 (src-tauri/)
shells/macos/             project.yml, App/, Features/, KitCore/, Tests/
powers/acp-app-kit/       vendored Power: ACP lessons, skills, the `acp` MCP server
powers/<capability>/      plugin.json  mcp.json?  dev.kiro/  skills/  workflow-step.md
tools/dev-mcp/            app-dev MCP server; run folders in .runs/ (git-ignored)
.kiro/steering/           these docs; power-<id>.md pull in each Power's steering by reference
.kiro/skills/             one pointer per Power skill, so Kiro finds them in this repo
.kiro/agents/             builder (the default), ui, harness, capabilities, ship (+ prompts/)
.kiro/hooks/              first-run.json, guards.json, checks.json, scripts/app-hooks.mjs (the only hook wiring)
.kiro/workflows/          add-capability, new-feature, harness-matrix; runs in .agents/<workflow>/run/
.kiro/settings/           mcp.json (acp + app-dev), cli.json (default agent)
.kiroignore               files the agent never reads (.env*, keys, the settings file)
.kiro/specs/<slug>/       requirements.md, design.md, tasks.md, .config.kiro
```

## Where things go

| You are adding | Put it in |
| --- | --- |
| A screen or component | `apps/web/src/<area>/`; pure logic in a `.ts` beside it, tests in `__tests__/` |
| A server route | `apps/server/src/routes/` |
| A tool the agent can call | `defineTool` in `packages/app-tools` or in a capability's `tools()` (#app-tools) |
| A harness | a row in `packages/acp/src/harnesses.ts` (#harnesses) |
| A capability | `capabilities/<id>/` + `powers/<id>/`, then enable it with the `add-capability` workflow |
| A capability's UI | `capabilities/<id>/ui/index.ts`; `slots.ts` loads it when the capability is on |
| A colour, radius or shadow | `apps/web/src/theme/tokens.css` only |
| A secret's name | `.env.example` and the capability manifest's `secrets` |
| A dev check | a scenario in `tools/dev-mcp/scenarios/` |

## Generated or owner-only, never edited

`**/dist/**`, `node_modules/`, `shells/desktop/src-tauri/target/`, `shells/macos/*.xcodeproj` (from `project.yml`), `tools/dev-mcp/.runs/`, `.kiro/hooks/.state/`, `.env` and `.env.*` (the owner's; only `.env.example` is in git).
