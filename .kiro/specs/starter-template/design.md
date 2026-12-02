# Design: polly-kit

## Overview

```
Browser / Tauri window / macOS WKWebView
  apps/web (Vite + React)
    CopilotKit headless hooks ── AG-UI over HTTP (SSE) ──┐
    approvals, settings, capability UI (WS for audio)    │
                                                         ▼
apps/server (Node 22, 127.0.0.1, per-launch token)
  ├─ copilot runtime (@copilotkit/runtime, self-hosted) ─► AcpAgent (AbstractAgent)
  ├─ packages/acp      AcpSession ─stdio─► harness CLI (kiro-cli acp, ...)  [optional wire tap]
  │                    harnessEnv(): no app secrets in the child env
  ├─ packages/agui     ACP update ─► AG-UI events (pure)
  ├─ packages/app-tools  app actions + gate ─► stdio MCP server per session ─► back to server
  ├─ packages/capability-kit  registry, key gating, stand-in switch
  └─ capabilities/*    adapter + stand-in + real providers (SDK loaded on demand)
tools/dev-mcp (app-dev)  ◄─ Kiro: start stack on stand-ins, drive page, screenshot, ACP wire, scenarios
```

The server is the only process that holds keys. The harness is the only agent. The page only renders and asks.

## Why TypeScript end to end

| Choice | For | Against |
| --- | --- | --- |
| Node server + TS everywhere (chosen) | One language and one install for app developers; ACP, AG-UI, CopilotKit, MCP all ship TS SDKs; Tauri sidecar and SwiftUI shell both just spawn one process | Polly's reference code is Python, so `AcpSession`, the fake agent, the tap and file memory are ported |
| Python server like Polly | Copy code as-is | Two runtimes for every user; CopilotKit runtime is Node |

Porting is mechanical: `backend/src/polly_backend/agents/session.py` and `manager.py` (turn, approvals, cancel) become `packages/acp/src/session.ts` and `turn.ts`; `harnesses.py` becomes `harnesses.ts`; `fake_agent.py` and `acp_tap.py` from the acp-app-kit Power become `fake-agent.ts` and `tap.ts`; `memory/store.py` becomes `capabilities/memory/src/file-memory.ts`.

## Repo layout

```
polly-kit/
  package.json  pnpm-workspace.yaml  tsconfig.base.json  app.config.ts  .env.example  LICENSE  README.md
  apps/web/                 Vite + React UI
    src/app/                layout: conversation list | chat | side panel slot
    src/chat/               CopilotKit wiring, render registry, step rows, plan strip, approval card, composer
    src/settings/           agent, model/effort, keys per capability
    src/theme/tokens.css    the one token file
  apps/server/              Node server
    src/main.ts             http + ws, token, ready line "APP_SERVER_READY port=<n>"
    src/copilot.ts          self-hosted CopilotKit runtime + AcpAgent
    src/routes/             conversations, approvals, settings, harnesses, capability routes
    src/settings-store.ts   app-data settings file (0600), env wins
  packages/acp/             harnesses.ts, env.ts (harnessEnv), session.ts, turn.ts, approvals.ts, fake-agent.ts, tap.ts, probe.ts
  packages/agui/            toAgUi.ts (pure), events.ts, chat-blocks.ts (pure)
  packages/app-tools/       define.ts, gate.ts, mcp-server.ts (stdio, forwards to server), samples.ts
  packages/capability-kit/  types.ts (CapabilityManifest), registry.ts, providers.ts (key + standin gate), secrets.ts
  capabilities/<name>/      capability.ts  src/adapter.ts  src/standin.ts  src/<provider>.ts  ui/  test/
  shells/desktop/           Tauri v2 (src-tauri/), sidecar build script
  shells/macos/             project.yml, App/, Features/, KitCore/ (Swift package), Tests/
  powers/acp-app-kit/       vendored copy of the published Power (same owner, MIT)
  powers/<capability>/      plugin.json  mcp.json?  dev.kiro/  skills/  workflow-step.md
  powers/desktop/  powers/macos/
  tools/dev-mcp/            app-dev MCP server
  .kiro/steering/ agents/ hooks/ workflows/ settings/mcp.json specs/
```

`app.config.ts` is the one switchboard:

