# acp-app-kit

A Kiro Power for building apps on top of the coding-agent CLIs people already have: Kiro CLI,
Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Goose. Your app is the ACP client; the CLI
is the agent. Lessons come from building [Polly](https://github.com/polly-app/Polly), a macOS app that runs a whole
office of agents this way.

## Install

Kiro: **Powers** panel, **Add Custom Power**, then:

- **Import power from GitHub**: `https://github.com/AdithyaVardhanReddyM/polly-kit/tree/main/powers/acp-app-kit`, or
- **Import power from a folder**: a local clone's `powers/acp-app-kit`.

The MCP server needs [uv](https://docs.astral.sh/uv/). On first start uv fetches its two
dependencies (`mcp`, `agent-client-protocol`) into its own cache; the power's folder is never
written. When the power activates, Kiro shows `dev.kiro/INSTRUCTIONS.md` and its rules in
`dev.kiro/steering/`.

## MCP tools (`acp`)

| Tool | Does | Spends |
| --- | --- | --- |
| `harness_list` | Known CLIs, installed or not, and their ACP commands | nothing |
| `harness_probe` | `initialize` + `session/new` on one CLI, then stops: protocol, sign-in, modes, model and effort options | nothing |
| `acp_run` | One prompt through an ACP agent: reply, updates, permission asks, stop reason, wire log | nothing on `fake`; the user's account on a real CLI |
| `tap_read` | Summary of a wire log: methods, update kinds, tool calls, errors, stderr, exit code | nothing |
| `fake_agent_command` | The command for the fake agent and the tap, for your app's own tests | nothing |

`acp_run` uses the fake agent unless a real harness is named, rejects permission asks unless
told otherwise, and advertises no fs or terminal capability.

## Skills

| Skill | For | Status |
| --- | --- | --- |
| `harness-app-architecture` | Layers, do and don't, shape of a turn | Core |
| `acp-client` | Spawn, initialize, sessions, streaming, permissions, cancel | Core |
| `harnesses` | Commands, sign-in, quirks per CLI | Core |
| `ag-ui-mapping` | ACP updates to AG-UI messages | Core |
| `agent-tools-mcp` | Your tools as MCP servers | Core |
| `testing-harness-apps` | Fake agent, wire tap, test rules | Core |
| `copilotkit-headless` | React chat with CopilotKit, no runtime | Optional |
| `composio-integrations` | App tools behind a gate | Optional |
| `daytona-sandboxes` | A cloud computer per agent | Optional |
| `file-memory` | Markdown memory and its MCP server | Optional |

## Scripts (tested 2026-12-01)

| Script | Checked with |
| --- | --- |
| `skills/acp-client/scripts/minimal_client.py` | fake agent: reply, tool, plan, thought, permission, empty, error, auth, crash |
| `skills/acp-client/assets/minimal-client.ts` | `tsc --strict`, fake agent: reply, plan, permission, crash |
| `skills/testing-harness-apps/scripts/fake_agent.py` | both clients above |
| `skills/testing-harness-apps/scripts/acp_tap.py` | in front of the fake agent, JSONL written, env redacted |
| `skills/harnesses/scripts/harness_check.py` | real `kiro-cli acp`, no prompt |
| `skills/file-memory/scripts/memory_store.py` | add, dedupe, hand-typed lines, remove, journal, context, bad owner id |
| `skills/file-memory/scripts/memory_mcp.py` | MCP client: list tools, remember, recall |
| `mcp/server.py` | `uv run --script mcp/test_server.py`: every tool through a real MCP client on the fake agent; `harness_probe` on real `kiro-cli` |

Not checked: real turns on Claude Code, Codex and the other CLIs, and the CopilotKit,
Composio and Daytona snippets outside Polly.

## License

MIT
