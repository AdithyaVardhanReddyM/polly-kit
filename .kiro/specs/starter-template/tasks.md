# Implementation Plan: polly-kit

## Overview

Order: task 1 first (probes decide the parts that are not yet proven). Then 2. Then 3, 4 and 5 in parallel. Then 6. Then 7 to 12 in parallel (one per capability). Then 13 and 14 in parallel. Then 15 and 16 in parallel. Task 17 last. Each task ends with a local commit; nothing makes a real call, phone call, sandbox or paid API request unless the owner says so.

## Tasks

- [ ] 1. Probes on this Mac
  - [ ] 1.1 pnpm via corepack; Node 22.22+ check
  - [ ] 1.2 `@agentclientprotocol/sdk` 2.x builder client: `kiro-cli acp` initialize + `session/new`, no prompt; record protocol, auth methods, config option ids (model, effort)
  - [ ] 1.3 `--help` of every installed harness; fix launch, sign-in and key rows in `harnesses.ts` design table
  - [ ] 1.4 Self-hosted `@copilotkit/runtime` in a Node server with an `AbstractAgent` that streams TEXT_MESSAGE and TOOL_CALL events to `@copilotkit/react-core/v2` hooks; one `@ag-ui/client` copy
  - [ ] 1.5 `@modelcontextprotocol/server` v2 stdio server attached through `session/new` and called by `kiro-cli`
  - [ ] 1.6 In Kiro: SessionStart command hook output reaches the chat; `{{filePath}}` in PostFileSave; how the default custom agent is set
  - [ ] 1.7 Record results under "Probe results" in `design.md`; answer the open questions that depend on them
    - _Requirements: 2.1, 2.2, 5.2, 5.7, 6.1, 17.6, 18.1_
- [ ] 2. Workspace skeleton
  - [ ] 2.1 `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, vitest config with the stand-in guard, `.gitignore`, `.env.example`, `LICENSE`, `app.config.ts`
  - [ ] 2.2 Empty `apps/web`, `apps/server` (ready line, token, 127.0.0.1), `packages/capability-kit` types
    - _Requirements: 1.1 to 1.5, 20.4_
- [ ] 3. ACP core (`packages/acp`)
  - [ ] 3.1 `harnesses.ts`, `env.ts` (`harnessEnv`), detection, default pick (Kiro first)
  - [ ] 3.2 `session.ts`, `turn.ts`, `approvals.ts`: start timeout, prompt vs exit race, stderr drain, finish, stop reasons, cancel + 8 s kill, session reuse stamp, preamble
  - [ ] 3.3 `fake-agent.ts`, `tap.ts`, `probe.ts`
  - [ ] 3.4 vitest on the fake agent for every case; secret test on `harnessEnv`; probe test on `kiro-cli` (skip if missing)
    - _Requirements: 2.1 to 2.12, 3.1 to 3.5, 4.1 to 4.3, 20.1, 20.2_
- [ ] 4. AG-UI mapping and runtime (`packages/agui`, `apps/server/src/copilot.ts`)
  - [ ] 4.1 `toAgUi` and `chatBlocks` (pure) with tests on recorded updates
  - [ ] 4.2 `AcpAgent` on the self-hosted runtime; conversations, approvals, settings and harness routes
    - _Requirements: 5.1, 5.7, 7.1, 7.2_
- [ ] 5. App tools and gate (`packages/app-tools`)
  - [ ] 5.1 `defineTool`, gate, stdio MCP server, the two sample actions
  - [ ] 5.2 Tests through a real MCP client: read runs, ask waits, deny quiet 60 s, cancel ends the wait
    - _Requirements: 6.1 to 6.4, 4.1_
- [ ] 6. Web UI (`apps/web`)
  - [ ] 6.1 Tokens, layout (list, chat, side panel slot), CopilotKit provider, render registry, step rows, plan strip, approval card, composer with Stop
  - [ ] 6.2 Settings: agents (Kiro first), model and effort, keys per capability
  - [ ] 6.3 `capability-kit` registry, `pickProvider`, settings store, `slots.ts`
  - [ ] 6.4 Tests for registry and chat blocks; screenshot of first run on the fake agent
    - _Requirements: 5.3 to 5.6, 7.1 to 7.4, 8.1 to 8.3, 21.1, 21.2_
- [ ] 7. Capability: memory (file memory, Mem0, Zep, Glen) + `powers/memory`
  - _Requirements: 8.*, 13.1 to 13.5_
- [ ] 8. Capability: sandbox (Daytona, E2B, exe.dev) + `powers/sandbox`
  - _Requirements: 8.*, 9.1 to 9.4_
- [ ] 9. Capability: voice (Gemini Live, OpenAI Realtime) + `powers/voice`
  - _Requirements: 8.*, 10.1 to 10.5_
- [ ] 10. Capability: phone (ElevenLabs + Twilio) + `powers/phone`
  - _Requirements: 8.*, 11.1 to 11.6_
- [ ] 11. Capability: browser (Browserbase, local Playwright) + `powers/browser`
  - _Requirements: 8.*, 12.1 to 12.4_
- [ ] 12. Capability: integrations (Composio) + `powers/integrations`
  - _Requirements: 8.*, 14.1 to 14.4_
  - Each of 7 to 12: re-check the provider's current docs and SDK version first; adapter, stand-in, providers, `ui/`, tests on the stand-in, Power with skill, steering and `workflow-step.md`; delete-both-folders check
- [ ] 13. app-dev MCP (`tools/dev-mcp`)
  - [ ] 13.1 stack, page, agent, scenario tools; run folders, scrub, clip; `APP_DEV_STANDINS_ONLY`
  - [ ] 13.2 Scenarios for first run, approval, cancel, each capability on its stand-in; tests
    - _Requirements: 19.1 to 19.3_
- [ ] 14. Kiro setup
  - [ ] 14.1 Steering docs (templates, fileMatch per area, `onboard.md`), vendored `powers/acp-app-kit`
  - [ ] 14.2 Five custom agents with prompts, resources, MCP servers, permissions
  - [ ] 14.3 `app-hooks.mjs` and hook files; tests for each guard's block and allow cases
  - [ ] 14.4 Three workflows; `.kiro/settings/mcp.json`
  - [ ] 14.5 First-run dry run in Kiro on a scratch copy of the repo
    - _Requirements: 17.1 to 17.6, 18.1 to 18.4_
- [ ] 15. Desktop shell (`shells/desktop`) + `powers/desktop`
  - [ ] 15.1 Tauri v2 manual setup, tray, hotkey, dialog, sidecar (dev: node; release: Node single executable)
  - [ ] 15.2 Debug build and launch on this Mac; record Windows and Linux as not tested unless built there
    - _Requirements: 15.1 to 15.3_
- [ ] 16. macOS shell (`shells/macos`) + `powers/macos`
  - [ ] 16.1 XcodeGen project, server process, web surface, bridge
  - [ ] 16.2 Notch panel, capture, Accessibility read, permissions guide; `KitCore` with fixture tests
    - _Requirements: 16.1 to 16.4_
- [ ] 17. README and final pass
  - [ ] 17.1 Quick start, capability table, agent table, tested / not tested table, credit to Polly
  - [ ] 17.2 Full test run on stand-ins; `kiro-cli acp` probe; search for brand presets and "generated by" text
  - [ ] 17.3 Bring this spec in line with what was built
    - _Requirements: 20.1 to 20.4, 22.1_