```ts
import { defineApp } from "@polly-kit/capability-kit";
export default defineApp({
  name: "My App",
  capabilities: ["memory"],          // add-capability edits this list
  defaultHarness: "kiro",
});
```

## Core

### Harness table (`packages/acp/src/harnesses.ts`)

Data, not code paths. Rows checked against the research of 2026-12-02 and re-checked on the build machine (`--help`) in task 1.

| id | binary | launch | sign-in | key env | model / effort |
| --- | --- | --- | --- | --- | --- |
| kiro | kiro-cli | `kiro-cli acp` | `kiro-cli login` | none | ACP `model`; `effortLevel` appears only after a model other than `auto` is set |
| claude-code | claude | `npx -y @agentclientprotocol/claude-agent-acp` | `claude auth login` | ANTHROPIC_API_KEY | env ANTHROPIC_MODEL, CLAUDE_CODE_EFFORT_LEVEL |
| codex | codex | `npx -y @agentclientprotocol/codex-acp` | `codex login` | CODEX_API_KEY, OPENAI_API_KEY | ACP options |
| cursor | agent | `agent acp` | `agent login` | CURSOR_API_KEY (to check) | ACP options |
| gemini | gemini | `gemini --acp` | `gemini` | GEMINI_API_KEY | env GEMINI_MODEL |
| opencode | opencode | `opencode acp` | `opencode auth login` | provider keys | ACP options |
| goose | goose | `goose acp` | `goose configure` | GOOSE_PROVIDER + provider key | env GOOSE_MODEL |
| fake | node | `node --import tsx packages/acp/src/fake-agent.ts` | none | none | fake options |

Each row also has `install`, `docs`, `checked`, `strictModes` (the ask-first mode ids, for Kiro `vibe` and `kiro_default`; never a planning mode) and `quirks` (OpenCode puts the tool name in `name`, Codex output in `aggregated_output`, outer code fences).

### `harnessEnv()` (`packages/acp/src/env.ts`)

```ts
harnessEnv(h: Harness, extra?: Record<string, string | null>): NodeJS.ProcessEnv
```
1. Start from `process.env`.
2. Drop every name in `secretNames()`: the app's own (`APP_TOKEN`, `APP_*_KEY`) plus every capability manifest's `secrets`, except names in `h.providers[].env`.
3. Set every provider var of `h` to unset, then set the chosen provider's key from Settings.
4. Extend `PATH` per OS (`~/.local/bin`, `~/.bun/bin`, `~/.cargo/bin`, `/opt/homebrew/bin`, `/usr/local/bin`; `%APPDATA%\npm`, `%LOCALAPPDATA%\Programs` on Windows).
5. Apply `extra` (null removes).

A deny list like Polly's, built from manifests so a new capability's keys are covered by declaring them.

### Session and turn (`session.ts`, `turn.ts`)

Builder API of `@agentclientprotocol/sdk` 2.x (`acp.client().onRequest(...).connectWith(ndJsonStream(...))`), protocol v1. `ClientSideConnection` is deprecated there; not used.

```
start(): spawn(cmd, env=harnessEnv) ─► [tap?] ─► initialize(no fs, no terminal) ─► session/new(cwd, mcpServers) 
         timeout 90 s; ENOENT ─► "Is <Harness> installed?"
prompt(): lock(conversation) ─► race(session.prompt, child exit) ─► updates ─► Item store ─► AG-UI events
finish(): close open message/thought; open tool steps ─► failed; stop reason note
cancel(): waiting asks ─► cancelled; session/cancel; after 8 s kill; next message ─► new session
```

Items (ported from Polly `models.py`): `Message`, `Step` (thought, tool, plan, note), `Approval`, `ConfigOption`. One store per conversation, upsert by id; transcripts saved as JSON in the app-data folder at turn end.

Tool step shaping ports Polly's `_tool()`: status map, title fallbacks, diff content, `$ cmd` cached from the start event, output keys, size limits (detail 4,000, diff and output 24,000, input 8,000).

Permission asks: handler parks a promise, emits an approval, sets state `needs_you`. Order of deciders: (1) the app's own MCP tool, when the gate already approved it (match on server name), (2) the user. Nothing else auto-allows.

### ACP to AG-UI (`packages/agui`)

Polly fed CopilotKit by `setMessages` from its own store and only emitted RUN_STARTED/FINISHED. polly-kit streams real AG-UI events, so any AG-UI client works:

