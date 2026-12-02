---
inclusion: fileMatch
fileMatchPattern: ["packages/acp/**", "packages/agui/**"]
---

# Agents on the user's own harnesses (ACP)

Written from `.kiro/specs/starter-template/design.md` and the lessons in `powers/acp-app-kit` (skills `acp-client`, `harnesses`, `ag-ui-mapping`, `testing-harness-apps`), 2026-12-02.

The app has no agent loop. Every agent is a coding-agent CLI the user already has, driven over the Agent Client Protocol (JSON-RPC over stdio). The app is the ACP **client**: it starts the harness, sends prompts, streams updates, answers permission asks, and gives the agent the app's tools as a stdio MCP server.

## Harness table (`packages/acp/src/harnesses.ts`)

Data, not code paths. Each row: `id, name, binary, command, install, docs, signIn, providers (key env), modelEnv, effort, strictModes, quirks`.

| id | ACP command | Sign-in | Model / effort |
| --- | --- | --- | --- |
| `kiro` | `kiro-cli acp` | `kiro-cli login` | ACP `model`, `effortLevel` options |
| `claude-code` | `npx -y @agentclientprotocol/claude-agent-acp` | `claude auth login` | env `ANTHROPIC_MODEL`, `CLAUDE_CODE_EFFORT_LEVEL` |
| `codex` | `npx -y @agentclientprotocol/codex-acp` | `codex login` | ACP options |
| `cursor` | `agent acp` (the binary is `agent`) | `agent login` | ACP options |
| `gemini` | `gemini --acp` | `gemini` | env `GEMINI_MODEL` |
| `opencode` | `opencode acp` | `opencode auth login` | ACP options |
| `goose` | `goose acp` | `goose configure` | env `GOOSE_MODEL`, `GOOSE_PROVIDER` |
| `fake` | `node packages/acp/dist/fake-agent.js` | none | fake options |

- Keep both model paths (env for some harnesses, ACP options for others) and restart the session when the harness, env or choices change.
- Adapter model lists lag. Keep the app's own model list, with current versioned names.
- `strictModes` are ask-first modes. Never use a planning mode as "read-only": a planning mode once wrote a plan file, asked to leave plan mode, was refused and answered nothing.
- The sign-in hint uses the row's `signIn`, not the binary name.

## `harnessEnv()` (`packages/acp/src/env.ts`)

1. Start from `process.env`.
2. Drop every name in `secretNames()`: `APP_TOKEN`, `APP_*_KEY`, and every capability manifest's `secrets`, except the harness's own provider vars.
3. Unset every provider var of the harness, then set the chosen provider's key from Settings. A stray exported `ANTHROPIC_API_KEY` or base URL otherwise overrides the user's sign-in.
4. Extend `PATH`: `~/.local/bin`, `~/.bun/bin`, `~/.cargo/bin`, `/opt/homebrew/bin`, `/usr/local/bin` (Windows: `%APPDATA%\npm`, `%LOCALAPPDATA%\Programs`). GUI launches on macOS get a minimal PATH; extend it before `spawn` and before `which`.
5. Apply `extra` (null removes).

The harness runs a shell for the model. Never hand it the app's secret or a capability key. Keep the env test passing.

## A turn

```
start(): spawn(cmd, env=harnessEnv) -> [tap?] -> initialize(no fs, no terminal) -> session/new(cwd, mcpServers)
         timeout 90 s; ENOENT -> "Is <Harness> installed?"
prompt(): lock(conversation) -> race(session.prompt, child exit) -> updates -> item store -> AG-UI events
finish(): close open message/thought; open tool steps -> failed; stop reason note
cancel(): waiting asks -> cancelled; session/cancel; after 8 s kill; next message -> new session
```

- Builder API of `@agentclientprotocol/sdk` 2.x (`acp.client().onRequest(...).connectWith(ndJsonStream(...))`). `ClientSideConnection` is deprecated; do not use it.
- Always `session/new`; never rely on `session/load` (support varies). ACP has no system prompt: put the preamble (app text plus each capability's `preamble`) in the first prompt.

## ACP to AG-UI (`packages/agui`, pure)

| ACP | AG-UI |
| --- | --- |
| `agent_message_chunk` | TEXT_MESSAGE_START / CONTENT / END |
| `agent_thought_chunk` | REASONING_START, REASONING_MESSAGE_START / CONTENT / END, REASONING_END |
| `tool_call` | TOOL_CALL_START (name `acp_<kind>`), TOOL_CALL_ARGS (whole step JSON), TOOL_CALL_END |
| `tool_call_update` | TOOL_CALL_ARGS (replaced step); on done or failed TOOL_CALL_RESULT |
| `plan` | ACTIVITY_SNAPSHOT (`PLAN`) |
| permission ask / answer | CUSTOM `approval.requested` / `approval.resolved` |
| config options change | CUSTOM `agent.options` |
| turn | RUN_STARTED ... RUN_FINISHED, or RUN_ERROR with words |

Reconnect sends a MESSAGES_SNAPSHOT from the store. Keep one copy of `@ag-ui/client` (`pnpm why @ag-ui/client`).

## Traps (each one happened)

1. Awaiting only `prompt()` hangs forever after a harness crash. Race it against the child's exit; treat "connection closed" as a crash.
2. Undrained stderr stalls the pipe on big outputs. Drain it, keep the last ~12 lines for the error.
3. A test once ran a real turn on the owner's account. Tests default to the fake agent; a test fails if it sees a real key in env.
4. A shell step's `command` arrives only with the start event. Cache it per `toolCallId`.
5. Output shapes differ: OpenCode puts the tool name in `name`, not `title`; Codex output is in `aggregated_output`; some wrap output in outer code fences; agent messages can hold image blocks.
6. Steps left running at turn end spin forever. Mark them failed and keep them visible; save a failed "Could not answer" step, because a "stuck" state is not saved.
7. Some harnesses end with `refusal`, `max_tokens`, `max_turn_requests` or an empty `end_turn` and no error. Show each as a visible step.
8. An agent that ignores `session/cancel` must be killed after 8 s and restarted on the next message. Resolve waiting asks as cancelled first.
9. Harnesses send `ext_method` / `ext_notification`. Answering with an error breaks them; return `{}`.
10. Advertising fs or terminal capabilities makes the agent read and write through the app. Advertise none.
11. Never read identity from tool arguments; the model can put anything there. Read it from the tool server's env.
12. Error text matching "auth|login|sign in|api key" reads as signed out. It is crude; prefer the harness's own auth error codes when it sends them.

## Permission asks

Order: (1) the app's own MCP tool when the gate already approved it (matched on server name `app`), auto-answered `allow_once`; (2) the user. Nothing else auto-allows.

## Adding a harness

1. A row in `harnesses.ts` (command, binary, sign-in, providers, model and effort path, strict modes).
2. `harness_probe` it through the `acp` server (no prompt, no spend), and run one turn with `APP_ACP_TAP=<dir>` only if the owner says yes. Read the wire with `tap_read` and fix quirks in the row.
3. Add its case to the `harness-matrix` workflow's scenarios.

## Testing

- vitest against `fake-agent.ts` through the real SDK and a real child process: reply, think, plan, tool, write then ask, empty, fail, auth, crash, slow then cancel. `pnpm --filter @polly-kit/acp test`.
- `probe.test.ts` runs `kiro-cli acp` initialize and `session/new` only, skipped when `kiro-cli` is missing.
- `packages/agui`: pure unit tests on recorded updates.

## Do not

- Do not add an agent loop or call a model API for agent work.
- Do not resume sessions, advertise fs or terminal, or read identity from arguments.
