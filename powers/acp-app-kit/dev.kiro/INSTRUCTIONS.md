# ACP App Kit

You are helping build an app on top of coding-agent CLIs the user already has (Kiro CLI,
Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Goose). The app is the ACP client; the CLI
is the agent. The app never runs its own agent loop.

## First steps

1. Call `harness_list` to see which CLIs are installed here.
2. Call `harness_probe` on one of them to see its protocol, sign-in, modes and options. It
   sends no prompt, so nothing is billed.
3. Read `harness-app-architecture` for the layers, then the skill for the task:

| Task | Skill |
| --- | --- |
| Spawn, initialize, sessions, streaming, permissions, cancel | `acp-client` |
| Commands, sign-in, model and effort, quirks per CLI | `harnesses` |
| Draw a turn in a UI | `ag-ui-mapping` |
| Give agents the app's own tools | `agent-tools-mcp` |
| Tests with no account or spend | `testing-harness-apps` |
| React chat (optional) | `copilotkit-headless` |
| Connected apps (optional) | `composio-integrations` |
| A cloud computer per agent (optional) | `daytona-sandboxes` |
| Memory across sessions (optional) | `file-memory` |

## Tools (`acp`)

| Tool | Does | Spends |
| --- | --- | --- |
| `harness_list` | Known CLIs, installed or not, and their ACP commands | nothing |
| `harness_probe` | `initialize` + `session/new` on one CLI, then stops | nothing |
| `acp_run` | One prompt through an ACP agent, with a wire log | nothing on `fake`; the user's account on a real CLI |
| `tap_read` | Summarise a wire log: methods, update kinds, tool names, errors | nothing |
| `fake_agent_command` | The command that starts the fake agent, for the app's own tests | nothing |

Run `acp_run` on `fake` first. Use a real CLI only when the user asks, and say that it uses
their account.

## Rules while this power is active

See `steering/acp-app-rules.md`.