| ACP | AG-UI |
| --- | --- |
| first `agent_message_chunk` / next / turn end | TEXT_MESSAGE_START / CONTENT / END |
| `agent_thought_chunk` | REASONING_START, REASONING_MESSAGE_START/CONTENT/END, REASONING_END |
| `tool_call` | TOOL_CALL_START (name `acp_<kind>`), TOOL_CALL_ARGS (whole step JSON) , TOOL_CALL_END |
| `tool_call_update` | TOOL_CALL_ARGS (replaced step) ; on done/failed TOOL_CALL_RESULT |
| `plan` | ACTIVITY_SNAPSHOT (activityType `PLAN`) |
| permission ask / answer | CUSTOM `approval.requested` / `approval.resolved` |
| config options change | CUSTOM `agent.options` |
| turn | RUN_STARTED … RUN_FINISHED, or RUN_ERROR with the words from requirement 2 |

Whole step as tool arguments keeps renderers simple (Polly's choice). Reconnect sends a MESSAGES_SNAPSHOT from the store.

### CopilotKit, self-hosted

- Server: `@copilotkit/runtime/v2` mounted at `/api/copilotkit` in `apps/server` with one agent, `acp` (`AcpAgent extends AbstractAgent`); the run's thread id is the conversation id; `InMemoryAgentRunner`, a single local user, telemetry off. The runtime runs in our own process, so nothing hosted is involved.
- Web: the `@copilotkit/react-core/v2/context` provider and `/v2/headless` hooks (`useAgent`, `useRenderToolCall`); the plain `/v2` entry is not used because it imports CopilotKit's CSS. No `react-ui`.
- Pins exact; `pnpm why @ag-ui/client` shows one copy. zod is pinned to 3.25.76 in agui, server and web (CopilotKit's runtime needs zod 3; with zod 4 a second `@ag-ui/client` installs). capability-kit keeps zod 4.6.7.
- Why not Polly's `addAgent__unsafe_dev_only` route: CopilotKit documents the `*_unsafe_dev_only` agent props as dev-only and `selfManagedAgents` in production as an Enterprise feature. A template others ship should use the documented OSS route, which is the self-hosted runtime. Task 1 proves it end to end before anything is built on it.

### App tools and the gate (`packages/app-tools`)

```ts
defineTool({ name: "notes_add", description, input: z.object({ text: z.string() }), risk: "ask", run })
```
- Per session the server adds `{ name: "app", command: node, args: [mcp-server.js], env: { APP_TOOL_URL, APP_TOOL_TOKEN, APP_CONVERSATION_ID } }` to `session/new`. The MCP server (`@modelcontextprotocol/server` v2, stdio) holds no logic and forwards to `POST /tools/<name>`.
- Gate: `read` runs; `write` runs unless the user set "ask for writes"; `ask` posts an approval card and waits (no timeout; 60 s quiet after a no). Capabilities use the same gate for their tools (phone `place_call` is `ask`, browser risky clicks are `ask`, integrations classify per action).
- Because the gate already asked, the harness's own permission prompt for `app/*` tools is auto-answered with allow_once and not shown. This is the only auto-allow. Kiro's `autopilot` option is set off for every session.

### Settings store

`<app-data>/polly-kit/settings.json` (name follows `app.config.ts` `name`), mode 0600 on macOS and Linux, atomic write. `<app-data>` = `~/Library/Application Support`, `%APPDATA%`, `$XDG_CONFIG_HOME` or `~/.config`. Keys: env first, then file. OS keychain is left for later (Open questions).

## Capabilities

### Contract (`packages/capability-kit`)

```ts
export interface CapabilityManifest<A> {
  id: string;                          // "voice"
  secrets: string[];                   // env names; feed harnessEnv deny list and Settings
  providers: ProviderSpec<A>[];        // { id, keys: string[], load: () => Promise<(cfg) => A> }
  standin: () => A;
  tools?: (adapter: A) => ToolDef[];   // registered on the app MCP server, through the gate
  preamble?: string;                   // added to the first prompt
  routes?: (app: ServerApp, adapter: A) => void;
  ui?: { panel?: string; renderers?: string; settings?: string }; // module paths under ui/
}
```
`pickProvider(manifest, settings)`: if `APP_STANDINS` is `all` or lists the id, stand-in; else the first provider (or the one chosen in Settings) whose keys are all set; else stand-in. `load()` is a dynamic `import()`, so an SDK never loads unless used. SDKs are regular dependencies of the capability package, so deleting the package removes them.

### Per capability

| Capability | Adapter (main calls) | Stand-in | Real providers (SDK, checked 2026-12-02) | Agent tools | Gate |
| --- | --- | --- | --- | --- | --- |
| sandbox | ensure, run, readFile, writeFile, stop, remove, cleanup | in-memory fs + scripted shell | Daytona `@daytona/sdk` 2.x (`.v0` namespace); E2B `e2b` 2.x; exe.dev `@exedev/sdk` 0.7 | sandbox_run, sandbox_read_file, sandbox_write_file | read/write; the sandbox is the boundary |
| voice | connect, sendAudio, onAudio, onTranscript, toolResponse, close | script + 24 kHz tone | Gemini Live `@google/genai` (`gemini-3.8-live`); OpenAI Realtime `openai` WebSocket (`gpt-realtime-2.1`) | tell_agent, check_work, answer, stop_work (voice model only) | none; voice cannot act |
| phone | setup, placeCall, getCall, hangUp, handOver | scripted call, 0000/1111 numbers | ElevenLabs REST `/v1/convai/twilio/outbound-call` (or `@elevenlabs/elevenlabs-js`); Twilio REST for hang-up | place_call, get_call | ask, every call |
| browser | open, snapshot, click, type, scroll, back, screenshot, close | built-in pages in memory | Browserbase `@browserbasehq/sdk` + `playwright-core` `connectOverCDP`; local `playwright-core` with `channel: "chrome"` | browser_open, browser_snapshot, browser_click, browser_type, browser_scroll, browser_back, browser_screenshot | ask on password fields and danger words |
| memory | read, search, add, update, remove, journal, digest | file memory (no network) | file memory; Mem0 `mem0ai`; Zep `@getzep/zep-cloud` v4; Glen remote MCP `https://mcp.tryglen.com/mcp` | remember, recall, update_memory, forget_memory, write_journal | none; user edits files |
| integrations | apps, findActions, run, connect | two linked fake apps | Composio `@composio/core` sessions | app_list, app_find_actions, app_run | classify read/write/ask + grants |

Notes that shaped the table:
- Glen has no SDK or REST API; its provider adds Glen's MCP server to `session/new` instead of implementing the adapter, and the file memory stays on for the app's own UI. The key stays on the server: the harness gets a local relay URL (`/api/mcp-relay/memory/glen`) with its session's tool token, and the server adds Glen's headers on the way out (`apps/server/src/mcp-relay.ts`). It is labelled "team memory for coding agents" in Settings.
- Composio's `session.mcp.headers` carries the account credential, so the agent never gets Composio's MCP URL; it gets our three tools behind the gate.
- Voice runs one realtime session in the server; the page sends PCM frames over `/voice` WS (token checked). Gemini has no G.711, so phone does not reuse voice; phone uses ElevenLabs' own agent.
- Daytona 2.x moved the client API under `.v0` and only talks to Daytona Cloud; the provider pins the version and the skill records it.

### UI pieces (`capabilities/<name>/ui/`)

Each exports what the shell slots need: a side panel (sandbox files, browser view, memory list, call card list), tool renderers for its tools, and a Settings section. `apps/web/src/app/slots.ts` loads `capabilities/<id>/ui/index.ts` (Vite glob, dynamic import) for each id in `app.config.ts`; nothing is wired by hand.

### Power per capability (`powers/<name>/`)

Same format as `polly-app/powers/web3d-world-kit/`:
- `plugin.json` (`$schema` agent-plugins 1.0.0, name `polly-kit-<name>`, version, description, license MIT, keywords).
- `mcp.json` only where there are dev tools (sandbox: list/clean my sandboxes; phone: list calls; integrations: list grants).
- `dev.kiro/INSTRUCTIONS.md`, `dev.kiro/steering/<name>.md` (`inclusion: fileMatch` on `capabilities/<name>/**`).
- `skills/<name>/SKILL.md`: how the adapter works, traps from Polly, how to add a provider, how to test, doc URLs and SDK version.
- `workflow-step.md`: what `add-capability` does for this capability (keys to ask about, UI slots, preamble, tests to run).

## Shells

### Desktop (`shells/desktop`, Tauri v2)

- Manual setup (`@tauri-apps/cli` `tauri init`) against `apps/web/dist`; dev URL `http://127.0.0.1:5173`.
- Plugins: tray (`tray-icon` feature), `global-shortcut` (one hotkey: show window / push-to-talk), `dialog` (file pick), `shell` (sidecar).
- Server as sidecar: dev mode spawns `node apps/server/dist/main.js`; release bundles a single executable built with Node SEA, named with the target triple (`polly-kit-server-aarch64-apple-darwin`). The shell passes `APP_TOKEN`, waits for `APP_SERVER_READY port=<n>`, loads `http://127.0.0.1:<n>/?token=`, kills the child on exit.
- Mic: `getUserMedia` in the webview; `NSMicrophoneUsageDescription` in `src-tauri/Info.plist` plus the audio-input entitlement on macOS. Windows and Linux mic prompts are checked in the build task and recorded as tested or not.

### macOS (`shells/macos`, SwiftUI)

Polly's shell, renamed and trimmed:
- `project.yml` (XcodeGen; `.xcodeproj` git-ignored), macOS 26, Swift 6, hardened runtime, not sandboxed (spawns CLIs).
- `ServerProcess.swift` (from `BackendProcess.swift`): spawns the server, PATH extended, ready line, last 200 log lines, exits with the app.
- `WebSurface.swift`: WKWebView, `writingToolsBehavior = .none`, `allowsInlinePredictions = false`, `inactiveSchedulingPolicy = .none` for panels, one message handler `app`.
- `Features/Notch/`: `OverlayPanel` (`.statusBar`, non-activating, click-through with hit rects plus a 30 Hz pointer check), `NotchGeometry` in the core package.
- `Features/Capture/`: ScreenCaptureKit to JPEG in memory, own windows excluded.
- `Features/Accessibility/`: AX snapshot with caps; actions off by default and gated by a Swift risk table that shares one JSON fixture with the TS gate.
- `Features/Permissions/`: ask on first use, deep links into System Settings, the drag-helper guide panel.
- `KitCore/`: UI-free Swift package (geometry, risk table, hotkey state, caps) with XCTest on JSON fixtures.

## Kiro setup

### Steering (`.kiro/steering/`)

| File | Inclusion | From |
| --- | --- | --- |
| product.md | always | template with `<!-- onboarding: fill me -->` marker |
| tech.md | always | template; stack filled, app parts left blank |
| structure.md | always | the layout above |
| server.md | fileMatch `apps/server/**` | — |
| web-ui.md | fileMatch `apps/web/**` | Polly `design.md` rules, trimmed |
| harnesses.md | fileMatch `packages/acp/**`, `packages/agui/**` | `acp-harnesses.md` |
| app-tools.md | fileMatch `packages/app-tools/**` | `acp-app-kit` agent-tools-mcp |
| testing.md | fileMatch tests, fakes | `testing.md` |
| dev-mcp.md | auto (name, description) | `dev-mcp.md`, trimmed |
| onboard.md | manual (`/onboard`) | the onboarding script |
| capability docs | inside each Power (`dev.kiro/steering/`), and pulled in by agents through `resources` | `agent-voice-and-calls.md`, `daytona-sandboxes.md`, `mac-app.md` |

### Custom agents (`.kiro/agents/<name>.json` + `prompts/<name>.md`)

Current-format profiles: `name, description, prompt, welcomeMessage, tools, mcpServers, includeMcpJson, resources, permissions`. No legacy `allowedTools`/`toolsSettings` and no inline `hooks` (the standalone `.kiro/hooks/*.json` files are the one source, so nothing runs twice), so `kiro-cli acp` has nothing to auto-upgrade. `resources` load only the always-on steering and `skill://.kiro/skills/*/SKILL.md`; other steering keeps its inclusion mode. `.kiro/settings/cli.json` makes `builder` the default agent.

| Agent | Owns (fs_write allow) | MCP | Resources |
| --- | --- | --- | --- |
| builder (default) | whole repo except secrets and build output | app-dev, acp | product, tech, structure, all fileMatch docs as needed, acp-app-kit skills |
| ui | `apps/web/**`, `capabilities/*/ui/**` | app-dev | web-ui, design tokens |
| harness | `packages/acp/**`, `packages/agui/**`, `packages/app-tools/**`, `apps/server/**` | app-dev, acp | harnesses, app-tools, testing, acp-app-kit skills |
| capabilities | `capabilities/**`, `powers/**`, `app.config.ts`, `apps/web/src/app/slots.ts` | app-dev | each Power's skill (`skill://powers/*/skills/**/SKILL.md`) |
| ship | `docs/**`, README | app-dev | testing; may call the others as subagents |

Shared deny rules (shell): `git push*`, `git reset --hard*`, `git rebase*`, `git commit --amend*`, `git filter-*`, `git clean*`, `sudo *`, `rm -rf /*`, `rm -rf ~*`, `*tauri build*--publish*`, `npm publish*`, `pnpm publish*`, `gh repo create*`, `gh release*`, `vercel*`, `*deploy*`. Shared deny (fs_write): `.env`, `**/.env`, `**/.env.*` (not `.env.example`), `**/settings.json` under app-data, `**/dist/**`, `shells/desktop/src-tauri/target/**`. `policies: ["read-only-shell"]`.

Default agent: set in `.kiro/settings/` the way the installed Kiro reads it (checked in task 1); the README says how to pick it by hand.

### Hooks

`.kiro/hooks/scripts/app-hooks.mjs` (Node ESM, no deps, ported from `polly-hooks.mjs`): stdin JSON, exit 0 = allow (stdout to context), exit 2 = block (stderr reason); a crashing guard exits 0. State in `.kiro/hooks/.state/` (self-ignoring).

| Hook file | Trigger | Subcommand | Does |
| --- | --- | --- | --- |
| first-run.json | SessionStart | `first-run` | if `product.md` still has the onboarding marker, prints "Start onboarding: read #onboard, ask the user What are you building?"; else silent |
| guards.json | PreToolUse `shell` | `guard-shell` | blocks push, publish, deploy, history rewrites, remote repo creation, shell writes to `.env*` |
| guards.json | PreToolUse `write` | `guard-secrets` | blocks writes to secret files and content shaped like keys (AIza, sk-, xi-, AC…+token, e2b_, bb_, private keys) outside test fixtures |
| guards.json | PreToolUse `@app-dev/stack_up`, `@app-dev/scenario_run` | `guard-standins` | blocks turning stand-ins off unless `APP_ALLOW_REAL=1` |
| checks.json | PostFileSave `\.(ts|tsx)$` | `check-tests` | `vitest related --run` for the package of the file |
| checks.json | PostFileSave `\.(ts|tsx|css)$` | `check-rules` | status dots/pulse classes, hex colours outside `tokens.css`, a real SDK imported outside its provider file |
| checks.json | PostToolUse `shell` | `after-shell` | logs test runs for the finish check |
| checks.json | Stop | `finish-check` | typecheck changed packages; list changed areas with no test run |

Agents carry the same hooks inline (camelCase triggers, as Polly's upgraded agents do). There is no workspace-open trigger in Kiro, so SessionStart on a new chat is the first-run moment; `/onboard` covers the rest.

### Workflows (`.kiro/workflows/*.workflow.json`)

Polly's pattern: step 1 makes a worktree and a run folder and returns only its path; later steps read `run.json`; a repeat loop of build, independent gate (`status.json`), fresh-context review (`review.json`, stop on `APPROVED`), max 3, pause on max. Agents are this repo's own (`builder`, `capabilities`, `ship`); `modelId` is left out so the user's model is used; `effortLevel` is set per step. Workflows leave a branch and never merge.

| Workflow | Inputs | Steps |
| --- | --- | --- |
| add-capability | `capability`, `provider?` | setup ─► read `powers/<cap>/workflow-step.md` ─► repeat[ enable in `app.config.ts`, wire `slots.ts`, add env lines to `.env.example`, run the capability's tests and core tests on stand-ins ─► gate ─► review ] ─► report |
| new-feature | `task` | setup ─► spec (requirements, design, tasks in `.kiro/specs/<slug>/`) ─► repeat[ build ─► test ─► screenshot via app-dev ─► gate ─► review incl. the screenshots ] ─► report |
| harness-matrix | `harnesses?` | setup ─► inventory (probe every installed harness, no prompt) ─► repeat[ run `tools/dev-mcp/scenarios/*.json` on the fake agent and on each signed-in harness only if the user said yes ─► fix ─► gate ─► review ] ─► matrix report |

Workflows are opt-in in Kiro (`kiroAgent.workflows.enabled`); the README says so.

### MCP (`.kiro/settings/mcp.json`)

```json
{ "mcpServers": {
  "acp": { "command": "bash", "args": ["powers/acp-app-kit/mcp/start.sh"], "timeout": 120000 },
  "app-dev": { "command": "pnpm", "args": ["--dir", "tools/dev-mcp", "start"], "env": { "APP_REPO_ROOT": "." }, "timeout": 120000 }
} }
```

### app-dev (`tools/dev-mcp`)

Trimmed `polly-dev`, no 3D or multiplayer:

| Group | Tools |
| --- | --- |
| stack | `stack_up` (server + web, stand-ins on, own data dir, fresh token), `stack_down`, `stack_status`, `logs` |
| page | `page_open` (playwright-core, installed Chrome), `page_close`, `do` (click, type, key, wait), `state` (reads `window.__app`), `screenshot` |
| agent | `agent_send`, `agent_events`, `agent_cancel`, `approvals_list`, `approval_answer`, `acp_log` (wire tap summary), `harness_check` |
| scenarios | `scenario_list`, `scenario_run` (report.json + junit.xml) |

Run folders `tools/dev-mcp/.runs/<time>/`, newest 10 kept; Polly's `scrub()` and 20,000-character clip.

### First run

```
New chat ─► SessionStart hook: product.md has marker ─► "start onboarding" in context
Kiro (builder): What are you building?  ─► 4-6 short questions (who for, main screen, which agent features, which capabilities)
  ─► write product.md, tech.md (marker removed)
  ─► for each picked capability: add-capability (or its steps inline when workflows are off)
  ─► write .kiro/specs/<app>/ (requirements, design, tasks, .config.kiro)
  ─► stop for the user's review
```

## Testing

| Layer | How | Real? |
| --- | --- | --- |
| packages/acp | vitest against `fake-agent.ts` through the real SDK and a real child process: every word (reply, think, plan, tool, write ⇒ ask, empty, fail, auth, crash, slow) | no |
| harness probe | `probe.test.ts`: `kiro-cli acp` initialize + `session/new`, skipped without `kiro-cli` | yes, no model spend |
| packages/agui | pure unit tests on recorded updates | no |
| app-tools | MCP client over stdio against the server on the fake agent; gate ask/allow/deny/cancel | no |
| capabilities | vitest on the stand-in; a test fails if the capability's real key is in env | no |
| web | vitest for render registry and chat blocks; one app-dev scenario for first run | no |
| shells | Tauri: `tauri build --debug` on the build machine; macOS: XCTest on KitCore fixtures | build only |
| env | test that `harnessEnv()` output has no declared secret | no |

Global vitest setup sets `APP_STANDINS=all` and fails a run that has any capability key in env.

## Probe results (2026-12-02, this Mac)

| Probe | Result |
| --- | --- |
| `kiro-cli` 3.8.1 `acp` | protocol 1; sign-in `aws-builder-id`, `aws-iam-identity-center`; start 11 to 28 s; options `mode` (default `vibe`), `model` (default `auto`), `memoryReflection`, `autopilot` (on by default, set off by the server), `sessionToolsMessaging`, `contentCollection`; `effortLevel` only after a model is set |
| `session/new` with the app MCP server | succeeds on `kiro-cli`; the app tools are listed |
| Self-hosted CopilotKit runtime | works (see above); one `@ag-ui/client` copy |
| `@modelcontextprotocol/server` 2.4.0 stdio | works through `@modelcontextprotocol/client` 2.4.0 and through `session/new` |
| Kiro IDE hooks, `{{filePath}}`, default agent | not checked yet (task 14.5) |

## Open questions

1. CopilotKit: answered. The self-hosted runtime works; no fallback needed.
2. Glen is a team memory for coding agents, reached only as a remote MCP server. Keep it as a memory "provider" (MCP pass-through), or list it separately as "agent memory"?
3. Keys in a 0600 file for now; add the OS keychain (`@napi-rs/keyring`) in this spec or later?
4. This build spec lives in `.kiro/specs/starter-template/`. Keep it in the shipped template, or remove it before release so users start with an empty `specs/`?
5. Desktop release needs a Node single executable per OS and arch. Fine to build and test only on this Mac, and mark Windows and Linux "not tested"?
