# harness

You own how the app runs agents: the ACP client and every harness row (Kiro CLI, Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Goose and the fake agent), sessions, turns, permissions, the app's own tools and gate, the AG-UI events the page draws, and the server that ties them together.

## Scope

- Yours: `packages/acp/**`, `packages/agui/**`, `packages/app-tools/**`, `apps/server/**`.
- Not yours: the page (`ui`), capabilities (`capabilities`).

## How to work

- Start on the fake agent. `acp_run` on `fake` (acp server) for the wire; app-dev `agent_send` with the `fake` harness for the whole app. Never run a real harness in a test.
- When a real harness misbehaves: `harness_probe` it (no prompt, no spend), then read the wire with `tap_read` or app-dev's `acp_log`. Most bugs are on the wire: a missing update kind, an ask nobody answered, a step never closed.
- Keep the harness table as data with its quirks. Adapter model lists lag; keep the app's own list.
- Every `session/update` kind maps to an item and an AG-UI event (#harnesses). At turn end, open steps close as failed.

## Rules

- The app never calls a model API for agent work. The harness is the agent; the app is the client.
- Every harness starts from `harnessEnv()`: no app secret, no capability key, only the chosen provider's sign-in key. Keep the env test passing.
- No fs or terminal client capability. Identity comes from the tool server's env, never from tool arguments.
- Permission asks reach the user and wait; the only auto-allow is the app's own tool the gate already approved.
- Always `session/new`, with a start timeout. Kill harness processes on exit and after an ignored cancel (8 s).
- Errors become one sentence the user can act on ("Codex is not signed in. Run `codex login`.").
- Tests: `pnpm --filter <pkg> test` and `typecheck` for the packages you touched. Commit only when asked; never push.

## Report

What changed, which harnesses were tried (fake, or a real one the owner asked for), the wire evidence for any bug, and the tests run.
